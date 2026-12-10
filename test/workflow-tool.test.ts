// manage_workflow (workflow-tool.ts): a crew mate builds the crew's workflows itself, a step at a time, while the person watches
// them land on the canvas (Arun, 2026-11-30: "show the agents actually working and components appearing real time"). Who may change
// what is manage_routine's rule; each change keeps who made it, for the canvas's pointer.
import assert from "node:assert/strict";
import { validateSchedule } from "../src/agents.js";
import test from "node:test";
import { cleanWorkflow, LEAD, packSteps, type Workflow, type WorkflowRun } from "../src/team-workflow-model.js";
import type { TeamWorkflows } from "../src/team-workflows.js";
import { workflowTool, type WorkflowToolDeps } from "../src/workflow-tool.js";
import type { EngineMode } from "../src/types.js";

const RANK: Record<EngineMode, number> = { plan: 0, edits: 1, full: 2 };

function rig(o: { mode?: EngineMode; started?: boolean; me?: string | null } = {}) {
  const store = new Map<string, Workflow>();
  let n = 0;
  const flows = {
    list: async () => [...store.values()],
    save: async (input: Record<string, unknown>, prev: Workflow | null, by?: string) => {
      const c = cleanWorkflow(input, prev, { secret: () => "k", schedule: (s) => validateSchedule(s as Parameters<typeof validateSchedule>[0]) });
      const w: Workflow = { ...c, id: prev?.id ?? `w${++n}`, ...((prev ? prev.madeBy : by) ? { madeBy: prev ? prev.madeBy : by } : {}), ...(by ? { edited: { by, at: Date.now() } } : {}), created: 1, updated: 2 };
      store.set(w.id, w);
      return w;
    },
    start: async (w: Workflow): Promise<WorkflowRun> => ({ id: "r1", at: 1, trigger: "x", status: "running", room: w.room, roomName: "Crew room", steps: [] }),
    remove: async (id: string) => void store.delete(id),
  } as unknown as TeamWorkflows;
  const d: WorkflowToolDeps = {
    flows,
    mates: async () => [
      { id: "ivy", name: "Ivy", role: "Writer" },
      { id: "rex", name: "Rex", role: "Checker", mode: "edits" },
    ],
    rooms: async () => [],
    place: async () => (o.me === null ? null : { id: o.me ?? "ivy" }),
    asker: async () => ({ mode: o.mode ?? "full", agentStarted: !!o.started }),
    modeRank: RANK,
    tz: () => "UTC",
  };
  return { call: (args: Record<string, unknown>) => workflowTool(d, "s1", "l1", args), store };
}

test("a crew mate makes a workflow, then adds its steps one at a time: each saved as its, the checks sending work back", async () => {
  const r = rig();
  const made = await r.call({ action: "create", name: "Ship notes", trigger: { kind: "schedule", every: "weekly", days: ["fri"], at: "16:00" } });
  assert.ok(!made.isError, made.output);
  const w0 = [...r.store.values()][0]!;
  assert.equal(w0.madeBy, "ivy");
  assert.equal(w0.edited?.by, "ivy");
  assert.deepEqual(w0.trigger, { kind: "schedule", schedule: { every: "weekly", at: "16:00", days: [5], tz: "UTC" } });
  assert.ok(!(await r.call({ action: "add_step", workflow: "ship notes", mate: "me", does: "Draft the release notes from this week's merges." })).isError);
  assert.ok(!(await r.call({ action: "add_step", workflow: "Ship notes", mate: "Rex", does: "Collect the screenshots.", alongside: true })).isError);
  const checked = await r.call({ action: "add_step", workflow: "Ship notes", kind: "check", does: "Every entry names its pull request." });
  assert.ok(!checked.isError, checked.output);
  const steps = packSteps([...r.store.values()][0]!.steps);
  assert.deepEqual(steps.map((s) => [s.mate, s.col, s.kind ?? "do"]), [["ivy", 0, "do"], ["rex", 0, "do"], [LEAD, 1, "check"]]);
  assert.equal(steps[2]!.ifNot, "back");
  assert.equal(steps[2]!.back, steps[1]!.id, "a check sends work back to the last step that does work");
  assert.match(checked.output, /Ready to run\./);
  // Put in at the start, then changed and taken out by number.
  assert.ok(!(await r.call({ action: "add_step", workflow: "Ship notes", mate: "lead", does: "Plan it.", after: 0 })).isError);
  assert.equal(packSteps([...r.store.values()][0]!.steps)[0]!.does, "Plan it.");
  assert.ok(!(await r.call({ action: "update_step", workflow: "Ship notes", step: 1, does: "Plan the notes." })).isError);
  assert.ok(!(await r.call({ action: "remove_step", workflow: "Ship notes", step: 1 })).isError);
  assert.equal(packSteps([...r.store.values()][0]!.steps).length, 3);
  const got = await r.call({ action: "get", workflow: "Ship notes" });
  assert.match(got.output, /1\. Ivy \(alongside\): Draft the release notes/);
  assert.match(got.output, /3\. Check by the lead/);
});

test("manage_routine's rule: plan mode only reads, another agent's session changes nothing, a stronger mate's steps are the person's", async () => {
  assert.match((await rig({ mode: "plan" }).call({ action: "create", name: "X" })).output, /plan mode/);
  assert.ok(!(await rig({ mode: "plan" }).call({ action: "list" })).isError, "plan mode lists");
  assert.match((await rig({ started: true }).call({ action: "create", name: "X" })).output, /started by another agent/);
  const r = rig({ mode: "edits", me: "rex" });
  await r.call({ action: "create", name: "X" });
  assert.match((await r.call({ action: "add_step", workflow: "X", mate: "Ivy", does: "Write it." })).output, /Ivy may do more than you may/);
  assert.ok(!(await r.call({ action: "add_step", workflow: "X", mate: "me", does: "Write it." })).isError, "its own steps are its");
  assert.match((await r.call({ action: "add_step", workflow: "X", mate: "Nobody", does: "Write it." })).output, /no crew mate called Nobody/);
});

test("a crew mate deletes only the workflows it made, and runs any", async () => {
  const r = rig();
  await r.call({ action: "create", name: "Mine" });
  const theirs = rig({ me: "rex" });
  // Rex's own store: the person's workflow, made from the page (no maker).
  await (theirs as unknown as { store: Map<string, Workflow> }).store.set("p1", { ...cleanWorkflow({ name: "Person's" }, null, { secret: () => "", schedule: () => undefined }), id: "p1", created: 1, updated: 1 });
  assert.match((await theirs.call({ action: "delete", workflow: "Person's" })).output, /isn't yours to delete/);
  assert.match((await theirs.call({ action: "run", workflow: "Person's" })).output, /running in Crew room/);
  assert.equal((await r.call({ action: "delete", workflow: "Mine" })).output, 'Deleted "Mine".');
});
