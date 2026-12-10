import type { Automation, AutomationWhen } from "./automations.js";
import { connectionsOf, DEFAULT_TRIES, FIRST_STEP, fixSteps, ifNotOf, isGate, packSteps, type Workflow, type WorkflowCheck, type WorkflowStep } from "./team-workflow-model.js";
import { ENGINE_NAMES, type EngineMode, type EngineTool } from "./types.js";

/**
 * Coding-tool automations as workflows (Arun, 2026-12-07: "can we make the coding tool automation into a workflow thing like the
 * crew mate automation workflow thing as well"): an automation's work is steps, drawn and run as a crew workflow's are
 * (team-workflow-model.ts): columns one after another, side by side within one, checks that say PASS or FAIL and send the work
 * back, your OK, fix steps and wires. Its trigger, preflight, limits and owner stay the automation's own (automations.ts).
 *
 * A step is a crew workflow's step whose `mate` is a coding tool (or Friday's own agent, on Team, alone), with the way it works,
 * its model and its folder. A run is one session: each tool, way of working, model and folder its steps name is an agent there,
 * the steps a board posted for them stage by stage (auto-flows.ts). Every agent in one folder works in one copy of it, so a step
 * picks up where the one before left the files.
 *
 * An automation made before steps reads as one step (stepsOf), and one step runs as it always did: one session, told what to do.
 * No Node here, so the page reads it too.
 */

/** A coding tool's step: `mate` is the tool ("" for your OK), with how it works there. */
export type AutoStep = WorkflowStep & {
  /** How much it may do: "full" when missing. */
  mode?: EngineMode;
  /** The model it runs; "" or missing is the tool's own. */
  model?: string;
  /** A folder on the owner's computer; "" or missing is the automation's own project folder. */
  folder?: string;
};

/** Who may do a step: a coding tool, or Friday's own agent (Team only, and only as the one step). */
export type StepTool = EngineTool | "friday";

/** The id an automation from before steps gives its one step. */
export const ONE_STEP = "s1";

/** An automation's steps: its own, or, made before steps, its who, folder and instructions as one. */
export function stepsOf(a: Pick<Automation, "who" | "folder" | "does"> & { steps?: AutoStep[] }): AutoStep[] {
  if (a.steps?.length) return a.steps;
  return [{ id: ONE_STEP, mate: a.who.tool, mode: a.who.mode, ...(a.who.model ? { model: a.who.model } : {}), folder: a.folder, does: a.does, owns: [], col: 0 }];
}

/** Whether it runs as a workflow (more than one step), rather than one session told what to do, as before. */
export const isFlow = (a: Pick<Automation, "who" | "folder" | "does"> & { steps?: AutoStep[] }): boolean => stepsOf(a).length > 1;

/**
 * The agent a step's work goes to: one per tool, way of working, model and folder, so two steps alike are one agent carrying its
 * context on (a fix and the build it fixes), and a check in Plan beside a build in Full access is another.
 */
export const laneKey = (s: Pick<AutoStep, "mate" | "mode" | "model" | "folder">): string => `${s.mate}|${s.mode ?? "full"}|${s.model ?? ""}|${s.folder ?? ""}`;

/** The agents a run starts, in the order their steps come: the first is the session's own. */
export function agentsOf(steps: readonly AutoStep[]): { key: string; tool: StepTool; mode: EngineMode; model: string; folder: string }[] {
  const out: { key: string; tool: StepTool; mode: EngineMode; model: string; folder: string }[] = [];
  for (const s of packSteps(steps) as AutoStep[]) {
    if (s.kind === "approve" || !s.mate) continue;
    const key = laneKey(s);
    if (!out.some((x) => x.key === key)) out.push({ key, tool: s.mate as StepTool, mode: s.mode ?? "full", model: s.model ?? "", folder: s.folder ?? "" });
  }
  return out;
}

const toolName = (t: string) => (t === "friday" ? "Friday" : (ENGINE_NAMES[t as EngineTool] ?? t));

/** Who does it, in a few words: "Claude Code", "Claude Code, then Codex", "Claude Code and Codex, then Cursor". */
export function describeSteps(steps: readonly AutoStep[]): string {
  const cols: string[] = [];
  for (const s of packSteps(steps) as AutoStep[]) {
    const who = s.kind === "approve" ? "you" : s.mate ? toolName(s.mate) : "";
    if (!who) continue;
    const at = s.col;
    const prev = cols[at];
    cols[at] = prev ? (prev.split(" and ").includes(who) ? prev : `${prev} and ${who}`) : who;
  }
  const said = cols.filter(Boolean);
  const out: string[] = [];
  for (const c of said) if (out.at(-1) !== c) out.push(c);
  return out.join(", then ");
}

/**
 * The automation as the workflow engine runs it (auto-flows.ts): its steps with each one's agent as `mate` (laneKey), its pull
 * request and word to its owner as outcomes; what starts it stays the automation's, so the engine sees Run now.
 */
export function toWorkflow(a: Automation): Workflow & { owner: { id: string; name: string } } {
  return {
    id: a.id,
    name: a.name,
    on: a.on,
    room: "run",
    trigger: { kind: "manual" },
    // A check sent back is redone by the step it sends to: there is no other crew mate to hand the fix to.
    // {{event}} (the editor's token) is what started the run, which the first steps are handed.
    steps: stepsOf(a).map(({ fixBy: _, ...s }) => ({ ...s, does: s.does.replaceAll("{{event}}", "what started this run"), mate: s.kind === "approve" ? "" : laneKey(s) })),
    outcomes: { brief: false, notify: false, pr: a.then.pr, then: "" },
    limits: { perDay: a.limits.perDay, skipIfRunning: false },
    created: a.created,
    updated: a.updated ?? a.created,
    owner: { id: a.ownerId, name: a.ownerName },
  };
}

/**
 * What is missing before it can run, worst first, as a crew workflow's ready check says it (workflowChecks): the same wires and
 * answers, a coding tool in place of a crew mate. `installed`: the tools on this computer, when known.
 */
export function autoChecks(d: { name: string; when: Pick<AutomationWhen, "kind"> & { repo?: string; schedule?: { every: string; days: number[] } }; steps: readonly AutoStep[] }, o: { installed?: readonly string[]; local?: boolean } = {}): WorkflowCheck[] {
  const out: WorkflowCheck[] = [];
  const steps = packSteps(d.steps) as AutoStep[];
  if (!steps.length) out.push({ level: "fix", text: "Add a step: a coding tool and what it does", on: FIRST_STEP });
  const fix = fixSteps(steps);
  steps.forEach((s, i) => {
    const n = i + 1;
    for (const target of [s.next, ...(isGate(s) ? [s.otherwise] : [])]) {
      if (target && target !== "$finish" && !steps.some((t) => t.id === target)) out.push({ level: "fix", text: `Step ${n}'s connection points to a missing step: reconnect it`, on: s.id });
    }
    if (isGate(s) && (s.otherwise === s.id || s.next === s.id)) out.push({ level: "fix", text: `Step ${n} sends its work to itself: pick another step`, on: s.id });
    if (isGate(s) && s.otherwise && s.otherwise !== "$finish" && s.otherwise === (s.next ?? connectionsOf(steps).find((c) => c.source === s.id && c.port === "next")?.target))
      out.push({ level: "warn", text: `Step ${n} goes to the same step whether it passes or not`, on: s.id });
    if (s.fixFor && !isGate(s) && fix.has(s.id) && !steps.some((g) => g.id === s.fixFor && ifNotOf(g) === s.id))
      out.push({ level: "warn", text: `Step ${n} is a fix step its check no longer sends work to: send the check's Fails to it, or remove it`, on: s.id });
    if (s.kind === "approve") {
      if (!s.does.trim()) out.push({ level: "fix", text: `Say what you're asked to OK at step ${n}`, on: s.id });
    } else if (s.kind === "check" && !s.does.trim()) out.push({ level: "fix", text: `Say what step ${n} checks`, on: s.id });
    if (isGate(s) && !s.otherwise && s.ifNot === "back") {
      const to = steps.findIndex((x) => x.id === s.back);
      if (to < 0 || to >= i || isGate(steps[to]!)) out.push({ level: "fix", text: `Pick the earlier step ${n} sends the work back to`, on: s.id });
    }
    if (s.kind === "approve") return;
    if (!s.mate) out.push({ level: "fix", text: `Pick the coding tool ${s.kind === "check" ? "that checks at" : "for"} step ${n}`, on: s.id });
    else if (s.mate === "friday") {
      if (o.local) out.push({ level: "fix", text: `Step ${n}: automations here run your coding tools. Pick one of them`, on: s.id });
      else if (steps.length > 1) out.push({ level: "fix", text: `Step ${n}: Friday's own agent runs an automation alone. Pick a coding tool for a workflow of steps`, on: s.id });
    } else if (o.installed?.length && !o.installed.includes(s.mate)) out.push({ level: "warn", text: `Step ${n}: ${toolName(s.mate)} isn't on this computer`, on: s.id });
    if (!s.does.trim() && s.kind !== "check") out.push({ level: "fix", text: `Say what step ${n} does`, on: s.id });
  });
  if (steps.length && steps.every(isGate)) out.push({ level: "fix", text: "Add a step that does the work: checks and OKs only look at it", on: FIRST_STEP });
  if (d.when.kind === "github" && !d.when.repo?.trim()) out.push({ level: "fix", text: "Say which GitHub repository it watches", on: "trigger" });
  if (d.when.kind === "schedule" && d.when.schedule?.every === "weekly" && !d.when.schedule.days.length) out.push({ level: "fix", text: "Pick the days it runs", on: "trigger" });
  if (!d.name.trim()) out.push({ level: "warn", text: "Name it, so its runs say what they are", on: "trigger" });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === "fix" ? -1 : 1));
}

// ── templates ────────────────────────────────────────────────────────

/** A coding-tool workflow to start from: its steps by the tools that suit them, first one on this computer. */
export interface AutoFlowTemplate {
  id: string;
  name: string;
  blurb: string;
  ask?: string;
  pr: boolean;
  steps: { tools: EngineTool[]; mode: EngineMode; does: string; col: number; kind?: "check" | "approve"; back?: number; tries?: number }[];
}

export const AUTO_FLOW_TEMPLATES: AutoFlowTemplate[] = [
  {
    id: "build-check",
    name: "Build, then another tool checks it",
    blurb: "One tool builds it, another checks the tests pass and sends it back until they do, then one pull request.",
    ask: "What should it build?",
    pr: true,
    steps: [
      { tools: ["claude", "codex", "cursor"], mode: "full", does: "Build what was asked, with tests. Say what you changed and how you checked it.", col: 0 },
      { tools: ["codex", "claude", "cursor"], mode: "plan", kind: "check", does: "The tests pass and the change does what was asked.", col: 1, back: 0, tries: 3 },
    ],
  },
  {
    id: "plan-ok-build",
    name: "Plan, your OK, then build",
    blurb: "A tool plans the change without touching anything, you OK the plan, then it builds it and opens a pull request.",
    ask: "What should change?",
    pr: true,
    steps: [
      { tools: ["claude", "codex", "cursor"], mode: "plan", does: "Plan the change asked for: the files it touches, the approach, and how we'll know it works. Change nothing yet.", col: 0 },
      { tools: [], mode: "full", kind: "approve", does: "Is this the right plan?", col: 1, back: 0 },
      { tools: ["claude", "codex", "cursor"], mode: "full", does: "Build it as planned, with tests. Say what you changed and how you checked it.", col: 2 },
    ],
  },
  {
    id: "two-reviews",
    name: "Two reviews side by side",
    blurb: "Two tools review the same change at once, each its own way; a third sums up what they found.",
    ask: "Which change or pull request?",
    pr: false,
    steps: [
      { tools: ["claude", "codex"], mode: "plan", does: "Review the change for bugs and missed cases. List each finding with its file and line.", col: 0 },
      { tools: ["codex", "cursor", "claude"], mode: "plan", does: "Review the change for security and performance. List each finding with its file and line.", col: 0 },
      { tools: ["claude", "codex"], mode: "plan", does: "Sum up both reviews: what to fix first, what can wait, and anything they disagree on.", col: 1 },
    ],
  },
];

/** A template made steps for this computer: each step its first tool that is here (or its first), the steps it goes back to by id. */
export function autoFromTemplate(t: AutoFlowTemplate, installed: readonly string[], uid: () => string, folder = ""): AutoStep[] {
  const ids = t.steps.map(() => uid());
  const steps = t.steps.map((s, i): AutoStep => {
    const tool = s.kind === "approve" ? "" : (s.tools.find((x) => installed.includes(x)) ?? s.tools[0] ?? "claude");
    const gate = s.kind ? { kind: s.kind, ifNot: s.back === undefined ? ("stop" as const) : ("back" as const), ...(s.back === undefined ? {} : { back: ids[s.back]! }), tries: s.tries ?? DEFAULT_TRIES } : {};
    return { id: ids[i]!, mate: tool, ...(s.kind === "approve" ? {} : { mode: s.mode, folder }), does: s.does, owns: [], col: s.col, ...gate };
  });
  return packSteps(steps) as AutoStep[];
}
