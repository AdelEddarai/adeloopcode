import type { RunBudget } from "./team-budget.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";

/**
 * A room that runs on its own (Arun, 2026-10-31: "a rule or mode that is full access for crew that basically runs and self
 * sustains it selfs for the teammates in a room… everything is running all the time and working and making decisions and
 * achieving a goal as a team"). On, its teammates work at full access toward the room's goal without asking anyone: their
 * questions go to the lead or are decided, their approvals are given, and whenever the room goes quiet Friday hands the lead the
 * goal again to pick the next step. It ends when the lead says the goal is reached or that it waits on the person, when its
 * budget or end time comes, or when a person turns it off. A room with nothing to do now sleeps on a wake instead (spec 24 wave 2). Away mode is for the person; this is for a room, for as long as its goal takes.
 */

export interface SelfRun {
  /** What the room works toward, in the person's words. */
  goal: string;
  since: number;
  by: { id: string; name: string };
  /** Its budget and end time (team-budget.ts): it stops when either is reached. Absent on a run from before budgets. */
  budget?: RunBudget;
}

/**
 * Nudges in a row that got the room nowhere (nothing changed, no task moved) before Friday puts it to sleep (Arun, 2026-12-08: "24/7
 * READY AGENTS"; spec 24 wave 2: long goals sleep instead of dying). It used to stop the run here.
 */
export const STALL_NUDGES = 2;
/** How long each sleep is, in minutes, one after another while nothing moves: an hour, four, then a day at a time. */
export const SLEEP_STEPS_MIN = [60, 240, 1440] as const;
export const sleepMinutes = (naps: number) => SLEEP_STEPS_MIN[Math.min(Math.max(0, naps), SLEEP_STEPS_MIN.length - 1)]!;

/** A wake in the session (wake_me_when, or Friday's own), as the projection keeps them. */
export interface PendingWake {
  id: string;
  lane: string;
  on: { lane?: string; task?: string; at?: number };
  then: string;
  auto?: true;
}

/** The wake a room is asleep on: one set on any of its lanes, the soonest by the clock first. Null: nothing will wake it. */
export function sleepingOn(wakes: Record<string, PendingWake> | undefined, lanes: readonly string[]): PendingWake | null {
  const mine = Object.values(wakes ?? {}).filter((w) => lanes.includes(w.lane));
  if (!mine.length) return null;
  return mine.sort((a, b) => (a.on.at ?? Infinity) - (b.on.at ?? Infinity))[0]!;
}

/** The room's quiet line while it sleeps: "Asleep until 09:00 · the goal isn't done yet". `clock` says a time as the person reads it. */
export function sleepWords(w: PendingWake, nameOf: (lane: string) => string, clock: (at: number) => string): string {
  const parts = [w.on.lane ? `${nameOf(w.on.lane)} finishes` : "", w.on.task ? `the task “${w.on.task}” lands` : "", w.on.at ? clock(w.on.at) : ""].filter(Boolean);
  const until = w.on.at && parts.length === 1 ? `until ${parts[0]}` : `until ${parts.join(" or ")}`;
  return `${nameOf(w.lane)} sleeps ${until} · the goal isn't done yet`;
}

/** The lead saying the goal waits on the person: a line of its own starting BLOCKED ON YOU. Its words after it, for the stop. */
export function blockedOnPerson(text: string): string | null {
  const m = /^\s*(?:[*_#>\s-]*)BLOCKED ON YOU\b[*_]*[:\s-]*(.*)$/m.exec(text);
  return m ? (m[1]!.trim().replace(/[*_]+$/, "").slice(0, 200) || "It needs you to go on.") : null;
}

/** What Friday's own wake says to the lead when nothing moved and the room was put to sleep. */
export const sleepThen = (goal: string) => `Nothing moved on the room's goal, so Friday put the room to sleep. Look again at "${goal}" now: do the next step if there is one, set a wake for when there will be, or say GOAL REACHED or BLOCKED ON YOU.`;
/** How long the room is quiet before the lead is nudged, and the least time between two nudges. */
export const QUIET_MS = 45_000;
export const NUDGE_GAP_MS = 5 * 60_000;

/** What leads every turn in the room while it runs on its own: short, and the rules that matter. */
export function selfRunNote(goal: string, lead: boolean): string {
  return [
    `[Friday] This room runs on its own toward its goal: "${goal}". Nobody is watching to answer you, and you have full access.`,
    lead
      ? "You lead it: keep the board full of the next most valuable tasks, hand them out, check what comes back, and decide every open question yourself. When the goal is fully met and checked, say so on a line of its own starting with GOAL REACHED, then a short summary of what was done. When nothing can be done now but the goal isn't met, set a wake for when something can (wake_me_when, or a routine with `on` for a page, an issue, a pull request or CI), say when you'll look again, and end: the room sleeps until then. Only when it truly waits on the person, say BLOCKED ON YOU on a line of its own and what you need."
      : "Decide for yourself; when it is the team's call, ask your lead with ask_agent and carry on with what you can meanwhile. When your task is done, say so and pick up the next one.",
    'Note every assumption with write_note under a key starting "assumption". Never push to a default branch, deploy, delete data or spend money: leave those for a person, say so, and do the rest.',
  ].join(" ");
}

/** Friday's word to the lead when the room has gone quiet: the goal again, where the board stands, and what to do now. */
export function selfRunNudge(goal: string, board: string): string {
  return [
    `[Friday] The room has gone quiet, and it runs on its own toward: "${goal}".`,
    board ? `The board: ${board}.` : "Nothing is on the board.",
    "Decide the next most valuable step toward the goal and get the team on it (post_tasks, assign_task, or do it yourself). If nothing can be done now, set a wake for when it can, say when, and end. If the goal is fully met and checked, say GOAL REACHED on a line of its own and summarise what was done; if it waits on the person, BLOCKED ON YOU and what you need.",
  ].join(" ");
}

/** Friday's one answer to a teammate whose turn ended on a question while the room runs on its own. */
export function selfRunAnswer(lead: boolean): string {
  return lead
    ? '[Friday] Nobody will answer that: this room runs on its own. Decide it yourself (the safest reasonable option that moves the goal forward), note it with write_note under a key starting "assumption", and carry on.'
    : '[Friday] Nobody will answer that: this room runs on its own. Ask your lead with ask_agent if it is the team\'s call, otherwise decide it yourself, note it with write_note under a key starting "assumption", and carry on.';
}

/** The lead saying the goal is met: a line of its own starting GOAL REACHED. */
export const saysGoalReached = (text: string) => /^\s*(?:[*_#>\s-]*)GOAL REACHED\b/m.test(text);

/**
 * Whether anything moved in a room after `seq`: files changed, a task finished, checked or reviewed. Not a task posted or claimed:
 * a lead that only re-plans when nudged never stalled, and every nudge was another turn (2026-10-31: usage).
 */
export function movedSince(events: SessionEvent[], seq: number): boolean {
  for (let i = events.length - 1; i >= 0 && events[i]!.seq > seq; i--) {
    const b = events[i]!.body;
    const t = b.type;
    if (t === "agent.diff" || t === "board.finished" || t === "board.checked" || t === "board.reviewed" || t === "folder.applied") return true;
    // Work in Work counts too: a doc, a table or an app made or changed, a draft put to the person (crew review, 2026-12-01: a room
    // writing artifacts was switched off after two nudges, as if nothing moved).
    if (t === "agent.message" && (b.toolCalls ?? []).some((c) => MADE.test(c.name))) return true;
  }
  return false;
}
const MADE = /(^|__)(make_artifact|edit_artifact|update_table|propose_send|post_proof)$/;

/** The lead's last words in a room after `seq`, if any. */
export function leadSaid(events: SessionEvent[], lead: string, after: number): string {
  for (let i = events.length - 1; i >= 0 && events[i]!.seq > after; i--) {
    const e = events[i]!;
    if ((e.lane ?? MAIN_LANE) === lead && e.body.type === "agent.message" && e.body.text.trim()) return e.body.text;
  }
  return "";
}
