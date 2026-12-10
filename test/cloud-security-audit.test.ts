// ACode Cloud security audit (M5): the synced surface stays minimal — proxy
// identity headers carry exactly the six signed fields and nothing secret;
// forgetting a machine drops its live link at once; the archive stores
// exactly the raws the session store hands it (the store redacts secrets via
// hideSecretsIn at append time, src/session/store.ts, before any push).
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type http from "node:http";
import { test } from "node:test";
import type WebSocket from "ws";
import { signProxyHeaders } from "../src/cloud/proxy-auth.js";
import { CloudLinks } from "../src/cloud/links.js";
import { PostgresSessionArchive, type ArchiveDb } from "../src/cloud/archive.js";

test("signed identity headers expose exactly the six expected fields, no secrets", () => {
  const headers = signProxyHeaders("test-secret", {
    id: "user-1",
    name: "Sara Adel",
    email: "sara@example.com",
    provider: "github",
  });
  assert.deepEqual(Object.keys(headers).sort(), [
    "x-acode-provider",
    "x-acode-sig",
    "x-acode-ts",
    "x-acode-user-email",
    "x-acode-user-id",
    "x-acode-user-name",
  ]);
  for (const [k, v] of Object.entries(headers)) {
    assert.ok(!/token|password|secret|key/i.test(k), `unexpected header field: ${k}`);
    assert.ok(!v.includes("test-secret"), "the shared secret never appears in a header value");
  }
  assert.match(headers["x-acode-sig"], /^[0-9a-f]{64}$/);
});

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

test("forgetting a machine drops its live link immediately", async () => {
  const links = new CloudLinks({
    verify: async (token) =>
      token === "good-token"
        ? { userId: "user-1", userName: "Sara", machineId: "machine-1" }
        : null,
  });
  const ws = new FakeWS();
  links.accept(ws as unknown as WebSocket, {
    url: "/link?token=good-token",
    headers: {},
    socket: { remoteAddress: "127.0.0.1" },
  } as unknown as http.IncomingMessage);
  ws.emit("message", JSON.stringify({ kind: "hello", machine: { name: "MBP", platform: "darwin" }, tools: [] }));
  await tick();
  assert.equal(links.connected("machine-1"), true);

  links.forget("machine-1");
  assert.equal(links.connected("machine-1"), false);
  assert.equal(ws.closedCode, 4002, "socket closed with the removed code");
  await assert.rejects(() => links.call("machine-1", "tools", {}), /isn't connected/);
});

test("archive stores exactly the raws it is handed (redaction is the store's job, upstream)", async () => {
  const stored: string[] = [];
  const db: ArchiveDb = {
    async query(sql, params) {
      if (sql.startsWith("insert into acode_session_events")) stored.push(String(params[2]));
      if (sql.startsWith("select raw from acode_session_events")) {
        return { rows: stored.map((raw) => ({ raw })) };
      }
      if (sql.startsWith("select coalesce(max(seq)")) return { rows: [{ seq: stored.length }] };
      return { rows: [] };
    },
  };
  const archive = new PostgresSessionArchive(db);
  archive.push("s1", 1, ['{"seq":1,"text":"hello"}']);
  await archive.flush();
  assert.deepEqual(await archive.read("s1"), ['{"seq":1,"text":"hello"}']);
});
