import { describeCheckIn } from "./teammate-checkins.js";
import { cleanGoal, cleanStep, fmtNum, goalCheck, goalDue, goalLine, goalStatus, MAX_GOALS, MAX_READINGS, MAX_STEPS, openSteps, STATUS_WORDS, type Goal, type GoalStep } from "./teammate-goals.js";

/**
 * manage_goal (agent-mesh.ts GOAL_TOOL), what it does to a crew mate's goals: worked out apart from who may call it (app.ts checks
 * that, as manage_routine's), so it can be tested. Gives the goals to keep, or nothing when it changed nothing, and its answer.
 */
export interface GoalCall {
  /** The crew mate whose goals they are, by name. */
  name: string;
  /** Whether the caller is that crew mate: readings, steps and "stuck" are its own to keep. */
  own: boolean;
  now: number;
  /** This computer's zone, for a new goal's checks. */
  tz: string;
  newId: (prefix: string) => string;
}
export type GoalAnswer = { next?: Goal[]; output: string; isError?: true };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const err = (output: string): GoalAnswer => ({ output, isError: true });

/** Which goal a call means: by id, by title, by a word of it when only one has it, or the only one. */
export function pickGoal(goals: readonly Goal[], want: string): Goal | undefined {
  const w = want.toLowerCase();
  if (!w) return goals.filter((g) => !g.done).length === 1 ? goals.find((g) => !g.done) : goals.length === 1 ? goals[0] : undefined;
  const has = goals.filter((g) => g.title.toLowerCase().includes(w));
  return goals.find((g) => g.id === want) ?? goals.find((g) => g.title.toLowerCase() === w) ?? (has.length === 1 ? has[0] : undefined);
}

/** A step for the list and the answers: "[s1] Post the notes on X (waiting on the person's go)". */
const stepLine = (s: GoalStep) => `[${s.id}] ${s.text} (${s.state === "waiting" ? "waiting on the person's go" : s.state}${s.needs && s.state !== "waiting" ? ", needs the person's go" : ""})`;

export function goalCall(goals: readonly Goal[], args: Record<string, unknown>, c: GoalCall): GoalAnswer {
  const action = str(args.action);
  const list = [...goals];
  if (action === "list") {
    if (!list.length) return { output: `${c.name} has no goals yet.` };
    return { output: `${c.name}'s goals:\n${list.map((g) => `- ${goalLine(g, c.now)} · checked ${describeCheckIn(goalCheck({ ...g, off: undefined, done: undefined }))}${g.off ? " · paused" : ""}${g.done ? " · done" : ""}${g.metric ? `\n  Read from: ${g.metric}` : ""}${g.steps.length ? `\n  Steps: ${g.steps.slice(-6).map(stepLine).join("; ")}` : ""}`).join("\n")}` };
  }
  // What a goal is, as the page sends it (cleanGoal checks it).
  const given: Record<string, unknown> = {};
  for (const k of ["title", "unit", "metric", "due", "every", "direction"]) if (str(args[k])) given[k] = str(args[k]);
  // Its check's time is "time": "at" is a past reading's day (record).
  if (str(args.time)) given.at = str(args.time);
  if (typeof args.target === "number" || (typeof args.target === "string" && str(args.target))) given.target = args.target;
  if (typeof args.suggest === "boolean") given.suggest = args.suggest ? undefined : false;
  if (typeof args.act === "boolean") given.act = args.act ? undefined : false;
  if (given.at !== undefined) given.at = (given.at as string).padStart(5, "0");
  if (given.at !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(given.at as string)) return err(`"${str(args.time)}" isn't a time: give it as 24-hour HH:MM, like 09:00.`);
  if (given.due !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(given.due as string)) return err(`"${str(args.due)}" isn't a date: give it as YYYY-MM-DD.`);
  if (action === "create") {
    if (!given.title) return err("Give the goal a title, in the person's words.");
    if (list.filter((g) => !g.done).length >= MAX_GOALS) return err(`${c.name} has ${MAX_GOALS} goals, as many as a crew mate works toward at once. Finish, pause or delete one first.`);
    const same = list.find((g) => g.title.toLowerCase() === (given.title as string).toLowerCase() && !g.done);
    if (same) return err(`${c.name} already has the goal "${same.title}" [id ${same.id}]: change it with update.`);
    if (given.target !== undefined && !given.metric) return err("Say how to read the number (metric): the source and the window, exactly enough to read it again each check.");
    const made = cleanGoal({ every: "daily", tz: c.tz, ...given }, c.newId("g"), c.now);
    if (!made) return err("That isn't a goal: give its title, and how often to check it.");
    // Made inside today's check window: its first check is the next one (or now, asked), not one the clock adds on top.
    const g = ((slot) => (slot ? { ...made, last: slot } : made))(goalDue(made, new Date(c.now)));
    return { next: [...list, g], output: `${c.name} owns the goal "${g.title}" [id ${g.id}], checked ${describeCheckIn(goalCheck(g))}${g.due ? `, due ${g.due}` : ""}. It shows on ${c.name}'s Goals.${g.target !== undefined ? " Record the number now with action record." : ""}` };
  }
  const g = pickGoal(list, str(args.goal));
  if (!g) return err(list.length ? `Say which goal: ${list.map((x) => `"${x.title}" [id ${x.id}]`).join(", ")}.` : `${c.name} has no goals yet.`);
  const put = (to: Goal, output: string): GoalAnswer => ({ next: list.map((x) => (x.id === g.id ? to : x)), output });
  const mine = ["record", "steps", "step", "stuck"].includes(action);
  if (mine && !c.own) return err(`${g.title} is ${c.name}'s goal: its readings and steps are ${c.name}'s to keep. Tell ${c.name} what you found.`);
  if (mine && (g.done || g.off)) return err(`"${g.title}" is ${g.done ? "done" : "paused"}: nothing is kept on it until the person ${g.done ? "opens it again" : "turns it back on"}.`);
  switch (action) {
    case "record": {
      const value = typeof args.value === "number" ? args.value : Number(str(args.value).replace(/[,_\s]/g, ""));
      if (!Number.isFinite(value) || (typeof args.value !== "number" && !str(args.value))) return err("Give the number you read as value.");
      const note = str(args.note).slice(0, 120);
      // A past reading, from the source's own history (its first check, filling in the chart): a day before now, never after.
      const day = str(args.at);
      const past = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T12:00:00`) : NaN;
      if (day && !(past < c.now)) return err(`"${day}" isn't a past day: give it as YYYY-MM-DD, or leave it out for now.`);
      const readings = [...g.readings, { at: day ? past : c.now, value, ...(note ? { note } : {}) }].sort((a, b) => a.at - b.at).slice(-MAX_READINGS);
      // The number moved: what it said it had nothing new to try for is past.
      const moved = g.stuck && g.stuck.value !== undefined && value !== g.stuck.value;
      const next: Goal = { ...g, readings, ...(moved ? { stuck: undefined } : {}) };
      if (day) return put(next, `Recorded ${fmtNum(value)} for ${day} on "${g.title}".`);
      const was = g.readings.at(-1);
      return put(next, `Recorded ${fmtNum(value)}${g.unit ? ` ${g.unit}` : ""} for "${g.title}"${was ? ` (was ${fmtNum(was.value)})` : ""}: ${STATUS_WORDS[goalStatus(next, c.now)].toLowerCase()}.${g.target !== undefined && goalStatus(next, c.now) === "reached" ? " It reached its target: tell the person, who marks it done." : ""}`);
    }
    case "steps": {
      if (g.suggest === false) return err(`"${g.title}" is set not to suggest steps: only record where it stands.`);
      const raw = Array.isArray(args.steps) ? args.steps : [];
      if (!raw.length) return err("Give the steps: each a text, how you'd do it (why), and needs when it needs the person's go.");
      const declined = new Set(g.steps.filter((s) => s.state === "declined").map((s) => s.text.toLowerCase()));
      const steps = [...g.steps];
      const touched: GoalStep[] = [];
      const skipped: string[] = [];
      for (const r of raw.slice(0, 3)) {
        const s = cleanStep(r, c.newId("s"), c.now);
        if (!s) continue;
        if (declined.has(s.text.toLowerCase())) {
          skipped.push(s.text);
          continue;
        }
        // On a goal set to suggest only, nothing starts by itself; one that needs a go-ahead waits for it.
        const state = s.needs ? (s.state === "done" ? "done" : "waiting") : g.act === false && s.state === "doing" ? "suggested" : s.state === "waiting" ? "suggested" : s.state;
        // Done already: left as it is, not suggested again.
        if (steps.some((x) => x.text.toLowerCase() === s.text.toLowerCase() && x.state === "done")) {
          skipped.push(s.text);
          continue;
        }
        const at = steps.findIndex((x) => x.text.toLowerCase() === s.text.toLowerCase() && x.state !== "declined");
        const step: GoalStep = { ...s, state, ...(at >= 0 ? { id: steps[at]!.id, ...(steps[at]!.go ? { go: steps[at]!.go } : {}) } : {}) };
        if (at >= 0) steps[at] = step;
        else steps.push(step);
        touched.push(step);
      }
      if (!touched.length) return err(skipped.length ? `Done or declined already: ${skipped.map((x) => `"${x}"`).join(", ")}. Don't suggest it again.` : "Give each step a text.");
      return put({ ...g, steps: steps.slice(-MAX_STEPS) }, `Steps for "${g.title}", shown in the chat as a card: ${touched.map(stepLine).join("; ")}.${touched.some((s) => s.state === "waiting") ? " The ones waiting on the person's go have a button there: don't do them, nor ask again in words." : ""}${skipped.length ? ` Left out, as done or declined already: ${skipped.join("; ")}.` : ""}`);
    }
    case "step": {
      const id = str(args.step);
      const s = g.steps.find((x) => x.id === id) ?? g.steps.find((x) => x.text.toLowerCase() === id.toLowerCase());
      if (!s) return err(`"${g.title}" has no step "${id}". Its steps: ${openSteps(g).map(stepLine).join("; ") || "none open"}.`);
      const state = str(args.state);
      if (!["doing", "done", "waiting"].includes(state)) return err("Say its state: doing, done or waiting.");
      if (s.state === "declined") return err(`The person declined "${s.text}": leave it.`);
      if (s.needs && state === "doing" && !s.go) return err(`"${s.text}" needs the person's go, and they haven't given it: it waits on its card in the chat.`);
      if (g.act === false && state === "doing" && !s.go) return err(`On "${g.title}" the person starts each step: it waits for their go.`);
      return put({ ...g, steps: g.steps.map((x) => (x.id === s.id ? { ...x, state: state as GoalStep["state"], at: c.now } : x)) }, `"${s.text}" is ${state}.`);
    }
    case "stuck": {
      if (g.stuck) return { output: `You already said you have nothing new to try for "${g.title}": its checks stay quiet until the number moves or the person changes the goal.` };
      return put({ ...g, stuck: { at: c.now, ...(g.readings.at(-1) ? { value: g.readings.at(-1)!.value } : {}), ...(str(args.note) ? { note: str(args.note).slice(0, 200) } : {}) } }, `Noted: nothing new to try for "${g.title}". Say so in one line in your reply; its checks stay quiet until the number moves or the person changes the goal.`);
    }
    case "update": {
      const next = cleanGoal({ ...g, ...given }, g.id, c.now);
      if (!next) return err("That leaves the goal without a title.");
      const sched = next.every !== g.every || next.at !== g.at;
      // Changed by the person: what it was stuck on may be past.
      return put({ ...next, stuck: undefined, ...(sched ? { last: undefined } : {}) }, `Changed "${next.title}": ${goalLine(next, c.now)}.`);
    }
    case "pause":
      return put({ ...g, off: true }, `"${g.title}" is paused: not checked until it is resumed.`);
    case "resume":
      return put({ ...g, off: undefined, stuck: undefined }, `"${g.title}" is on again, checked ${describeCheckIn(goalCheck({ ...g, off: undefined }))}.`);
    case "done":
      return put({ ...g, done: c.now }, `"${g.title}" is done.`);
    case "delete":
      return { next: list.filter((x) => x.id !== g.id), output: `Deleted the goal "${g.title}".` };
    default:
      return err("Say which: list, create, record, steps, step, stuck, update, pause, resume, done or delete.");
  }
}
