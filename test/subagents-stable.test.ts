// Subagents and background work, followed to the end (Arun, 2026-11-29: "ALSO SUBAGENTS ARE BROKEN AS WELL!!!!", "read my logs"):
// a Claude Code workflow's card said "Starting…" for its whole run and its agent's line "Writing its answer" while the turn waited on
// it; 20 tasks in a week were left turning a spinner after the turn that sent them ended.
import assert from "node:assert/strict";
import test from "node:test";
import { claude, heldWords, workflowDoing, type TurnSpec } from "../src/runner/adapters.js";
import { subTasksOf } from "../src/sub-tasks.js";
import { doingNow } from "../src/activity-line.js";
import type { SessionEvent } from "../src/types.js";

const agent = (index: number, phaseIndex: number, phaseTitle: string, state: string, toolCalls = 0) => ({ type: "workflow_agent", index, label: `a${index}`, phaseIndex, phaseTitle, state, toolCalls });
const phase = (index: number, title: string) => ({ type: "workflow_phase", index, title });

test("a workflow's progress in a line: the phase under way, of how many, and how its agents stand", () => {
  assert.equal(workflowDoing(undefined), "");
  assert.equal(workflowDoing([phase(0, "Review"), phase(1, "Fix"), phase(2, "Verify")]), "", "nothing started yet");
  assert.equal(workflowDoing([phase(0, "Review"), phase(1, "Fix"), phase(2, "Verify"), agent(0, 0, "Review", "start"), agent(1, 0, "Review", "start"), agent(2, 0, "Review", "start")]), "Review (1 of 3) · 3 working");
  assert.equal(
    workflowDoing([phase(0, "Review"), phase(1, "Fix"), phase(2, "Verify"), agent(0, 0, "Review", "done"), agent(1, 0, "Review", "done"), agent(2, 0, "Review", "error"), agent(3, 1, "Fix", "start")]),
    "Fix (2 of 3) · 1 working, 2 done, 1 failed",
  );
  assert.equal(workflowDoing([agent(0, 0, "Build", "done")]), "Build · 1 done", "all of it done");
});

test("a turn held open for its background work says what it waits on", () => {
  assert.equal(heldWords([{ workflow: true, description: "Finish the anymodel v0.1 run: 3 independent reviewers, 3 parallel fixers" }]), "Waiting on its workflow: Finish the anymodel v0.1 run: 3 independent rev…");
  assert.equal(heldWords([{ workflow: false, description: "Review the diff" }]), "Waiting on a background task: Review the diff");
  assert.equal(heldWords([{ workflow: true, description: "a" }, { workflow: false, description: "b" }]), "Waiting on 2 background tasks");
});

test("Claude Code's task_progress reaches the task: a workflow's phase and agents, a subagent's step and step count, at most every few seconds", () => {
  const parse = claude.parser({ prompt: "hi", system: "", mode: "full" } as unknown as TurnSpec);
  const sys = (o: Record<string, unknown>) => parse(JSON.stringify({ type: "system", ...o }));
  assert.deepEqual(sys({ subtype: "task_started", task_id: "w1", task_type: "local_workflow", description: "Finish the run", is_backgrounded: true }).map((o) => o.kind), ["task"]);
  const got = sys({ subtype: "task_progress", task_id: "w1", description: "Finish the run", usage: { total_tokens: 10, tool_uses: 0, duration_ms: 5 }, workflow_progress: [phase(0, "Review"), phase(1, "Fix"), agent(0, 0, "Review", "start", 4), agent(1, 0, "Review", "start", 3)] });
  assert.deepEqual(got, [{ kind: "task", id: "w1", status: "running", doing: "Review (1 of 2) · 2 working", steps: 7 }]);
  assert.deepEqual(sys({ subtype: "task_progress", task_id: "w1", workflow_progress: [phase(0, "Review"), phase(1, "Fix"), agent(0, 0, "Review", "done", 9), agent(1, 0, "Review", "start", 5)] }), [], "not again within a few seconds");
  // A background subagent: its own words for where it is, else its last tool.
  sys({ subtype: "task_started", task_id: "s1", task_type: "local_agent", description: "Review the diff", is_backgrounded: true });
  assert.deepEqual(sys({ subtype: "task_progress", task_id: "s1", last_tool_name: "Bash", usage: { tool_uses: 6 } }), [{ kind: "task", id: "s1", status: "running", doing: "Running a command", steps: 6 }]);
  // Held open for them: said as what it waits on, where the line said "Writing its answer".
  const end = parse(JSON.stringify({ type: "result", subtype: "success", is_error: false, session_id: "x", usage: {} }));
  const held = end.filter((o) => o.kind === "delta" && o.channel === "tool");
  assert.deepEqual(held, [{ kind: "delta", channel: "tool", text: "Waiting on 2 background tasks" }]);
  assert.ok(end.some((o) => o.kind === "done" && o.held), "the turn held, not ended");
});

const ev = (seq: number, body: Record<string, unknown>, lane?: string) => ({ seq, ts: seq * 1000, actor: { id: "a", name: "Claude Code" }, ...(lane ? { lane } : {}), body }) as unknown as SessionEvent;

test("a turn's end ends what it sent off: its subagents are back when it is done, and an error took everything down", () => {
  const started = (seq: number, id: string, background = false, lane?: string) => ev(seq, { type: "agent.task", id, status: "running", description: id, background }, lane);
  const done = subTasksOf([started(1, "sub"), started(2, "bg", true), started(3, "other", false, "l2"), ev(4, { type: "run.ended", outcome: "done" })]);
  assert.equal(done.find((t) => t.id === "sub")?.status, "done", "a subagent it waited on is back");
  assert.equal(done.find((t) => t.id === "bg")?.status, "running", "background work outlives a turn that ended well");
  assert.equal(done.find((t) => t.id === "other")?.status, "running", "another agent's work is its own");
  const crashed = subTasksOf([started(1, "sub"), started(2, "bg", true), ev(3, { type: "run.ended", outcome: "error", error: "The server restarted in the middle of Claude Code's turn." })]);
  assert.deepEqual(crashed.map((t) => t.status), ["stopped", "stopped"]);
  // A tool that carries on after all (its runner outlived the cut) says so, and the task is at work again.
  const back = subTasksOf([started(1, "sub"), ev(2, { type: "run.ended", outcome: "error", cut: true }), ev(3, { type: "agent.task", id: "sub", status: "running", doing: "Reading a.ts" })]);
  assert.equal(back[0]?.status, "running");
});

test("background work its tool said nothing of for a whole later turn is stopped, at the last time it was heard of (Arun, 2026-12-07: a subagent counted 3h 48m)", () => {
  const bg = ev(1, { type: "agent.task", id: "bg", status: "running", description: "Penetration Tester", background: true });
  const quiet = subTasksOf([bg, ev(2, { type: "run.ended", outcome: "done" }), ev(10, { type: "run.started", causedBy: 9 }), ev(20, { type: "run.ended", outcome: "done" })]);
  assert.equal(quiet[0]?.status, "stopped");
  assert.equal(quiet[0]?.end, 1000, "its time stops when it was last heard of");
  const heard = subTasksOf([bg, ev(2, { type: "run.ended", outcome: "done" }), ev(10, { type: "run.started", causedBy: 9 }), ev(15, { type: "agent.task", id: "bg", status: "running", doing: "Running a command" }), ev(20, { type: "run.ended", outcome: "done" })]);
  assert.equal(heard[0]?.status, "running", "one heard of in that turn is still at work");
});

test("its thinking after its words is said as thinking, not as still writing them", () => {
  const evs = [ev(1, { type: "run.started" }), ev(2, { type: "agent.message", text: "The Sonnet agents are running.", toolCalls: [] })];
  assert.equal(doingNow(evs, "main", null)?.text, "Writing its answer");
  assert.equal(doingNow(evs, "main", "reasoning")?.text, "Thinking about what to do next");
  assert.equal(doingNow(evs, "main", "tool:Waiting on its workflow: Finish the run")?.text, "Waiting on its workflow: Finish the run");
});

test("a turn Claude Code closes only for an earlier session's notice is held for the answer to the message (Arun, 2026-11-29: \"Gemma 3 12B\" marked picked up, never answered)", () => {
  const fresh = () => claude.parser({ prompt: "Gemma 3 12B", system: "", mode: "full" } as unknown as TurnSpec);
  const line = (o: Record<string, unknown>) => JSON.stringify(o);
  const result = line({ type: "result", subtype: "success", is_error: false, result: "", session_id: "s", usage: {} });
  const notice = line({ type: "system", subtype: "task_notification", task_id: "wf-old", status: "stopped", summary: "Background workflow didn't finish before the previous session ended" });
  const done = (out: ReturnType<ReturnType<typeof fresh>>) => out.find((o) => o.kind === "done") as { held?: boolean } | undefined;
  // The notice, then a close with nothing said: Claude Code answering the notice, the message still to come. Held.
  let p = fresh();
  p(notice);
  assert.equal(done(p(result))?.held, true);
  // Then its answer, and the close after it ends the turn.
  p(line({ type: "assistant", message: { content: [{ type: "text", text: "Starting Gemma 3 12B." }] }, parent_tool_use_id: null }));
  assert.equal(done(p(result))?.held, undefined);
  // A close with no notice is a turn's end, said or not.
  p = fresh();
  assert.equal(done(p(result))?.held, undefined);
  // Word of a task this turn started (its own subagent back) is not a leftover.
  p = fresh();
  p(line({ type: "system", subtype: "task_started", task_id: "t1", description: "Look", task_type: "local_agent" }));
  p(line({ type: "system", subtype: "task_notification", task_id: "t1", status: "completed", summary: "Done" }));
  assert.equal(done(p(result))?.held, undefined);
  // Something said before the close: a real answer, ended there.
  p = fresh();
  p(notice);
  p(line({ type: "assistant", message: { content: [{ type: "text", text: "On it." }] }, parent_tool_use_id: null }));
  assert.equal(done(p(result))?.held, undefined);
});
