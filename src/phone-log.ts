import { MAIN_LANE, type SessionEvent } from "./types.js";
import { cardTextFor } from "./ade.js";
import { lightFiles } from "./session/patches.js";

/**
 * What the phone is sent of a session's log on joining (`/ws?…&view=phone`), instead of all of it.
 *
 * A long session's log is tens of megabytes, and the phone read every byte of it before it drew the first message (2026-10-20:
 * "it is taking a while to load"). The phone's feed shows only what people said, the agent's answers, its tool steps as one
 * line each with a short gist and the first 400 characters of their output, how a run ended, commits, who took the wheel, and
 * the cards agents draw (ui.card; Arun, 2026-11-21: "generative ui ... in the chat"):
 * the rest of the log (diffs, file trees, reviews, previews) is drawn from the state, which is sent whole, or not at all.
 * So it gets the newest `perLane` of those per lane, with the bulky fields cut to what it shows: a screenful, so the session
 * opens at once, and the rest a page at a time as the person scrolls up (`phonePage`, `GET /api/sessions/:sid/history`).
 */
export const PHONE_TYPES = new Set(["instruction", "suggestion", "agent.message", "tool.result", "run.ended", "folder.committed", "control.granted", "agent.task", "run.pause", "run.cancel", "mesh.posted", "peer.sent", "peer.held", "chat", "ui.card", "proof.clip", "proof.status", "proof.tests", "board.posted", "proof.verdict", "instruction.withdrawn", "agent.diff"]);
/** Subagents and background commands (the phone's Background tasks sheet) and stops, kept apart from the per-lane count so a busy tray never pushes the chat out. */
const SIDE_TYPES = new Set(["agent.task", "run.pause", "run.cancel"]);
const SIDE_PER_LANE = 80;
export const PHONE_PER_LANE = 40;
export const PHONE_PAGE = 60;
const OUTPUT_CHARS = 400;
const GIST_CHARS = 120;

export function phoneLog(events: SessionEvent[], perLane = PHONE_PER_LANE): SessionEvent[] {
  const calls = callsById(events);
  const counts = new Map<string, number>();
  const kept: SessionEvent[] = [];
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!PHONE_TYPES.has(e.body.type)) continue;
    const lane = SIDE_TYPES.has(e.body.type) ? `${e.lane ?? MAIN_LANE}\u0000side` : (e.lane ?? MAIN_LANE);
    const n = counts.get(lane) ?? 0;
    if (n >= (SIDE_TYPES.has(e.body.type) ? SIDE_PER_LANE : perLane)) continue;
    counts.set(lane, n + 1);
    kept.push(slim(e, calls));
  }
  return kept.reverse();
}

/**
 * One page further back for the phone: the `limit` shown events of one lane before `before`, cut down as on joining, and
 * whether there are more before those. A page can start between a tool call and its result; the phone puts the two together
 * again when the page before arrives.
 */
export function phonePage(events: SessionEvent[], lane: string, before: number, limit = PHONE_PAGE): { events: SessionEvent[]; more: boolean } {
  const calls = callsById(events);
  const kept: SessionEvent[] = [];
  let more = false;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.seq >= before || (e.lane ?? MAIN_LANE) !== lane || !PHONE_TYPES.has(e.body.type)) continue;
    if (kept.length === limit) {
      more = true;
      break;
    }
    kept.push(slim(e, calls));
  }
  return { events: kept.reverse(), more };
}

/** Each tool call's name and arguments, by its id: what a result's card is read with. */
function callsById(events: readonly SessionEvent[]): Map<string, { name: string; arguments: string; ts: number }> {
  const m = new Map<string, { name: string; arguments: string; ts: number }>();
  for (const e of events) if (e.body.type === "agent.message") for (const c of e.body.toolCalls) m.set(c.id, { name: c.name, arguments: c.arguments, ts: e.ts });
  return m;
}

function slim(e: SessionEvent, calls?: Map<string, { name: string; arguments: string; ts: number }>): SessionEvent {
  const b = e.body;
  // A test run, a long output, a query or a dev server, said as its ADE card in text (ade.ts cardTextFor; phase 3): the phone draws
  // a step's output as text, and the first 400 characters of a test run were its runner's banner, never what failed.
  if (b.type === "tool.result" && calls) {
    const c = calls.get(b.callId);
    let args: Record<string, unknown> = {};
    try {
      args = c ? (JSON.parse(c.arguments || "{}") as Record<string, unknown>) : {};
    } catch {
      // Cut short in the log: no card.
    }
    const card = c ? cardTextFor({ id: b.callId, name: c.name, args, output: b.output, failed: b.isError, ms: Math.max(0, e.ts - c.ts), ...(b.full ? { full: b.full } : {}) }) : null;
    if (card) return { ...e, body: { ...b, output: card.slice(0, OUTPUT_CHARS) } };
  }
  if (b.type === "tool.result" && b.output.length > OUTPUT_CHARS) return { ...e, body: { ...b, output: b.output.slice(0, OUTPUT_CHARS) } };
  if (b.type === "agent.message") {
    // The provider's reasoning blocks are replayed to the model, never read by a person.
    const { reasoning: _, ...rest } = b;
    return { ...e, body: { ...rest, toolCalls: b.toolCalls.map((c) => ({ ...c, arguments: PLAN_TOOL.test(c.name) ? planOnly(c.arguments) : ARTIFACT_TOOL.test(c.name) ? artifactOnly(c.arguments) : gistOnly(c.arguments) })) } };
  }
  // Friday's check of a run (verdict.ts): the phone says its phase in one line, never its stages, checks and files.
  if (b.type === "proof.verdict") return { ...e, body: { type: "proof.verdict", run: b.run, root: b.root, try: b.try, phase: b.phase, ...(b.why ? { why: b.why.slice(0, GIST_CHARS * 2) } : {}) } as typeof b };
  // A change set by name and counts, its files' text fetched when opened (session/patches.ts lightFiles,
  // GET /api/sessions/:sid/diff): whole patches in every page would dwarf the words around them.
  if (b.type === "agent.diff") return { ...e, body: { ...b, files: lightFiles(b.files, e.seq) } };
  return e;
}

/**
 * Work's artifact tools (artifacts.ts), by name as any coding tool gives it: the phone draws each as one row, named by its title
 * (made) or the artifact it changed, so those are kept where the gist kept only the first string (a make's `kind`, no title).
 */
const ARTIFACT_TOOL = /(?:^|__|\.|\/)(?:(?:make|edit|note|read)_artifact|update_table)$/i;
function artifactOnly(args: string): string {
  try {
    const a = JSON.parse(args) as Record<string, unknown>;
    const keep: Record<string, string> = {};
    for (const k of ["kind", "title", "artifact"]) if (typeof a[k] === "string" && a[k]) keep[k] = (a[k] as string).slice(0, GIST_CHARS);
    return JSON.stringify(keep);
  } catch {
    // Cut short in the log: the row falls back to a step.
    return "{}";
  }
}

/** A plan tool (Claude Code's TodoWrite, Codex's update_plan, others' todo): the phone shows its steps under the header. */
const PLAN_TOOL = /^(update_plan|todo|todowrite|todo_write|plan)$/i;

/** A plan's steps as the phone shows them: each step's words (shortened) and where it stands, nothing else. */
function planOnly(args: string): string {
  try {
    const a = JSON.parse(args) as Record<string, unknown>;
    const raw = [a.todos, a.plan, a.steps, a.items].find(Array.isArray) as unknown[] | undefined;
    if (!raw?.length) return gistOnly(args);
    const cut = (v: unknown) => (typeof v === "string" ? v.slice(0, GIST_CHARS) : undefined);
    return JSON.stringify({
      todos: raw.slice(0, 30).map((t) => {
        const o = (t && typeof t === "object" ? t : { content: t }) as Record<string, unknown>;
        return { content: cut(o.content ?? o.step ?? o.text ?? o.title), status: cut(o.status), activeForm: cut(o.activeForm) };
      }),
    });
  } catch {
    return gistOnly(args);
  }
}

/** A tool call's arguments as the phone uses them: the first text in them, shortened, still JSON. */
function gistOnly(args: string): string {
  if (args.length <= GIST_CHARS * 2) return args;
  try {
    const parsed: unknown = JSON.parse(args);
    if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed)) if (typeof v === "string" && v) return JSON.stringify({ [k]: v.slice(0, GIST_CHARS) });
    }
  } catch {
    // Not JSON: nothing the phone can read a gist from either.
  }
  return "{}";
}
