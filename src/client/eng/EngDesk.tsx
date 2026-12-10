/**
 * The engineer's desk sheets (spec 26; Arun, 2026-12-09: "make this built and designed for… people in teams"), each opened from ⌘K
 * or Today and never by itself (Arun, 2026-12-09: "we don't want users to be annoyed with us"):
 * - Standup (item 8): yesterday, today and blocked, from your commits, pull requests and sessions, ready to copy.
 * - On-call (item 10): an alert, a stack trace or a Sentry link pasted; the commit that likely caused it and its owner; a revert
 *   drafted in a copy of its own, opened as a draft pull request only on your press, or a fix handed to an agent.
 * - Review a pull request (item 6): "#491" read for you, the comments yours to post (ReviewHelp).
 * - What went out (item 12): everything Friday sent as you, or held for you.
 * Loaded on its first ask (App's EngDeskHost), then kept.
 */
import { useEffect, useMemo, useState } from "react";
import { CopyIcon, RefreshCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { standupOf, standupSince, standupText, yesterdayWord, type StandupCommit, type StandupPr, type StandupSession } from "../../standup.js";
import { fixAsk, shownSuspects, strongSuspect, type Alert, type Frame, type Suspect } from "../../oncall.js";
import type { OutEntry } from "../../runner/eng-log.js";
import type { FolderInfo } from "../../runner/workspace.js";
import { api } from "../api.js";
import { openOutside } from "../openOutside.js";
import { relTime } from "../ui.js";
import { copyText, eng, startWork } from "./eng-api.js";
import { ReviewHelp } from "./ReviewHelp.js";
import "./eng.css";

type SheetKind = "standup" | "oncall" | "review" | "log";
const ME = { id: "local", name: "You" };

export default function EngDesk({ first }: { first: { sheet: SheetKind; ref?: string } }) {
  const [open, setOpen] = useState<{ sheet: SheetKind; ref?: string } | null>(first);
  useEffect(() => {
    const on = (e: Event) => setOpen((e as CustomEvent<{ sheet: SheetKind; ref?: string }>).detail);
    addEventListener("friday:eng", on);
    return () => removeEventListener("friday:eng", on);
  }, []);
  const title = open?.sheet === "standup" ? "Standup" : open?.sheet === "oncall" ? "On-call" : open?.sheet === "review" ? "Review a pull request" : "What went out";
  const blurb =
    open?.sheet === "standup"
      ? "From your commits, pull requests and sessions."
      : open?.sheet === "oncall"
        ? "Paste an alert, a stack trace or a Sentry link."
        : open?.sheet === "review"
          ? "Nothing is posted until you press Post."
          : "Everything Friday sent as you, and what it held for you.";
  return (
    <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
      <SheetContent side="right" className="eng-sheet" aria-describedby="eng-sheet-d">
        <header className="eng-sheet-head">
          <SheetTitle className="eng-sheet-t">{title}</SheetTitle>
          <SheetDescription id="eng-sheet-d" className="eng-quiet">
            {blurb}
          </SheetDescription>
        </header>
        <div className="eng-sheet-body">
          {open?.sheet === "standup" && <Standup />}
          {open?.sheet === "oncall" && <Oncall first={open.ref ?? ""} onDone={() => setOpen(null)} />}
          {open?.sheet === "review" && <ReviewSheet first={open.ref ?? ""} />}
          {open?.sheet === "log" && <OutLog />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** The repos on this computer that were worked in lately, the folder a sheet reads. */
function useFolders(): { folders: FolderInfo[]; folder: string; setFolder: (f: string) => void } {
  const [folders, setFolders] = useState<FolderInfo[]>([]);
  const [folder, setFolder] = useState("");
  useEffect(() => {
    void eng<{ recent?: FolderInfo[] }>("folders")
      .then((r) => {
        const repos = (r.recent ?? []).filter((f) => f.isRepo).slice(0, 12);
        setFolders(repos);
        setFolder((had) => had || repos[0]?.path || "");
      })
      .catch(() => {});
  }, []);
  return { folders, folder, setFolder };
}

function FolderPick({ folders, folder, setFolder }: ReturnType<typeof useFolders>) {
  if (folders.length < 2) return folder ? <span className="eng-quiet eng-mono">{folders[0]?.name}</span> : null;
  return (
    <Select value={folder} onValueChange={setFolder}>
      <SelectTrigger className="eng-select" aria-label="Repository">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {folders.map((f) => (
          <SelectItem key={f.path} value={f.path}>
            {f.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ── item 8 ──

function Standup() {
  const { folders } = useFolders();
  const [data, setData] = useState<{ commits: StandupCommit[]; prs: StandupPr[] } | null>(null);
  const [sessions, setSessions] = useState<StandupSession[]>([]);
  const [error, setError] = useState("");
  const now = useMemo(() => Date.now(), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const since = standupSince(Date.now(), new Date().getTimezoneOffset());
  const load = () => {
    setError("");
    setData(null);
    void eng<{ commits: StandupCommit[]; prs: StandupPr[] }>("eng.standup", { folders: folders.map((f) => f.path), since })
      .then(setData)
      .catch((e: Error) => setError(e.message));
    void Promise.all([
      api<{ sessions: { title: string; at: number; running?: boolean }[] }>(ME, "/api/sessions/mine").catch(() => ({ sessions: [] })),
      api<{ items: { where: { title: string }; text: string; kind: string }[] }>(ME, "/api/needs-you").catch(() => ({ items: [] })),
    ]).then(([m, n]) =>
      setSessions([
        ...m.sessions.filter((s) => s.running).map((s) => ({ title: s.title, state: "working" as const, at: s.at })),
        ...n.items.slice(0, 4).map((x) => ({ title: x.where.title, state: "needs" as const, at: Date.now(), waiting: x.text.slice(0, 80) })),
      ]),
    );
  };
  useEffect(() => {
    if (folders.length) load();
  }, [folders.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error)
    return (
      <p className="eng-note" data-bad="" role="alert">
        {error}
      </p>
    );
  if (!folders.length) return <p className="eng-quiet">No repositories worked in lately.</p>;
  if (!data) return <p className="eng-quiet">Reading your commits and pull requests…</p>;
  const s = standupOf({ ...data, sessions, since, now });
  const word = yesterdayWord(since, now);
  const text = standupText(s, { yesterdayWord: word });
  const part = (name: string, list: string[]) => (
    <section className="eng-part" aria-label={name}>
      <span className="eng-k">{name}</span>
      <ul className="eng-plain">{list.length ? list.map((l) => <li key={l}>{l}</li>) : <li className="eng-quiet">Nothing</li>}</ul>
    </section>
  );
  return (
    <>
      {part(word, s.yesterday)}
      {part("Today", s.today)}
      {part("Blocked", s.blocked)}
      <div className="eng-reply-foot">
        <Button type="button" size="xs" variant="ghost" onClick={load} aria-label="Read it again">
          <RefreshCwIcon size={12} />
        </Button>
        <span className="eng-grow" />
        <Button type="button" size="sm" onClick={() => void copyText(text, "Standup copied")}>
          <CopyIcon size={13} />
          Copy
        </Button>
      </div>
    </>
  );
}

// ── item 10 ──

type Traced = { alert: Alert; frames: (Frame & { path: string })[]; suspects: Suspect[]; repo: string; root: string; note?: string };
type Revert = { branch: string; title: string; body: string; dir: string; diffstat: string };

function Oncall({ first, onDone }: { first: string; onDone: () => void }) {
  const pick = useFolders();
  const [text, setText] = useState(first);
  const [busy, setBusy] = useState("");
  const [t, setT] = useState<Traced | null>(null);
  const [rev, setRev] = useState<Revert | null>(null);
  const [error, setError] = useState("");
  const [opened, setOpened] = useState("");
  const trace = async () => {
    setBusy("trace");
    setError("");
    setT(null);
    setRev(null);
    try {
      setT(await eng<Traced>("eng.oncall", { text, cwd: pick.folder }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const draft = async (s: Suspect) => {
    setBusy("revert");
    setError("");
    try {
      setRev(await eng<Revert>("eng.revert", { cwd: pick.folder, sha: s.sha, alert: t?.alert.title ?? "", why: s.why, subject: s.subject, author: s.author, owners: s.owners }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const open = async () => {
    if (!rev) return;
    setBusy("open");
    setError("");
    try {
      const r = await eng<{ prUrl?: string; prCreated?: boolean; prError?: string }>("eng.openRevert", { dir: rev.dir, title: rev.title, body: rev.body });
      if (!r.prCreated) throw new Error(r.prError || "The pull request didn't open.");
      setOpened(r.prUrl ?? "");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const top = t?.suspects[0];
  return (
    <>
      <Textarea rows={5} value={text} aria-label="The alert" placeholder={"TypeError: Cannot read properties of undefined\n    at toCsv (src/export/csv.ts:14:20)"} className="eng-mono" onChange={(e) => setText(e.target.value)} />
      <div className="eng-reply-foot">
        <FolderPick {...pick} />
        <span className="eng-grow" />
        <Button type="button" size="sm" disabled={!text.trim() || !pick.folder || busy === "trace"} onClick={() => void trace()}>
          {busy === "trace" ? "Reading…" : "Find the cause"}
        </Button>
      </div>
      {t && (
        <section className="eng-part" aria-label="What it points at">
          <span className="eng-k">{t.alert.title}</span>
          {t.note && <p className="eng-quiet">{t.note}</p>}
          {t.frames.length ? (
            <p className="eng-facts eng-mono">{t.frames.slice(0, 3).map((f) => `${f.path}${f.line ? `:${f.line}` : ""}`).join(" · ")}</p>
          ) : (
            <p className="eng-quiet">Nothing in it points at a file in {t.repo || "this repository"}.</p>
          )}
          {t.frames.length > 0 && !strongSuspect(top) && <p className="eng-quiet">No recent commit stands out as the cause.</p>}
          {strongSuspect(top) && (
            <ul className="eng-list">
              {shownSuspects(t.suspects).map((s) => (
                <li key={s.sha} className="eng-item">
                  <div className="emb-head eng-head">
                    <span className="emb-tt">
                      <span className="eng-title-s" title={s.subject}>
                        <span className="eng-mono">{s.sha.slice(0, 7)}</span> {s.subject}
                      </span>
                      <span className="emb-line">
                        {s.why} · {s.author}
                        {s.owners.length ? ` · owned by ${s.owners.join(", ")}` : ""} · {relTime(s.at)}
                      </span>
                    </span>
                    <Button type="button" size="xs" variant="ghost" onClick={() => (startWork(fixAsk(t.alert, s, t.frames), pick.folder), onDone())}>
                      Fix
                    </Button>
                    <Button type="button" size="xs" variant="outline" disabled={busy === "revert"} onClick={() => void draft(s)}>
                      {busy === "revert" ? "Drafting…" : "Draft revert"}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {rev && (
        <section className="eng-part" aria-label="The revert">
          <span className="eng-k">{rev.title}</span>
          <p className="eng-facts">
            <span className="eng-mono">{rev.branch}</span>
            {rev.diffstat ? ` · ${rev.diffstat}` : ""} · in a copy of its own, your folder untouched
          </p>
          <Textarea rows={5} value={rev.body} aria-label="Its description" onChange={(e) => setRev({ ...rev, body: e.target.value })} />
          <div className="eng-reply-foot">
            {opened ? (
              <span className="eng-quiet" role="status">
                Opened as a draft.{" "}
                <button type="button" className="eng-act" onClick={() => openOutside(opened)}>
                  Open on GitHub
                </button>
              </span>
            ) : (
              <>
                <span className="eng-quiet">Opened as you, as a draft, only when you press.</span>
                <span className="eng-grow" />
                <Button type="button" size="sm" disabled={busy === "open"} onClick={() => void open()}>
                  {busy === "open" ? "Opening…" : "Open revert PR"}
                </Button>
              </>
            )}
          </div>
        </section>
      )}
      {error && (
        <p className="eng-note" data-bad="" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

// ── item 6 ──

function ReviewSheet({ first }: { first: string }) {
  const pick = useFolders();
  const [ref, setRef] = useState(first);
  const [asked, setAsked] = useState(first);
  return (
    <>
      <form className="eng-reply-foot" onSubmit={(e) => (e.preventDefault(), setAsked(ref.trim()))}>
        <Input value={ref} autoFocus placeholder="#491, owner/name#491 or a link" aria-label="Pull request" onChange={(e) => setRef(e.target.value)} />
        {!/github\.com|\//.test(ref) && <FolderPick {...pick} />}
        <Button type="submit" size="sm" disabled={!ref.trim()}>
          Read it
        </Button>
      </form>
      {asked && (pick.folder || /github\.com|\//.test(asked)) && <ReviewHelp key={`${asked}|${pick.folder}`} refText={asked} cwd={pick.folder} auto />}
    </>
  );
}

// ── item 12 ──

const KIND: Record<string, string> = { push: "Push", pr: "Pull request", reply: "Reply", review: "Review", comment: "Comment", merge: "Merge", approve: "Approval", held: "Held for you" };

function OutLog() {
  const [rows, setRows] = useState<OutEntry[] | null>(null);
  useEffect(() => {
    void eng<{ entries: OutEntry[] }>("eng.log", {})
      .then((r) => setRows(r.entries))
      .catch(() => setRows([]));
  }, []);
  if (!rows) return <p className="eng-quiet">Reading the log…</p>;
  if (!rows.length) return <p className="eng-quiet">Nothing has gone out as you yet.</p>;
  return (
    <>
      <ul className="eng-list">
        {rows.map((r, i) => (
          <li key={i} className="eng-item" data-kind={r.kind}>
            <div className="emb-head eng-head">
              <span className="emb-tt">
                {r.url ? (
                  <button type="button" className="eng-title" onClick={() => openOutside(r.url!)} title={r.detail || r.what}>
                    {r.what}
                  </button>
                ) : (
                  <span className="eng-title-s" title={r.detail || r.what}>
                    {r.what}
                  </span>
                )}
                <span className="emb-line">
                  {KIND[r.kind] ?? r.kind} · {r.by === "Friday" ? "by Friday" : "by you"} · {relTime(r.at)}
                </span>
              </span>
            </div>
          </li>
        ))}
      </ul>
      <div className="eng-reply-foot">
        <span className="eng-grow" />
        <Button type="button" size="xs" variant="ghost" onClick={() => void copyText(JSON.stringify(rows, null, 2), "Log copied")}>
          <CopyIcon size={12} />
          Copy as JSON
        </Button>
      </div>
    </>
  );
}
