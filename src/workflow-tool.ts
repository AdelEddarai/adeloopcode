import type { MeshResult } from "./agent-mesh.js";
import type { TeamWorkflows } from "./team-workflows.js";
import {
  DEFAULT_TRIES,
  describeTrigger,
  isGate,
  LEAD,
  MAX_STEPS,
  packSteps,
  stepTitle,
  TEAM_ROOM,
  workflowChecks,
  type StepKind,
  type Workflow,
  type WorkflowStep,
  type WorkflowTrigger,
} from "./team-workflow-model.js";
import type { EngineMode } from "./types.js";

/**
 * manage_workflow (agent-mesh.ts WORKFLOW_TOOL): a crew mate builds, changes and runs the crew's workflows itself, one call at a
 * time, while the person watches its steps arrive on the canvas (Arun, 2026-11-30: "show the agents actually working and components
 * appearing real time instead of just code being written"). The same workflows the Automations page keeps (team-workflows.ts),
 * saved through the same cleaning; each change keeps who made it (Workflow.edited) for the canvas's pointer.
 *
 * Who may change what is manage_routine's rule: nothing from plan mode or from a session another agent started, and no step for a
 * crew mate that may do more than the asker may. A mate deletes only the workflows it made; the rest are the person's.
 */

export interface WorkflowToolDeps {
  flows: TeamWorkflows;
  mates: () => Promise<{ id: string; name: string; role: string; mode?: EngineMode }[]>;
  rooms: () => Promise<{ id: string; name: string; lanes: Record<string, string>; thread?: unknown }[]>;
  /** The crew mate on this lane, if it is one. */
  place: (sid: string, lane: string) => Promise<{ id: string } | null>;
  /** How far the asker may go: its mode, and whether another agent started its session. */
  asker: (sid: string, lane: string) => Promise<{ mode: EngineMode; agentStarted: boolean }>;
  modeRank: Record<EngineMode, number>;
  tz: () => string;
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const s = (v: unknown, max = 4000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const uid = () => Math.random().toString(36).slice(2, 10);
const err = (output: string): MeshResult => ({ output, isError: true });

export async function workflowTool(d: WorkflowToolDeps, sid: string, lane: string, args: Record<string, unknown>): Promise<MeshResult> {
  const action = s(args.action);
  const [mates, rooms, all, me, who] = await Promise.all([d.mates(), d.rooms(), d.flows.list(), d.place(sid, lane), d.asker(sid, lane)]);
  const crew = mates.map((m) => m.name).join(", ") || "nobody yet";
  const nameOf = (id: string) => (id === LEAD ? "the lead" : (mates.find((m) => m.id === id)?.name ?? "someone who left"));
  const roomOf = (id: string) => (id === TEAM_ROOM ? "the Crew room" : (rooms.find((r) => r.id === id)?.name ?? ""));
  const said = (w: Workflow) => describeTrigger(w.trigger, { mate: nameOf, room: roomOf });
  const list = () => all.map((w) => `- ${w.name} [id ${w.id}] · ${w.on ? "on" : "off"} · ${said(w)} · ${w.steps.length} step${w.steps.length === 1 ? "" : "s"}`).join("\n");
  if (action === "list") return { output: all.length ? `The crew's workflows:\n${list()}` : "The crew has no workflows yet. Make one with action create." };

  const want = s(args.workflow, 120).toLowerCase();
  const pick = () => all.find((w) => w.id === s(args.workflow, 40)) ?? all.find((w) => w.name.toLowerCase() === want) ?? (want ? ((m) => (m.length === 1 ? m[0] : undefined))(all.filter((w) => w.name.toLowerCase().includes(want))) : all.length === 1 ? all[0] : undefined);
  const describe = (w: Workflow) => {
    const steps = packSteps(w.steps);
    const checks = workflowChecks(w, { mates, rooms: rooms.filter((r) => !r.thread).map((r) => ({ id: r.id, name: r.name, members: Object.keys(r.lanes) })), workflows: all });
    const lines = steps.map((x, i) => `${i + 1}. ${x.kind === "approve" ? "The person's OK" : x.kind === "check" ? `Check by ${x.mate ? nameOf(x.mate) : "nobody yet"}` : x.mate ? nameOf(x.mate) : "Nobody yet"}${steps.filter((y) => y.col === x.col).length > 1 ? " (alongside)" : ""}: ${stepTitle(x, i + 1)}`);
    const fix = checks.filter((c) => c.level === "fix");
    return `"${w.name}" [id ${w.id}] · ${w.on ? "on" : "off"} · ${said(w)}\n${lines.join("\n") || "No steps yet."}\nThen: ${[w.outcomes.brief && "a brief in the room", w.outcomes.notify && "the person told", w.outcomes.pr && "one pull request"].filter(Boolean).join(", ") || "nothing"}.\n${fix.length ? `Not ready yet: ${fix.map((c) => c.text).join("; ")}.` : "Ready to run."}`;
  };
  if (action === "get") {
    const w = pick();
    return w ? { output: describe(w) } : err(`There's no workflow "${s(args.workflow)}".${all.length ? `\n${list()}` : ""}`);
  }

  if (who.mode === "plan") return err("You're in plan mode: you can list and read workflows, not make, change or run them. Say what you'd set up, and let the person do it.");
  if (who.agentStarted) return err("This session was started by another agent, and doesn't change workflows. Tell the agent that started it what you'd set up.");

  /** A crew mate named in a step, by name: "lead" for the room's lead, "me" for the asker when it is a crew mate. */
  const mateId = (v: unknown): string | { error: string } => {
    const n = s(v, 60).replace(/^@/, "").toLowerCase();
    if (!n) return "";
    if (n === "lead" || n === "the lead") return LEAD;
    if ((n === "me" || n === "myself" || n === "you") && me) return me.id;
    const m = mates.find((x) => x.name.toLowerCase() === n || x.id === n);
    return m ? m.id : { error: `There's no crew mate called ${s(v, 60)}. The crew: ${crew}.` };
  };
  /** A step for a crew mate that may do more than the asker: the person's to set, as its routines are. */
  const stronger = (id: string) => ((m) => (m && me?.id !== m.id && d.modeRank[m.mode ?? "full"] > d.modeRank[who.mode] ? m : null))(mates.find((x) => x.id === id));
  const kindOf = (v: unknown): StepKind => (v === "check" || v === "approve" ? v : "do");
  const step = (a: Record<string, unknown>, col: number, before: WorkflowStep[]): WorkflowStep | { error: string } => {
    const kind = kindOf(a.kind);
    const id = kind === "approve" ? "" : mateId(a.mate);
    if (typeof id === "object") return id;
    const m = id ? stronger(id) : null;
    if (m) return { error: `${m.name} may do more than you may (${m.mode ?? "full"}, you ${who.mode}), so a step for it is the person's to add.` };
    const does = s(a.does) || (kind === "approve" ? "Is this ready to go on?" : "");
    if (!does && kind !== "approve") return { error: "Say what the step does: a complete instruction, as you'd give it to that crew mate." };
    // A check or the person's OK sends the work back to the last step before it that does work, as the canvas's "+" does.
    const back = kind === "do" ? undefined : before.filter((x) => !isGate(x)).at(-1);
    const gate = kind === "do" ? {} : { kind, ifNot: back ? ("back" as const) : ("stop" as const), ...(back ? { back: back.id } : {}), tries: DEFAULT_TRIES };
    return { id: uid(), mate: kind === "check" ? id || LEAD : id, does, owns: kind === "do" && Array.isArray(a.owns) ? a.owns.map((o) => s(o, 300)).filter(Boolean).slice(0, 20) : [], col, ...gate };
  };
  const trigger = (v: unknown): WorkflowTrigger | { error: string } | undefined => {
    if (v === undefined || v === null) return undefined;
    const t = (typeof v === "string" ? { kind: v } : v) as Record<string, unknown>;
    const k = s(t.kind);
    if (k === "manual" || !k) return { kind: "manual" };
    if (k === "webhook") return { kind: "webhook", secret: "" };
    if (k === "teammate") {
      const id = mateId(t.mate);
      if (typeof id === "object") return id;
      if (!id || id === LEAD) return { error: "Say whose finished work starts it: trigger.mate, a crew mate's name." };
      return { kind: "teammate", mate: id, on: t.on === "task" ? "task" : "turn" };
    }
    if (k === "board") {
      const n = s(t.room, 80).toLowerCase();
      const r = !n || n === "crew" || n === "the crew room" || n === "crew room" ? null : rooms.find((x) => !x.thread && x.name.toLowerCase() === n);
      if (n && !r && !["crew", "crew room", "the crew room"].includes(n)) return { error: `There's no room called ${s(t.room, 80)}.` };
      return { kind: "board", room: r?.id ?? TEAM_ROOM };
    }
    if (k === "schedule") {
      const every = s(t.every) || "weekdays";
      const at = s(t.at) ? s(t.at).padStart(5, "0") : "09:00";
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) return { error: `"${s(t.at)}" isn't a time: give it as 24-hour HH:MM, like 09:00.` };
      const days = Array.isArray(t.days) ? t.days.map((x) => DAYS.indexOf(String(x).slice(0, 3).toLowerCase())).filter((x) => x >= 0) : [];
      const schedule = every === "hourly" ? { every: "hourly" as const, at, days: [], tz: d.tz() } : every === "daily" ? { every: "daily" as const, at, days: [], tz: d.tz() } : { every: "weekly" as const, at, days: every === "weekly" && days.length ? [...new Set(days)].sort() : [1, 2, 3, 4, 5], tz: d.tz() };
      return { kind: "schedule", schedule };
    }
    return { error: 'That trigger isn\'t one: give kind "manual", "schedule" (every hourly, daily, weekdays or weekly with days, at HH:MM), "webhook", "teammate" (mate, on turn or task) or "board" (room).' };
  };
  const outcomes = (v: unknown, had: Workflow["outcomes"]) => {
    if (!v || typeof v !== "object") return had;
    const o = v as Record<string, unknown>;
    const then = o.then === undefined ? had.then : ((n) => (n ? (all.find((w) => w.id === n || w.name.toLowerCase() === n.toLowerCase())?.id ?? had.then) : ""))(s(o.then, 120));
    return { brief: typeof o.brief === "boolean" ? o.brief : had.brief, notify: typeof o.notify === "boolean" ? o.notify : had.notify, pr: typeof o.pr === "boolean" ? o.pr : had.pr, then };
  };
  const by = me?.id;
  const saved = async (input: Record<string, unknown>, prev: Workflow | null, what: string) => {
    const w = await d.flows.save(input, prev, by);
    all.splice(all.findIndex((x) => x.id === w.id) >>> 0, prev ? 1 : 0, w);
    return { output: `${what}\n\n${describe(w)}\n\nIt shows in Automations, where the person watches it change.` };
  };

  if (action === "create") {
    const name = s(args.name, 80);
    if (!name) return err("Give the workflow a name, as the person would call it.");
    if (all.some((w) => w.name.toLowerCase() === name.toLowerCase())) return err(`There's a workflow called "${name}" already: change it with add_step or update.`);
    const t = trigger(args.trigger);
    if (t && "error" in t) return err(t.error);
    const given = Array.isArray(args.steps) ? args.steps.slice(0, MAX_STEPS) : [];
    const steps: WorkflowStep[] = [];
    for (const a of given) {
      if (!a || typeof a !== "object") continue;
      const prev = steps.at(-1);
      const x = step(a as Record<string, unknown>, prev && (a as { alongside?: unknown }).alongside === true && !isGate(prev) && kindOf((a as { kind?: unknown }).kind) === "do" ? prev.col : steps.length ? prev!.col + 1 : 0, steps);
      if ("error" in x) return err(x.error);
      steps.push(x);
    }
    return saved({ name, on: true, room: TEAM_ROOM, trigger: t ?? { kind: "manual" }, steps, outcomes: outcomes(args.outcomes, { brief: true, notify: true, pr: false, then: "" }), ask: s(args.ask, 200) }, null, `Made the workflow "${name}".`);
  }

  const w = pick();
  if (!w) return err(`Say which workflow: its name or id.${all.length ? `\n${list()}` : " The crew has none yet."}`);
  const order = packSteps(w.steps);
  const at = (v: unknown): WorkflowStep | undefined => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 ? order[n - 1] : order.find((x) => x.id === s(v, 40));
  };

  if (action === "add_step") {
    if (order.length >= MAX_STEPS) return err(`"${w.name}" has ${MAX_STEPS} steps, as many as a workflow has.`);
    // 0: at the start; left out: at the end.
    const first = args.after !== undefined && Number(args.after) === 0;
    const after = args.after === undefined ? order.at(-1) : first ? undefined : at(args.after);
    if (args.after !== undefined && !first && !after) return err(`"${w.name}" has no step ${String(args.after)}: it has ${order.length}.`);
    const alongside = args.alongside === true && !!after && !isGate(after) && kindOf(args.kind) === "do";
    const col = !after ? -0.5 : alongside ? after.col : after.col + 0.5;
    const x = step(args, col, order.filter((y) => !after || y.col <= after.col));
    if ("error" in x) return err(x.error);
    return saved({ ...w, steps: packSteps([...order, x]) }, w, `Added a step to "${w.name}".`);
  }
  if (action === "update_step") {
    const old = at(args.step);
    if (!old) return err(`"${w.name}" has no step ${s(String(args.step ?? ""))}: say which by its number (1 to ${order.length}).`);
    const change: Partial<WorkflowStep> = {};
    if (args.mate !== undefined && old.kind !== "approve") {
      const id = mateId(args.mate);
      if (typeof id === "object") return err(id.error);
      const m = id ? stronger(id) : null;
      if (m) return err(`${m.name} may do more than you may (${m.mode ?? "full"}, you ${who.mode}), so a step for it is the person's to set.`);
      change.mate = id;
    }
    if (s(args.does)) change.does = s(args.does);
    if (Array.isArray(args.owns) && kindOf(old.kind) === "do") change.owns = args.owns.map((o) => s(o, 300)).filter(Boolean).slice(0, 20);
    return saved({ ...w, steps: order.map((y) => (y.id === old.id ? { ...y, ...change } : y)) }, w, `Changed step ${order.indexOf(old) + 1} of "${w.name}".`);
  }
  if (action === "remove_step") {
    const old = at(args.step);
    if (!old) return err(`"${w.name}" has no step ${s(String(args.step ?? ""))}.`);
    return saved({ ...w, steps: packSteps(order.filter((y) => y.id !== old.id).map((y) => (y.back === old.id ? { ...y, ifNot: "stop" as const, back: undefined } : y.otherwise === old.id ? { ...y, otherwise: undefined } : y.next === old.id ? { ...y, next: undefined } : y))) }, w, `Took step ${order.indexOf(old) + 1} out of "${w.name}".`);
  }
  if (action === "update") {
    const t = trigger(args.trigger);
    if (t && "error" in t) return err(t.error);
    const name = s(args.name, 80);
    if (name && name.toLowerCase() !== w.name.toLowerCase() && all.some((x) => x.name.toLowerCase() === name.toLowerCase())) return err(`There's a workflow called "${name}" already.`);
    return saved({ ...w, ...(name ? { name } : {}), ...(t ? { trigger: t } : {}), outcomes: outcomes(args.outcomes, w.outcomes), ...(typeof args.on === "boolean" ? { on: args.on } : {}), ...(args.ask !== undefined ? { ask: s(args.ask, 200) } : {}) }, w, `Changed "${name || w.name}".`);
  }
  if (action === "run") {
    const run = await d.flows.start(w, me ? `${nameOf(me.id)} ran it` : "Run now", s(args.input, 8000));
    if (run.status === "failed" || run.status === "skipped") return err(`"${w.name}" didn't start: ${run.note ?? "it couldn't."}`);
    return { output: `"${w.name}" is ${run.status === "waiting" ? `waiting: ${run.note ?? "for its room's board"}` : `running in ${run.roomName || "its room"}`}. Its steps light up on its canvas as they go.` };
  }
  if (action === "delete") {
    if (!me || w.madeBy !== me.id) return err(`"${w.name}" isn't yours to delete: only the workflows you made are. Ask the person.`);
    await d.flows.remove(w.id);
    return { output: `Deleted "${w.name}".` };
  }
  return err("Say which: list, get, create, add_step, update_step, remove_step, update, run or delete.");
}
