import { describeWake, nextRun, type CheckIn } from "./teammate-checkins.js";
import { goalCheck, type Goal } from "./teammate-goals.js";

/**
 * The crew's timeline (Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY AGENTS"; spec 24 wave 4, "You
 * always know"): one row a crew mate, three things about it. Now: its live step. Next: what it does next and when (a message
 * queued for it, a routine at a time, a goal's check, what wakes it, work held for the plan's limit). Overnight: since the evening
 * before, what it finished, what it drafted for the person, and what waits on them. Built from what the server already reads
 * (team-views.ts, the routines, the scheduler's holds), no model call. No Node in here: the page reads the types.
 */

export type NextKind = "queued" | "routine" | "goal" | "wake" | "held";
export interface TimelineNext {
  kind: NextKind;
  /** "Stand-up", "Check the docs queue", "3 messages". */
  title: string;
  /** When (ms), where it has one. */
  at?: number;
  /** One line said as is: "Held until 3:00, your Claude limit resets then". */
  line?: string;
}

export interface TimelineDone {
  text: string;
  at: number;
  sid: string;
}

export interface TimelineRow {
  id: string;
  name: string;
  look?: string;
  lane: string;
  status: "working" | "waiting" | "idle" | "offline" | "limited" | "stopped";
  /** Its live step, or what it did last. */
  now: string;
  /** Soonest first; held work leads (it says why it waits). */
  next: TimelineNext[];
  overnight: { done: TimelineDone[]; drafted: number; blocked: number; failed: number };
}

export interface Timeline {
  /** Where Overnight starts (ms): 6 pm the evening before, in this computer's day. */
  since: number;
  rows: TimelineRow[];
}

/** Overnight starts at 6 pm the evening before `now`, in the zone the offset is for (minutes east of UTC, as Date gives). */
export function overnightSince(now: number, tzOffsetMin = -new Date(now).getTimezoneOffset()): number {
  const local = now + tzOffsetMin * 60_000;
  const midnight = local - (local % 86_400_000);
  return midnight - 6 * 3_600_000 - tzOffsetMin * 60_000;
}

/** A run as the timeline reads it (teammates.ts MateRun, as much as it needs). */
export interface RunLike {
  sid: string;
  startedAt: number;
  endedAt: number | null;
  outcome: "done" | "waiting" | "error" | "running" | "stopped";
  said: string;
}

/** Work held for the plan's window (plan-scheduler.ts), for a mate. */
export interface HeldLike {
  mate: string;
  title: string;
  until: number;
  line: string;
}

export interface TimelineMate {
  id: string;
  name: string;
  look?: string;
  lane: string;
  status: TimelineRow["status"];
  line: string;
  queued: number;
  checkins?: CheckIn[];
  goals?: Goal[];
}

/** A run's last words as one line: its first sentence with words in it, no markdown. */
export function doneLine(said: string): string {
  const line = said
    .split("\n")
    .filter((l) => !/^\s*#/.test(l) && !/^\s*NO_UPDATE\W*$/.test(l))
    .map((l) => l.replace(/[#>*_`|]/g, "").replace(/^\s*[-+]\s+/, "").trim())
    .find((l) => /\w/.test(l));
  if (!line) return "";
  const first = /^(.{12,}?[.!?])(\s|$)/.exec(line)?.[1] ?? line;
  return first.length > 120 ? `${first.slice(0, 119)}…` : first;
}

/**
 * One crew mate's row. `runs`: its runs everywhere it works, any order; `drafted`: cards it drew for the person to send or approve
 * since Overnight began; `blocked`: what waits on the person from it now; `held`: its work the scheduler holds.
 */
export function timelineRow(m: TimelineMate, o: { runs: readonly RunLike[]; drafted: number; blocked: number; held: readonly HeldLike[]; since: number; now: number }): TimelineRow {
  const next: TimelineNext[] = [];
  for (const h of o.held.filter((x) => x.mate === m.id)) next.push({ kind: "held", title: h.title, at: h.until, line: h.line });
  if (m.queued > 0) next.push({ kind: "queued", title: m.queued === 1 ? "1 message waiting" : `${m.queued} messages waiting` });
  const at = new Date(o.now);
  for (const c of m.checkins ?? []) {
    if (c.off) continue;
    if (c.on) continue;
    const t = nextRun(c, at);
    if (t) next.push({ kind: "routine", title: c.name || c.text.split("\n")[0]!.slice(0, 60), at: t.getTime() });
  }
  for (const g of m.goals ?? []) {
    if (g.off || g.done) continue;
    const t = nextRun(goalCheck(g), at);
    if (t) next.push({ kind: "goal", title: g.title, at: t.getTime() });
  }
  const wakes = (m.checkins ?? []).filter((c) => c.on && !c.off);
  if (wakes.length) next.push({ kind: "wake", title: wakes.length === 1 ? describeWake(wakes[0]!.on!) : `Wakes on ${wakes.length} things`, line: wakes.length > 1 ? wakes.map((c) => describeWake(c.on!)).join(" · ") : undefined });
  const order: Record<NextKind, number> = { held: 0, queued: 1, routine: 2, goal: 2, wake: 3 };
  next.sort((a, b) => order[a.kind] - order[b.kind] || (a.at ?? Infinity) - (b.at ?? Infinity));
  const ended = o.runs.filter((r) => r.endedAt !== null && r.endedAt >= o.since && r.endedAt <= o.now);
  const done = ended
    .filter((r) => r.outcome === "done")
    .map((r) => ({ text: doneLine(r.said), at: r.endedAt!, sid: r.sid }))
    .filter((d) => d.text)
    .sort((a, b) => b.at - a.at);
  return {
    id: m.id,
    name: m.name,
    ...(m.look ? { look: m.look } : {}),
    lane: m.lane,
    status: m.status,
    now: m.line,
    next,
    overnight: { done, drafted: o.drafted, blocked: o.blocked, failed: ended.filter((r) => r.outcome === "error").length },
  };
}

/** The Overnight cell's title: "3 done · 1 drafted · 1 needs you", or "Quiet" with nothing to say. */
export function overnightWords(o: TimelineRow["overnight"]): string {
  const parts = [o.done.length && `${o.done.length} done`, o.drafted && `${o.drafted} drafted`, o.blocked && `${o.blocked} needs you`, o.failed && `${o.failed} failed`].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Quiet";
}
