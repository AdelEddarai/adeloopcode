import {
  LEAD,
  TEAM_ROOM,
  type Workflow,
  type WorkflowStep,
  type WorkflowTrigger,
} from "./team-workflow-model.js";
import type { Skill } from "./team-skills.js";
import type { CheckIn } from "./teammate-checkins.js";
import type { Teammate } from "./teammates.js";

/**
 * A crew in one file, to hand to someone else (Arun, 2026-11-28: "making a friday code ecosystem like users can collabrate with
 * each other", layer 1: share what you built, no server). Teammates, workflows and skills go out as `friday-crew.json`: committed to
 * a repo's `.friday/`, sent in a chat, or put in a gallery. The other person's Friday reads it, shows what it would add, and adds it
 * only when they say so.
 *
 * What leaves: what makes the crew the crew (names, roles, tools, models, how hard they think, fallbacks, faces, check-ins, the
 * workflows' steps and the skills). What stays: what is this computer's or this person's (folders, projects, accounts, linked
 * computers, own models, budgets, standing go-aheads, usage, webhook secrets, rooms).
 *
 * What comes in is someone else's words acting on your computer, so it comes in no stronger than you would set it up by hand: a
 * teammate asks before changes at most, check-ins and workflows arrive off, and a webhook gets a secret of its own when it is saved.
 * A teammate whose name you already have is yours (a crew shared twice doesn't double); a workflow or skill you already have by
 * name is left as it is.
 */

export const BUNDLE_KIND = "crew";
export const BUNDLE_VERSION = 1;
export const BUNDLE_FILE = "friday-crew.json";
/** Bigger than any real crew; past it, it isn't one. */
export const BUNDLE_MAX_BYTES = 1_000_000;
const MAX = { teammates: 50, workflows: 100, skills: 200 };

export interface BundleMate {
  /** The bundle's own name for it, what its workflows and skills point at: never an id on anyone's computer. */
  ref: string;
  name: string;
  role: string;
  tool: string;
  model?: string;
  effort?: string;
  backups?: unknown[];
  look?: string;
  mode?: "plan" | "edits";
  checkins?: {
    name?: string;
    text: string;
    every: CheckIn["every"];
    hours?: number;
    at?: string;
    days?: number[];
    where?: "thread";
  }[];
}

export interface BundleFlow {
  ref: string;
  name: string;
  trigger: WorkflowTrigger | { kind: "webhook" };
  steps: WorkflowStep[];
  outcomes: Omit<Workflow["outcomes"], "then"> & { then: string };
  limits: Workflow["limits"];
  ask?: string;
}

export interface BundleSkill {
  name: string;
  when: string;
  steps: string;
  inputs?: string;
  check?: string;
  for?: string[];
}

export interface CrewBundle {
  friday: typeof BUNDLE_KIND;
  version: number;
  name: string;
  made: string;
  teammates: BundleMate[];
  workflows: BundleFlow[];
  skills: BundleSkill[];
}

export interface BundlePick {
  teammates?: string[];
  workflows?: string[];
  skills?: string[];
}

const str = (v: unknown, max: number): string =>
  typeof v === "string" ? v.slice(0, max) : "";
const list = <T>(v: unknown, max: number): T[] =>
  Array.isArray(v) ? (v.slice(0, max) as T[]) : [];

/**
 * The bundle for what was picked. A workflow or skill picked brings the teammates it names with it, so what arrives works; nothing
 * picked at all is everything.
 */
export function makeBundle(
  have: {
    teammates: readonly Teammate[];
    workflows: readonly Workflow[];
    skills: readonly Skill[];
  },
  pick: BundlePick = {},
  o: { name?: string; now?: Date } = {},
): CrewBundle {
  const all =
    !pick.teammates?.length && !pick.workflows?.length && !pick.skills?.length;
  const flows = have.workflows.filter(
    (w) => all || pick.workflows?.includes(w.id),
  );
  const skills = have.skills.filter(
    (s) => !s.proposed && !s.revises && (all || pick.skills?.includes(s.id)),
  );
  const named = new Set<string>(
    all ? have.teammates.map((t) => t.id) : (pick.teammates ?? []),
  );
  for (const w of flows) {
    for (const s of w.steps) if (s.mate && s.mate !== LEAD) named.add(s.mate);
    if (w.trigger.kind === "teammate") named.add(w.trigger.mate);
  }
  for (const s of skills) for (const id of s.for ?? []) named.add(id);
  const mates = have.teammates.filter((t) => named.has(t.id));
  const mateRef = new Map(mates.map((t, i) => [t.id, `m${i + 1}`]));
  const flowRef = new Map(flows.map((w, i) => [w.id, `w${i + 1}`]));
  const asMate = (id: string) =>
    id === LEAD || id === "" ? id : (mateRef.get(id) ?? "");
  return {
    friday: BUNDLE_KIND,
    version: BUNDLE_VERSION,
    name: o.name?.trim().slice(0, 80) || "Crew",
    made: (o.now ?? new Date()).toISOString().slice(0, 10),
    teammates: mates.map((t) => ({
      ref: mateRef.get(t.id)!,
      name: t.name,
      role: t.role,
      tool: t.tool,
      // An own model is this person's setup (own:<them>:<id>): the other side picks theirs.
      ...(t.model && !t.model.startsWith("own:") ? { model: t.model } : {}),
      ...(t.effort ? { effort: t.effort } : {}),
      ...(t.backups?.length
        ? { backups: t.backups }
        : t.backup
          ? { backups: [t.backup] }
          : {}),
      ...(t.look ? { look: t.look } : {}),
      ...(t.mode && t.mode !== "full" ? { mode: t.mode } : {}),
      ...(t.checkins?.length
        ? {
            checkins: t.checkins.map((c) => {
              const {
                id: _id,
                off: _off,
                ...rest
              } = c as CheckIn & Record<string, unknown>;
              return pickCheckIn(rest);
            }),
          }
        : {}),
    })),
    workflows: flows.map((w) => ({
      ref: flowRef.get(w.id)!,
      name: w.name,
      trigger:
        w.trigger.kind === "webhook"
          ? { kind: "webhook" }
          : w.trigger.kind === "teammate"
            ? { ...w.trigger, mate: asMate(w.trigger.mate) }
            : w.trigger.kind === "board"
              ? { kind: "board", room: TEAM_ROOM }
              : w.trigger,
      steps: w.steps.map((s) => ({
        ...s,
        mate: asMate(s.mate),
        ...(s.fixBy !== undefined ? { fixBy: asMate(s.fixBy) } : {}),
      })),
      outcomes: { ...w.outcomes, then: flowRef.get(w.outcomes.then) ?? "" },
      limits: w.limits,
      ...(w.ask ? { ask: w.ask } : {}),
    })),
    skills: skills.map((s) => ({
      name: s.name,
      when: s.when,
      steps: s.steps,
      ...(s.inputs ? { inputs: s.inputs } : {}),
      ...(s.check ? { check: s.check } : {}),
      ...(s.for?.length
        ? { for: s.for.map((id) => mateRef.get(id) ?? "").filter(Boolean) }
        : {}),
    })),
  };
}

function pickCheckIn(
  c: Record<string, unknown>,
): NonNullable<BundleMate["checkins"]>[number] {
  return {
    ...(typeof c.name === "string" ? { name: c.name } : {}),
    text: str(c.text, 4000),
    every: c.every as CheckIn["every"],
    ...(typeof c.hours === "number" ? { hours: c.hours } : {}),
    ...(typeof c.at === "string" ? { at: c.at } : {}),
    ...(Array.isArray(c.days)
      ? {
          days: (c.days as unknown[]).filter(
            (d): d is number => typeof d === "number",
          ),
        }
      : {}),
    ...(c.where === "thread" ? { where: "thread" as const } : {}),
  };
}

/** A file read as a bundle, or why it isn't one. Shapes are checked here; each part is checked again by what saves it. */
export function readBundle(raw: unknown): CrewBundle | string {
  let v = raw;
  if (typeof v === "string") {
    if (v.length > BUNDLE_MAX_BYTES)
      return "That file is too big to be a crew.";
    try {
      v = JSON.parse(v);
    } catch {
      return "That isn't a crew file: it isn't JSON.";
    }
  }
  const b = v as Record<string, unknown> | null;
  if (!b || typeof b !== "object" || b.friday !== BUNDLE_KIND)
    return "That isn't a Friday crew file.";
  if (typeof b.version !== "number" || b.version > BUNDLE_VERSION)
    return "That crew was made by a newer Friday. Update Friday to add it.";
  const teammates = list<Record<string, unknown>>(b.teammates, MAX.teammates)
    .filter(
      (t) =>
        t &&
        typeof t.ref === "string" &&
        str(t.name, 60).trim() &&
        typeof t.tool === "string",
    )
    .map((t): BundleMate => ({
      ref: str(t.ref, 20),
      name: str(t.name, 60).trim(),
      role: str(t.role, 8000),
      tool: str(t.tool, 40),
      ...(typeof t.model === "string" && !t.model.startsWith("own:")
        ? { model: str(t.model, 200) }
        : {}),
      ...(typeof t.effort === "string" ? { effort: str(t.effort, 20) } : {}),
      ...(Array.isArray(t.backups) ? { backups: t.backups.slice(0, 6) } : {}),
      ...(typeof t.look === "string" ? { look: str(t.look, 80) } : {}),
      ...(t.mode === "plan" ? { mode: "plan" as const } : {}),
      ...(Array.isArray(t.checkins)
        ? {
            checkins: list<Record<string, unknown>>(t.checkins, 20)
              .filter((c) => c && typeof c.text === "string")
              .map(pickCheckIn),
          }
        : {}),
    }));
  const workflows = list<Record<string, unknown>>(b.workflows, MAX.workflows)
    .filter((w) => w && str(w.name, 120).trim() && Array.isArray(w.steps))
    .map((w, i): BundleFlow => ({
      ref: str(w.ref, 20) || `w${i + 1}`,
      name: str(w.name, 120).trim(),
      trigger: (w.trigger && typeof w.trigger === "object"
        ? w.trigger
        : { kind: "manual" }) as BundleFlow["trigger"],
      steps: list<WorkflowStep>(w.steps, 40),
      outcomes: (w.outcomes ?? {}) as BundleFlow["outcomes"],
      limits: (w.limits ?? {}) as BundleFlow["limits"],
      ...(typeof w.ask === "string" ? { ask: str(w.ask, 200) } : {}),
    }));
  const skills = list<Record<string, unknown>>(b.skills, MAX.skills)
    .filter((s) => s && str(s.name, 120).trim() && typeof s.steps === "string")
    .map((s): BundleSkill => ({
      name: str(s.name, 120).trim(),
      when: str(s.when, 400),
      steps: str(s.steps, 20000),
      ...(typeof s.inputs === "string" ? { inputs: str(s.inputs, 1000) } : {}),
      ...(typeof s.check === "string" ? { check: str(s.check, 2000) } : {}),
      ...(Array.isArray(s.for)
        ? {
            for: list<unknown>(s.for, 50).filter(
              (x): x is string => typeof x === "string",
            ),
          }
        : {}),
    }));
  if (!teammates.length && !workflows.length && !skills.length)
    return "That crew file has nothing in it.";
  return {
    friday: BUNDLE_KIND,
    version: b.version,
    name: str(b.name, 80) || "Crew",
    made: str(b.made, 10),
    teammates,
    workflows,
    skills,
  };
}

export interface ImportLine {
  kind: "teammate" | "workflow" | "skill";
  name: string;
  /** "add": new here. "use": a teammate you already have by that name stands in. "skip": left out (you have one by that name, or it can't be made from a file). */
  does: "add" | "use" | "skip";
  /** What it says it is for, in full: a teammate's role, a workflow's steps, a skill's when. Read before adding. */
  says: string;
  /** What changes on the way in, in words. */
  notes: string[];
}

export interface ImportPlan {
  name: string;
  lines: ImportLine[];
  adds: number;
}

/** What adding the bundle would do, before anything is done. */
export function planImport(
  b: CrewBundle,
  have: {
    teammates: readonly { name: string }[];
    workflows: readonly { name: string }[];
    skills: readonly { name: string }[];
    tools: readonly string[];
  },
): ImportPlan {
  const has = (xs: readonly { name: string }[], name: string) =>
    xs.some((x) => x.name.toLowerCase() === name.toLowerCase());
  const lines: ImportLine[] = [];
  for (const t of b.teammates) {
    const use = has(have.teammates, t.name);
    const notes: string[] = [];
    // One on its owner's own model needs one of yours picked; Add teammate can't make it from a file.
    if (!use && t.tool === "friday") {
      lines.push({
        kind: "teammate",
        name: t.name,
        does: "skip",
        says: t.role,
        notes: [
          "Runs on a model of its owner's own. Add it by hand on one of yours.",
        ],
      });
      continue;
    }
    if (!use) {
      if (!have.tools.includes(t.tool))
        notes.push(`Runs on ${t.tool}, which Friday doesn't know here.`);
      notes.push(
        t.mode === "plan"
          ? "Read only."
          : "Asks before it changes anything. Give it more access on its page.",
      );
      if (t.checkins?.length)
        notes.push(
          `${t.checkins.length} routine${t.checkins.length === 1 ? "" : "s"}, turned off until you turn ${t.checkins.length === 1 ? "it" : "them"} on.`,
        );
      notes.push("Gets a folder of its own on this computer.");
    } else
      notes.push(`You already have ${t.name}: yours is used, not changed.`);
    lines.push({
      kind: "teammate",
      name: t.name,
      does: use ? "use" : "add",
      says: t.role,
      notes,
    });
  }
  for (const w of b.workflows) {
    const skip = has(have.workflows, w.name);
    const notes = skip
      ? [`You already have a workflow called ${w.name}: left as it is.`]
      : [
          "Arrives turned off.",
          ...(w.trigger.kind === "webhook"
            ? ["Gets a webhook address of its own."]
            : []),
        ];
    lines.push({
      kind: "workflow",
      name: w.name,
      does: skip ? "skip" : "add",
      says: w.steps.map((s, i) => `${i + 1}. ${s.does}`).join("\n"),
      notes,
    });
  }
  for (const s of b.skills) {
    const skip = has(have.skills, s.name);
    lines.push({
      kind: "skill",
      name: s.name,
      does: skip ? "skip" : "add",
      says: s.when,
      notes: skip
        ? [`You already have a skill called ${s.name}: left as it is.`]
        : [],
    });
  }
  return {
    name: b.name,
    lines,
    adds: lines.filter((l) => l.does === "add").length,
  };
}

/** The body Friday's own Add teammate takes, for a teammate from a bundle. */
export function mateBody(t: BundleMate): Record<string, unknown> {
  return {
    name: t.name,
    role: t.role,
    tool: t.tool,
    ...(t.model ? { model: t.model } : {}),
    ...(t.effort ? { effort: t.effort } : {}),
    // Add teammate takes one backup; the first that is a tool's name.
    ...(typeof t.backups?.[0] === "string" ? { backup: t.backups[0] } : {}),
    ...(t.look ? { look: t.look } : {}),
    mode: t.mode === "plan" ? "plan" : "edits",
    ...(t.checkins?.length
      ? { checkins: t.checkins.map((c) => ({ ...c, off: true })) }
      : {}),
  };
}

/** A workflow from a bundle as the workflow page would save it, its teammates and next workflow now this computer's ids. */
export function flowBody(
  w: BundleFlow,
  mateId: (ref: string) => string,
  flowId: (ref: string) => string,
): Record<string, unknown> {
  const asId = (ref: string) =>
    ref === LEAD || ref === "" ? ref : mateId(ref);
  return {
    name: w.name,
    on: false,
    room: TEAM_ROOM,
    trigger:
      w.trigger.kind === "teammate"
        ? { ...w.trigger, mate: asId(w.trigger.mate) }
        : w.trigger,
    steps: w.steps.map((s) => ({
      ...s,
      mate: asId(s.mate ?? ""),
      ...(typeof s.fixBy === "string" ? { fixBy: asId(s.fixBy) } : {}),
    })),
    outcomes: {
      ...w.outcomes,
      then: w.outcomes.then ? flowId(w.outcomes.then) : "",
    },
    limits: w.limits,
    ...(w.ask ? { ask: w.ask } : {}),
  };
}

/** A skill from a bundle as the Skills page would save it. */
export function skillBody(
  s: BundleSkill,
  mateId: (ref: string) => string,
): Record<string, unknown> {
  const forIds = (s.for ?? []).map(mateId).filter(Boolean);
  return {
    name: s.name,
    when: s.when,
    steps: s.steps,
    ...(s.inputs ? { inputs: s.inputs } : {}),
    ...(s.check ? { check: s.check } : {}),
    ...(forIds.length ? { for: forIds } : {}),
  };
}
