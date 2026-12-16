// OpenCode's launch speed settings: config-level MCP servers are disabled for ACode's processes (ACode passes its own over ACP),
// keeping each server's full definition because a higher-precedence override replaces the whole object.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ADAPTERS, type TurnSpec } from "../src/runner/adapters.js";

const turn = (mode: TurnSpec["mode"] = "full"): TurnSpec => ({ prompt: "hi", resumeId: null, mode, system: "" });

test("OpenCode's config MCP servers are disabled with their full definition, and speed flags set", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "acode-opencode-"));
  const saved = { dir: process.env.OPENCODE_CONFIG_DIR, file: process.env.OPENCODE_CONFIG, content: process.env.OPENCODE_CONFIG_CONTENT };
  try {
    delete process.env.OPENCODE_CONFIG;
    process.env.OPENCODE_CONFIG_DIR = dir;
    delete process.env.OPENCODE_CONFIG_CONTENT;
    await writeFile(path.join(dir, "opencode.json"), JSON.stringify({ mcp: { trigger: { type: "local", command: ["npx", "trigger.dev@4.7.3", "mcp"], enabled: true } } }));

    const env = ADAPTERS.opencode.env!(turn());
    assert.equal(env.OPENCODE_DISABLE_AUTOUPDATE, "1");
    assert.equal(env.OPENCODE_PERMISSION, undefined, "full access asks nothing");
    const content = JSON.parse(env.OPENCODE_CONFIG_CONTENT!);
    assert.deepEqual(content.mcp.servers.trigger, { type: "local", command: ["npx", "trigger.dev@4.7.3", "mcp"], disabled: true });
    assert.equal(JSON.stringify(env).includes("enabled"), false, "enabled is replaced by disabled");

    const edits = ADAPTERS.opencode.env!(turn("edits"));
    assert.deepEqual(JSON.parse(edits.OPENCODE_PERMISSION!), { bash: "ask", webfetch: "ask" });

    // The current mcp.servers shape and an existing OPENCODE_CONFIG_CONTENT are merged, not dropped.
    await rm(path.join(dir, "opencode.json"));
    process.env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ theme: "dark", mcp: { servers: { docs: { type: "remote", url: "https://example.test/mcp" } }, legacy: { type: "local", command: ["legacy-mcp"], enabled: true } } });
    await writeFile(path.join(dir, "opencode.jsonc"), `{\n  // a comment\n  "mcp": { "servers": { "local-one": { "type": "local", "command": ["mcp-one"], "environment": { "A": "1" }, }, }, },\n}`);
    const merged = JSON.parse(ADAPTERS.opencode.env!(turn()).OPENCODE_CONFIG_CONTENT!);
    assert.equal(merged.theme, "dark");
    assert.deepEqual(merged.mcp.servers["local-one"], { type: "local", command: ["mcp-one"], environment: { A: "1" }, disabled: true });
    assert.deepEqual(merged.mcp.servers.docs, { type: "remote", url: "https://example.test/mcp", disabled: true }, "a server from existing content is disabled too");
    assert.deepEqual(merged.mcp.servers.legacy, { type: "local", command: ["legacy-mcp"], disabled: true }, "an older shape moves into servers");
    assert.equal(merged.mcp.legacy, undefined, "and is not left behind enabled");

    // No servers anywhere: no override, only the speed flag.
    await rm(path.join(dir, "opencode.jsonc"));
    delete process.env.OPENCODE_CONFIG_CONTENT;
    assert.deepEqual(ADAPTERS.opencode.env!(turn()), { OPENCODE_DISABLE_AUTOUPDATE: "1" });
  } finally {
    for (const [k, v] of [["OPENCODE_CONFIG_DIR", saved.dir], ["OPENCODE_CONFIG", saved.file], ["OPENCODE_CONFIG_CONTENT", saved.content]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
