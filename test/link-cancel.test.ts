// Stop reaching another computer (src/local/computers.ts, src/runner/host.ts): a call the asker stopped waiting on is told to stop
// there too (`cancel`), so an own model's request running on that computer ends rather than running on unseen (the local-model
// builder, 2026-12-05: Stop couldn't cancel a remote request).
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import { LocalLinks } from "../src/local/computers.js";

const MINI = "0123456789abcdef";

async function hub(t: test.TestContext) {
  const links = new LocalLinks({ id: "local", name: "Maya" });
  const server = http.createServer();
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, sock, head) => {
    // As the device listener hands a paired computer's link over (local/phone.ts).
    req.headers["x-friday-via"] = "computer";
    req.headers["x-friday-device"] = MINI;
    req.headers["x-friday-device-name"] = "Mac%20mini";
    wss.handleUpgrade(req, sock, head, (ws) => links.accept(ws, req));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  t.after(() => new Promise<void>((r) => { for (const c of wss.clients) c.terminate(); wss.close(); server.close(() => r()); server.closeAllConnections(); }));
  return { links, url: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}

test("a stopped call is cancelled on the other computer and rejects here at once", async (t) => {
  const h = await hub(t);
  const heard: { kind: string; id?: string; method?: string }[] = [];
  const sock = new WebSocket(`${h.url.replace(/^http/, "ws")}/link`);
  t.after(() => sock.terminate());
  sock.on("message", (raw) => heard.push(JSON.parse(String(raw))));
  await new Promise((r) => sock.once("open", r));
  sock.send(JSON.stringify({ kind: "hello", machine: { name: "mini", platform: "darwin" }, tools: [] }));
  for (let i = 0; i < 100 && !h.links.connected(MINI); i++) await new Promise((r) => setTimeout(r, 10));
  const ac = new AbortController();
  const asked = h.links.call(MINI, "models.own.complete", { id: "m1" }, 60_000, undefined, ac.signal);
  for (let i = 0; i < 100 && !heard.some((m) => m.kind === "call"); i++) await new Promise((r) => setTimeout(r, 10));
  const call = heard.find((m) => m.kind === "call")!;
  ac.abort();
  await assert.rejects(asked, /Stopped/);
  for (let i = 0; i < 100 && !heard.some((m) => m.kind === "cancel"); i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(heard.find((m) => m.kind === "cancel"), { kind: "cancel", id: call.id });
  // An answer arriving after the stop is nobody's: nothing breaks.
  sock.send(JSON.stringify({ kind: "result", id: call.id, ok: true, value: {} }));
  // Already stopped before it was asked: nothing is sent.
  const n = heard.length;
  await assert.rejects(h.links.call(MINI, "tools", {}, 60_000, undefined, AbortSignal.abort()), /Stopped/);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(heard.length, n);
});
