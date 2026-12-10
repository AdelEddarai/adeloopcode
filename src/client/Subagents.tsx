import { Suspense, lazy, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tickEvery } from "./presence.js";
import { ChevronDownIcon } from "lucide-react";
import { Icon } from "./icons.js";
import type { EngineTool } from "../types.js";
import { EngineMark } from "./BrandMarks.js";
import { TaskMark, type TaskMarkState } from "./TaskMark.js";
import { duration, type SubTask } from "./Tasks.js";
import "./subagents.css";
import { subModelWords } from "../sub-model.js";
export { subModelWords };
import { Shine } from "./shine.js";
import { revealSeq } from "./feed-window.js";

/**
 * The subagents a coding tool sent off during a run (Claude Code's Task/Agent, Codex's spawned agents, Cursor's tasks), as one
 * card in the reply where they were started, rather than a plain "Task …" step (Arun, 2026-10-24: "add designs for sub agents
 * to the coding tools"). Each is a branch off the agent: its mark (a turning ring while it works, a check once it is back, a red
 * stop when it failed), what it was sent to do, what kind of agent it is, how long it has taken and how many steps, what it is
 * doing this moment while it works, and once it is back what it found, in a line or two that opens to the whole of it.
 *
 * And every agent's subagents in one place (SubagentsTray), an item in the session's status bar (Arun, 2026-10-27: "add a better
 * design for tracking subagents"; "need a easy to view all of the agents subagents easily in one place too").
 */

/** A subagent as the card shows it: the tool's own record of it when there is one, else the call that started it. */
export interface SubagentRow {
  key: string;
  description: string;
  agentType?: string;
  state: TaskMarkState;
  /** When it started and, once back, when it came back. */
  start?: number;
  end?: number;
  summary?: string;
  /** While it works: what it is doing now ("Reading Sidebar.tsx"), from the tool's own steps. */
  doing?: string;
  /** How many steps it has taken. */
  steps?: number;
  /** When the tool last said anything of it. */
  heard?: number;
  /** Stopped because its coding tool's session ended under it. */
  ended?: boolean;
  /** The model it runs on, in words ("Haiku 5.5"): as its tool reported it, else as it was sent off. */
  model?: string;
}

/** A subagent at work this long without a word from its tool is said to have gone quiet: it may be stuck. */
export const QUIET_MS = 10 * 60_000;

/**
 * What a subagent's row says under its errand, once it isn't working: its report; or, failed, the error as the tool said it,
 * else what it was doing when it failed (2026-10-27 audit: a failed one said only "Stopped with an error"). While it works,
 * what it is doing, and that it has gone quiet when nothing has come from it for a long while (it counted 40 minutes and more
 * with no sign it might be stuck).
 */
export function subagentLine(r: Pick<SubagentRow, "state" | "summary" | "doing" | "heard" | "ended">, now: number): { text: string; tone?: "bad" | "warn" } | null {
  if (r.state === "working") {
    const quiet = r.heard ? now - r.heard : 0;
    return quiet >= QUIET_MS ? { text: `${r.doing ?? "Working"} · nothing from it for ${duration(quiet)}: it may be stuck`, tone: "warn" } : { text: r.doing ?? "Starting…" };
  }
  if (r.state === "blocked") return { text: r.summary ? `Failed: ${r.summary}` : r.doing ? `Failed while ${r.doing.charAt(0).toLowerCase()}${r.doing.slice(1)}` : "Failed, and its tool didn't say why", tone: "bad" };
  if (r.state === "open" && !r.summary) return { text: r.ended ? "Stopped when its coding tool's session ended" : "Stopped before it was done" };
  return null;
}

const MARK: Record<SubTask["status"], TaskMarkState> = { running: "working", done: "done", error: "blocked", stopped: "open" };
export const subagentState = (t: SubTask): TaskMarkState => MARK[t.status];

/** What a coding tool says of one it was running when its session ended ("Background agent "Build the landing page" didn't
 * finish before the previous session ended"): its errand again and the tool's own words, said instead in a few (Arun,
 * 2026-11-17: "fix this"). */
const endedNote = (t: SubTask) => t.status === "stopped" && /didn't finish before the previous session ended/i.test(t.summary ?? "");

/** A report without the note Claude Code puts before one it screened ("[harness: subagent output matched instruction-shaped
 * pattern(s): … neutralized …]"): the tool's bookkeeping, not what the subagent found (Arun, 2026-11-17: "fix"). */
const report = (s: string) => s.replace(/^\s*\[harness:[^\]]*\]\s*/i, "");

/** A subagent's record as a row of the card. */
export const subagentRowOf = (t: SubTask): SubagentRow => ({
  key: t.key,
  description: t.description,
  ...(t.agentType && t.agentType !== "general-purpose" ? { agentType: t.agentType } : {}),
  state: subagentState(t),
  start: t.start,
  ...(t.end ? { end: t.end } : {}),
  ...(t.summary && !endedNote(t) && report(t.summary) ? { summary: report(t.summary) } : {}),
  ...(t.doing ? { doing: t.doing } : {}),
  ...(endedNote(t) ? { ended: true } : {}),
  ...(t.steps ? { steps: t.steps } : {}),
  ...(subModelWords(t.model) ? { model: subModelWords(t.model) } : {}),
  heard: t.heard,
});

/** The names coding tools give the call that starts a subagent. */
export const SUBAGENT_CALL = /^(task|agent|spawn_agent|subagent)$/i;

/** A clock that moves while anything in the card is still out, and stops when everything is back. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    // The page's one 1-second ticker, shared with every other clock and still while the window is hidden (presence.tsx).
    return tickEvery(1000, setNow);
  }, [on]);
  return now;
}

/**
 * "2 working · 3 done · 1 stopped · 1 failed": where a set of subagents stands, said once. One stopped before it was done isn't
 * done, and is said apart (2026-10-27 audit: stopped ones were counted as back, and a stopped set read "All back"). "Done", not
 * "back" (Arun, 2026-11-17: "fix this", of "2 back · 2 stopped").
 */
export function tallyOf(rows: SubagentRow[]): { working: number; back: number; stopped: number; failed: number; text: string } {
  const working = rows.filter((r) => r.state === "working").length;
  const failed = rows.filter((r) => r.state === "blocked").length;
  const stopped = rows.filter((r) => r.state === "open").length;
  const back = rows.length - working - failed - stopped;
  const text = [working ? `${working} working` : "", back ? (working || failed || stopped ? `${back} done` : "All done") : "", stopped ? `${stopped} stopped` : "", failed ? `${failed} failed` : ""].filter(Boolean).join(" · ");
  return { working, back, stopped, failed, text };
}

/** The share that is back, working and failed, as one thin bar: how far along the set is, without a made-up percentage. */
function TallyBar({ rows }: { rows: SubagentRow[] }) {
  const t = tallyOf(rows);
  const pct = (n: number) => `${(n / rows.length) * 100}%`;
  return (
    <span className="subs-bar" aria-hidden="true">
      {t.back > 0 && <i className="back" style={{ width: pct(t.back) }} />}
      {t.stopped > 0 && <i className="stopped" style={{ width: pct(t.stopped), background: "var(--faint)" }} />}
      {t.failed > 0 && <i className="failed" style={{ width: pct(t.failed) }} />}
      {t.working > 0 && <i className="working" style={{ width: pct(t.working) }} />}
    </span>
  );
}

/** One subagent: its mark, its errand, its kind, its time and steps, and what it is doing or what it found. */
function SubRow({ r, now, open, onToggle, onJump }: { r: SubagentRow; now: number; open: boolean; onToggle: () => void; onJump?: () => void }) {
  // Under a second says no time at all, as a reply's "Worked for" does.
  const ms = r.start ? (r.end ?? now) - r.start : 0;
  const took = r.start && (r.state === "working" || ms >= 1000) ? duration(ms) : "";
  const long = !!r.summary && r.summary.length > 160;
  const meta = [took, r.steps ? `${r.steps} step${r.steps === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
  return (
    <li className="sub" data-state={r.state}>
      <span className="sub-mark">
        {/* Stopped: a stop sign in a ring, not the dashed circle of one still to do. */}
        {r.state === "open" ? (
          <svg className="sub-stopped" viewBox="0 0 14 14" aria-hidden="true">
            <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <rect x="4.75" y="4.75" width="4.5" height="4.5" rx="1" fill="currentColor" />
          </svg>
        ) : (
          <TaskMark state={r.state} />
        )}
      </span>
      <div className="sub-body">
        <div className="sub-line">
          {onJump ? (
            <button type="button" className="sub-name sub-jump" title="Go to where it was sent off" onClick={onJump}>
              {r.description}
            </button>
          ) : (
            <span className="sub-name">{r.description}</span>
          )}
          {r.agentType && <span className="sub-type">{r.agentType}</span>}
          {r.model && <span className="sub-type sub-model">{r.model}</span>}
          {meta && <span className="sub-time">{meta}</span>}
        </div>
        {r.state === "working" || (r.state === "blocked" && !r.summary) ? (
          ((l) => l && <Shine on={r.state === "working" && !l.tone} className={`sub-doing${l.tone ? ` ${l.tone}` : ""}`}>{l.text}</Shine>)(subagentLine(r, now))
        ) : r.summary ? (
          <>
            <p className={`sub-summary${open ? " open" : ""}`}>{r.summary.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</p>
            {long && (
              <button type="button" className="sub-more" aria-expanded={open} onClick={onToggle}>
                {open ? "Show less" : "Show all"}
                <ChevronDownIcon className={`size-3 transition-transform ${open ? "rotate-180" : ""}`} />
              </button>
            )}
          </>
        ) : r.state === "open" ? (
          <span className="sub-doing">{subagentLine(r, now)?.text}</span>
        ) : null}
      </div>
    </li>
  );
}

/**
 * The card folds to its one-line head once every subagent in it is back (Arun, 2026-11-20: "make sure the sub agents card
 * collapses down when it is all done"): open while any works, folded when none does, and the head opens or folds it by hand,
 * which then stays as it was put.
 */
export function Subagents({ rows, lead, dock = false }: { rows: SubagentRow[]; /** The agent that sent them off: the crew's lead. */ lead?: { name: string; tool?: EngineTool; model?: string }; /** Pinned over the box (SubagentsDock): folded to its line until opened, its step now on that line. */ dock?: boolean }) {
  const t = tallyOf(rows);
  const now = useNow(t.working > 0);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // The crew view first, the list a press away (Arun, 2026-11-28: "have this be the default view").
  const [tree, setTree] = useState(true);
  const [shown, setShown] = useState<boolean | null>(null);
  const listId = useId();
  if (!rows.length) return null;
  // Open while they work, pinned or not (each one's step in sight); folded once they are all back, or by a press.
  const expanded = shown ?? t.working > 0;
  // Pinned and folded by a press, the line says what one of them is doing now, so it is still worth a glance.
  const live = dock && !expanded ? rows.find((r) => r.state === "working" && r.doing)?.doing : undefined;
  return (
    <section className="subs" data-open={expanded} data-dock={dock || undefined} data-crew={(expanded && !!lead) || undefined} aria-label={`${rows.length} subagent${rows.length === 1 ? "" : "s"}: ${t.text}`}>
      <button type="button" className="subs-head" aria-expanded={expanded} aria-controls={listId} title={expanded ? "Fold" : "Show each subagent"} onClick={() => setShown(!expanded)}>
        <span className="subs-icon" aria-hidden="true">
          <Icon name="gitFork" size={14} />
        </span>
        {/* Title over its state in a crew's chat, one row like an artifact's card (crew-talk.css); one line elsewhere (display: contents). */}
        <span className="subs-tt">
          <span className="subs-title">{rows.length === 1 ? (rows[0]!.agentType === "workflow" ? "Workflow" : "Subagent") : `${rows.length} subagents`}</span>
          <span className="subs-line">
            {/* One at work with its step on the line: the step says it; "1 working" beside "3 working" said it twice. */}
            {!(live && rows.length === 1) && <span className="subs-state">{t.text}</span>}
            {live && <span className="subs-live" title={live}>{live}</span>}
            {rows.length > 1 && <TallyBar rows={rows} />}
          </span>
        </span>
        <ChevronDownIcon className="subs-chev size-3.5" aria-hidden="true" />
      </button>
      {expanded && lead && (
        <button type="button" className="subs-view in-card" aria-pressed={tree} aria-label={tree ? "Show as a list" : "Show as a crew"} title={tree ? "As a list" : `As a crew: ${lead.name} over what it sent off`} onClick={() => setTree(!tree)}>
          <Icon name={tree ? "list" : "diagram"} size={13} />
        </button>
      )}
      {expanded && lead && tree && (
        <div className="subs-crew">
          <Suspense fallback={null}>
            <ReplyCrew rows={rows} lead={lead} />
          </Suspense>
        </div>
      )}
      {expanded && !(lead && tree) && (
        <ol id={listId} className="subs-list">
          {rows.map((r) => (
            <SubRow key={r.key} r={r} now={now} open={!!open[r.key]} onToggle={() => setOpen((o) => ({ ...o, [r.key]: !o[r.key] }))} />
          ))}
        </ol>
      )}
    </section>
  );
}

/** Every agent's subagents as a crew, each agent over what it sent off (agent-viz/places.tsx, Agent Crew): loaded when picked. */
const SessionCrew = lazy(() => import("./components/agent-viz/places.js").then((m) => ({ default: m.SessionCrew })));
const ReplyCrew = lazy(() => import("./components/agent-viz/places.js").then((m) => ({ default: m.ReplyCrew })));

/** Scrolls the conversation to the reply that sent a subagent off, and lets it flash, as the Jump menu does. */
export function jumpTo(seq: number) {
  revealSeq(seq);
  let best: HTMLElement | null = null;
  let bestSeq = 0;
  for (const el of document.querySelectorAll<HTMLElement>("[data-seq]")) {
    const n = Number(el.dataset.seq);
    if (n <= seq && n > bestSeq) [best, bestSeq] = [el, n];
  }
  if (!best) return;
  best.scrollIntoView({ block: "center", behavior: "smooth" });
  best.classList.add("jump-flash");
  const el = best;
  setTimeout(() => el.classList.remove("jump-flash"), 1400);
}

/**
 * Every agent's subagents in one place: an item in the status bar ("2 subagents working"), there only while one works, that opens a list grouped by the agent that sent them, working ones first, each live, each a press away from where it was sent
 * off. Nothing is drawn while no agent has sent one. Background commands are the Tasks panel's.
 */
export function SubagentsTray({ tasks, slot, agentOf }: { tasks: SubTask[]; slot: HTMLElement | null; /** The agent a lane is: its name and coding tool. */ agentOf: (lane: string) => { name: string; tool?: EngineTool } }) {
  const all = useMemo(() => tasks.filter((t) => t.opened && t.agentType !== "command"), [tasks]);
  // Only the ones out now (Arun, 2026-11-28: "make sure it only shows the current ones not past ones"): what came back is in each
  // reply's own card.
  const subs = useMemo(() => all.filter((t) => t.status === "running"), [all]);
  const rows = useMemo(() => subs.map(subagentRowOf), [subs]);
  const t = tallyOf(rows);
  const now = useNow(t.working > 0);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState<Record<string, boolean>>({});
  // The crew view first, the list a press away (Arun, 2026-11-28: "have this be the default view").
  const [tree, setTree] = useState(true);
  const [pick, setPick] = useState<string | null>(null);
  const at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      at.current?.querySelector<HTMLElement>(".subs-item")?.focus();
    };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [open]);
  // Only while one is out (Arun, 2026-11-17: "make this disappear when all of the subagents are done", "done and some are
  // stopped then make it disappear as well"): once none is working the bar has nothing to track, and each reply's own card
  // still has its subagents' reports. Shut with it, so it doesn't open again by itself with the next one.
  useEffect(() => {
    if (!t.working) setOpen(false);
  }, [t.working]);
  if (!slot || !t.working) return null;
  // By agent, the one with work out first; inside each, working first, then the latest back.
  const lanes = [...new Set(subs.map((s) => s.lane))]
    .map((lane) => ({ lane, list: subs.filter((s) => s.lane === lane).sort((a, b) => Number(b.status === "running") - Number(a.status === "running") || (b.end ?? b.start) - (a.end ?? a.start)) }))
    .sort((a, b) => Number(b.list.some((s) => s.status === "running")) - Number(a.list.some((s) => s.status === "running")));
  const label = `${t.working} subagent${t.working === 1 ? "" : "s"} working`;
  return createPortal(
    <span className="subs-tray" ref={at}>
      <button
        type="button"
        className={`stb-item subs-item live${open ? " on" : ""}`}
        aria-expanded={open}
        aria-label={label}
        title="Every agent's subagents"
        onClick={() => setOpen(!open)}
      >
        <span className="ring-spin" aria-hidden="true" />
        {/* A phone's bar shows the count alone (style.css), so the run's state beside it keeps its word, not "W" (2026-10-28 QA). */}
        <span className="subs-label">{label}</span>
        <span className="subs-n" aria-hidden="true">{t.working}</span>
      </button>
      {/* A modal of its own (Arun, 2026-11-28: "design this better some how like it opens down or something or like a modal ... nicely
          designed and organized"): each agent with work out down the left, its subagents stacked full width on the right, so nothing
          scrolls sideways; the list a press away. */}
      {open &&
        createPortal(
          <div className="subs-modal-scrim" onPointerDown={(e) => e.target === e.currentTarget && setOpen(false)}>
            <div className="subs-pop subs-modal" role="dialog" aria-modal="true" aria-label="Every agent's subagents">
              <header className="subs-pop-head">
                <span className="subs-icon" aria-hidden="true">
                  <Icon name="gitFork" size={14} />
                </span>
                <b>Subagents</b>
                <span>{t.text}</span>
                <button type="button" className="subs-view" aria-pressed={tree} aria-label={tree ? "Show as a list" : "Show as a crew"} title={tree ? "As a list" : "As a crew: each agent over its subagents"} onClick={() => setTree(!tree)}>
                  <Icon name={tree ? "list" : "diagram"} size={13} />
                </button>
                <button type="button" className="subs-view" aria-label="Close" onClick={() => setOpen(false)}>
                  <Icon name="x" size={13} />
                </button>
              </header>
              {(() => {
                const sel = pick && lanes.some((l) => l.lane === pick) ? pick : lanes[0]?.lane;
                const shown = lanes.filter((l) => l.lane === sel);
                return (
                  <div className="subs-modal-body" data-one={lanes.length < 2 || undefined}>
                    {lanes.length > 1 && (
                      <nav className="subs-modal-rail" aria-label="Agents">
                        {lanes.map(({ lane, list }) => {
                          const a = agentOf(lane);
                          const busy = list.filter((s) => s.status === "running").length;
                          return (
                            <button key={lane} type="button" className="subs-modal-agent" aria-current={lane === sel || undefined} onClick={() => setPick(lane)}>
                              <EngineMark tool={a.tool ?? ""} size={14} />
                              <span className="subs-modal-name">{a.name}</span>
                              {busy > 0 ? <span className="subs-modal-n live">{busy}</span> : <span className="subs-modal-n">{list.length}</span>}
                            </button>
                          );
                        })}
                      </nav>
                    )}
                    <div className="subs-modal-pane">
                      {tree ? (
                        <div className="subs-crew">
                          <Suspense fallback={null}>
                            <SessionCrew tasks={subs} agentOf={agentOf} lane={sel ?? ""} onJump={(seq) => (setOpen(false), jumpTo(seq))} />
                          </Suspense>
                        </div>
                      ) : (
                        shown.map(({ lane, list }) => (
                          <ol key={lane} className="subs-list">
                            {list.map((s) => (
                              <SubRow key={s.key} r={subagentRowOf(s)} now={now} open={!!more[s.key]} onToggle={() => setMore((o) => ({ ...o, [s.key]: !o[s.key] }))} onJump={() => (setOpen(false), jumpTo(s.seq))} />
                            ))}
                          </ol>
                        ))
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>,
          document.body,
        )}
    </span>,
    slot,
  );
}

/**
 * The subagents at work now, pinned in the chat over the box (Arun, 2026-11-29: "the subagents thing should be pinned at the bottom
 * for visibility", "like in the chat i mean pinned"): their card scrolled away with the reply that sent them off as the agent kept
 * writing under it. Only while one is out, for the agent in view (every agent's when all are shown); what came back stays in each
 * reply's own card.
 */
export function SubagentsDock({ tasks, lane, agentOf }: { tasks: SubTask[]; /** The agent in view, or null for all of them. */ lane: string | null; agentOf: (lane: string) => { name: string; tool?: EngineTool } }) {
  // Those at work, and those of the same batch already back (sent off since the first still out on their lane), so the tally reads
  // "2 done, 1 working" rather than losing the ones that finished first.
  const out = useMemo(() => {
    const mine = tasks.filter((t) => t.opened && t.agentType !== "command" && (lane === null || t.lane === lane));
    const since = new Map<string, number>();
    for (const t of mine) if (t.status === "running") since.set(t.lane, Math.min(since.get(t.lane) ?? Infinity, t.start));
    // Sent off together means within a couple of minutes of each other: the first sent may be the first back.
    return mine.filter((t) => since.has(t.lane) && (t.status === "running" || t.start >= since.get(t.lane)! - 120_000));
  }, [tasks, lane]);
  const rows = useMemo(() => out.map(subagentRowOf), [out]);
  const lanes = [...new Set(out.map((t) => t.lane))];
  if (!rows.length) return null;
  // One agent's: it leads them. Several agents': no one lead, so the list.
  const lead = lanes.length === 1 ? agentOf(lanes[0]!) : undefined;
  return (
    <div className="subs-dock" role="region" aria-label="Subagents at work">
      <Subagents rows={rows} dock {...(lead ? { lead } : {})} />
    </div>
  );
}
