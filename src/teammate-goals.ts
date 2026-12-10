import type { GoAhead } from "./guardrails.js";
import { checkInDue, cleanCheckIn, describeCheckIn, NO_UPDATE, type CheckIn } from "./teammate-checkins.js";

/**
 * A crew mate's goals (Arun, 2026-11-30: "next is other stuff to truly enhance capabilities of these crew mates as well like we did
 * with artifacts"): something it works toward on its own, within its rules, instead of only answering what it is given. A goal has
 * a number and where it is read from ("reach 1,500 downloads a week", "keep the docs issue queue under 5"), or none ("ship the
 * landing page by Friday"), an optional date, and a check on a schedule that runs as a routine does: asked of the mate in its own
 * chat, quiet when nothing changed. Each check it records the number (its readings, drawn as a chart) and, behind or seeing a
 * reason to act, suggests next steps; the ones that need no go-ahead it may do itself when the person allows it, the rest wait for
 * the person's go. A goal behind with nothing new to try says so once and stays quiet after, rather than trying the same again.
 *
 * Apart from teammates.ts so the page can read it too: it has no Node in it.
 */

/** One reading of a goal's number, as the mate recorded it. */
export interface GoalReading {
  at: number;
  value: number;
  /** What it read it from, or what moved it, in a few words. */
  note?: string;
}

/** Where a next step stands: suggested, being done, done, waiting on the person's go, or turned down by the person. */
export type StepState = "suggested" | "doing" | "done" | "waiting" | "declined";

export interface GoalStep {
  id: string;
  /** What it is, as a short line: "Add a Windows install section to the README". */
  text: string;
  /** Its second line: how it will be done, or why it waits ("I'll open a PR · no go-ahead needed"). */
  why?: string;
  state: StepState;
  /** The go-ahead it needs (guardrails.ts): set, the mate never does it before the person says go. */
  needs?: GoAhead;
  /** The word on its go button, for one waiting on the person: "Post it". "Go ahead" when not said. */
  button?: string;
  at: number;
  /**
   * The person said go on it, from its card: the one go-ahead of its kind the mate asks for next is answered yes as them, once,
   * within GO_FOR_MS (app.ts trustAnswer), so they aren't asked twice for what they just pressed. `used` once it was.
   */
  go?: { at: number; used?: true };
}

export interface Goal {
  id: string;
  /** In the person's words: "Reach 1,500 downloads a week". */
  title: string;
  /** The number to reach or stay under; none for a goal that is done or not ("ship the landing page"). */
  target?: number;
  /** "up": reach at least the target; "down": stay at most at it. */
  direction?: "up" | "down";
  /** What the number counts, said after it: "downloads a week". */
  unit?: string;
  /** How to read the number, in the person's words: "GitHub release downloads of splashxmoon/friday-code, last 7 days". */
  metric?: string;
  /** YYYY-MM-DD, the day it is due by. */
  due?: string;
  /** Its check's schedule, as a routine's (CheckIn): how often, at what time, on which days, in which zone, and the last slot it ran in. */
  every: CheckIn["every"];
  at: string;
  days: number[];
  hours?: number;
  tz: string;
  last?: string;
  /** false: it doesn't suggest next steps. Absent, it does. */
  suggest?: false;
  /** false: it doesn't do the steps that need no go-ahead by itself, it only suggests them. Absent, it does them. */
  act?: false;
  /** Paused: kept, not checked. */
  off?: true;
  /** Marked done by the person (or reached and closed): when. Not checked any more. */
  done?: number;
  readings: GoalReading[];
  steps: GoalStep[];
  /** Behind with nothing new to try, as the mate said: when, and the number then. Cleared when the number moves or the goal changes. */
  stuck?: { at: number; value?: number; note?: string };
  created: number;
}

export const MAX_GOALS = 3;
export const MAX_READINGS = 60;
export const MAX_STEPS = 20;
/** How long the person's go on a step answers the go-ahead it needs (GoalStep.go). */
export const GO_FOR_MS = 2 * 3_600_000;
/** What starts a goal check asked of a mate (goalCheckText); read as a check-in everywhere a check-in is (teammate-checkins.ts isCheckIn). */
export const GOAL_MARK = "[Goal] ";

const GO_AHEADS: readonly GoAhead[] = ["outside", "ship", "delete", "money", "keys", "computer", "takeover", "safety"];
const STATES: readonly StepState[] = ["suggested", "doing", "done", "waiting", "declined"];
const line = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" ? Number(v.replace(/[,_\s]/g, "")) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};

/** A step as the page or the mate sent it, checked; null when it isn't one. */
export function cleanStep(v: unknown, id: string, now = Date.now()): GoalStep | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Record<string, unknown>;
  const text = line(s.text, 200);
  if (!text) return null;
  const needs = GO_AHEADS.includes(s.needs as GoAhead) ? (s.needs as GoAhead) : undefined;
  // One that needs a go-ahead never stands as "doing" before the person said go.
  let state = STATES.includes(s.state as StepState) ? (s.state as StepState) : "suggested";
  const go = s.go && typeof s.go === "object" && typeof (s.go as { at?: unknown }).at === "number" ? { at: (s.go as { at: number }).at, ...((s.go as { used?: unknown }).used === true ? { used: true as const } : {}) } : undefined;
  if (needs && state === "doing" && !go) state = "waiting";
  const why = line(s.why, 200);
  const button = line(s.button, 20);
  return {
    id: typeof s.id === "string" && /^[\w-]{2,24}$/.test(s.id) ? s.id : id,
    text,
    ...(why ? { why } : {}),
    state,
    ...(needs ? { needs } : {}),
    ...(button ? { button } : {}),
    at: typeof s.at === "number" ? s.at : now,
    ...(go ? { go } : {}),
  };
}

/** A goal as the page or the mate sent it, checked; null when it isn't one. Its readings and steps kept to the newest. */
export function cleanGoal(v: unknown, id: string, now = Date.now()): Goal | null {
  if (!v || typeof v !== "object") return null;
  const g = v as Record<string, unknown>;
  const title = line(g.title, 120);
  if (!title) return null;
  // Its schedule, checked as a routine's is.
  const sched = cleanCheckIn({ text: "goal", every: g.every ?? "daily", at: g.at, days: g.days, hours: g.hours, tz: g.tz, last: g.last }, id);
  if (!sched) return null;
  const target = num(g.target);
  const unit = line(g.unit, 40);
  const metric = typeof g.metric === "string" ? g.metric.trim().slice(0, 400) : "";
  const due = typeof g.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(g.due) && !Number.isNaN(Date.parse(g.due)) ? g.due : undefined;
  const readings = (Array.isArray(g.readings) ? g.readings : []).flatMap((r): GoalReading[] => {
    if (!r || typeof r !== "object") return [];
    const x = r as Record<string, unknown>;
    const value = num(x.value);
    if (value === undefined || typeof x.at !== "number") return [];
    const note = line(x.note, 120);
    return [{ at: x.at, value, ...(note ? { note } : {}) }];
  });
  const steps = (Array.isArray(g.steps) ? g.steps : []).flatMap((s, i) => cleanStep(s, `s${i}`, now) ?? []);
  const stuck = g.stuck && typeof g.stuck === "object" && typeof (g.stuck as { at?: unknown }).at === "number" ? (g.stuck as Goal["stuck"]) : undefined;
  return {
    id: typeof g.id === "string" && /^[\w-]{4,24}$/.test(g.id) ? g.id : id,
    title,
    ...(target !== undefined ? { target, direction: g.direction === "down" ? ("down" as const) : ("up" as const) } : {}),
    ...(unit ? { unit } : {}),
    ...(metric ? { metric } : {}),
    ...(due ? { due } : {}),
    every: sched.every,
    at: sched.at,
    days: sched.days,
    ...(sched.hours ? { hours: sched.hours } : {}),
    tz: sched.tz,
    ...(sched.last ? { last: sched.last } : {}),
    ...(g.suggest === false ? { suggest: false as const } : {}),
    ...(g.act === false ? { act: false as const } : {}),
    ...(g.off === true ? { off: true as const } : {}),
    ...(typeof g.done === "number" ? { done: g.done } : {}),
    readings: readings.sort((a, b) => a.at - b.at).slice(-MAX_READINGS),
    steps: steps.slice(-MAX_STEPS),
    ...(stuck ? { stuck: { at: stuck.at, ...(typeof stuck.value === "number" ? { value: stuck.value } : {}), ...(line(stuck.note, 200) ? { note: line(stuck.note, 200) } : {}) } } : {}),
    created: typeof g.created === "number" ? g.created : now,
  };
}

/** A goal's check as a routine, for checkInDue and describeCheckIn. */
export const goalCheck = (g: Goal): CheckIn => ({ id: g.id, text: g.title, every: g.every, at: g.at, days: g.days, ...(g.hours ? { hours: g.hours } : {}), tz: g.tz, ...(g.last ? { last: g.last } : {}), ...(g.off || g.done ? { off: true as const } : {}) });

/** The slot a goal's check is due in at `now`, or null: paused, done, or not its time. Once per slot, as a routine. */
export function goalDue(g: Goal, now: Date): string | null {
  const slot = checkInDue(goalCheck(g), now);
  return slot && slot !== g.last ? slot : null;
}

export type GoalStatus = "new" | "on-track" | "behind" | "reached" | "done" | "paused";
export const STATUS_WORDS: Record<GoalStatus, string> = { new: "No reading yet", "on-track": "On track", behind: "Behind", reached: "Reached", done: "Done", paused: "Paused" };

/** The end of its due day, in ms, or null when it has none. */
const dueAt = (g: Pick<Goal, "due">): number | null => (g.due ? Date.parse(`${g.due}T23:59:59`) : null);

/** Whole days from `now` to its due day (0 on the day, negative once past), or null. */
export function daysLeft(g: Pick<Goal, "due">, now = Date.now()): number | null {
  const at = dueAt(g);
  return at === null ? null : Math.floor((at - now) / 86_400_000);
}

export const latest = (g: Pick<Goal, "readings">): GoalReading | undefined => g.readings.at(-1);

/**
 * How a goal stands, from its readings against its target and the time left: a number to reach is on track while it is at or above
 * a straight line from its first reading to the target on the due day (with no date, while it isn't falling); one to stay under,
 * while it is under. One with no number is on track until its day passes. Behind with nothing new to try (stuck) is behind.
 */
export function goalStatus(g: Goal, now = Date.now()): GoalStatus {
  if (g.done) return "done";
  if (g.off) return "paused";
  const v = latest(g);
  const left = daysLeft(g, now);
  if (g.target === undefined) return (left !== null && left < 0) || g.stuck ? "behind" : "on-track";
  if (!v) return left !== null && left < 0 ? "behind" : "new";
  if (g.direction === "down") return v.value <= g.target ? (g.stuck ? "behind" : "on-track") : "behind";
  if (v.value >= g.target) return "reached";
  if (g.stuck || (left !== null && left < 0)) return "behind";
  const first = g.readings[0]!;
  const end = dueAt(g);
  if (end !== null && end > first.at) {
    const expected = first.value + (g.target - first.value) * Math.min(1, Math.max(0, (now - first.at) / (end - first.at)));
    // A little under the line is still on track: a day's numbers wobble.
    return v.value >= expected - Math.abs(g.target - first.value) * 0.05 ? "on-track" : "behind";
  }
  const before = g.readings.at(-2);
  return before && v.value < before.value ? "behind" : "on-track";
}

/** How far along it is, 0 to 1, for its bar: the number against the target (under the target for one to stay under is full). */
export function progress(g: Goal): number | null {
  const v = latest(g);
  if (g.target === undefined) return g.done ? 1 : null;
  if (!v) return 0;
  if (g.direction === "down") return v.value <= g.target ? 1 : Math.max(0, Math.min(1, g.target / v.value));
  return g.target <= 0 ? 1 : Math.max(0, Math.min(1, v.value / g.target));
}

/** The change in its number over the last week, as a fraction ("+9% this week"), or null when there is no reading a week back. */
export function weekChange(g: Pick<Goal, "readings">, now = Date.now()): number | null {
  const v = latest(g);
  if (!v || g.readings.length < 2) return null;
  const back = g.readings.findLast((r) => r.at <= now - 6.5 * 86_400_000) ?? g.readings[0]!;
  if (back === v || back.value === 0) return null;
  return (v.value - back.value) / Math.abs(back.value);
}

/** "1,182", "4.5": a number as the page and the note say it. */
export const fmtNum = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** "reach 1,500 downloads a week", "stay under 5 open issues", or "": its target in words. */
export const targetWords = (g: Pick<Goal, "target" | "direction" | "unit">) => (g.target === undefined ? "" : `${g.direction === "down" ? "stay at or under" : "reach"} ${fmtNum(g.target)}${g.unit ? ` ${g.unit}` : ""}`);

/** Steps the person still has a part in or the mate is on: not done or declined. */
export const openSteps = (g: Pick<Goal, "steps">) => g.steps.filter((s) => s.state !== "done" && s.state !== "declined");

/** A goal in a line, for the mate's note and its list: "Reach 1,500 downloads a week [id g1] · 1,182 now · on track · due 2027-01-01". */
export function goalLine(g: Goal, now = Date.now()): string {
  const v = latest(g);
  const st = goalStatus(g, now);
  return `"${g.title}" [id ${g.id}]${g.target !== undefined ? ` · ${targetWords(g)}` : ""}${v ? ` · ${fmtNum(v.value)} now` : g.target !== undefined ? " · no reading yet" : ""} · ${STATUS_WORDS[st].toLowerCase()}${g.due ? ` · due ${g.due}` : ""}${g.stuck && !g.done ? " · you said you had nothing new to try" : ""}`;
}

/**
 * What a mate's standing note says of its goals: each one, where it stands, and how far it may go on its own toward them. Nothing
 * when it has none (or none it is working on), so a mate without goals reads as it always did.
 */
export function goalsNote(goals: readonly Goal[] | undefined): string {
  const live = (goals ?? []).filter((g) => !g.done && !g.off);
  if (!live.length) return "";
  return [
    // Only what changes when the person changes a goal: the numbers lead the turn instead (goalsNow), so the note stays the same
    // turn after turn and its tool keeps its cache.
    `Your goals, set by the person: ${live.map((g) => `"${g.title}" [id ${g.id}]${g.target !== undefined ? ` (${targetWords(g)})` : ""}${g.due ? `, due ${g.due}` : ""}${g.act === false ? ", suggest only" : ""}`).join("; ")}. Where each stands now comes with your turns.`,
    "Toward these you may act on your own, which is the one exception to never starting work of your own accord: on each goal check (and when you see a reason in your other work), record the number with manage_goal (action record), and when it is behind or you see a reason to act, suggest up to three concrete next steps with manage_goal (action steps). " +
      `${live.some((g) => g.act !== false) ? "Steps that need no go-ahead (drafts, pull requests from your own branch, tables in Work, research) you may do yourself on a goal that allows it: mark them doing, then done. " : ""}` +
      "A step that needs a go-ahead (posting or sending as the person, shipping or merging, deleting what isn't yours, money, keys or access, the computer outside your folders) you never do before the person says go: give it its needs and leave it waiting. When they press go on a step, that is their answer: do it then, without asking again (for words that go out as them, show the exact words with propose_send first). Never suggest a step they declined again. Behind with nothing new to try, say so once with manage_goal (action stuck) and stop: don't try the same things again.",
  ].join("\n");
}

/** Where its goals stand now, leading its turn when that changes (app.ts noteOn): "" when it has none it is working on. */
export function goalsNow(goals: readonly Goal[] | undefined, now = Date.now()): string {
  const live = (goals ?? []).filter((g) => !g.done && !g.off);
  return live.length ? `[Friday] Your goals now: ${live.map((g) => goalLine(g, now)).join("; ")}.` : "";
}

/** What a mate is told when a goal's check is due: read the number, record it, suggest or do the next steps, quiet if nothing changed. */
export function goalCheckText(g: Goal, now = Date.now(), missed?: { due: string; now: string }): string {
  const v = latest(g);
  const left = daysLeft(g, now);
  const open = openSteps(g);
  const declined = g.steps.filter((s) => s.state === "declined");
  const parts = [
    `${GOAL_MARK}Check on your goal "${g.title}"${g.target !== undefined ? `: ${targetWords(g)}` : ""}${g.due ? `, due ${g.due}${left !== null ? ` (${left < 0 ? `${-left} days past` : left === 0 ? "today" : `${left} days left`})` : ""}` : ""}.`,
    g.target !== undefined
      ? `Read the number${g.metric ? `: ${g.metric}` : ""}, then record it with manage_goal (action record, goal "${g.id}").${v ? ` Last reading: ${fmtNum(v.value)} on ${new Date(v.at).toISOString().slice(0, 10)}.` : " There is no reading yet."}`
      : `Look at where it stands${g.metric ? ` (${g.metric})` : ""}. When it is done, say so: the person marks it done.`,
    `Where it stands: ${STATUS_WORDS[goalStatus(g, now)].toLowerCase()}.`,
    ...(open.length ? [`Steps not finished: ${open.map((s) => `[${s.id}] ${s.text} (${s.state}${s.needs ? `, needs the person's go` : ""})`).join("; ")}. Update them with manage_goal (action step).`] : []),
    ...(declined.length ? [`The person declined: ${declined.map((s) => s.text).join("; ")}. Don't suggest these again.`] : []),
    g.suggest === false ? "Don't suggest steps for this goal: only record where it stands." : "If it is behind, or you see a reason to act, suggest up to three next steps with manage_goal (action steps), each saying how you'd do it, and whether it needs the person's go.",
    g.suggest === false ? "" : g.act === false ? "Don't do the steps yourself on this goal: the person starts each one." : "Do the steps that need no go-ahead yourself, marking each doing, then done. The rest wait for the person's go.",
    ...(g.stuck ? [`On ${new Date(g.stuck.at).toISOString().slice(0, 10)} you said you had nothing new to try${g.stuck.note ? ` (${g.stuck.note})` : ""}. Unless the number moved or something new came up, record the number and reply ${NO_UPDATE}.`] : ["If it is behind and you have nothing new to try, say so once with manage_goal (action stuck) and in one line here."]),
  ].filter(Boolean);
  return `${parts.join(" ")}${missed ? `\n\n(It was due at ${missed.due}, while this computer was asleep; it runs now, at ${missed.now}. Say so in a few words when you report.)` : ""}\n\n(Your ${describeCheckIn(goalCheck({ ...g, off: undefined, done: undefined }))} goal check, set by the person. Lead with the number and what changed, in a few lines; show your steps with the tool, not as a list here. If nothing changed since the last check, reply with exactly ${NO_UPDATE} and nothing else.)`;
}

/** A goal check asked of a mate, as it reads it. */
export const isGoalCheck = (text: string) => text.startsWith(GOAL_MARK);

/** "daily check", "weekday check", "check every 4 hours": a goal check's schedule, short, for the why label on its reply. */
export function checkWord(text: string): string {
  const every = /\(Your (.+?) goal check, set by/.exec(text)?.[1] ?? "";
  if (/^every day/.test(every)) return "daily check";
  if (/^every weekday/.test(every)) return "weekday check";
  if (every === "every hour") return "hourly check";
  if (/^every \d+ hours$/.test(every)) return `check ${every}`;
  if (/^every \w+day/.test(every)) return "weekly check";
  return "check";
}

/**
 * What the person's go on a step says to the mate, as their own message: the step in a line (what the chat shows), then what it
 * means. Their press is the answer, so the mate does it without asking again (Arun's go-ahead rules hold: the go-ahead it needs is
 * answered once, app.ts trustAnswer).
 */
export const stepGoText = (g: Pick<Goal, "title">, s: Pick<GoalStep, "id" | "text" | "needs">) =>
  `Go ahead: ${s.text.replace(/[.\s]+$/, "")}.\n\n(Step ${s.id} of your goal "${g.title}". This is my go for it: do it now${
    // Words that go out as the person are theirs to read first: the press says go, the draft's Send says these words.
    s.needs === "outside" ? ". It speaks for me, so show me the exact words with propose_send first, and send them once I press Send there; don't ask me anything else about it" : `, without asking me again${s.needs ? " (the go-ahead it needs is answered yes for you, once)" : ""}`
  }, then mark it done with manage_goal.)`;

/** Go-aheads a step's go answers once by itself (app.ts trustAnswer): all but speaking for the person, whose words they see first. */
export const goAnswers = (needs: GoAhead) => needs !== "outside";

/** The person's go on a goal step (stepGoText), as the chat reads it: its first line only. */
export const isStepGo = (text: string) => text.startsWith("Go ahead: ") && /\n\n\(Step [\w-]+ of your goal "/.test(text);

/**
 * The next steps a reply suggested (manage_goal, action steps), for its card in the chat: which goal (as the mate named it) and the
 * steps' texts, from each call that went through. The card reads where they stand now from the mate's record.
 */
export function stepsOfReply(calls: readonly { id: string; name: string; arguments: string }[], failed: (id: string) => boolean): { goal: string; texts: string[] }[] {
  const out: { goal: string; texts: string[] }[] = [];
  for (const c of calls) {
    if (!/(^|__)manage_goal$/.test(c.name) || failed(c.id)) continue;
    let a: Record<string, unknown> = {};
    try {
      a = JSON.parse(c.arguments || "{}") as Record<string, unknown>;
    } catch {
      continue;
    }
    if (a.action !== "steps" || !Array.isArray(a.steps)) continue;
    const texts = a.steps.flatMap((s) => (s && typeof s === "object" && typeof (s as { text?: unknown }).text === "string" ? [(s as { text: string }).text.replace(/\s+/g, " ").trim().toLowerCase()] : []));
    const goal = typeof a.goal === "string" ? a.goal : "";
    const had = out.find((x) => x.goal === goal);
    if (had) had.texts.push(...texts.filter((t) => !had.texts.includes(t)));
    else if (texts.length) out.push({ goal, texts });
  }
  return out;
}

/** What its Goals row says it stands at: "1 on track", "1 on track · 1 behind", or "None". */
export function goalsNowWords(goals: readonly Goal[] | undefined, now = Date.now()): string {
  const live = (goals ?? []).filter((g) => !g.done);
  if (!live.length) return "None";
  const count = new Map<GoalStatus, number>();
  for (const g of live) count.set(goalStatus(g, now), (count.get(goalStatus(g, now)) ?? 0) + 1);
  return [...count].map(([st, n]) => `${n} ${STATUS_WORDS[st].toLowerCase()}`).join(" · ");
}
