import { test } from "node:test";
import assert from "node:assert/strict";
import { subModelWords } from "../src/sub-model.js";
import { subTasksOf } from "../src/sub-tasks.js";
import type { SessionEvent } from "../src/types.js";

test("a subagent's model reads in words, an alias too, and a default reads as nothing", () => {
  assert.equal(subModelWords("claude-haiku-5-5"), "Haiku 5.5");
  assert.equal(subModelWords("claude-opus-5-5"), "Opus 5.5");
  assert.equal(subModelWords("haiku"), "Haiku");
  assert.equal(subModelWords("inherit"), "");
  assert.equal(subModelWords(""), "");
  assert.equal(subModelWords(undefined), "");
});

test("a subagent keeps the model its tool reported, through later updates that don't name it", () => {
  const ev = (seq: number, body: Record<string, unknown>) => ({ seq, ts: 1000 + seq, lane: "main", actor: { id: "a", name: "Claude Code" }, body: { type: "agent.task", ...body } }) as unknown as SessionEvent;
  const [t] = subTasksOf([ev(1, { id: "t1", status: "running", description: "Re-run the replay" }), ev(2, { id: "t1", status: "running", model: "claude-haiku-5-5" }), ev(3, { id: "t1", status: "running", doing: "Running a command", steps: 2 })]);
  assert.equal(t!.model, "claude-haiku-5-5");
  assert.equal(t!.doing, "Running a command");
});
