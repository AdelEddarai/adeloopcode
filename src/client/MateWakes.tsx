import { useEffect, useRef, useState, type ReactNode } from "react";
import { PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cleanWake, describeWake, inboxOf, MAX_CHECKINS, PAGE_HOURS, paceWords, wakeMarkOf, type CheckIn, type LinearWakeEvent, type WakeOn } from "../teammate-checkins.js";
import type { ConnectionView } from "../runner/connections.js";
import { api } from "./api.js";
import { SlackMark } from "./BrandMarks.js";
import { hostApi } from "./local.js";
import { MCP_CATALOG } from "./mcp-catalog.js";
import type { Identity } from "./storage.js";
import { mateOn, refreshTeam } from "./Teammates.js";
import { Picker, Switch, useConfirm, type PickerOption } from "./ui.js";
import { WakeMark } from "./wake-mark.js";
import "./mate-wakes.css";

/**
 * What wakes a crew mate when something happens (Arun, 2026-11-30: "next is other stuff to truly enhance capabilities of these
 * crew mates as well like we did with artifacts"; "don't rework any new page layouts, should just be new side panels"): a page of
 * its settings panel beside Routines, which keeps the schedules. Each wake is a row with what it watches, what the mate does then
 * and how often it looks (or why its last look failed), when it last woke the mate, and a switch. "+ Add" writes one as a sentence,
 * "When [an email arrives] from [*@acme.com], Ivy should [triage it and draft a reply]", as the crew-powers mock has it. A wake is
 * a routine with a trigger (teammate-checkins.ts CheckIn.on), kept beside the schedules and run by the server's watcher
 * (mate-wakes.ts). A Slack mention already reaches the mate through the Slack agent, so it shows here as a row of its own, read only.
 */

type Kind = "email" | "event" | "issue" | "pr" | "ci" | "comment" | "review" | "linear" | "slack" | "page" | "folder" | "app";
const KIND_LABEL: Record<Kind, string> = {
  email: "an email arrives",
  event: "an event is about to start",
  issue: "an issue is opened",
  pr: "a pull request is opened",
  comment: "someone comments on GitHub",
  review: "a pull request is reviewed",
  ci: "a check fails",
  linear: "in Linear",
  slack: "a Slack message lands",
  page: "a page changes",
  folder: "a file lands",
  app: "an app has something new",
};
const LINEAR_EVENTS: PickerOption<LinearWakeEvent>[] = [
  { value: "assigned", label: "an issue is assigned to you" },
  { value: "comment", label: "your issue gets a comment" },
  { value: "new", label: "an issue is opened" },
];
type Draft = { kind: Kind; server: string; match: string; subject: string; repo: string; label: string; url: string; hours: number; path: string; tool: string; linear: LinearWakeEvent; team: string; channel: string; filter: string; text: string };
const GITHUB_KINDS: Kind[] = ["issue", "pr", "ci", "comment", "review"];

const kindOf = (on: WakeOn): Kind => (on.kind === "github" ? on.event : on.kind === "app" ? (on.preset ?? "app") : on.kind);
const newId = () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A connected server's tools that only read, by name: what a wake may call (mate-wakes.ts readsOnly, said the same way). */
const reads = (name: string) => /^(search|list|get|read|find|query|fetch|lookup|view)(_|-|[A-Z]|$)/i.test(name) && !/(send|delete|trash|create|update|write|post|reply|forward|move|remove|archive|label|modify|draft)/i.test(name);
/** Which connected servers can search email, or list a calendar's events: their directory entry, or a tool of that name. */
const canEmail = (c: ConnectionView) => c.catalog === "gmail" || /gmail|mail/i.test(c.name) || !!c.status?.names?.some((n) => /^search_(threads|messages|emails)$/i.test(n));
const canEvents = (c: ConnectionView) => c.catalog === "google-calendar" || /calendar/i.test(c.name) || !!c.status?.names?.some((n) => /^list_events$/i.test(n));
const entryOf = (server: string, list: ConnectionView[]) => {
  const c = list.find((x) => x.name === server);
  return MCP_CATALOG.find((e) => e.id === (c?.catalog ?? server));
};

/** "11:40" today, "Fri" this week, "Nov 2" before. */
const firedWords = (ts: number) => {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (now.getTime() - ts < 6 * 86_400_000) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
};

/** A wake's tile: the app's own logo where the directory knows it, else its mark. */
function Tile({ on, list }: { on: WakeOn; list: ConnectionView[] }) {
  const entry = on.kind === "app" ? entryOf(on.server, list) : undefined;
  const [broken, setBroken] = useState(false);
  return (
    <span className="wk-tile" data-kind={wakeMarkOf(on)} aria-hidden="true">
      {entry?.logo && !broken ? <img src={entry.logo} alt="" width={16} height={16} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} /> : <WakeMark mark={wakeMarkOf(on)} size={15} />}
    </span>
  );
}

export default function MateWakes({ identity, lane }: { identity: Identity; lane: string }) {
  const m = mateOn(lane);
  const [editing, setEditing] = useState<CheckIn | null>(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [conns, setConns] = useState<ConnectionView[]>([]);
  const [slack, setSlack] = useState(false);
  useEffect(() => {
    let live = true;
    void hostApi<{ servers: ConnectionView[] }>(identity, "/api/runner/connections")
      .then((r) => live && setConns(r.servers.filter((s) => s.enabled)))
      .catch(() => {});
    // The Slack agent hands "ask <name>" in Slack to the mate already (channels/slack-agent.ts): shown, not set here.
    void api<{ slack?: { connected?: boolean } }>(identity, "/api/channels", { headers: { "x-friday-local": "1" } })
      .then((r) => live && setSlack(!!r.slack?.connected))
      .catch(() => {});
    return () => void (live = false);
  }, [identity]);
  if (!m) return null;
  const all = m.checkins ?? [];
  const wakes = all.filter((c) => c.on);
  const save = (next: CheckIn[]) =>
    api(identity, `/api/teammates/${m.id}`, { method: "PATCH", body: JSON.stringify({ checkins: next }), headers: { "Content-Type": "application/json" } }).then(() => refreshTeam(identity));
  const flip = (c: CheckIn, on: boolean) => (setErr(""), void save(all.map((x) => (x.id === c.id ? { ...x, ...(on ? { off: undefined } : { off: true as const }) } : x))).catch((e: Error) => setErr(e.message)));
  const lookNow = (c: CheckIn) => {
    setErr("");
    void api(identity, `/api/teammates/${m.id}/routine`, { method: "POST", body: JSON.stringify({ id: c.id }), headers: { "Content-Type": "application/json" } })
      .then(() => setNote(`Looking now. ${m.name} wakes only if something new is there.`))
      .catch((e: Error) => setErr(e.message || "It didn't look. Try again."));
  };
  const full = all.length >= MAX_CHECKINS;
  return (
    <div className="rt wk">
      <div className="rt-head">
        <p>What wakes {m.name} when something happens. Schedules are under Routines.</p>
        {!editing && (
          <Button size="sm" variant="outline" disabled={full} title={full ? `${m.name} has ${MAX_CHECKINS} routines and wakes, as many as a crew mate keeps.` : undefined} onClick={() => (setNote(""), setEditing({ id: newId(), tz: zone(), text: "", every: "daily", at: "09:00", days: [] }))}>
            <PlusIcon className="size-3.5" aria-hidden="true" />
            Add
          </Button>
        )}
      </div>
      <h4 className="wk-group">When something happens</h4>
      {wakes.length === 0 && !slack ? (
        <p className="wk-empty">Nothing yet. Wake {m.name} on an email, a GitHub issue, a page changing or a file landing in its Inbox.</p>
      ) : (
        <ul className="wk-list">
          {wakes.map((c) => (
            <li key={c.id} className="wk-row" data-off={c.off ? "" : undefined}>
              <button type="button" className="wk-main" onClick={() => (setNote(""), setEditing(c))} aria-label={`Edit ${describeWake(c.on!)}`}>
                <Tile on={c.on!} list={conns} />
                <span className="wk-words">
                  {/* What wakes it, as the mock has it; the name a mate gave it is its tooltip. */}
                  <b title={c.name}>{describeWake(c.on!)}</b>
                  {c.error && !c.off ? (
                    <span className="wk-sub wk-err" title={c.error}>
                      {c.error}
                    </span>
                  ) : (
                    <span className="wk-sub" title={c.text}>
                      {c.on!.kind === "github" ? `${c.on!.repo} · ` : c.on!.kind === "folder" ? `${c.on!.path || inboxOf(m.name)} · ` : ""}
                      {c.text} · looks {paceWords(c.on!)}
                    </span>
                  )}
                </span>
              </button>
              <span className="wk-when" title={c.fired ? `Last woke ${m.name} ${new Date(c.fired).toLocaleString()}` : `Hasn't woken ${m.name} yet`}>
                {c.fired ? firedWords(c.fired) : "–"}
              </span>
              <Switch label={`${describeWake(c.on!)} on`} on={!c.off} onChange={(on) => flip(c, on)} />
            </li>
          ))}
          {slack && (
            <li className="wk-row wk-row-fixed">
              <span className="wk-main" title="Set in Settings › Slack">
                <span className="wk-tile" data-kind="slack" aria-hidden="true">
                  <SlackMark size={15} />
                </span>
                <span className="wk-words">
                  <b>Asked in Slack</b>
                  <span className="wk-sub">"ask {m.name}" in a message to Friday · answers in the thread</span>
                </span>
              </span>
              <span className="wk-when">Slack</span>
            </li>
          )}
        </ul>
      )}
      {editing && (
        <WakeEditor
          key={editing.id}
          name={m.name}
          start={editing}
          conns={conns}
          slack={slack}
          isNew={!all.some((x) => x.id === editing.id)}
          onCancel={() => setEditing(null)}
          onSave={(c) => save(all.some((x) => x.id === c.id) ? all.map((x) => (x.id === c.id ? c : x)) : [...all, c]).then(() => setEditing(null))}
          onDelete={(c) => save(all.filter((x) => x.id !== c.id)).then(() => setEditing(null))}
          onLook={(c) => (lookNow(c), setEditing(null))}
        />
      )}
      {note && (
        <p className="rt-note" role="status">
          {note}
        </p>
      )}
      {err && (
        <p className="msd-err" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

function draftOf(c: CheckIn, conns: ConnectionView[]): Draft {
  // A new one starts as an email when an email app is connected, as most wakes are; else as a file landing in its Inbox.
  const on: WakeOn = c.on ?? (conns.some(canEmail) ? { kind: "app", server: conns.find(canEmail)!.name, preset: "email" } : { kind: "folder" });
  const d: Draft = { kind: kindOf(on), server: "", match: "", subject: "", repo: "", label: "", url: "", hours: 6, path: "", tool: "", linear: "assigned", team: "", channel: "", filter: on.filter ?? "", text: c.text };
  if (on.kind === "github") Object.assign(d, { repo: on.repo, label: on.label ?? "" });
  if (on.kind === "linear") Object.assign(d, { linear: on.event, team: on.team ?? "" });
  if (on.kind === "slack") d.channel = on.channel;
  if (on.kind === "page") Object.assign(d, { url: on.url, hours: on.hours });
  if (on.kind === "folder") d.path = on.path ?? "";
  if (on.kind === "app") Object.assign(d, { server: on.server, match: on.match ?? "", subject: on.subject ?? "", tool: on.tool ?? "" });
  if (!d.server) d.server = conns.find(canEmail)?.name ?? "";
  return d;
}

/** The trigger a draft says, before it is checked (cleanWake). */
function onOf(d: Draft): Record<string, unknown> {
  const f = { filter: d.filter };
  if (GITHUB_KINDS.includes(d.kind)) return { kind: "github", repo: d.repo, event: d.kind, label: d.label, ...f };
  if (d.kind === "linear") return { kind: "linear", event: d.linear, team: d.team, ...f };
  if (d.kind === "slack") return { kind: "slack", channel: d.channel, ...f };
  if (d.kind === "page") return { kind: "page", url: d.url, hours: d.hours, ...f };
  if (d.kind === "folder") return { kind: "folder", path: d.path, ...f };
  if (d.kind === "email" || d.kind === "event") return { kind: "app", server: d.server, preset: d.kind, match: d.kind === "event" ? d.match || "15" : d.match, ...(d.kind === "email" ? { subject: d.subject } : {}), ...f };
  return { kind: "app", server: d.server, tool: d.tool, ...f };
}

/** A field that sits in the sentence: as wide as what is in it, within bounds, so the sentence reads as one. */
function Slot({ value, onChange, placeholder, label, wide, mono }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; wide?: boolean; mono?: boolean }) {
  const ch = Math.min(Math.max((value || placeholder).length, wide ? 16 : 6), wide ? 42 : 24);
  return <Input className={`wk-slot${mono ? " wk-mono" : ""}`} style={{ width: `calc(${ch}ch + 26px)` }} value={value} placeholder={placeholder} aria-label={label} maxLength={500} onChange={(e) => onChange(e.target.value)} />;
}

function WakeEditor({ name, start, conns, slack, isNew, onCancel, onSave, onDelete, onLook }: { name: string; start: CheckIn; conns: ConnectionView[]; slack: boolean; isNew: boolean; onCancel: () => void; onSave: (c: CheckIn) => Promise<void>; onDelete: (c: CheckIn) => Promise<void>; onLook: (c: CheckIn) => void }) {
  const [d, setD] = useState<Draft>(() => draftOf(start, conns));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ask, confirmUI] = useConfirm();
  const box = useRef<HTMLDivElement>(null);
  const put = (p: Partial<Draft>) => (setErr(""), setD((x) => ({ ...x, ...p })));
  // The servers come after the editor opened: the first that can search email, once there is one.
  useEffect(() => {
    if (!d.server && conns.length) put({ server: (d.kind === "event" ? conns.find(canEvents) : d.kind === "email" ? conns.find(canEmail) : conns[0])?.name ?? "" });
  }, [conns]); // eslint-disable-line react-hooks/exhaustive-deps
  // Esc closes it, as its corner says, wherever the focus is; a menu or dialog open over it takes its own Esc first.
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      onCancel();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onCancel]);
  // In braces: scrollIntoView returns a promise in newer Chrome, and an effect's return is taken as its cleanup.
  useEffect(() => {
    box.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const emailers = conns.filter(canEmail);
  const calendars = conns.filter(canEvents);
  const kinds: PickerOption<Kind>[] = (Object.keys(KIND_LABEL) as Kind[]).map((k) => {
    const none = (k === "email" && !emailers.length) || (k === "event" && !calendars.length) || (k === "app" && !conns.length) || (k === "slack" && !slack);
    const mark = k === "email" ? "app:email" : k === "event" ? "app:event" : k === "app" ? "app" : GITHUB_KINDS.includes(k) ? "github" : k;
    return { value: k, label: KIND_LABEL[k], mark: <WakeMark mark={mark} size={13} />, ...(none ? { disabled: true, hint: k === "email" ? "Connect Gmail first" : k === "event" ? "Connect a calendar first" : k === "slack" ? "Connect Slack first" : "Connect an app first" } : {}) };
  });
  const pickKind = (k: Kind) => put({ kind: k, server: (k === "email" ? emailers[0] : k === "event" ? calendars[0] : k === "app" ? conns[0] : undefined)?.name ?? d.server, ...(k !== d.kind ? { match: "", tool: "" } : {}) });
  const serverPick = (list: ConnectionView[]) =>
    list.length > 1 ? <Picker label="Which app" className="wk-pick" value={d.server} options={list.map((c) => ({ value: c.name, label: c.name }))} onChange={(v) => put({ server: v, tool: "" })} /> : null;
  const tools = (conns.find((c) => c.name === d.server)?.status?.names ?? []).filter(reads);
  const on = cleanWake(onOf(d));
  const go = () => {
    if (!on) return setErr(d.kind === "page" ? "Give the page's address." : GITHUB_KINDS.includes(d.kind) ? "Give the repository as owner/name." : d.kind === "slack" ? "Give the channel's name." : d.kind === "linear" ? "Give the team's key, like ENG, or leave it empty." : d.kind === "folder" ? "Give the folder in full, like ~/Downloads." : d.kind === "app" ? "Pick the app and the tool it looks with." : d.kind === "event" ? "Give the minutes as a number." : "Pick the app.");
    if (!d.text.trim()) return setErr(`Say what ${name} should do then.`);
    setBusy(true);
    // A changed trigger starts over: when it last woke and why a look failed were about the old one.
    const same = JSON.stringify(on) === JSON.stringify(start.on);
    void onSave({ ...start, text: d.text.trim(), on, ...(same ? {} : { fired: undefined, error: undefined }) })
      .catch((e: Error) => setErr(e.message || "That didn't save. Try again."))
      .finally(() => setBusy(false));
  };
  let fields: ReactNode = null;
  if (d.kind === "email")
    fields = (
      <>
        <span>from</span>
        <Slot value={d.match} onChange={(v) => put({ match: v })} placeholder="anyone" label="From" />
        <span>about</span>
        <Slot value={d.subject} onChange={(v) => put({ subject: v })} placeholder="anything" label="Subject" />
        {serverPick(emailers) && <span>in</span>}
        {serverPick(emailers)}
      </>
    );
  else if (d.kind === "event")
    fields = (
      <>
        <span>in</span>
        <Slot value={d.match} onChange={(v) => put({ match: v.replace(/\D/g, "").slice(0, 3) })} placeholder="15" label="Minutes before it starts" />
        <span>min</span>
        {serverPick(calendars)}
      </>
    );
  else if (d.kind === "linear")
    fields = (
      <>
        <Picker label="What in Linear" className="wk-pick" value={d.linear} options={LINEAR_EVENTS} onChange={(v) => put({ linear: v })} />
        <span>in</span>
        <Slot value={d.team} onChange={(v) => put({ team: v.toUpperCase() })} placeholder="any team" label="Linear team" mono />
      </>
    );
  else if (d.kind === "slack")
    fields = (
      <>
        <span>in</span>
        <Slot value={d.channel} onChange={(v) => put({ channel: v.replace(/^#/, "") })} placeholder="#updates" label="Channel" mono />
      </>
    );
  else if (GITHUB_KINDS.includes(d.kind))
    fields = (
      <>
        <span>in</span>
        <Slot value={d.repo} onChange={(v) => put({ repo: v })} placeholder="owner/repo" label="Repository" mono />
        {d.kind === "issue" && (
          <>
            <span>labelled</span>
            <Slot value={d.label} onChange={(v) => put({ label: v })} placeholder="any label" label="Label" />
          </>
        )}
      </>
    );
  else if (d.kind === "page")
    fields = (
      <>
        <Slot value={d.url} onChange={(v) => put({ url: v })} placeholder="example.com/pricing" label="Page address" wide mono />
        <span>looked at every</span>
        <div className="rt-seg wk-seg" role="radiogroup" aria-label="How often it looks">
          {PAGE_HOURS.map((h) => (
            <button key={h} type="button" role="radio" aria-checked={d.hours === h} className="rt-seg-opt" onClick={() => put({ hours: h })}>
              {h}h
            </button>
          ))}
        </div>
      </>
    );
  else if (d.kind === "folder")
    fields = (
      <>
        <span>in</span>
        <Slot value={d.path} onChange={(v) => put({ path: v })} placeholder={inboxOf(name)} label="Folder" wide mono />
      </>
    );
  else
    fields = (
      <>
        <span>in</span>
        <Picker label="Which app" className="wk-pick" value={d.server} options={conns.map((c) => ({ value: c.name, label: c.name }))} onChange={(v) => put({ server: v, tool: "" })} />
        <span>from</span>
        {tools.length ? <Picker label="Which tool" className="wk-pick" placeholder="Pick a tool" value={d.tool} options={tools.map((t) => ({ value: t, label: t }))} onChange={(v) => put({ tool: v })} /> : <Slot value={d.tool} onChange={(v) => put({ tool: v })} placeholder="search_items" label="Tool" mono />}
      </>
    );
  const app = d.server || "the app";
  const pace = on ? (d.kind === "email" || d.kind === "event" || d.kind === "app" ? `Checks ${app} every 2 min` : d.kind === "folder" ? "Looks every few seconds" : d.kind === "page" ? `Looks every ${d.hours}h, at its words, not its code` : d.kind === "linear" ? "Checks Linear every minute" : d.kind === "slack" ? "Checks Slack every minute" : "Checks GitHub every minute, free when nothing changed") : "";
  return (
    <div
      ref={box}
      className="wk-edit"
      role="group"
      aria-label={isNew ? "New wake" : "Edit wake"}
    >
      <div className="wk-edit-head">
        <b>{isNew ? "New wake" : "Edit wake"}</b>
        <kbd>esc</kbd>
      </div>
      <div className="wk-sentence">
        <span>When</span>
        <Picker label="When" className="wk-pick wk-kind" value={d.kind} options={kinds} onChange={pickKind} />
        {fields}
      </div>
      <div className="wk-sentence">
        <span>mentioning</span>
        <Slot value={d.filter} onChange={(v) => put({ filter: v })} placeholder="anything" label="Only when it mentions" />
      </div>
      <div className="wk-sentence">
        <span>{name} should</span>
        <Slot value={d.text} onChange={(v) => put({ text: v })} placeholder="say what changed" label={`What ${name} should do`} wide />
      </div>
      {err && (
        <p className="msd-err" role="alert">
          {err}
        </p>
      )}
      <div className="wk-edit-foot">
        <span className="wk-pace">{pace ? `${pace} · never skips your go‑aheads` : "Never skips your go‑aheads"}</span>
        <span className="rt-foot-acts">
          {!isNew && (
            <Button
              size="sm"
              variant="ghost"
              className="wk-del"
              disabled={busy}
              onClick={() =>
                ask({
                  title: "Delete this wake?",
                  body: `${name} stops watching for it. What it said before stays in its chat.`,
                  action: "Delete wake",
                  onConfirm: () => onDelete(start),
                })
              }
            >
              Delete
            </Button>
          )}
          {!isNew && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onLook(start)}>
              Look now
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" disabled={busy} onClick={go}>
            {busy ? "Saving…" : isNew ? "Add" : "Save"}
          </Button>
        </span>
      </div>
      {confirmUI}
    </div>
  );
}
