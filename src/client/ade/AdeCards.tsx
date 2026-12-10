import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowRightIcon,
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CodeIcon,
  DownloadIcon,
  ExpandIcon,
  FileIcon,
  FlagIcon,
  GlobeIcon,
  LayersIcon,
  ListChecksIcon,
  MessageSquareIcon,
  MonitorIcon,
  PencilIcon,
  PinIcon,
  RotateCcwIcon,
  SearchIcon,
  SendIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  SquareTerminalIcon,
  TableIcon,
  Undo2Icon,
  UploadIcon,
  WandSparklesIcon,
  XIcon,
} from "lucide-react";
import {
  batchEdits,
  chartOf,
  commandOf,
  devServerOf,
  fieldOf,
  fixText,
  isDataCommand,
  isLong,
  isTestCommand,
  logSummary,
  marksOf,
  pickedIn,
  planInText,
  planOf,
  previewIn,
  rerunPolicy,
  searchLog,
  storyEdits,
  storyWords,
  tableIn,
  testCardOf,
  toCsv,
  type AdeCall,
  type DataTable,
  type LogCard,
  type PlanCard as Plan,
  type StoryBatch,
  type TestCard,
} from "../../ade.js";
import { askReply, type Ask } from "../../ask-parse.js";
import type { SessionState } from "../../session/projection.js";
import { MAIN_LANE, type Attachment, type SessionEvent } from "../../types.js";
import { agentLook } from "../handoff-ui.js";
import { agentNameFor } from "../agent-name.js";
import { showCanvas, useCanvas } from "../canvas-open.js";
import { showDiff } from "../focusDiff.js";
import { openSideBySide, useInSidePanel } from "../browser/side-panel.js";
import { pageFor } from "../previewBus.js";
import { prefillComposer } from "../prefill.js";
import { uploadFile } from "../api.js";
import type { Step } from "../Response.js";
import type { Send } from "../useSession.js";
import { pinned, setPinned } from "./ade-pins.js";
import { madeIn } from "./made.js";
import "./ade.css";

/**
 * The ADE session's cards in a turn (Friday Work HQ/product/designs/ade-session; Arun, 2026-12-06: "I want the coding sessions to feel
 * so agentic and basically an ADE, agents can build and display or whatever in the chats like this needs to be beautifully designed and
 * close any gaps"). Each is drawn from what the agent already did (ade.ts), never asked of it: the plan (frame 1), story diffs (frame 1),
 * the test card (frame 5), the log card (frame 9), the live preview (frame 2), the data card (frame 3), the crew (frame 6). Open puts a
 * card in the side panel, only when pressed (Arun: "only when clicked … you choose what is best and not annoying").
 */

type Result = { body: { full?: { file: string; bytes: number; lines: number }; pictures?: string[] } };
export interface AdeTurnProps {
  part: "plan" | "cards";
  sid: string;
  invite: string;
  lane: string;
  steps: readonly Step[];
  /** What the agent said in this turn, in order (its words between steps and its answer). */
  says: readonly string[];
  active: boolean;
  latest: boolean;
  /** The turn's span in the log: its first event and its end. */
  from: number;
  to: number;
  ended: boolean;
  state: SessionState;
  events: readonly SessionEvent[];
  results: ReadonlyMap<string, Result>;
  send: Send;
  notify: (m: string) => void;
  onOpen?: ((what: "files" | "tree" | "preview", picked?: boolean) => void) | undefined;
  viewer: boolean;
  /** Who is looking, for "needs you". */
  meId: string;
}

const base = (p: string) => p.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? p;
const took = (ms: number | undefined) => (ms === undefined ? "" : ms < 1000 ? "" : ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m ${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s`);
const n = (x: number) => x.toLocaleString("en-US");
const laneArg = (lane: string) => (lane !== MAIN_LANE ? { lane } : {});
const openFile = (path: string, line?: number, lane?: string) => void dispatchEvent(new CustomEvent("friday:open-file", { detail: { path, ...(line ? { line } : {}), ...(lane && lane !== MAIN_LANE ? { lane } : {}) }, cancelable: true }));

/** A step as the cards read it. */
export function callOf(s: Step, results: ReadonlyMap<string, Result>): AdeCall | null {
  if (!s.call) return null;
  const full = results.get(s.id)?.body.full;
  return { id: s.id, name: s.call.name, args: s.call.args, output: s.call.output, at: s.call.startedAt, ...(s.call.ms !== undefined ? { ms: s.call.ms } : {}), ...(s.state === "failed" ? { failed: true } : {}), ...(s.state === "running" ? { running: true } : {}), ...(full ? { full } : {}) };
}

export function AdeTurn(p: AdeTurnProps) {
  const calls = useMemo(() => p.steps.map((s) => callOf(s, p.results)).filter((c): c is AdeCall => !!c), [p.steps, p.results]);
  if (p.part === "plan") {
    const plan = planOf(calls, p.active) ?? (calls.length ? null : planInText(p.says.join("\n\n")));
    return plan ? <PlanCard plan={plan} live={p.active} {...p} /> : null;
  }
  return <TurnCards {...p} calls={calls} />;
}

function TurnCards(p: AdeTurnProps & { calls: AdeCall[] }) {
  const { calls } = p;
  // The edits as story cards only when the person asked to see them (Arun, 2026-12-06: "these stuff only need to appear when asked
  // ... this is just noise"): the edits stay in the turn's own lines and in Changes.
  const wantsDiff = useMemo(() => DIFF_ASK.test(askOf(p.events as SessionEvent[], p.to)), [p.to, p.events.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const batches = useMemo(() => (wantsDiff ? batchEdits(storyEdits(calls)) : []), [calls, wantsDiff]);
  const ask = useMemo(() => askOf(p.events as SessionEvent[], p.to), [p.to, p.events.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const wantsTests = TEST_ASK.test(ask);
  const wantsLog = LOG_ASK.test(ask);
  const wantsData = DATA_ASK.test(ask);
  // Each test command's last run in the turn (an earlier one of the same command is what "failed the same way" reads).
  const tests = useMemo(() => {
    const out: { call: AdeCall; card: TestCard }[] = [];
    const seen = new Map<string, string>();
    for (const c of calls) {
      const cmd = commandOf(c);
      if (!cmd || c.running || !isTestCommand(cmd) || !c.output) continue;
      const card = testCardOf(cmd, c.output, c.ms, seen.get(cmd));
      seen.set(cmd, c.output);
      if (!card) continue;
      const at = out.findIndex((x) => commandOf(x.call) === cmd);
      if (at >= 0) out.splice(at, 1);
      out.push({ call: c, card });
    }
    // Only a run that failed, and only the turn's last one: a card per green run was noise (Arun, 2026-12-06, four "Tests 13 passed"
    // cards stacked under a reply: "get rid of this too ... too much noise"). Passing runs show in the Check tab.
    const last = out.at(-1);
    return last && last.card.failed > 0 ? [last] : [];
  }, [calls]);
  const logs = useMemo(() => calls.filter((c) => !c.running && c.output && commandOf(c) && isLong(c.output, c.full)), [calls]);
  const server = useMemo(() => {
    for (const c of [...calls].reverse()) {
      const cmd = commandOf(c);
      const d = cmd && c.output ? devServerOf(cmd, c.output) : null;
      if (d) return d.url;
    }
    const said = p.says.map(previewIn).findLast(Boolean);
    return said ?? null;
  }, [calls, p.says]);
  const data = useMemo(() => calls.flatMap((c) => {
    const cmd = commandOf(c);
    const t = cmd && !c.running && c.output && isDataCommand(cmd) ? tableIn(c.output) : null;
    return t ? [{ call: c, table: t, command: cmd }] : [];
  }), [calls]);
  // No crew cards in the chat (Arun, 2026-12-06, on the two agents' cards under a turn: "get rid of this"): the agents show in the side panel.
  // The shelf's way in, on the newest finished turn: everything made in the session so far (frame 7).
  // Counted once as the turn shows and again when it ends, not on every event of a live one: the shelf reads the whole log (made.ts).
  // Only when the person asked for it in this turn's message (Arun, 2026-12-06: "these should only appear if asked").
  const asked = useMemo(() => p.latest && askedForMade(p.events as SessionEvent[], p.to), [p.latest, p.to, p.events.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const made = useMemo(() => (asked ? madeIn(p.events).length : 0), [asked, p.active ? -1 : p.to]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!batches.length && !(wantsTests && tests.length) && !(wantsLog && logs.length) && !server && !(wantsData && data.length) && made < 1) return null;
  return (
    <div className="ade-stack">
      {batches.length > 0 && <StoryCards {...p} batches={batches} />}
      {wantsTests && tests.map((t) => <TestCardView key={t.call.id} {...p} call={t.call} card={t.card} />)}
      {wantsLog && logs.map((c) => <LogCardView key={c.id} {...p} call={c} />)}
      {wantsData && data.map((d) => <DataCardView key={d.call.id} {...p} call={d.call} table={d.table} command={d.command} />)}
      {server && <PreviewCard {...p} url={server} />}
      {made >= 1 && <MadeChip sid={p.sid} count={made} />}
    </div>
  );
}

function Btn({ icon, children, kind, ...b }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: ReactNode; kind?: "pri" | "line" | "amb" }) {
  return (
    // Its words go at narrow widths (ade.css), so they are its name and tip too.
    <button type="button" className={`ab${kind ? ` ${kind}` : ""}${b.className ? ` ${b.className}` : ""}`} {...(typeof children === "string" ? { "aria-label": children, title: children } : {})} {...b}>
      {icon}
      {children && <span className="lbl">{children}</span>}
    </button>
  );
}
function IB({ label, children, ...b }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" className="ib" aria-label={label} title={label} {...b}>
      {children}
    </button>
  );
}
function Mark({ t }: { t: "ok" | "bad" | "gate" | "none" | "run" | "cancel" }) {
  return <span className={`mk ${t}`} aria-hidden="true">{t === "ok" ? <CheckIcon /> : t === "bad" ? <XIcon /> : null}</span>;
}

/** Whether this card is the one open in the side panel now: its Open then says so. */
function useOpenHere(sid: string, id: string): boolean {
  const e = useCanvas(sid);
  return e?.kind === "ade" && e.id === id;
}

// ── Plan (frame 1) ─────────────────────────────────────────────────────────────────────────────

function PlanCard({ plan, live, sid, lane, send, notify, viewer }: { plan: Plan; live: boolean } & AdeTurnProps) {
  const [open, setOpen] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const cur = plan.steps.findIndex((s) => s.status === "running");
  const save = async () => {
    const lines = (editing ?? "").split("\n").map((l) => l.replace(/^\s*(?:\d+[.)]|[-*])\s*/, "").trim()).filter(Boolean);
    if (!lines.length) return setEditing(null);
    const r = await send({ type: "instruct", text: `I changed your plan. Work to this one from here, in order:\n${lines.map((l, i) => `${i + 1}. ${l}`).join("\n")}`, ...laneArg(lane) });
    if (!r.ok) return notify(r.error ?? "Couldn't send the plan.");
    setEditing(null);
  };
  return (
    <section className="ade cd" aria-label="Plan" data-ade="plan" data-sid={sid}>
      <div className="plan-h">
        <span className="cd-ic"><ListChecksIcon className="ai" /></span>
        <span className="cd-t">Plan</span>
        <span className="plan-n">{plan.done} of {plan.total}</span>
        <span className="cd-a">
          {!viewer && editing === null && <Btn icon={<PencilIcon />} onClick={() => (setOpen(true), setEditing(plan.steps.map((s, i) => `${i + 1}. ${s.title}`).join("\n")))}>Edit</Btn>}
          <IB label={open ? "Fold the plan" : "Show the plan"} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <ChevronDownIcon style={{ transform: open ? "none" : "rotate(-90deg)" }} />
          </IB>
        </span>
      </div>
      <div className="plan-bar" aria-hidden="true">
        {plan.steps.filter((s) => s.status !== "cancelled").map((s, i) => <i key={i} className={s.status === "done" ? "d" : s.status === "running" ? "r" : ""} />)}
      </div>
      {open && editing !== null && (
        <div className="plan-edit">
          <textarea aria-label="The plan, one step a line" value={editing} onChange={(e) => setEditing(e.target.value)} onKeyDown={(e) => (e.key === "Enter" && (e.metaKey || e.ctrlKey) ? void save() : e.key === "Escape" ? setEditing(null) : undefined)} autoFocus />
          <div className="r">
            <Btn onClick={() => setEditing(null)}>Cancel</Btn>
            <Btn kind="pri" icon={<SendIcon />} onClick={() => void save()}>Send the new plan</Btn>
          </div>
        </div>
      )}
      {open && editing === null && (
        <ol className="pl">
          {plan.steps.map((s, i) => (
            <li key={`${i}-${s.title}`}>
              <div className={`pl-s ${s.status === "done" ? "done" : s.status === "running" ? "run" : s.status === "cancelled" ? "cancel" : "todo"}`} aria-current={i === cur ? "step" : undefined}>
                <Mark t={s.status === "done" ? "ok" : s.status === "running" ? "run" : s.status === "gate" ? "gate" : s.status === "cancelled" ? "cancel" : "none"} />
                <span className={`w${s.status === "running" && live ? " shim" : ""}`} title={s.title}>{s.title}</span>
                {s.status === "gate" ? <span className="gate-w">Asks you first</span> : <span className="t">{took(s.ms)}</span>}
              </div>
              {s.subs && (
                <ul className="pl-sub">
                  {s.subs.map((x, k) => (
                    <li key={k} className={x.running ? "on" : ""}>
                      <span>{x.title}</span>
                      {x.fact && <span className="x">{x.fact}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ── Story diffs (frame 1) ──────────────────────────────────────────────────────────────────────

type Notes = Record<string, { title: string; why: string; hunks: string[] }>;
/** Notes asked for once per turn, shared by every card in it (edit-notes.ts behind /edit-notes). */
const asked = new Map<string, Promise<Notes>>();
function useNotes(p: AdeTurnProps, batches: StoryBatch[], plainKeys: string[]): Notes {
  const [notes, setNotes] = useState<Notes>({});
  const key = `${p.sid}:${p.lane}:${p.to}`;
  useEffect(() => {
    // Only a finished turn, only for edits it didn't explain, never on a recording: a live turn's edits are still coming.
    if (!p.ended || p.active || !plainKeys.length) return;
    let live = true;
    let got = asked.get(key);
    if (!got) {
      got = fetch(`/api/sessions/${encodeURIComponent(p.sid)}/edit-notes?invite=${encodeURIComponent(p.invite)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lane: p.lane, from: p.from, to: p.to, keys: plainKeys }) })
        .then((r) => (r.ok ? r.json() : { notes: {} }))
        .then((j: { notes?: Notes }) => j.notes ?? {})
        .catch(() => ({}));
      asked.set(key, got);
    }
    void got.then((x) => live && setNotes(x));
    return () => void (live = false);
  }, [key, p.ended, p.active, plainKeys.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  void batches;
  return notes;
}

function StoryCards(p: AdeTurnProps & { batches: StoryBatch[] }) {
  const { batches } = p;
  const [at, setAt] = useState<number | null>(null);
  const i = Math.min(at ?? batches.length - 1, batches.length - 1);
  const words = useMemo(() => batches.map((b) => storyWords(b, p.says)), [batches, p.says]);
  const plainKeys = useMemo(() => batches.filter((_, k) => words[k]!.from === "plain").map((b) => b.key).slice(0, 6), [batches, words]);
  const notes = useNotes(p, batches, plainKeys);
  const b = batches[i]!;
  const w = words[i]!;
  const nt = notes[b.key];
  const title = nt?.title || w.title;
  const why = nt?.why || w.why;
  const hunks = b.edits.flatMap((e) => e.hunks.map((h) => ({ e, h })));
  const shown = hunks.slice(0, 3);
  const rest = hunks.length - shown.length;
  const waiting = !nt && w.from === "plain" && p.ended && !p.active && plainKeys.includes(b.key);
  const [undone, setUndone] = useState<Set<string>>(new Set());
  const revert = async () => {
    const e = b.edits.at(-1)!;
    const call = e.id.split(":")[0]!;
    const r = await fetch(`/api/sessions/${encodeURIComponent(p.sid)}/ade?invite=${encodeURIComponent(p.invite)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "revert", lane: p.lane, call }) }).then((x) => x.json()).catch(() => ({ ok: false, error: "Couldn't reach Friday." })) as { ok?: boolean; error?: string; output?: string };
    if (r.ok) {
      setUndone((s) => new Set(s).add(e.id));
      p.notify(`Put ${base(e.path)} back as it was before this edit.`);
    } else p.notify(r.error ?? r.output ?? "Couldn't undo that edit.");
  };
  const last = b.edits.at(-1)!;
  return (
    <section className="ade cd" aria-label={`Edit: ${title}`} data-ade="story">
      <div className="cd-h">
        <span className="cd-ic"><PencilIcon className="ai" /></span>
        <span className="cd-t" title={title}>{title}</span>
        <span className="cd-f drop-narrow">
          {b.files.length} file{b.files.length === 1 ? "" : "s"}<i>·</i>+{b.added} −{b.removed}
        </span>
        <span className="cd-a">
          {p.onOpen && <Btn icon={<CodeIcon />} onClick={() => (p.onOpen!("files", true), setTimeout(() => showDiff(b.files[0]!), 250))}>Open</Btn>}
          {!p.viewer && !p.active && <IB label={undone.has(last.id) ? "Undone" : "Undo this edit"} disabled={undone.has(last.id)} onClick={() => void revert()}><Undo2Icon /></IB>}
          {!p.viewer && <IB label="Comment on this edit" onClick={() => prefillComposer(`About the change to \`${b.files[0]}\` (${title}): `)}><MessageSquareIcon /></IB>}
        </span>
      </div>
      {(why || waiting) && <div className={`sd-why${waiting && !why ? " mu" : ""}`}>{why || "Writing a note on this edit…"}</div>}
      {shown.map(({ e, h }, k) => {
        const first = k === 0 || shown[k - 1]!.e !== e;
        const note = nt?.hunks[hunks.indexOf(shown[k]!)];
        return (
          <div key={`${e.id}-${k}`}>
            {first && (
              <button type="button" className="sd-file" onClick={() => openFile(e.path, h.lines.find((l) => l.n)?.n, p.lane)} title={`Open ${e.path}`}>
                <FileIcon size={12} />
                <span>{e.path}</span>
                <span className="add">+{e.added}</span>
                <span className="del">−{e.removed}</span>
              </button>
            )}
            <div className={`hunk${note ? "" : " no-note"}`}>
              <div className="hk-code">
                {h.lines.map((l, j) => (
                  <div key={j} className={`hl ${l.t === "+" ? "a" : l.t === "-" ? "d" : ""}`}>
                    <span className="n">{l.n ?? ""}</span>
                    <span className="s">{l.t === "+" ? "+" : l.t === "-" ? "−" : ""}</span>
                    <span className="c">{l.s || " "}</span>
                  </div>
                ))}
                {h.more ? <div className="hl more"><span className="n" /><span className="s" /><span className="c">{h.more} more line{h.more === 1 ? "" : "s"}</span></div> : null}
              </div>
              {note && <div className="hk-note"><span>{note}</span></div>}
            </div>
          </div>
        );
      })}
      <div className="cd-foot">
        <span className="x">{rest > 0 ? `${rest} more change${rest === 1 ? "" : "s"} here` : b.files.length > 1 ? b.files.slice(1).map(base).join(" · ") : ""}</span>
        <span className="sp" />
        {batches.length > 1 && (
          <>
            <span>Edit {i + 1} of {batches.length} in this turn</span>
            <IB label="Previous edit" disabled={i === 0} onClick={() => setAt(i - 1)}><ChevronLeftIcon /></IB>
            <IB label="Next edit" disabled={i === batches.length - 1} onClick={() => setAt(i + 1)}><ChevronRightIcon /></IB>
          </>
        )}
      </div>
    </section>
  );
}

// ── Tests (frame 5) ────────────────────────────────────────────────────────────────────────────

function TestCardView(p: AdeTurnProps & { call: AdeCall; card: TestCard }) {
  const { card } = p;
  const [open, setOpen] = useState(0);
  const [libOpen, setLibOpen] = useState<number | null>(null);
  const total = Math.max(1, card.passed + card.failed + card.skipped);
  const fix = () => void p.send({ type: "instruct", text: fixText(card), ...laneArg(p.lane) }).then((r) => !r.ok && p.notify(r.error ?? "Couldn't send that."));
  const again = () => {
    const names = card.fails.map((f) => f.name.split(" › ").at(-1)!).slice(0, 6);
    void p.send({ type: "instruct", text: `Run only the failing tests again: \`${card.command}\`${names.length ? ` (${names.map((x) => `"${x}"`).join(", ")})` : ""}. Say whether they pass now.`, ...laneArg(p.lane) }).then((r) => !r.ok && p.notify(r.error ?? "Couldn't send that."));
  };
  return (
    <section className="ade cd" aria-label="Tests" data-ade="tests">
      <div className="cd-h">
        <span className="cd-ic"><FlagIcon className="ai" /></span>
        <span className="cd-t">Tests</span>
        <span className="cd-f">
          {n(card.passed)} passed{card.failed ? <><i>·</i><span className="rd">{n(card.failed)} failed</span></> : null}
          {card.skipped ? <><i>·</i>{n(card.skipped)} skipped</> : null}
          {card.ms ? <><i>·</i>{took(card.ms)}</> : null}
        </span>
        <span className="cd-a">
          {card.failed > 0 && !p.viewer && <Btn icon={<RotateCcwIcon />} onClick={again}>Run failed again</Btn>}
          <IB label="Show the whole output" onClick={() => showCanvas(p.sid, { kind: "ade", id: `log:${p.call.id}`, label: "Test log", view: { type: "log", call: p.call.id, lane: p.lane, title: card.command } })}><SquareTerminalIcon /></IB>
        </span>
      </div>
      <div className="tr-bar" aria-hidden="true">
        <i style={{ flex: card.passed / total }} />
        {card.failed > 0 && <i className="bad" style={{ flex: Math.max(card.failed / total, 0.02) }} />}
        {card.skipped > 0 && <i className="skip" style={{ flex: card.skipped / total }} />}
      </div>
      {card.fails.map((f, k) => {
        const on = open === k;
        const top = f.frames[0];
        return (
          <div className="tfl" key={`${k}-${f.name}`}>
            <button type="button" className="tf-h" aria-expanded={on} onClick={() => setOpen(on ? -1 : k)}>
              <Mark t="bad" />
              <span className="n" title={f.name}>{f.name}</span>
              {(f.file || top) && <span className="f">{base(f.file ?? top!.file)}{f.line ? `:${f.line}` : ""}</span>}
              {on ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
            </button>
            {on && (
              <div className="tf-b">
                {f.expected !== undefined && (
                  <div className="eg">
                    <div className="eg-r"><span className="eg-k">Expected</span><code>{f.expected}</code></div>
                    <div className="eg-r bad"><span className="eg-k">Got</span><code>{f.got ?? "—"}</code></div>
                  </div>
                )}
                {f.frames.length > 0 ? (
                  <ul className="stack" aria-label="Where it failed">
                    {f.frames.map((fr, j) => (
                      <li key={j} className={`fr${j === 0 ? " top" : ""}`}>
                        <span className="fn">{fr.fn}</span>
                        <button type="button" className="at" onClick={() => openFile(fr.file, fr.line, p.lane)} title={`Open ${fr.file} at line ${fr.line}`}>{fr.file}:{fr.line}</button>
                      </li>
                    ))}
                    {f.lib > 0 && (
                      <li className="fr lib">
                        <button type="button" className="ab" style={{ height: 20, padding: 0 }} onClick={() => setLibOpen(libOpen === k ? null : k)}>
                          {libOpen === k ? <ChevronDownIcon /> : <ChevronRightIcon />} {f.lib} frame{f.lib === 1 ? "" : "s"} in {f.libWhere.join(" and ") || "libraries"}
                        </button>
                      </li>
                    )}
                  </ul>
                ) : f.excerpt ? <pre className="tf-x">{f.excerpt}</pre> : null}
                {libOpen === k && f.excerpt && <pre className="tf-x">{f.excerpt}</pre>}
                <div className="tf-acts">
                  {!p.viewer && <Btn kind="pri" icon={<WandSparklesIcon />} onClick={fix}>Fix it</Btn>}
                  {top && <Btn kind="line" icon={<CodeIcon />} onClick={() => openFile(top.file, top.line, p.lane)}>Open {base(top.file)}:{top.line}</Btn>}
                  {card.repeat === "same" && <span>Failed the same way twice: not flaky</span>}
                  {card.repeat === "different" && <span>Failed differently last time: may be flaky</span>}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

// ── Long output (frame 9) ──────────────────────────────────────────────────────────────────────

/** A long output's whole text: the file the runner kept, else the head and tail in the log. */
export function useWhole(sid: string, invite: string, call: AdeCall | { id: string; output?: string; full?: unknown }, want = true): string {
  const [whole, setWhole] = useState<string>(call.output ?? "");
  useEffect(() => {
    if (!want || !call.full) return;
    let live = true;
    void fetch(`/api/sessions/${encodeURIComponent(sid)}/output?call=${encodeURIComponent(call.id)}&invite=${encodeURIComponent(invite)}`)
      .then((r) => (r.ok ? r.text() : null))
      .then((t) => live && t && setWhole(t))
      .catch(() => {});
    return () => void (live = false);
  }, [sid, invite, call.id, !!call.full, want]); // eslint-disable-line react-hooks/exhaustive-deps
  return whole;
}

const titleOfCommand = (cmd: string) => {
  if (/playwright|cypress|e2e/i.test(cmd)) return "End-to-end suite";
  if (isTestCommand(cmd)) return "Test run";
  if (/\b(build|compile|tsc)\b/.test(cmd)) return "Build";
  if (/\b(install|ci)\b/.test(cmd)) return "Install";
  return cmd.length > 40 ? `${cmd.slice(0, 39)}…` : cmd;
};

function LogCardView(p: AdeTurnProps & { call: AdeCall }) {
  const { call } = p;
  const whole = useWhole(p.sid, p.invite, call);
  const card: LogCard = useMemo(() => logSummary(whole, whole === call.output ? call.full : undefined), [whole, call.output, call.full]);
  const lines = useMemo(() => whole.replace(/\r\n?/g, "\n").split("\n"), [whole]);
  const [q, setQ] = useState("");
  const [hit, setHit] = useState(0);
  const found = useMemo(() => searchLog(lines, q), [lines, q]);
  const marks = useMemo(() => marksOf(lines, q), [lines, q]);
  const errMarks = useMemo(() => (q ? marksOf(lines, "") : []), [lines, q]);
  const title = titleOfCommand(commandOf(call));
  const id = `log:${call.id}`;
  const opened = useOpenHere(p.sid, id);
  const open = (jump?: "error") => showCanvas(p.sid, { kind: "ade", id, label: title.length > 18 ? "Log" : title, view: { type: "log", call: call.id, lane: p.lane, title, ...(jump ? { jump } : {}) } });
  const at = found.hits.length ? found.hits[Math.min(hit, found.hits.length - 1)]! : -1;
  const rows = at >= 0 ? lines.slice(Math.max(0, at - 3), at + 4).map((s, k) => ({ n: Math.max(0, at - 3) + k + 1, s })) : null;
  const level = (s: string) => (/✗|✖|\b\w*Error\b|\bFAIL\b|\berror\b/i.test(s) ? "bad" : /warn|deprecat/i.test(s) ? "warn" : "");
  const mark = (s: string) => {
    if (!q) return s;
    const i = s.toLowerCase().indexOf(q.toLowerCase());
    return i < 0 ? s : <>{s.slice(0, i)}<mark>{s.slice(i, i + q.length)}</mark>{s.slice(i + q.length)}</>;
  };
  const failed = call.failed;
  return (
    <section className={`ade cd${opened ? " open" : ""}`} aria-label={`Output: ${title}`} data-ade="log">
      <div className="cd-h">
        <span className="cd-ic"><SquareTerminalIcon className="ai" /></span>
        <span className="cd-t" title={commandOf(call)}>{title}</span>
        <span className="cd-f">
          {n(card.lines)} lines{call.ms ? <><i>·</i>{took(call.ms)}</> : null}{failed ? <><i>·</i><span className="rd">failed</span></> : null}
        </span>
        <span className="cd-a">
          {!p.viewer && <Btn icon={<MessageSquareIcon />} onClick={() => prefillComposer(`About the output of \`${commandOf(call).slice(0, 120)}\`${card.errors[0] ? ` (${card.errors[0].text.slice(0, 100)})` : ""}: `)}>Ask about it</Btn>}
          <IB label={opened ? "Open in the side panel (open)" : "Open the full log"} onClick={() => open()}><ExpandIcon /></IB>
        </span>
      </div>
      {(card.errors.length > 0 || card.warnings.length > 0) && (
        <div className="lg-sum">
          {[...card.errors.slice(0, 3), ...card.warnings.slice(0, 3)].map((c) => (
            <button key={`${c.level}-${c.first}`} type="button" className={`cl${c.level === "error" ? " bad" : ""}`} onClick={() => (setQ(c.text.slice(0, 40)), setHit(0))} title={`Line ${n(c.first)}`}>
              <Mark t={c.level === "error" ? "bad" : "none"} />
              <span className="x">{c.text}</span>
              <span className={`k${c.level === "error" ? " bad" : ""}`}>×{n(c.count)}</span>
            </button>
          ))}
        </div>
      )}
      <label className="srch">
        <SearchIcon />
        <input value={q} onChange={(e) => (setQ(e.target.value), setHit(0))} placeholder="Search the whole output" aria-label="Search the output" onKeyDown={(e) => e.key === "Enter" && found.hits.length && setHit((h) => (h + 1) % found.hits.length)} />
        {q && <span className="c">{n(found.hits.length)} match{found.hits.length === 1 ? "" : "es"}{found.nearErrors ? ` · ${found.nearErrors} near errors` : ""}</span>}
        {q && found.hits.length > 1 && (
          <>
            <IB label="Previous match" onClick={() => setHit((h) => (h - 1 + found.hits.length) % found.hits.length)}><ChevronLeftIcon /></IB>
            <IB label="Next match" onClick={() => setHit((h) => (h + 1) % found.hits.length)}><ChevronRightIcon /></IB>
          </>
        )}
      </label>
      {(marks.length > 0 || errMarks.length > 0) && (
        <div className="mmap" aria-hidden="true">
          {errMarks.map((m, k) => <i key={`e${k}`} className="bad" style={{ left: `${m.at * 100}%` }} />)}
          {marks.map((m, k) => <i key={k} className={m.error ? "bad" : q ? "m" : ""} style={{ left: `${m.at * 100}%` }} />)}
        </div>
      )}
      <div className="lgv" role="log" aria-label="Lines of the output">
        {rows
          ? rows.map((r) => <div key={r.n} className={`lgl ${level(r.s)}${r.n === at + 1 ? " hit" : ""}`}><span className="n">{n(r.n)}</span><span className="c">{mark(r.s)}</span></div>)
          : card.excerpt.map((r, k) => ("fold" in r ? <div key={`f${k}`} className="lgl gap"><span className="n" /><span className="c">{n(r.fold)} lines like the ones above</span></div> : <div key={r.n} className={`lgl ${r.level === "error" ? "bad" : r.level === "warn" ? "warn" : ""}`}><span className="n">{n(r.n)}</span><span className="c">{r.s}</span></div>))}
      </div>
      <div className="cd-foot">
        <span className="x">{call.full ? `All ${n(card.lines)} lines kept on disk · ${(call.full.bytes / 1048576).toFixed(1)} MB` : `${n(card.lines)} lines`}</span>
        <span className="sp" />
        {card.firstError && <Btn icon={<FlagIcon />} onClick={() => open("error")}>Jump to first error</Btn>}
      </div>
    </section>
  );
}

// ── Live preview (frame 2) ─────────────────────────────────────────────────────────────────────

/** Each turn of this lane that had this server up, oldest first, and a picture of it when one of its steps took one. */
function versionsOf(events: readonly SessionEvent[], lane: string, origin: string, results: ReadonlyMap<string, Result>): { seq: number; picture?: string }[] {
  const out: { seq: number; picture?: string }[] = [];
  let turn: { seq: number; picture?: string; up: boolean } | null = null;
  for (const e of events) {
    if ((e.lane ?? MAIN_LANE) !== lane) continue;
    if (e.body.type === "instruction" && turn?.up) out.push({ seq: turn.seq, ...(turn.picture ? { picture: turn.picture } : {}) }), (turn = null);
    if (e.body.type === "instruction") turn = { seq: e.seq, up: false };
    if (e.body.type === "agent.message" && turn) {
      if (e.body.text.includes(origin)) turn.up = true;
      for (const c of e.body.toolCalls) {
        if (c.arguments.includes(origin) || /preview_screenshot|show_preview/.test(c.name)) turn.up = true;
        const pic = results.get(c.id)?.body.pictures?.[0];
        if (pic && /screenshot|preview/i.test(c.name)) turn.picture = pic;
      }
    }
    if (e.body.type === "tool.result" && turn && e.body.output.includes(origin)) turn.up = true;
  }
  if (turn?.up) out.push({ seq: turn.seq, ...(turn.picture ? { picture: turn.picture } : {}) });
  return out.slice(-6);
}

/** The live preview, drawn only where a page answers (previewBus pageFor): never a white frame over an API's JSON or a dead port. */
function PreviewCard(p: AdeTurnProps & { url: string }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setUrl(undefined);
    void pageFor(p.url).then((u) => live && setUrl(u));
    return () => void (live = false);
  }, [p.url]);
  if (!url) return null;
  return <PreviewCardAt {...p} url={url} />;
}

function PreviewCardAt(p: AdeTurnProps & { url: string }) {
  const origin = useMemo(() => {
    try {
      return new URL(p.url).origin;
    } catch {
      return p.url;
    }
  }, [p.url]);
  // Versions with a picture to show, and now: a version with nothing to show was an empty box with a globe in it.
  const versions = useMemo(() => versionsOf(p.events, p.lane, origin, p.results).filter((x, i, all) => !!x.picture || i === all.length - 1), [p.events, p.lane, origin, p.results]);
  const [v, setV] = useState<number | null>(null);
  const cur = v ?? Math.max(0, versions.length - 1);
  const live = cur === versions.length - 1 || !versions.length;
  const [phone, setPhone] = useState(false);
  const [n0, setN0] = useState(0);
  // Open side by side (the browser side panel, 2026-12-06): one live page, not two. While the panel shows it the card says so.
  const inPanel = useInSidePanel(p.sid, p.url);
  const pic = versions[cur]?.picture;
  const desktop = typeof window !== "undefined" && !!window.fridayDesktop;
  const short = p.url.replace(/^https?:\/\//, "");
  return (
    <section className="ade cd" aria-label="Live preview" data-ade="preview">
      <div className="cd-h">
        <span className="cd-ic"><GlobeIcon className="ai" /></span>
        <span className="cd-t" title={p.url}>{short}</span>
        <span className="cd-f drop-narrow">{inPanel ? "In the side panel" : live ? "Live" : `v${cur + 1} as it was`}</span>
        <span className="cd-a">
          <IB label="Desktop" aria-pressed={!phone} onClick={() => setPhone(false)}><MonitorIcon /></IB>
          <IB label="Phone" aria-pressed={phone} onClick={() => setPhone(true)}><SmartphoneIcon /></IB>
          <IB label="Reload" onClick={() => setN0((x) => x + 1)}><RotateCcwIcon /></IB>
        </span>
      </div>
      {/* In the side panel: the card folds to its head, which says so, rather than a second, empty frame. */}
      {!(inPanel && live) && <div className={`pv-frame${phone ? " phone" : ""}`}>
        {live || !pic ? (
          desktop ? (
            // Its own cookie jar, never Friday's (desktop/main.ts holds every webview to it), as the Preview panel's.
            <webview key={n0} src={p.url} partition="persist:preview" style={{ width: phone ? 375 : "100%", height: "100%" }} />
          ) : (
            <iframe key={n0} src={p.url} title={`Preview of ${short}`} sandbox="allow-scripts allow-forms allow-same-origin" />
          )
        ) : (
          <img src={`/api/sessions/${encodeURIComponent(p.sid)}/work/file?abs=${encodeURIComponent(pic)}&invite=${encodeURIComponent(p.invite)}`} alt={`Version ${cur + 1}`} />
        )}
      </div>}
      {versions.length > 1 && !(inPanel && live) && (
        <div className="vers" role="list" aria-label="Versions">
          {versions.map((x, k) => (
            <button key={x.seq} type="button" role="listitem" className="vt" aria-current={k === cur} onClick={() => setV(k)}>
              <span className="th">{x.picture ? <img alt="" src={`/api/sessions/${encodeURIComponent(p.sid)}/work/file?abs=${encodeURIComponent(x.picture)}&invite=${encodeURIComponent(p.invite)}`} /> : <GlobeIcon size={14} />}</span>
              v{k + 1}{k === versions.length - 1 ? " · now" : ""}
            </button>
          ))}
        </div>
      )}
      {!(inPanel && live) && <div className="pv-tools">
        {versions.length > 1 && (
          <span className="ver">
            <IB label="Older version" disabled={cur === 0} onClick={() => setV(cur - 1)}><ChevronLeftIcon /></IB>
            <b>v{cur + 1} of {versions.length}</b>
            <IB label="Newer version" disabled={cur === versions.length - 1} onClick={() => setV(cur + 1)}><ChevronRightIcon /></IB>
          </span>
        )}
        <span className="sbx"><ShieldCheckIcon /> Sandboxed</span>
        <span className="sp" />
        {p.onOpen && <Btn kind="line" icon={<ArrowRightIcon />} onClick={() => (openSideBySide(p.sid, p.url, live ? undefined : cur + 1), p.onOpen!("preview", true))}>Open side by side</Btn>}
      </div>}
    </section>
  );
}

// ── Data (frame 3) ─────────────────────────────────────────────────────────────────────────────

export function LineChart({ t }: { t: DataTable }) {
  const c = chartOf(t);
  if (!c) return <div className="adep-empty">Nothing here to chart: it has no column of numbers.</div>;
  const W = 640;
  const H = 160;
  const all = c.series.flatMap((s) => s.values);
  const max = Math.max(1, ...all);
  const min = Math.min(0, ...all);
  const x = (i: number) => (c.labels.length === 1 ? W / 2 : (i / (c.labels.length - 1)) * W);
  const y = (v: number) => H - ((v - min) / (max - min || 1)) * H;
  const bars = c.labels.length <= 8 && c.series.length === 1;
  return (
    <>
      <div className="chart">
        <svg viewBox={`-30 -8 ${W + 40} ${H + 30}`} role="img" aria-label={`${c.series.map((s) => s.name).join(", ")} by ${t.columns[0]}`}>
          {[0, 0.5, 1].map((f) => <line key={f} className="gl" x1={0} x2={W} y1={H * f} y2={H * f} />)}
          <text className="ax" x={-6} y={4} textAnchor="end">{n(Math.round(max))}</text>
          <text className="ax" x={-6} y={H + 4} textAnchor="end">{n(Math.round(min))}</text>
          {bars
            ? c.series[0]!.values.map((v, i) => {
                const w = (W / c.labels.length) * 0.6;
                const cx = (W / c.labels.length) * (i + 0.5);
                return <rect key={i} className="bar" x={cx - w / 2} y={y(v)} width={w} height={Math.max(1, H - y(v))} rx={3} />;
              })
            : c.series.map((s, k) => <path key={s.name} className={`ln${k ? " s2" : ""}`} d={s.values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")} />)}
          {c.labels.map((l, i) => (c.labels.length <= 12 || i % Math.ceil(c.labels.length / 12) === 0 ? <text key={i} className="ax" x={bars ? (W / c.labels.length) * (i + 0.5) : x(i)} y={H + 18} textAnchor="middle">{l.length > 10 ? `${l.slice(0, 9)}…` : l}</text> : null))}
        </svg>
      </div>
      <div className="legend">{c.series.map((s, k) => <span key={s.name}><i className={k ? "s2" : ""} />{s.name}</span>)}</div>
    </>
  );
}

export function DataTableView({ t }: { t: DataTable }) {
  const [sort, setSort] = useState<{ k: number; down: boolean } | null>(null);
  const rows = useMemo(() => {
    if (!sort) return t.rows;
    const num = t.numeric[sort.k];
    const v = (r: string[]) => (num ? Number((r[sort.k] ?? "").replace(/[$,%]/g, "")) : (r[sort.k] ?? "").toLowerCase());
    return [...t.rows].sort((a, b) => (v(a) < v(b) ? -1 : v(a) > v(b) ? 1 : 0) * (sort.down ? -1 : 1));
  }, [t, sort]);
  return (
    <div className="tbl-w">
      <table className="tbl">
        <thead>
          <tr>{t.columns.map((c, k) => <th key={k} className={t.numeric[k] ? "num" : ""} aria-sort={sort?.k === k ? (sort.down ? "descending" : "ascending") : "none"} onClick={() => setSort((s) => (s?.k === k ? { k, down: !s.down } : { k, down: !!t.numeric[k] }))}>{c}{sort?.k === k ? (sort.down ? " ↓" : " ↑") : ""}</th>)}</tr>
        </thead>
        <tbody>{rows.slice(0, 200).map((r, i) => <tr key={i}>{r.map((c, k) => <td key={k} className={t.numeric[k] ? "num" : ""}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const dbOf = (cmd: string) => /\b(?:sqlite3|duckdb)\s+(?:-\S+\s+)*([^\s"']+)/.exec(cmd)?.[1] ?? /psql\b.*?(?:-d\s+|dbname=)(\S+)/.exec(cmd)?.[1] ?? (/psql/.test(cmd) ? "Postgres" : /mysql/.test(cmd) ? "MySQL" : "query");

function DataCardView(p: AdeTurnProps & { call: AdeCall; table: DataTable; command: string }) {
  const [tab, setTab] = useState<"chart" | "table" | "query">(chartOf(p.table) ? "chart" : "table");
  const id = `data:${p.call.id}`;
  const [pins, setPins] = useState(() => pinned(p.sid));
  const isPinned = pins.some((x) => x.call === p.call.id);
  const title = `${p.table.columns.slice(0, 3).join(", ")}${p.table.columns.length > 3 ? "…" : ""}`;
  const readOnly = rerunPolicy(p.command, 0) === "auto";
  const csv = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([toCsv(p.table)], { type: "text/csv" }));
    a.download = `${dbOf(p.command).replace(/[^\w.-]+/g, "_")}-${p.call.id.slice(-6)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const pin = () => {
    const next = isPinned ? pins.filter((x) => x.call !== p.call.id) : [...pins, { call: p.call.id, lane: p.lane, title, command: p.command, ms: p.call.ms ?? 0, output: p.call.output ?? "", at: Date.now() }];
    setPinned(p.sid, next);
    setPins(next);
    if (!isPinned) p.notify("Pinned to this session's shelf.");
  };
  return (
    <section className="ade cd" aria-label={`Data: ${title}`} data-ade="data">
      <div className="cd-h">
        <span className="cd-ic"><TableIcon className="ai" /></span>
        <span className="cd-t" title={p.command}>{title}</span>
        <span className="cd-f drop-narrow">
          {dbOf(p.command)}{readOnly ? <><i>·</i>read-only</> : null}<i>·</i>{n(p.table.rows.length)} row{p.table.rows.length === 1 ? "" : "s"}{p.call.ms ? <><i>·</i>ran in {(p.call.ms / 1000).toFixed(1)}s</> : null}
        </span>
        <span className="cd-a">
          <IB label={isPinned ? "Pinned: unpin" : "Pin to the shelf"} aria-pressed={isPinned} onClick={pin}><PinIcon style={isPinned ? { fill: "currentColor" } : undefined} /></IB>
          <IB label="Download as CSV" onClick={csv}><DownloadIcon /></IB>
          <IB label="Open in the side panel" onClick={() => showCanvas(p.sid, { kind: "ade", id, label: "Data", view: { type: "data", call: p.call.id, lane: p.lane, title } })}><ExpandIcon /></IB>
        </span>
      </div>
      <div className="qtabs" role="tablist">
        {(["chart", "table", "query"] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{k === "chart" ? "Chart" : k === "table" ? "Table" : "Query"}</button>)}
      </div>
      {tab === "chart" ? <LineChart t={p.table} /> : tab === "table" ? <DataTableView t={p.table} /> : <pre className="qsrc">{p.command}</pre>}
    </section>
  );
}

/** Whether the person's message that began this turn asks to see what was made: "what did you make", "show me everything you built". */
/** Whether that message asks to see the edits themselves: "show me the diff", "walk me through the changes", "what did you change". */
export const DIFF_ASK = /\b(show|walk|explain|see|review|go through)\b[^.?!\n]{0,40}\b(diffs?|changes|edits|what (you )?changed)\b|\bwhat (did|have) you (change|changed|edit|edited)\b/i;
/** Asks for a turn's test results, a long output read for you, or a query's rows drawn (Arun, 2026-12-06: "this type of stuff
 * shouldnt just appear in the chat!!!! only when asked"). */
export const TEST_ASK = /\b(test results?|which tests|show (me )?(the )?tests?|tests? (output|report|run))\b/i;
export const LOG_ASK = /\b(show|read|explain|summari[sz]e|look at|go through|what does)\b[^.?!\n]{0,40}\b(output|logs?)\b/i;
export const DATA_ASK = /\b(chart|graph|plot|table|visuali[sz]e)\b/i;
export const MADE_ASK = /\b(what|everything|all)\b[^.?!\n]{0,40}\b(you|was|we|it|they)('ve| have| has)?\s+(made|make|built|build|created|create|produced)\b|\bmade in this session\b|\bthe shelf\b|\bshow (me )?(the )?(things|stuff|artifacts|files) (you )?(made|built)\b/i;
function askedForMade(events: readonly SessionEvent[], to: number): boolean {
  return MADE_ASK.test(askOf(events, to));
}
/** The person's message this turn answers: the last message to the agents at or before the turn's end. */
function askOf(events: readonly SessionEvent[], to: number): string {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.seq > to) continue;
    if (e.body.type === "instruction" && !e.body.approval && !e.body.keepGoing && !e.body.handoff) return e.body.text;
  }
  return "";
}

// ── Questions as forms (frame 8) ───────────────────────────────────────────────────────────────

export function QuestionForm({ sid, invite, lane, state, asks, text, send, viewer }: { sid: string; invite: string; lane: string; state: SessionState; asks: Ask[]; text: string; send: Send; viewer: boolean }) {
  const [answers, setAnswers] = useState<(string | undefined)[]>(() => asks.map((a) => ((k) => (k >= 0 ? a.options[k]!.label : undefined))(pickedIn(text, a))));
  const [files, setFiles] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLElement>(null);
  const picks = useMemo(() => asks.map((a) => pickedIn(text, a)), [asks, text]);
  const set = (i: number, v: string | undefined) => setAnswers((x) => x.map((y, k) => (k === i ? v : y)));
  // A question taking several picks: the options ticked, in the order they're listed, and its own words beside them.
  const [ticked, setTicked] = useState<string[][]>(() => asks.map((a, i) => (a.multi && answers[i] ? [answers[i]!] : [])));
  const [words, setWords] = useState<string[]>(() => asks.map(() => ""));
  const tick = (i: number, label: string) => setTicked((x) => x.map((y, k) => (k !== i ? y : y.includes(label) ? y.filter((l) => l !== label) : asks[i]!.options.map((o) => o.label).filter((l) => l === label || y.includes(l)))));
  const multiSaid = (i: number) => [...ticked[i]!, ...(words[i]!.trim() ? [words[i]!.trim()] : [])].join(", ");
  const answered = asks.some((a, i) => (a.multi ? !!multiSaid(i) : !!answers[i]));
  const wantsFile = /\b(file|sheet|pdf|csv|spreadsheet|screenshot|attach|upload|document)\b/i.test(text);
  const go = async (decide = false) => {
    if (busy || viewer) return;
    const said = decide
      ? "Decide for me: pick what you'd recommend for each question, say what you picked and why in one line each, and carry on."
      : askReply(asks, asks.map((a, i) => {
          if (a.multi) return ((t) => (t ? { text: t } : undefined))(multiSaid(i));
          const v = answers[i];
          const o = a.options.find((x) => x.label === v);
          return o ? { key: o.key, label: o.label } : v ? { text: v } : undefined;
        }));
    if (!said && !files.length) return;
    setBusy(true);
    const r = await send({ type: "instruct", text: said || "Here's the file you asked for.", ...laneArg(lane), ...(files.length ? { attachments: files } : {}) });
    if (!r.ok) setBusy(false);
  };
  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    for (const f of [...list].slice(0, 4)) {
      const url = URL.createObjectURL(f);
      try {
        const att = await uploadFile(sid, invite, "", { url, mediaType: f.type, filename: f.name });
        setFiles((x) => [...x, att]);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  };
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    const key = (e: KeyboardEvent) => e.key === "Enter" && !e.shiftKey && !(e.target instanceof HTMLTextAreaElement) && el.contains(document.activeElement) && (e.preventDefault(), void go());
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  const who = agentNameFor(state, lane);
  return (
    <section ref={card} className="ade cd need" aria-label={`${who} is asking`} data-ade="ask" data-needs={lane}>
      <div className="qa-h">
        <span className="ag-face need">{agentLook(state, lane, 16).mark}</span>
        <b>{asks.length > 1 ? "A few things before I go on" : asks[0]!.question}</b>
        <span className="pill need"><span className="dot" />Needs you</span>
      </div>
      {asks.map((a, i) => {
        const kind = a.multi ? "cards" : fieldOf(a);
        return (
          <fieldset className="q" key={i}>
            {(asks.length > 1 || kind !== "cards" || a.multi) && (
              <legend className="q-l" style={{ float: "left", width: "100%" }}>
                <span className="n">{asks.length > 1 ? a.n ?? i + 1 : ""}</span>
                <span>{asks.length > 1 ? a.question : ""}</span>
                {a.multi && <span className="h">Pick any</span>}
              </legend>
            )}
            <div className="q-b" style={{ clear: "both" }}>
              {kind === "cards" && a.multi && (
                <div className="opts many" role="group" aria-label={a.question}>
                  {a.options.map((o, k) => (
                    <button key={o.key} type="button" role="checkbox" className="opt" aria-checked={ticked[i]!.includes(o.label)} onClick={() => tick(i, o.label)}>
                      <b><span className="check" />{o.label}</b>
                      {o.detail && <span className="d">{o.detail}</span>}
                      {picks[i] === k && <span className="rec">I'd pick</span>}
                    </button>
                  ))}
                </div>
              )}
              {kind === "cards" && !a.multi && (
                <div className="opts" role="radiogroup" aria-label={a.question}>
                  {a.options.map((o, k) => (
                    <button key={o.key} type="button" role="radio" className="opt" aria-checked={answers[i] === o.label} onClick={() => set(i, answers[i] === o.label ? undefined : o.label)}>
                      <b><span className="radio" />{o.label}</b>
                      {o.detail && <span className="d">{o.detail}</span>}
                      {picks[i] === k && <span className="rec">I'd pick</span>}
                    </button>
                  ))}
                </div>
              )}
              {kind === "segmented" && (
                <div className="seg" role="radiogroup" aria-label={a.question}>
                  {a.options.map((o, k) => <button key={o.key} type="button" role="radio" aria-checked={answers[i] === o.label} title={picks[i] === k ? "I'd pick this" : undefined} onClick={() => set(i, o.label)}>{o.label}{picks[i] === k ? " ·" : ""}</button>)}
                </div>
              )}
              {kind === "text" && <input className="q-text" aria-label={a.question} placeholder="Your answer" value={answers[i] ?? ""} onChange={(e) => set(i, e.target.value || undefined)} />}
              {a.multi && <input className="q-text" style={{ marginTop: 6 }} aria-label={`Anything else: ${a.question}`} placeholder="Anything else, in your words" value={words[i]} onChange={(e) => setWords((x) => x.map((y, k) => (k === i ? e.target.value : y)))} />}
              {!a.multi && kind !== "text" && kind !== "file" && <input className="q-text" style={{ marginTop: 6 }} aria-label={`Or say it in your words: ${a.question}`} placeholder="Or say it in your words" value={a.options.some((o) => o.label === answers[i]) ? "" : (answers[i] ?? "")} onChange={(e) => set(i, e.target.value || undefined)} />}
            </div>
          </fieldset>
        );
      })}
      {(wantsFile || files.length > 0) && (
        <div className="q">
          <div className="q-l"><span className="n" /><span>A file to go with it</span><span className="h">Optional</span></div>
          <div className="q-b">
            <div className={`drop${over ? " over" : ""}`} role="button" tabIndex={0} onClick={() => fileRef.current?.click()} onKeyDown={(e) => (e.key === " " || e.key === "Enter") && fileRef.current?.click()} onDragOver={(e) => (e.preventDefault(), setOver(true))} onDragLeave={() => setOver(false)} onDrop={(e) => (e.preventDefault(), setOver(false), void add(e.dataTransfer.files))}>
              <UploadIcon size={14} />
              {files.map((f) => <span key={f.id} className="fchip"><FileIcon />{f.name || "file"}</span>)}
              <span>{files.length ? "or another" : "Pick a file, or drop one here"}</span>
              <input ref={fileRef} type="file" hidden onChange={(e) => void add(e.target.files)} />
            </div>
          </div>
        </div>
      )}
      <div className="qa-f">
        <span className="kbd">↵</span> to send
        <span className="sp" />
        {!viewer && <Btn onClick={() => void go(true)} disabled={busy}>Decide for me</Btn>}
        {!viewer && <Btn kind="pri" icon={<SendIcon />} onClick={() => void go()} disabled={busy || (!answered && !files.length)}>{busy ? "Sending…" : asks.length > 1 ? "Send answers" : "Send answer"}</Btn>}
      </div>
    </section>
  );
}

// ── The shelf's way in (frame 7) ───────────────────────────────────────────────────────────────

export function MadeChip({ sid, count }: { sid: string; count: number }) {
  if (!count) return null;
  return (
    <div className="ade" data-ade="made">
      <button type="button" className="art-row" onClick={() => showCanvas(sid, { kind: "ade", id: "made", label: `Made ${count}`, view: { type: "made" } })}>
        <span className="th"><LayersIcon size={14} /></span>
        <span className="w"><b>Made in this session</b><span>{count} thing{count === 1 ? "" : "s"}: pages, diagrams, data, tests and logs, pinned and versioned</span></span>
      </button>
    </div>
  );
}

export const AdeIcons = { BrainIcon };
