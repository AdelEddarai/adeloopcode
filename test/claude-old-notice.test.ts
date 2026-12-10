// A kept Claude Code that closes a turn only for word of an earlier session's background task is held for its answer to the
// message (Arun, 2026-11-29: "Gemma 3 12B" was marked picked up and never answered, twice in one session). Resuming a conversation
// whose workflow an earlier session left unfinished, Claude Code says so and closes a turn for that notice, nothing said, before it
// reads the person's message; the answer came after the turn had ended and went to nobody.
import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { WarmClaude } from "../src/runner/spawn-cli.js";

/** On its first message, the leftover's notice and an empty close, then its answer; on later ones, just its answer. NOTICE=own: the notice is of a task it started this turn. */
const FAKE = `#!/usr/bin/env node
import { createInterface } from "node:readline";
const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
out({ type: "system", subtype: "init", session_id: "s1" });
let first = true;
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id } });
  if (m.type !== "user") return;
  if (first) {
    first = false;
    if (process.env.NOTICE === "own") out({ type: "system", subtype: "task_started", task_id: "w1", description: "x" });
    out({ type: "system", subtype: "task_notification", task_id: "w1", status: "stopped", summary: "Background workflow didn't finish before the previous session ended" });
    out({ type: "result", subtype: "success", is_error: false, result: "", session_id: "s1" });
    if (process.env.NOTICE === "own") return;
  }
  setTimeout(() => {
    out({ type: "assistant", message: { content: [{ type: "text", text: "Starting Gemma 3 12B." }] }, parent_tool_use_id: null });
    out({ type: "result", subtype: "success", is_error: false, result: "Starting Gemma 3 12B.", session_id: "s1" });
  }, 200);
});
`;

async function fake(t: test.TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), "friday-notice-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "fake-claude.mjs");
  await writeFile(bin, FAKE);
  await chmod(bin, 0o755);
  return bin;
}

async function turn(warm: WarmClaude, bin: string, env: Record<string, string> = {}): Promise<string[]> {
  const child = warm.start(process.execPath, [bin, "-p", "--permission-mode", "acceptEdits"], { env: { ...process.env, ...env } as Record<string, string> });
  const lines: string[] = [];
  child.stdout!.on("data", (d: Buffer) => lines.push(...String(d).split("\n").filter(Boolean)));
  child.stdin!.end("Gemma 3 12B");
  await new Promise<void>((r) => child.once("exit", () => r()));
  return lines.map((l) => JSON.parse(l)).filter((m) => m.type === "assistant").map((m) => m.message.content[0].text);
}

test("a turn closed only for an earlier session's notice stays open for the answer to the message", { skip: process.platform === "win32" }, async (t) => {
  const bin = await fake(t);
  const warm = new WarmClaude();
  t.after(() => warm.close());
  assert.deepEqual(await turn(warm, bin), ["Starting Gemma 3 12B."], "the answer is the turn's");
  assert.deepEqual(await turn(warm, bin), ["Starting Gemma 3 12B."], "and the next turn is its own");
});

test("word of a task the turn started itself is not a leftover: its close ends the turn", { skip: process.platform === "win32" }, async (t) => {
  const bin = await fake(t);
  const warm = new WarmClaude();
  t.after(() => warm.close());
  const t0 = Date.now();
  assert.deepEqual(await turn(warm, bin, { NOTICE: "own" }), []);
  assert.ok(Date.now() - t0 < 5000, "ended at once, not held");
});
