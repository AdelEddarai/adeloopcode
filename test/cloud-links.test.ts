// ACode Cloud machine registry (src/cloud/links.ts, M2b): a token-verified
// machine links over /link?token=…, says hello with its tools, and answers
// calls — scoped strictly to the account its token verified as.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type http from "node:http";
import { test } from "node:test";
import type WebSocket from "ws";
import { CloudLinks } from "../src/cloud/links.js";

class FakeWS extends EventEmitter {
  readyState = 1;
  sent: Record<string, unknown>[] = [];
  closedCode: number | undefined;
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(code?: number): void {
    if (this.readyState === 0) return;
    this.readyState = 0;
    this.closedCode = code;
    this.emit("close");
  }
}

const tick = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

const req = (token: string) =>
  ({ url: `/link?token=${encodeURIComponent(token)}`, headers: {}, socket: { remoteAddress: "127.0.0.1" } }) as unknown as http.IncomingMessage;

function registry(): CloudLinks {
  return new CloudLinks({
    verify: async (token) => {
      if (token === "good-token") return { userId: "user-1", userName: "Sara", machineId: "machine-1", machineName: "Sara's MBP" };
      if (token === "other-token") return { userId: "user-2", userName: "Omar", machineId: "machine-2" };
      return null;
    },
  });
}

async function connect(links: CloudLinks, token: string, machineName: string): Promise<FakeWS> {
  const ws = new FakeWS();
  links.accept(ws as unknown as WebSocket, req(token));
  // Hello raced ahead of verification on purpose: it must be buffered, not lost.
  ws.emit(
    "message",
    JSON.stringify({
      kind: "hello",
      machine: { name: machineName, platform: "darwin" },
      tools: [{ tool: "codex", name: "Codex", path: "/usr/bin/codex", loggedIn: true, source: "cli" }],
    }),
  );
  await tick();
  return ws;
}

test("a verified machine links, reports tools, and answers calls for its owner only", async () => {
  const links = registry();
  const ws = await connect(links, "good-token", "Sara's MBP");

  const linked = ws.sent.find((m) => m.kind === "linked") as { owner?: { id?: string } } | undefined;
  assert.equal(linked?.owner?.id, "user-1", "hello answered with the token owner's identity");
  assert.equal(links.connected("machine-1"), true);
  assert.equal(links.tokenFor("user-1"), "machine-1");
  assert.equal(links.tokenFor("user-2"), null, "another user has no machine here");
  assert.deepEqual(await links.owner("machine-1"), { id: "user-1", name: "Sara" });
  assert.equal((await links.machineToken("user-1", "machine-1"))?.token, "machine-1");
  assert.equal(await links.machineToken("user-2", "machine-1"), null, "machineToken refuses another user's machine");
  assert.equal(links.status("machine-1").tools?.[0]?.tool, "codex");

  const pending = links.call<{ tools: string[] }>("machine-1", "tools", {});
  await tick();
  const call = ws.sent.find((m) => m.kind === "call") as { id?: string } | undefined;
  assert.ok(call?.id, "call frame sent to the machine");
  ws.emit("message", JSON.stringify({ kind: "result", id: call.id, ok: true, value: { tools: ["codex"] } }));
  assert.deepEqual(await pending, { tools: ["codex"] });

  links.closeAll();
});

test("hello/tools frames report the inventory through onTools (for DB persistence)", async () => {
  const links = registry();
  const seen: { id: string; tools: unknown[] }[] = [];
  links.onTools = (id, tools) => seen.push({ id, tools: tools as unknown[] });

  const ws = await connect(links, "good-token", "Sara's MBP");
  assert.equal(seen.length, 1, "hello tools reported");
  assert.equal(seen[0]?.id, "machine-1");
  assert.equal((seen[0]?.tools[0] as { tool?: string })?.tool, "codex");

  ws.emit(
    "message",
    JSON.stringify({ kind: "tools", tools: [{ tool: "opencode", name: "OpenCode", path: "/usr/bin/opencode", loggedIn: true, source: "cli" }] }),
  );
  await tick();
  assert.equal(seen.length, 2, "later tools frame reported too");
  assert.equal((seen[1]?.tools[0] as { tool?: string })?.tool, "opencode");
  assert.equal(links.status("machine-1").tools?.[0]?.tool, "opencode");

  links.closeAll();
});

test("an unverified token is refused and never linked", async () => {
  const links = registry();
  const ws = await connect(links, "bad-token", "Mystery Box");
  assert.equal(ws.closedCode, 4003);
  assert.equal(ws.sent.some((m) => m.kind === "linked"), false);
  assert.deepEqual(links.list(), []);
});

test("any sign of life reports activity (hello, frames, protocol pongs) for last-seen", async () => {
  const links = registry();
  const seen: string[] = [];
  links.onActivity = (id) => seen.push(id);

  const ws = await connect(links, "good-token", "Sara's MBP");
  assert.ok(seen.includes("machine-1"), "hello counts as activity");

  const before = seen.length;
  ws.emit("pong");
  assert.equal(seen.length, before + 1, "a protocol pong counts (keep-alive pings never reach the message handler)");

  ws.emit("message", JSON.stringify({ kind: "tools", tools: [] }));
  await tick();
  assert.equal(seen.length, before + 2, "any later frame counts too");

  links.closeAll();
});

test("the linked frame carries the deployment's ready-model catalogue", async () => {
  const links = new CloudLinks({
    verify: async (token) =>
      token === "good-token" ? { userId: "user-1", userName: "Sara", machineId: "machine-1", machineName: "Sara's MBP" } : null,
    models: () => [
      { id: "ernie", label: "ERNIE 5.5 Flash (free)", free: true },
      { id: "deepseek", label: "DeepSeek Chat", free: false },
    ],
  });
  const ws = await connect(links, "good-token", "Sara's MBP");
  const linked = ws.sent.find((m) => m.kind === "linked");
  assert.deepEqual(linked?.models, [
    { id: "ernie", label: "ERNIE 5.5 Flash (free)", free: true },
    { id: "deepseek", label: "DeepSeek Chat", free: false },
  ]);

  const bare = registry();
  const ws2 = await connect(bare, "good-token", "Sara's MBP");
  assert.deepEqual(ws2.sent.find((m) => m.kind === "linked")?.models, [], "no catalogue configured: empty list, still linked");

  links.closeAll();
  bare.closeAll();
});
