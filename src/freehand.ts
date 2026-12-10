/**
 * Freehand (experimental; Arun, 2026-12-06: "no benchmark but make it a mode or something (experimental)"): the coding tool gets
 * only the task, its shell and its own tools, and Friday stops deciding for it inside the turn. After a paper's finding that agents
 * score higher at lower cost when the harness gives them a shell and stays out of the way.
 *
 * Off inside the turn: Friday's standing note (the system prompt), its MCP server, every line it puts in front of a person's words
 * (who sent it, catch-ups, briefs, mode lines, steer notes), its keep-going and owed checks, and every message it, a Captain, a
 * check or another agent sends the lane. Kept, because it happens around the turn and puts no text into it: crash and usage-limit
 * recovery and hand-off to another tool (with the person's own task, no commentary), the live feed, the Changes panel, git, and the
 * person's own messages and steers. docs/freehand.md lists every point and what it does there.
 *
 * Pure: the engine (engine/hub.ts), the runner (runner/runner.ts) and the app (app.ts) all ask here, so the rule lives in one place.
 */
import { CONTINUE_AFTER_LIMIT, isResumeNudge } from "./limit-handoff.js";
import { MAIN_LANE, type Attachment, type SessionEvent } from "./types.js";

/** Said where a message Freehand kept from the tool would have run ("Not sent to the agent: …"). */
export const FREEHAND_REFUSED = "Freehand is on, so Friday sends nothing into the coding tool's turn.";

/** What a resumed turn says in Freehand after a usage limit lifts: the tool's own conversation has the task already (Orca's words). */
export const FREEHAND_RESUME = CONTINUE_AFTER_LIMIT;

export { freehandOf } from "./freehand-of.js";

/**
 * A queued message Freehand keeps from the tool: anything that isn't a person's own (Friday's carry-on, a check or verdict sent
 * back, a Captain's word, a goal's nudge, another agent's or another session's message, a runaway steer). Kept: what a person typed
 * (or an app posted as them), a yes or no to what the tool asked, and a hand-off, whose turn carries the person's own task.
 */
export function freehandBlocks(ev: Pick<SessionEvent, "actor" | "body">): boolean {
  const b = ev.body;
  if (b.type !== "instruction") return false;
  if (b.approval || b.handoff) return false;
  if (b.keepGoing || b.check !== undefined || b.verify !== undefined || b.mesh || b.peer) return true;
  return ev.actor.kind !== "human";
}

/**
 * The person's own task a hand-off carries on with: the people's messages the run it came from was on, as they wrote them, without
 * Friday's carry-on or "the limit has reset". Null when there are none (the hand-off's own text is used then).
 */
export function freehandTask(events: readonly SessionEvent[], fromLane: string, before: number): string | null {
  const onLane = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === fromLane;
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  // The runs on that lane, newest first: one that was only "the limit has reset" carries on the run before it.
  let end = before;
  for (let hops = 0; hops < 4; hops++) {
    const start = events.findLast((e) => e.seq < end && onLane(e) && e.body.type === "run.started");
    if (!start) return null;
    const asked: string[] = [];
    for (const e of events) {
      if (e.seq < start.seq || e.seq >= end || !onLane(e) || e.body.type !== "instructions.delivered") continue;
      for (const q of e.body.seqs) {
        const i = bySeq.get(q);
        if (i?.body.type !== "instruction" || i.actor.kind !== "human" || i.body.approval || isResumeNudge(i.body.text)) continue;
        asked.push(i.body.text);
      }
    }
    if (asked.length) return asked.join("\n\n").trim();
    end = start.seq;
  }
  return null;
}

/**
 * A turn's message in Freehand: the people's words as they wrote them, nothing in front, between or after (no names, no notes),
 * and their attachments, which the runner lists by where it saved them. A hand-off is the person's own task; a resume after a limit,
 * FREEHAND_RESUME.
 */
export function freehandPrompt(events: readonly SessionEvent[], seqs: readonly number[]): { prompt: string; attachments: Attachment[] } {
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  const attachments: Attachment[] = [];
  const parts: string[] = [];
  for (const seq of seqs) {
    const ev = bySeq.get(seq);
    if (!ev || ev.body.type !== "instruction" || freehandBlocks(ev)) continue;
    const b = ev.body;
    attachments.push(...(b.attachments ?? []));
    if (b.handoff) parts.push(freehandTask(events, b.handoff.fromLane, seq) ?? b.text);
    else if (isResumeNudge(b.text)) parts.push(FREEHAND_RESUME);
    else if (b.text.trim()) parts.push(b.text);
  }
  return { prompt: parts.join("\n\n"), attachments };
}

/** Characters of the conversation given back to a tool that lost it: newest kept, as a tool's own window is the person's too. */
const HISTORY_BUDGET = 12_000;

/**
 * A coding tool that lost its conversation (its resume failed: hub.ts, "couldn't find its earlier conversation") is started on a
 * fresh one. Friday has no way into the tool's own memory, so the fresh conversation is handed what that memory held, from this
 * lane's record: what the people wrote and what the tool answered, word for word, oldest first, the newest kept when it doesn't
 * all fit. Nothing of Friday's: no other agents, no summary, no advice. "" when the lane has no earlier exchange.
 */
export function freehandHistory(events: readonly SessionEvent[], lane: string, before: number, toolName = "You"): string {
  return freehandLost(events, lane, before, toolName).record;
}

/**
 * The same, as the turns it was (`items`: the people's words as the tool was handed them, its answers as it gave them) beside the
 * text (`record`), for a tool that can take earlier turns into a conversation as its own (Codex's app-server, thread/inject_items).
 * Both hold the same exchange, cut the same way.
 */
export function freehandLost(events: readonly SessionEvent[], lane: string, before: number, toolName = "You"): { record: string; items: { role: "user" | "assistant"; text: string }[] } {
  const onLane = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  const said: { line: string; role: "user" | "assistant"; text: string }[] = [];
  for (const e of events) {
    if (e.seq >= before || !onLane(e)) continue;
    if (e.body.type === "instructions.delivered") {
      for (const q of e.body.seqs) {
        const i = bySeq.get(q);
        if (i?.body.type !== "instruction" || freehandBlocks(i) || i.body.approval || isResumeNudge(i.body.text) || !i.body.text.trim()) continue;
        said.push({ line: `${i.actor.name}: ${i.body.text.trim()}`, role: "user", text: i.body.text.trim() });
      }
    } else if (e.body.type === "agent.message" && e.body.text.trim() && !e.body.toolCalls.length) said.push({ line: `${toolName}: ${e.body.text.trim()}`, role: "assistant", text: e.body.text.trim() });
  }
  const kept: typeof said = [];
  let used = 0;
  for (const s of said.reverse()) {
    if (used + s.line.length > HISTORY_BUDGET) break;
    kept.unshift(s);
    used += s.line.length + 2;
  }
  return {
    record: kept.length ? `Earlier in this conversation:\n\n${kept.map((k) => k.line).join("\n\n")}\n\n---\n\n` : "",
    items: kept.map(({ role, text }) => ({ role, text })),
  };
}
