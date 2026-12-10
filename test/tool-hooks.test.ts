// A coding tool's own hooks tell Friday what it is doing in its own screen (runner/tool-hooks.ts; Arun, 2026-11-30: "build the
// hooks"): the settings Claude Code is given, Codex's notify, the script each runs posting to this runner's loopback server, and
// what each event says about the lane. The script never blocks: it exits at once whether or not anyone answers.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

let dir = "";
before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "friday-hooks-"));
  process.env.FRIDAY_STATE_DIR = dir;
});
after(() => rm(dir, { recursive: true, force: true }));

const run = (args: string[], stdin?: string) =>
  new Promise<{ code: number | null; ms: number; out: string }>((resolve) => {
    const t0 = Date.now();
    const c = execFile(process.execPath, args, (_e, out) => resolve({ code: c.exitCode, ms: Date.now() - t0, out: String(out) }));
    if (stdin !== undefined) c.stdin!.end(stdin);
    else c.stdin!.end();
  });

test("the hook script posts Claude Code's and Codex's events to the runner, says nothing and exits at once", async () => {
  const { openFridayMcp, ensureHookShim } = await import("../src/runner/friday-mcp.js");
  const got: Record<string, unknown>[] = [];
  const mcp = await openFridayMcp({ tools: async () => ({ tools: [] }), call: async () => ({ output: "" }), hook: (e) => void got.push(e) }, process.execPath);
  try {
    const script = await ensureHookShim();
    const a = await run([script, mcp.urlFile, "tool"], JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "npm test" }, session_id: "s1" }));
    assert.equal(a.code, 0);
    assert.equal(a.out, "", "nothing on stdout, which Claude Code would read as the hook's answer");
    const b = await run([script, mcp.urlFile, "codex", JSON.stringify({ type: "agent-turn-complete", "last-assistant-message": "Done" })]);
    assert.equal(b.code, 0);
    for (let i = 0; i < 40 && got.length < 2; i++) await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(got[0], { event: "tool", hook_event_name: "PreToolUse", tool_name: "Bash", session_id: "s1" }, "only the few fields read, never the tool's input");
    assert.equal(got[1]!.event, "codex");
    assert.equal(got[1]!.type, "agent-turn-complete");
  } finally {
    mcp.close();
  }
  // Nobody listening (the runner gone): still exits 0, within its second.
  const gone = path.join(dir, "gone.url");
  await writeFile(gone, "http://127.0.0.1:9/mesh/nobody");
  const c = await run([(await import("../src/runner/friday-mcp.js")).hookShimPath(), gone, "stop"], "{}");
  assert.equal(c.code, 0);
  assert.ok(c.ms < 2500, `took ${c.ms} ms`);
});

test("Claude Code gets its hooks as settings, Codex as notify; what each event says about the lane", async () => {
  const { claudeHookSettings, codexNotify, hookArgs, hookNode, liveFrom } = await import("../src/runner/tool-hooks.js");
  const t = { node: "/usr/local/bin/node", script: "/home/a b/.friday/friday-hook.mjs", urlFile: "/home/a b/.friday/mesh/x.url" };
  const s = JSON.parse(claudeHookSettings(t)) as { hooks: Record<string, { matcher?: string; hooks: { type: string; command: string; timeout: number }[] }[]> };
  assert.deepEqual(Object.keys(s.hooks).sort(), ["Notification", "PreToolUse", "Stop", "UserPromptSubmit"]);
  assert.equal(s.hooks.PreToolUse![0]!.matcher, "*");
  assert.equal(s.hooks.Stop![0]!.hooks[0]!.command, `"/usr/local/bin/node" "/home/a b/.friday/friday-hook.mjs" "/home/a b/.friday/mesh/x.url" stop`, "each path one quoted word");
  assert.deepEqual(codexNotify(t), ["-c", `notify=["/usr/local/bin/node","/home/a b/.friday/friday-hook.mjs","/home/a b/.friday/mesh/x.url","codex"]`]);
  assert.equal(hookArgs("claude", t)[0], "--settings");
  assert.deepEqual(hookArgs("cursor", t), []);
  assert.deepEqual(hookArgs("claude", null), []);
  // The desktop app's own binary isn't a Node a hook's command line can run.
  assert.equal(hookNode("/Applications/Friday.app/Contents/MacOS/Friday", "/Applications/Friday.app/Contents/MacOS/Friday", true), null);
  assert.equal(hookNode("/usr/local/bin/node", "/Applications/Friday.app/Contents/MacOS/Friday", true), "/usr/local/bin/node");

  assert.deepEqual(liveFrom({ event: "prompt" }), { state: "working" });
  assert.deepEqual(liveFrom({ event: "tool", tool_name: "Bash" }), { state: "working", step: "Bash" });
  assert.deepEqual(liveFrom({ event: "tool", tool_name: "mcp__linear__create_issue" }), { state: "working", step: "linear: create_issue" });
  assert.deepEqual(liveFrom({ event: "notify", notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" }), { state: "waiting" });
  assert.deepEqual(liveFrom({ event: "notify", message: "Claude is waiting for your input" }), { state: "ready" });
  assert.equal(liveFrom({ event: "notify", message: "something else" }), null);
  assert.deepEqual(liveFrom({ event: "stop" }), { state: "ready" });
  assert.deepEqual(liveFrom({ event: "codex", type: "agent-turn-complete" }), { state: "ready" });
  assert.equal(liveFrom({ event: "nonsense" }), null);
});
