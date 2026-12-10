import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { ChevronLeftIcon, FileTextIcon, FolderIcon, GlobeIcon, StickyNoteIcon, UploadIcon } from "lucide-react";
import { api } from "./api.js";
import type { Identity } from "./storage.js";
import { MenuButton, SkeletonLines, useConfirm, type MenuItem } from "./ui.js";
import { WorkspaceCard } from "./Workspace.js";
import { refreshTeam } from "./Teammates.js";
import type { KnowledgeSource } from "../mate-knowledge.js";
import type { MemoryChange } from "../mate-memory.js";
import "./mate-knowledge.css";

/**
 * A crew mate's Knowledge, a page of its settings panel (Arun, 2026-11-30: "next is other stuff to truly enhance capabilities of these
 * crew mates as well like we did with artifacts"; "don't rework any new page layouts, should just be new side panels"): drop files,
 * paste a link or pick a folder for it to read; what it reads, each read again or taken away; what it remembers, by section, opening
 * its Memory page; its memory's History, each change with what it added and took away and a way to put that version back; and what
 * it learned this week, each with Undo. Lazy-loaded from TeammatePage.tsx.
 */

type Section = { name: string; count: number; people?: string[] };
type View = { sources: KnowledgeSource[]; max: number; sections: Section[]; changes: number; learned: MemoryChange[] };
type Line = { kind: "same" | "add" | "del"; text: string };

const KIND_ICON = { file: FileTextIcon, link: GlobeIcon, folder: FolderIcon, note: StickyNoteIcon } as const;

/** "now", "12m", "3h", "Today", "Sun", "Nov 12": as short as the row's end allows. */
export function whenShort(ts: number, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - ts) / 60_000));
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 6 * 60) return `${Math.round(m / 60)}h`;
  const d = new Date(ts);
  if (d.toDateString() === new Date(now).toDateString()) return "Today";
  if (now - ts < 6 * 86_400_000) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The line under a source's title: what it is, and how it is kept up to date. */
function sourceMeta(s: KnowledgeSource): string {
  if (s.error) return `Couldn't read it: ${s.error}`;
  if (s.kind === "folder") return `Folder · ${plural(s.files ?? 0, "file")}`;
  if (s.kind === "link") return [s.words ? plural(s.words, "word") : "Page", s.refresh === "never" ? "read once" : `reads it again ${s.refresh ?? "weekly"}`].join(" · ");
  if (s.kind === "note") return `Saved note${s.words ? ` · ${plural(s.words, "word")}` : ""}`;
  const ext = s.path.split(".").pop()?.toUpperCase() ?? "File";
  return [s.pages ? plural(s.pages, "page") : s.words ? plural(s.words, "word") : ext, "read"].join(" · ");
}

const fileData = (f: File) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => no(new Error(`Couldn't read ${f.name}.`));
    r.readAsDataURL(f);
  });
const isLink = (t: string) => /^https?:\/\/\S+$/i.test(t.trim());

export function MateKnowledge({ identity, id, name, onMemory }: { identity: Identity; id: string; name: string; onMemory: () => void }) {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [over, setOver] = useState(false);
  const [picking, setPicking] = useState(false);
  const [history, setHistory] = useState(false);
  const [ask, confirmUI] = useConfirm();
  const pickBtn = useRef<HTMLButtonElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const base = `/api/teammates/${encodeURIComponent(id)}`;

  const load = useCallback(() => api<View>(identity, `${base}/knowledge`).then(setV, (e: Error) => setErr(e.message)), [identity, base]);
  // Kept live while open: a turn that learns something shows here without leaving the page.
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 8000);
    return () => clearInterval(t);
  }, [load]);

  /** One change sent, the page drawn from the answer; what went wrong said in the drop zone. */
  const send = async (what: string, body: Record<string, unknown>, path = "/knowledge", method = "POST") => {
    setBusy(what);
    setErr("");
    try {
      const r = await api<View>(identity, `${base}${path}`, { method, ...(method === "DELETE" ? {} : { body: JSON.stringify(body) }), timeout: 60_000 });
      if (r.sources) setV(r);
      else void load();
      // Its row's "now" in the settings list (Knowledge · n sources) comes from the crew's record.
      void refreshTeam(identity);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const addFiles = async (files: FileList | File[]) => {
    for (const f of [...files]) {
      if (f.size > 25 * 1024 * 1024) {
        setErr(`${f.name} is over 25 MB.`);
        continue;
      }
      await send(`Adding ${f.name}…`, { file: { name: f.name, data: await fileData(f) } });
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files.length) return void addFiles(e.dataTransfer.files);
    const t = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
    if (isLink(t)) void send(`Reading ${hostOf(t)}…`, { link: t.trim() });
  };
  const onPaste = (e: ClipboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea")) return;
    if (e.clipboardData.files.length) return (e.preventDefault(), void addFiles(e.clipboardData.files));
    const t = e.clipboardData.getData("text/plain").trim();
    if (!t) return;
    e.preventDefault();
    if (isLink(t)) void send(`Reading ${hostOf(t)}…`, { link: t });
    else void send("Keeping it…", { text: t });
  };

  if (history) return <MemoryHistory identity={identity} base={base} name={name} onBack={() => (setHistory(false), void load())} />;
  const sections = v?.sections ?? [];
  return (
    <div className="kn" onPaste={onPaste}>
      {confirmUI}
      <h2 className="kn-title">Knowledge</h2>
      <div
        className={`kn-drop${over ? " is-over" : ""}${busy ? " is-busy" : ""}`}
        tabIndex={0}
        role="group"
        aria-label={`Give ${name} something to read: drop files, paste a link, or pick a folder`}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <button type="button" className="kn-drop-icon" aria-label="Choose files" title="Choose files" onClick={() => fileIn.current?.click()}>
          <UploadIcon aria-hidden="true" />
        </button>
        <div className="kn-drop-words" aria-live="polite">
          {busy ? (
            <span>{busy}</span>
          ) : (
            <>
              <span>Drop files, paste a link, or</span>
              <button type="button" ref={pickBtn} className="kn-drop-pick" onClick={() => setPicking(true)}>
                pick a folder
              </button>
            </>
          )}
        </div>
        <input ref={fileIn} type="file" multiple hidden aria-label="Files to add" onChange={(e) => (e.target.files && void addFiles(e.target.files), (e.target.value = ""))} />
      </div>
      {err && (
        <p className="kn-err" role="alert">
          {err}
        </p>
      )}
      {picking && (
        <WorkspaceCard
          identity={identity}
          tool="claude"
          plain
          prefer="below"
          trigger={pickBtn.current}
          onClose={() => setPicking(false)}
          onPick={(p) => {
            setPicking(false);
            if (p) void send(`Adding ${p.folder.path.split("/").pop()}…`, { folder: p.folder.path });
          }}
        />
      )}

      <div className="kn-head">
        <h3>What {name} reads</h3>
        {v && <span>{v.sources.length ? plural(v.sources.length, "source") : ""}</span>}
      </div>
      {!v ? (
        <SkeletonLines lines={3} />
      ) : v.sources.length ? (
        <ul className="kn-list">
          {v.sources.map((s) => {
            const I = KIND_ICON[s.kind];
            return (
              <li key={s.id} className="kn-src" data-error={s.error ? "" : undefined}>
                <span className="kn-src-icon" aria-hidden="true">
                  <I />
                </span>
                <span className="kn-src-text">
                  <b title={s.url ?? s.path}>{s.title}</b>
                  <small>{sourceMeta(s)}</small>
                </span>
                <span className="kn-src-when" title={`Read ${new Date(s.readAt).toLocaleString()}`}>
                  {whenShort(s.readAt)}
                </span>
                <MenuButton
                  className="kn-src-more"
                  label={`${s.title}: more`}
                  items={(): MenuItem[] => [
                    (s.kind === "link" || s.kind === "folder") && { label: s.kind === "link" ? "Read it again now" : "Count its files again", icon: "refresh", onSelect: () => void send(`Reading ${s.title}…`, {}, `/knowledge/${s.id}/refresh`) },
                    s.kind === "link" && !!s.url && { label: "Open the page", icon: "external", onSelect: () => void window.open(s.url, "_blank", "noopener") },
                    {
                      label: "Remove",
                      icon: "trash",
                      danger: true,
                      onSelect: () =>
                        ask({
                          title: `Stop ${name} reading ${s.title}?`,
                          body: s.kind === "folder" ? "The folder itself stays where it is." : `Its copy in ${name}'s Knowledge folder goes too.`,
                          action: "Remove",
                          onConfirm: () => void send("Removing…", {}, `/knowledge/${s.id}`, "DELETE"),
                        }),
                    },
                  ]}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="kn-empty">Nothing yet. A brand guide, your site, a folder of notes: {name} looks things up there and says which it used.</p>
      )}

      <div className="kn-head">
        <h3>What {name} remembers</h3>
        {v && (
          <button type="button" className="kn-link" onClick={() => setHistory(true)}>
            History · {plural(v.changes, "change")}
          </button>
        )}
      </div>
      <div className="kn-cards">
        {sections.map((s) => (
          <button key={s.name} type="button" className="kn-card" onClick={onMemory} title={`Open ${name}'s memory`}>
            <b>{s.name}</b>
            <small>{s.people?.length ? peopleLine(s.people, s.count) : s.count ? plural(s.count, "thing") : "Nothing yet"}</small>
          </button>
        ))}
      </div>

      {!!v?.learned.length && (
        <>
          <div className="kn-head">
            <h3>Learned this week</h3>
          </div>
          <ul className="kn-list">
            {v.learned.map((c) => (
              <li key={c.id} className="kn-src kn-learn" data-undone={c.undone ? "" : undefined}>
                <span className="kn-src-text">
                  <b title={c.added.join("\n")}>{c.added.join("; ")}</b>
                  <small>{[whenShort(c.at), c.sections.join(", ") || null, c.undone ? "Undone" : null].filter(Boolean).join(" · ")}</small>
                </span>
                {!c.undone && (
                  <button type="button" className="kn-undo-btn" disabled={!!busy} onClick={() => void send("Undoing…", { change: c.id }, "/memory/undo")}>
                    Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "the page";
  }
};
const peopleLine = (people: string[], count: number) => {
  const named = people.slice(0, 2);
  const rest = Math.max(count, people.length) - named.length;
  return `${named.join(", ")}${rest > 0 ? `, ${rest} more` : ""}`;
};

const BY: Record<MemoryChange["by"], string> = { mate: "", you: "You", undo: "Undo", restore: "Put back" };

/** Its memory's history: each change, who made it and how much; one opened as its lines, with a way to put that version back. */
function MemoryHistory({ identity, base, name, onBack }: { identity: Identity; base: string; name: string; onBack: () => void }) {
  const [list, setList] = useState<MemoryChange[] | null>(null);
  const [open, setOpen] = useState<{ change: MemoryChange; diff: Line[] } | null>(null);
  const [err, setErr] = useState("");
  const [ask, confirmUI] = useConfirm();
  const load = useCallback(() => api<{ changes: MemoryChange[] }>(identity, `${base}/memory/history`).then((r) => setList(r.changes), (e: Error) => setErr(e.message)), [identity, base]);
  useEffect(() => void load(), [load]);
  const show = (c: MemoryChange) => void api<{ change: MemoryChange; diff: Line[] }>(identity, `${base}/memory/history/${c.id}`).then(setOpen, (e: Error) => setErr(e.message));
  const restore = (c: MemoryChange) =>
    ask({
      title: `Put ${name}'s memory back to this?`,
      body: `Its memory becomes what it was after this change, ${new Date(c.at).toLocaleString()}. What it holds now stays in History.`,
      action: "Put back",
      danger: false,
      onConfirm: () =>
        void api(identity, `${base}/memory/restore`, { method: "POST", body: JSON.stringify({ change: c.id }) }).then(
          () => (setOpen(null), void load()),
          (e: Error) => setErr(e.message),
        ),
    });
  const who = (c: MemoryChange) => BY[c.by] || name;
  return (
    <div className="kn">
      {confirmUI}
      <button type="button" className="kn-back" onClick={open ? () => setOpen(null) : onBack}>
        <ChevronLeftIcon aria-hidden="true" />
        {open ? "History" : "Knowledge"}
      </button>
      <h2 className="kn-title">{open ? `${who(open.change)} · ${new Date(open.change.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "Memory history"}</h2>
      {err && (
        <p className="kn-err" role="alert">
          {err}
        </p>
      )}
      {open ? (
        <>
          <div className="kn-diff" aria-label="What changed">
            {open.diff.filter((l) => l.text.trim()).map((l, i) => (
              <div key={i} className={`kn-diff-line is-${l.kind}`}>
                <span aria-hidden="true">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</span>
                <code>{l.text}</code>
              </div>
            ))}
          </div>
          <button type="button" className="kn-restore" onClick={() => restore(open.change)}>
            Put back this version
          </button>
        </>
      ) : !list ? (
        <SkeletonLines lines={4} />
      ) : list.length ? (
        <ul className="kn-list">
          {list.map((c) => (
            <li key={c.id}>
              <button type="button" className="kn-src kn-change" onClick={() => show(c)}>
                <span className="kn-src-text">
                  <b>{c.added[0] ?? (c.removed ? `Took away ${plural(c.removed, "line")}` : "Tidied")}</b>
                  <small>
                    {who(c)} · {whenShort(c.at)}
                    {c.undone ? " · Undone" : ""}
                  </small>
                </span>
                <span className="kn-count">
                  {c.addedCount > 0 && <ins>+{c.addedCount}</ins>}
                  {c.removed > 0 && <del>−{c.removed}</del>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="kn-empty">No changes yet. Every change {name} or you make to its memory is kept here, to look at or put back.</p>
      )}
    </div>
  );
}
