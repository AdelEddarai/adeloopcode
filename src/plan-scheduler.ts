import type { WakeOn } from "./teammate-checkins.js";
import type { ToolWindow } from "./routing.js";

/**
 * The plan-aware scheduler (Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY AGENTS"; spec 24 wave 5):
 * the crew's own work (routines, wakes, goal checks) seen against the plan's usage window of the tool each mate runs on. What is
 * urgent runs now; what isn't waits for the window to start over when the window is nearly spent and starts over soon, and says so
 * in a line on the timeline ("Held until 3:00, your Claude limit resets then"). The person's own messages never come here: they
 * asked, so they run. No Node here: the app reads the windows (toolOptionsFor) and keeps what is held.
 */

/** A window this full is tight: non-urgent work waits for it to start over. */
export const HOLD_PCT = 80;
/** ...when it starts over within this long (the five-hour window). A week's window this far off would hold work for days. */
export const HOLD_WITHIN_MS = 6 * 3_600_000;
/** A window this full holds non-urgent work whenever it starts over, up to a day off. */
export const FULL_PCT = 95;
export const FULL_WITHIN_MS = 24 * 3_600_000;

export type WorkKind = "routine" | "wake" | "goal";

/** One piece of the crew's own work, about to run. */
export interface CrewWork {
  mate: string;
  /** The mate's name, for the line. */
  name: string;
  kind: WorkKind;
  /** Its routine's or goal's id. */
  id: string;
  title: string;
  /** The person marked it urgent (a routine's own setting), or it is urgent by what woke it (wakeUrgent). */
  urgent: boolean;
  /** The tool it runs on: its windows are the ones it spends. */
  tool: string;
}

/** Work held, as kept until its window starts over. */
export interface Held extends CrewWork {
  /** When it runs (ms): the window's reset, and a minute for the reset to show. */
  until: number;
  /** "Held until 3:00, your Claude limit resets then". */
  line: string;
  /** What it is told when it runs: the ask it would have been given now. */
  ask: string;
  /** When it was held (ms). */
  at: number;
}

/**
 * Whether what woke a mate is urgent: someone is waiting on it (a comment, a review, a failing check, a Linear issue, a Slack message,
 * an email, an event about to start). A page changing, a file landing or an app's new items can wait for the window.
 */
export function wakeUrgent(on: WakeOn): boolean {
  if (on.kind === "github") return on.event !== "issue" && on.event !== "pr" ? true : false;
  if (on.kind === "linear" || on.kind === "slack") return true;
  if (on.kind === "app") return on.preset === "email" || on.preset === "event";
  return false;
}

const TOOL_NAMES: Record<string, string> = { claude: "Claude", codex: "Codex", cursor: "Cursor", copilot: "Copilot", gemini: "Gemini", friday: "Friday" };

/** "3:00 PM" today, "Tue 9:00 AM" past today, in the zone given (this computer's when none). */
export function clockWords(ts: number, now: number, tz?: string): string {
  const o = tz ? { timeZone: tz } : {};
  const day = (t: number) => new Intl.DateTimeFormat("en-CA", { ...o, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
  const time = new Intl.DateTimeFormat("en-US", { ...o, hour: "numeric", minute: "2-digit" }).format(ts);
  return day(ts) === day(now) ? time : `${new Intl.DateTimeFormat("en-US", { ...o, weekday: "short" }).format(ts)} ${time}`;
}

/**
 * The window that holds non-urgent work now, if any: the fullest tight one, and when it starts over (ms). Tight is HOLD_PCT or more
 * with its reset within HOLD_WITHIN_MS, or FULL_PCT or more with its reset within FULL_WITHIN_MS. One whose reset has passed holds
 * nothing (its numbers are stale).
 */
export function tightWindow(windows: readonly ToolWindow[], now: number): { pct: number; until: number; label: string } | null {
  let best: { pct: number; until: number; label: string } | null = null;
  for (const w of windows) {
    if (w.usedPercent === null || !w.resetsAt) continue;
    const until = w.resetsAt * 1000;
    if (until <= now) continue;
    const pct = w.usedPercent;
    const tight = (pct >= HOLD_PCT && until - now <= HOLD_WITHIN_MS) || (pct >= FULL_PCT && until - now <= FULL_WITHIN_MS);
    if (tight && (!best || pct > best.pct)) best = { pct: Math.round(pct), until, label: w.label || w.kind };
  }
  return best;
}

/**
 * What to do with one piece of the crew's own work now: run it, or hold it until its tool's window starts over, with the line that
 * says so. Urgent work always runs.
 */
export function schedule(w: CrewWork, windows: readonly ToolWindow[], now: number, tz?: string): { run: true } | { run: false; until: number; line: string } {
  if (w.urgent) return { run: true };
  const t = tightWindow(windows, now);
  if (!t) return { run: true };
  const until = t.until + 60_000;
  return { run: false, until, line: `Held until ${clockWords(t.until, now, tz)}, your ${TOOL_NAMES[w.tool] ?? w.tool} limit resets then` };
}

/** Held work due to run at `now`: its window has started over. */
export const dueHeld = (held: readonly Held[], now: number) => held.filter((h) => h.until <= now);

/** The key a held piece of work is kept under: one per mate and routine or goal, so a slot held twice is held once. */
export const heldKey = (w: Pick<CrewWork, "mate" | "kind" | "id">) => `${w.mate}:${w.kind}:${w.id}`;
