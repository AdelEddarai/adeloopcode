import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

// Apps per crew mate, at Read, Draft or Act (Arun, 2026-11-30; mate-apps.ts). Never the person's own ~/.friday or ~/.codex.
process.env.FRIDAY_STATE_DIR = await mkdtemp(path.join(tmpdir(), "friday-mate-apps-"));
process.env.CODEX_HOME = await mkdtemp(path.join(tmpdir(), "friday-mate-apps-codex-"));
const A = await import("../src/mate-apps.js");
const C = await import("../src/runner/connections.js");

test("a tool's level: the server's own hints first, else its name; anything unplaced is Act", () => {
  // Gmail's own names.
  assert.equal(A.toolLevel("search_threads"), "read");
  assert.equal(A.toolLevel("get_message"), "read");
  assert.equal(A.toolLevel("list_drafts"), "read", "its verb says it only looks, before the word draft does");
  assert.equal(A.toolLevel("create_draft"), "draft");
  assert.equal(A.toolLevel("update_draft"), "draft");
  assert.equal(A.toolLevel("send_message"), "act");
  assert.equal(A.toolLevel("send_draft"), "act", "a draft that goes out is Act");
  assert.equal(A.toolLevel("delete_draft"), "act");
  assert.equal(A.toolLevel("trash_thread"), "act");
  // Others' ways of naming: a service prefix, camelCase, a verb it doesn't know.
  assert.equal(A.toolLevel("slack_list_channels"), "read");
  assert.equal(A.toolLevel("slack_post_message"), "act");
  assert.equal(A.toolLevel("createDraft"), "draft");
  assert.equal(A.toolLevel("github_merge_pull_request"), "act");
  assert.equal(A.toolLevel("frobnicate"), "act");
  assert.equal(A.toolLevel("preview_invite"), "draft");
  // The server's word over the name.
  assert.equal(A.toolLevel("frobnicate", "ro"), "read");
  assert.equal(A.toolLevel("get_thing", "x"), "act");
  assert.equal(A.toolLevel("get_thing", "rw"), "act", "it said it writes");
  assert.equal(A.toolLevel("create_draft", "rw"), "draft");
  assert.equal(A.hintOf({ readOnlyHint: true }), "ro");
  assert.equal(A.hintOf({ destructiveHint: true }), "x");
  assert.equal(A.hintOf({ readOnlyHint: false }), "rw");
  assert.equal(A.hintOf({}), undefined);
});

test("blocked at each level: Read keeps lookups, Draft adds drafts, Act keeps all", () => {
  const names = ["search_threads", "create_draft", "send_message"];
  assert.deepEqual(A.blockedTools(names, undefined, "read"), ["create_draft", "send_message"]);
  assert.deepEqual(A.blockedTools(names, undefined, "draft"), ["send_message"]);
  assert.deepEqual(A.blockedTools(names, undefined, "act"), []);
  assert.deepEqual(A.blockedTools(["frobnicate"], { frobnicate: "ro" }, "read"), []);
});

test("apps as the page sends them: checked, scope trimmed; null is back to every app", () => {
  assert.equal(A.cleanApps(null), undefined);
  assert.deepEqual(A.cleanApps({}), {});
  assert.deepEqual(A.cleanApps({ abc: { level: "draft", scope: "  #launch,   #crew only " }, bad: { level: "all" }, "../x": { level: "read" } }), { abc: { level: "draft", scope: "#launch, #crew only" } });
});

test("its note: which apps, at what level and where; with none, how to ask", () => {
  const line = A.appsNote({ a: { level: "draft" }, b: { level: "act", scope: "#launch only" }, gone: { level: "read" } }, (id) => (id === "a" ? "Gmail" : id === "b" ? "Slack" : null));
  assert.match(line, /Your apps: Gmail \(Draft\), Slack \(Act; only #launch only\)/);
  assert.match(line, /request_app/);
  assert.match(A.appsNote({}, () => null), /no apps/);
  assert.equal(A.appsNote(undefined, () => null), "", "every app, as before: nothing said");
});

test("an app asked for by name: its own, its directory entry's, or one that starts so", () => {
  const list = [
    { id: "c1", name: "google-calendar", catalog: "gcal" },
    { id: "c2", name: "gmail", catalog: "gmail" },
  ];
  const named = (c: string) => ({ gcal: "Google Calendar", gmail: "Gmail" })[c];
  assert.equal(A.findApp(list, "Google Calendar", named)?.id, "c1");
  assert.equal(A.findApp(list, "calendar", named), undefined, "not a guess from the middle of a name");
  assert.equal(A.findApp(list, "gmail", named)?.id, "c2");
  assert.equal(A.findApp(list, "Google", named)?.id, "c1");
});

const gmail = { id: "g1", name: "gmail", transport: "http" as const, url: "https://gmail.example/mcp", listed: { names: ["search_threads", "create_draft", "send_message"] } };
const slack = { id: "s1", name: "slack", transport: "stdio" as const, command: "node", args: ["slack.js"], listed: { names: ["list_channels", "post_message"], hints: { list_channels: "ro" as const } } };
const own = { name: "from-claude-code", transport: "stdio" as const, command: "node", args: ["x.js"] };

test("a mate's servers: only those given, each held to its level; the person's own Claude Code ones never", () => {
  const { servers, held } = C.mateServers([gmail, slack, own], { g1: { level: "draft" } });
  assert.deepEqual(servers.map((s) => s.name), ["gmail"]);
  assert.deepEqual(held.gmail, { level: "draft", blocked: ["send_message"], allowed: ["search_threads", "create_draft"] });
  assert.deepEqual(C.mateServers([gmail, slack], {}).servers, [], "a new mate: none");
  // Its tools never listed: below Act it can't be told what it would hand out, so it isn't handed.
  assert.deepEqual(C.mateServers([{ ...gmail, listed: undefined }], { g1: { level: "read" } }).servers, []);
  assert.equal(C.mateServers([{ ...gmail, listed: undefined }], { g1: { level: "act" } }).servers.length, 1);
});

test("Claude Code for a mate: only its servers in the file, and deny rules for the rest, on its command line", async () => {
  const { servers, held } = C.mateServers([gmail, slack], { g1: { level: "read" }, s1: { level: "act" } });
  const deny = C.claudeDenied(held, ["notion", "slack", "friday"]);
  assert.deepEqual(deny, ["mcp__gmail__create_draft", "mcp__gmail__send_message", "mcp__notion"], "the person's own Notion denied; Slack given; Friday's own never");
  const file = await C.claudeMountFile(servers, "mate-1");
  assert.deepEqual(Object.keys(JSON.parse(await readFile(file!, "utf8")).mcpServers).sort(), ["gmail", "slack"]);
  const { ADAPTERS } = await import("../src/runner/adapters.js");
  const args = ADAPTERS.claude.args({ prompt: "hi", resumeId: null, mode: "full", guarded: true, system: "", connections: { names: ["gmail", "slack"], claudeFile: file!, codexArgs: [], codexEnv: {}, amp: {}, deny } });
  const i = args.indexOf("--disallowedTools", args.indexOf("--mcp-config"));
  assert.ok(i > 0);
  assert.deepEqual(args.slice(i + 1, i + 4), deny);
  assert.ok(!ADAPTERS.claude.args({ prompt: "hi", resumeId: null, mode: "full", system: "", connections: { names: [], codexArgs: [], codexEnv: {}, amp: {} } }).includes("mcp__notion"), "anyone else: no deny rules");
});

test("Codex for a mate: its allow list below Act, and the person's own Codex servers turned off", async () => {
  await writeFile(path.join(process.env.CODEX_HOME!, "config.toml"), `model = "x"\n[mcp_servers.linear]\ncommand = "npx"\n[mcp_servers."my-notion"]\nurl = "https://n"\n[mcp_servers.gmail]\ncommand = "x"\n`);
  const off = await C.codexOwnServers();
  assert.deepEqual(off, ["linear", "my-notion", "gmail"]);
  const { servers, held } = C.mateServers([gmail, slack], { g1: { level: "draft" }, s1: { level: "act" } });
  const { args } = C.codexMount(servers, held, off);
  assert.ok(args.includes('mcp_servers.gmail.enabled_tools=["search_threads", "create_draft"]'));
  assert.ok(!args.some((a) => a.startsWith("mcp_servers.slack.enabled_tools")), "Act: all of Slack");
  assert.ok(args.includes("mcp_servers.linear.enabled=false") && args.includes("mcp_servers.my-notion.enabled=false"));
  assert.ok(!args.includes("mcp_servers.gmail.enabled=false"), "one it was given by that name stays on");
  // Anyone else's: as before.
  assert.ok(!C.codexMount([gmail]).args.some((a) => /enabled/.test(a)));
});

test("a server's hints kept with its test, for its tools' levels", async () => {
  const f = path.join(process.env.FRIDAY_STATE_DIR!, "hinted.mjs");
  await writeFile(
    f,
    `import { createInterface } from "node:readline";
const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
for await (const l of createInterface({ input: process.stdin })) {
  const m = JSON.parse(l);
  if (m.method === "initialize") out({ id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "h", version: "1" } } });
  if (m.method === "tools/list") out({ id: m.id, result: { tools: [{ name: "look", annotations: { readOnlyHint: true } }, { name: "wipe", annotations: { destructiveHint: true } }, { name: "plain" }] } });
}`,
  );
  const s = await C.testConnection({ transport: "stdio", command: process.execPath, args: [f] });
  assert.deepEqual(s.names, ["look", "wipe", "plain"]);
  assert.deepEqual(s.hints, { look: "ro", wipe: "x" });
});
