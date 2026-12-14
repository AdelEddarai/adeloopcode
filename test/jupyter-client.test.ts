// The kernel client's output folding (jupyter-client.ts): iopub messages for one request become notebook outputs,
// other requests' traffic is ignored, and the kernel going idle ends the run. A live server is smoke-tested by hand.
import assert from "node:assert/strict";
import test from "node:test";
import { reduceExecution, type KernelMessage } from "../src/client/jupyter-client.js";

const msg = (channel: string, type: string, parent: string, content: Record<string, unknown> = {}): KernelMessage => ({
  channel,
  header: { msg_type: type, msg_id: `m-${type}-${parent}` },
  parent_header: { msg_id: parent },
  content,
});

test("folding: streams merge, results and errors land, idle ends it", () => {
  const msgs: KernelMessage[] = [
    msg("iopub", "status", "p1", { execution_state: "busy" }),
    msg("iopub", "stream", "p1", { name: "stdout", text: "hel" }),
    msg("iopub", "stream", "other", { name: "stdout", text: "not mine" }),
    msg("iopub", "stream", "p1", { name: "stdout", text: "lo\n" }),
    msg("iopub", "stream", "p1", { name: "stderr", text: "warn" }),
    msg("iopub", "execute_result", "p1", { execution_count: 7, data: { "text/plain": "42" }, metadata: {} }),
    msg("shell", "execute_reply", "p1", { status: "ok", execution_count: 7 }),
  ];
  const mid = reduceExecution(msgs, "p1");
  assert.equal(mid.done, false, "not idle yet");
  assert.equal(mid.count, 7);
  assert.deepEqual(mid.outputs.map((o) => o.output_type), ["stream", "stream", "execute_result"]);
  assert.equal(mid.outputs[0]!.text, "hello\n", "same-name streams merge");
  assert.equal(mid.outputs[2]!.data!["text/plain"], "42");

  const end = reduceExecution([...msgs, msg("iopub", "status", "p1", { execution_state: "idle" })], "p1");
  assert.equal(end.done, true);
});

test("folding: errors become error outputs, clear_output empties unless waiting", () => {
  const msgs: KernelMessage[] = [
    msg("iopub", "stream", "p", { name: "stdout", text: "before" }),
    msg("iopub", "clear_output", "p", { wait: true }),
    msg("iopub", "error", "p", { ename: "ValueError", evalue: "bad", traceback: ["line1"] }),
  ];
  const r = reduceExecution(msgs, "p");
  assert.equal(r.outputs.length, 2, "wait-clear keeps what came before");
  assert.equal(r.outputs[1]!.output_type, "error");
  assert.deepEqual(r.outputs[1]!.traceback, ["line1"]);

  const cleared = reduceExecution([...msgs, msg("iopub", "clear_output", "p", { wait: false })], "p");
  assert.equal(cleared.outputs.length, 0);
});
