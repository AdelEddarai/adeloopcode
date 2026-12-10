import { announcesAction } from "./agent/announced.js";
import { heldByPerson } from "./held.js";
import { runOf, type SessionState } from "./session/projection.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";

/**
 * Agents keep working until their task is done (Arun, 2026-10-20: "make sure the coding tools keep working until their task and
 * the goal they have is completed, like they need to keep going and working and stuff unless they are fully finished"). A turn
 * that ends with its own plan still open, on "Next I'll…" with nothing after it, or with a board task it never finished, is not
 * the end of the work: Friday tells the agent to carry on, a few times a run at most, and the run goes on. Friday Code does the
 * same in its own loop (runtime.ts); this is the coding tools' side (engine/hub.ts).
 */

/**
 * Times one run of a coding tool is told to carry on with nothing moving before its turn's end is taken as the end. A nudge counts
 * against it only when nothing moved since the one before (spec 25 item 7; Arun, 2026-12-09: "so agentic and advanced in the coding
 * sessions"): a long task that keeps getting somewhere isn't cut off at five.
 */
export const MAX_KEEP_GOING = 5;
/** Every nudge of a run, moving or not, past which it stops anyway: a guard against a run that only ever seems to move. */
export const KEEP_GOING_CEILING = 30;

/** Nudges of a run that count against MAX_KEEP_GOING: each one with nothing moved since the nudge before it (or the run's start). */
export function stalledNudges(events: SessionEvent[], lane: string, sinceSeq: number, nudges: readonly SessionEvent[]): number {
  return nudges.filter((n, i) => !progressSince(events.filter((e) => e.seq < n.seq), lane, sinceSeq, i ? nudges[i - 1]!.seq : sinceSeq)).length;
}

/**
 * Steps the agent gave itself and hasn't finished.
 *
 * The newest plan on this lane since the run began — an older run's leftovers
 * are history, and another lane's plan is somebody else's work. Counting from
 * the log rather than from memory means a plan the agent revised three times
 * is read as it last left it.
 */
export function unfinishedPlan(events: SessionEvent[], lane: string, sinceSeq: number): number {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.seq <= sinceSeq) break;
    if ((e.lane ?? MAIN_LANE) !== lane || e.body.type !== "agent.message") continue;
    for (const c of [...e.body.toolCalls].reverse()) {
      if (c.name !== "update_plan" && c.name !== "todo") continue;
      let raw: unknown;
      try {
        raw = JSON.parse(c.arguments || "{}");
      } catch {
        continue;
      }
      const o = (raw ?? {}) as { steps?: unknown; todos?: unknown };
      const list = Array.isArray(o.steps) ? o.steps : Array.isArray(o.todos) ? o.todos : [];
      if (!list.length) continue;
      return list.filter((x) => {
        const st = String((x as { status?: unknown })?.status ?? "pending");
        return st !== "completed" && st !== "done" && st !== "cancelled";
      }).length;
    }
  }
  return 0;
}

/** Words compared as said: case, marks and spacing aside. */
const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === b.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Whether the agent on `lane` got anywhere after Friday's nudge at `nudgeSeq`: it said something new (not its last answer again),
 * or it closed a step of its plan.
 */
export function progressSince(events: SessionEvent[], lane: string, sinceSeq: number, nudgeSeq: number): boolean {
  const mine = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane && e.body.type === "agent.message" && !!e.body.text.trim();
  const after = events.findLast((e) => e.seq > nudgeSeq && mine(e));
  const before = events.findLast((e) => e.seq > sinceSeq && e.seq < nudgeSeq && mine(e));
  const now = after?.body.type === "agent.message" ? after.body.text.trim() : "";
  const then = before?.body.type === "agent.message" ? before.body.text.trim() : "";
  if (now && !same(now, then)) return true;
  // The same words, or none: did its plan move?
  const leftThen = unfinishedPlan(events.filter((e) => e.seq < nudgeSeq), lane, sinceSeq);
  const leftNow = unfinishedPlan(events, lane, sinceSeq);
  return leftNow < leftThen;
}

/**
 * A question that only asks whether to go on ("Shall I continue?", "Want me to proceed with the rest?"), which a teammate never
 * needs to ask (after OpenBot's continuation check; Arun, 2026-11-15: "we need ours to be the same"). Never one about something
 * that leaves this computer or can't be undone (deploy, push, send, post, publish, merge, delete, pay): those are the person's.
 */
const GO_ON = /\b(shall i|should i|do you want me to|would you like me to|want me to|can i|may i|ok(ay)? to|good to)\b[^?]{0,80}\b(continue|proceed|go on|go ahead|keep going|carry on|move on|start (on )?the next|do the rest|finish (it|the rest|up))\b[^?]{0,60}\?\s*$/i;
const NOT_MINE = /\b(deploy|push|send|post|publish|merge|delete|remove|drop|pay|purchase|release|email|message)\b/i;
export const asksToGoOn = (text: string): boolean => GO_ON.test(text) && !NOT_MINE.test(text.slice(-200));

/**
 * A report that says the work is only partly done, with nothing it waits on (Arun, 2026-12-01: "fully autonomous and follow through
 * with their tasks"): "Status: partly done" and a list of what's left, its turn over. One that names what holds it (blocked,
 * waiting on someone, a go-ahead) is left: Friday wakes it when that comes.
 */
const PARTLY = /\bstatus\W{0,3}\s*(partly|partially|partial|in progress|started|not (yet )?(done|finished))\b/i;
const WAITS = /\b(blocked|waiting (on|for)|waits? (on|for)|on hold|need(s|ed)? (your|you|the person|a person|an? (answer|yes|go-?ahead|decision))|until (you|the person)|wake_me_when|propose_send|go-?ahead|approval|once (you|the person|they|he|she) (say|answer|reply|give|click|approve))\b/i;
export const saysPartly = (text: string): boolean => PARTLY.test(text) && !WAITS.test(text);

/** How the agents stay in touch while they work, said with every nudge to carry on. */
// Not "check messages between steps": messages reach a working agent anyway, and every check is another full read of its
// conversation (Arun, 2026-10-31: "i am burning through my claude code usage pretty fast").
export const CHECK_IN =
  "When you finish, post_update one line on what is done, so the others and the people watching know where you are.";

/**
 * What to tell the coding tool on `lane` to make it carry on, or null when its turn's end is the end: the work looks finished,
 * it is waiting on a person, it is only planning, or it has been told enough times this run.
 */
/**
 * Whether Friday may tell the run on `lane` to carry on at all: it is running, not in Plan mode or waiting on its plan's approval, not
 * held by a person, and not told too often with nothing moving. `asking`: it ended on a question, which the caller answers (an away
 * answer, spec 25 item 5), so a question or decision waiting doesn't stop it; a command to approve always does.
 */
export function mayKeepGoing(state: SessionState, events: SessionEvent[], lane: string, o: { asking?: boolean } = {}): boolean {
  const run = runOf(state, lane);
  if (run.status !== "running") return false;
  // Waiting on a person: a decision it asked for, a question, a command to approve. Theirs to answer, not Friday's.
  if (state.approvals[lane] || (!o.asking && (state.asks[lane] || state.openQuestions[lane]))) return false;
  // Plan mode stops after the plan on purpose, and so does a run whose plan the driver is to approve first.
  if (state.engines[lane]?.mode === "plan") return false;
  if (state.options.planFirst && !((state.planApproved[lane] ?? 0) > run.sinceSeq)) return false;
  // Told to stop, or holding as told: the person's word, not Friday's, sends it on (held.ts).
  if (heldByPerson(events, lane)) return false;
  const nudges = events.filter((e) => e.seq > run.sinceSeq && (e.lane ?? MAIN_LANE) === lane && e.body.type === "instruction" && e.body.keepGoing);
  return nudges.length < KEEP_GOING_CEILING && stalledNudges(events, lane, run.sinceSeq, nudges) < MAX_KEEP_GOING;
}

export function keepGoingNote(state: SessionState, events: SessionEvent[], lane: string): string | null {
  if (!mayKeepGoing(state, events, lane)) return null;
  const run = runOf(state, lane);
  const inRun = events.filter((e) => e.seq > run.sinceSeq && (e.lane ?? MAIN_LANE) === lane);
  const nudges = inRun.filter((e) => e.body.type === "instruction" && e.body.keepGoing);
  const said = inRun.findLast((e) => e.body.type === "agent.message" && !!e.body.text.trim());
  const text = said?.body.type === "agent.message" ? said.body.text.trim() : "";
  // Told to carry on and nothing came of it: no new words (or the same answer again) and no step of its plan done since. Another
  // nudge only gets the same reply again, each one a post in the crew's room (audit CREW-4, 2026-11-04: four or five identical
  // "Done: …" messages), so its turn's end is the end.
  const last = nudges.at(-1);
  if (last && !progressSince(events, lane, run.sinceSeq, last.seq)) return null;
  // Ended on a question: it is asking someone, and the answer is what it needs to go on; unless all it asks is whether to go on.
  const goOn = asksToGoOn(text);
  if (text.endsWith("?") && !goOn) return null;
  const why: string[] = [];
  if (goOn) why.push("you asked whether to go on, and you don't need to: the work you were given is yours to finish");
  const left = unfinishedPlan(events, lane, run.sinceSeq);
  if (left) why.push(`your plan still has ${left} step${left === 1 ? "" : "s"} open`);
  else if (announcesAction(text)) why.push("you said what you would do next, but the turn ended before you did it");
  else if (saysPartly(text)) why.push("you said the task is only partly done, and nothing is holding the rest");
  const task = state.board?.tasks.find((t) => t.status === "claimed" && t.lane === lane && inRun.some((e) => e.body.type === "board.claimed" && e.body.id === t.id));
  if (task) why.push(`the board task "${task.title}" isn't finished (finish_task says it is done, or blocked)`);
  if (!why.length) return null;
  return [
    `Keep going: ${why.join("; ")}. Nobody asked you to stop, so carry on with the next step now, and keep working until the task you were given is fully done.`,
    // Only with someone to keep in touch with.
    ...(state.lanes.length ? [CHECK_IN] : []),
    "If a step can't be done, say why and mark it cancelled. If the work really is finished, mark every step completed (and finish_task any board task), then end with your summary.",
  ].join(" ");
}
