// A kept Claude Code switches model when Auto picks another for a turn, instead of being started again (Arun, 2026-11-29:
// "there should basically be no delay"): starting again cost the turn Claude Code's whole start, its MCP servers included.
import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { modelSwap, keyOf, WarmClaude } from "../src/runner/spawn-cli.js";

/** Says back its pid and the model it is on with each result; switches on set_model, or refuses it when REFUSE is set. */
const FAKE = `#!/usr/bin/env node
import { createInterface } from "node:readline";
const argv = process.argv.slice(2);
let model = argv.includes("--model") ? argv[argv.indexOf("--model") + 1] : "default";
const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
out({ type: "system", subtype: "init", session_id: "s1" });
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type === "control_request") {
    if (m.request.subtype === "set_model" && !process.env.REFUSE) model = m.request.model ?? "default";
    const ok = m.request.subtype !== "set_model" || !process.env.REFUSE;
    out({ type: "control_response", response: ok ? { subtype: "success", request_id: m.request_id } : { subtype: "error", request_id: m.request_id, error: "no" } });
    return;
  }
  if (m.type !== "user") return;
  out({ type: "result", subtype: "success", result: process.pid + ":" + model, session_id: "s1" });
});
`;

async function fake(t: test.TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), "friday-swap-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "fake-claude.mjs");
  await writeFile(bin, FAKE);
  await chmod(bin, 0o755);
  return bin;
}

async function turn(warm: WarmClaude, bin: string, model: string | null, env: Record<string, string> = {}): Promise<[string, string]> {
  const child = warm.start(process.execPath, [bin, "-p", ...(model ? ["--model", model] : []), "--permission-mode", "acceptEdits"], { env: { ...process.env, ...env } as Record<string, string> });
  const lines: string[] = [];
  child.stdout!.on("data", (d: Buffer) => lines.push(...String(d).split("\n").filter(Boolean)));
  child.stdin!.end("hi");
  await new Promise<void>((r) => child.once("exit", () => r()));
  const said = lines.map((l) => JSON.parse(l)).find((m) => m.type === "result")?.result as string;
  return said.split(":") as [string, string];
}

test("only the model differing is a switch; anything else is a new process", () => {
  const k = (args: string[], account = "") => `${keyOf("claude", args, "/w")}|${account}`;
  assert.equal(modelSwap(k(["-p", "--model", "opus"]), k(["-p", "--model", "sonnet"])), "sonnet");
  assert.equal(modelSwap(k(["-p", "--model", "opus"]), k(["-p"])), "", "back to its own default");
  assert.equal(modelSwap(k(["-p", "--model", "opus", "--effort", "high"]), k(["-p", "--model", "sonnet", "--effort", "low"])), undefined, "effort is a flag of the process");
  assert.equal(modelSwap(k(["-p", "--model", "opus"]), k(["-p", "--model", "sonnet"], "/other")), undefined, "another account");
  assert.equal(modelSwap(k(["-p", "--model", "opus"]), k(["-p", "--model", "opus"])), undefined, "the same key isn't a switch");
});

test("Auto picking another model switches the kept Claude Code, the same process", { skip: process.platform === "win32" }, async (t) => {
  const bin = await fake(t);
  const warm = new WarmClaude();
  t.after(() => warm.close());
  const [pid1, m1] = await turn(warm, bin, "opus");
  const [pid2, m2] = await turn(warm, bin, "sonnet");
  const [pid3, m3] = await turn(warm, bin, null);
  assert.equal(m1, "opus");
  assert.deepEqual([pid2, m2], [pid1, "sonnet"], "switched in place, not started again");
  assert.deepEqual([pid3, m3], [pid1, "default"], "and back to its default");
});

test("one that refuses the switch is started afresh on the next turn", { skip: process.platform === "win32" }, async (t) => {
  const bin = await fake(t);
  const warm = new WarmClaude();
  t.after(() => warm.close());
  const env = { REFUSE: "1" };
  const [pid1] = await turn(warm, bin, "opus", env);
  await turn(warm, bin, "sonnet", env);
  const [pid3, m3] = await turn(warm, bin, "sonnet", env);
  assert.notEqual(pid3, pid1, "started again");
  assert.equal(m3, "sonnet", "with the model on its command line");
});
