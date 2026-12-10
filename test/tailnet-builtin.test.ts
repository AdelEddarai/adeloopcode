// Tailscale built into Friday (src/local/tailnet-builtin.ts; spec 21), against a stand-in helper that speaks main.go's protocol, so no
// test joins a tailnet: started, its control port asked only with its key, the device port let in once signed in, stopped when Friday
// closes; never started where Tailscale is installed or after the person turned it off; a test server never starts it; tailnet.ts reads
// the tailnet from it when no CLI answers; and only Tailscale's own login page is ever offered to open.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { BuiltinTailnet, builtinName, builtinWanted, keepBuiltin } from "../src/local/tailnet-builtin.js";
import { parseStatus, readTailnet } from "../src/local/tailnet.js";

/** A stand-in for friday-tailnet: prints its control line, answers /status (NeedsLogin, or Running after /login), records /expose. */
function standIn(dir: string): string {
  const f = path.join(dir, "fake-tailnet.mjs");
  writeFileSync(
    f,
    `#!/usr/bin/env node
import http from "node:http";
const key = "k" + Math.random().toString(36).slice(2);
let state = "NeedsLogin";
const exposed = [];
const s = http.createServer((req, res) => {
  if (req.headers["x-friday-tailnet-key"] !== key) { res.statusCode = 403; return res.end("no"); }
  let body = ""; req.on("data", (d) => (body += d)); req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/status") return res.end(JSON.stringify({ BackendState: state, AuthURL: state === "NeedsLogin" ? "https://login.tailscale.com/a/abc123" : "", Self: { ID: "n1", HostName: "friday-test", DNSName: "friday-test.tail1.ts.net.", OS: "macOS", UserID: 1, TailscaleIPs: ["100.101.102.103"] }, Peer: { p: { ID: "n2", HostName: "mini", DNSName: "mini.tail1.ts.net.", OS: "macOS", UserID: 1, TailscaleIPs: ["100.64.0.2"], Online: true } }, CurrentTailnet: { MagicDNSSuffix: "tail1.ts.net" }, Exposed: exposed }));
    if (req.url === "/login") { state = "Running"; return res.end("{}"); }
    if (req.url === "/expose") { exposed.push(JSON.parse(body).port); return res.end("{}"); }
    res.statusCode = 404; res.end("{}");
  });
});
s.listen(0, "127.0.0.1", () => console.log(JSON.stringify({ control: "127.0.0.1:" + s.address().port, key })));
process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
`,
  );
  chmodSync(f, 0o755);
  return f;
}

const kv = (v: string | null = null) => ({ get: async () => v });

test("started, asked with its key, the device port let in once signed in, stopped with Friday", { skip: process.platform === "win32" }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "friday-tn-"));
  // This test run is a test server (FRIDAY_NO_TELEMETRY=1), which never starts it: on, for this one.
  process.env.FRIDAY_BUILTIN_TAILNET = "1";
  try {
    const b = new BuiltinTailnet({ dir: path.join(dir, "state"), bin: standIn(dir), name: "friday-test" });
    const stop = keepBuiltin(b, { kv: kv(), installed: async () => false, devicePort: async () => 4390, everyMs: 100 });
    for (let i = 0; i < 50 && !b.running; i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(b.running, "started by itself");
    // Not signed in yet: tailnet.ts reads it as Friday's own, waiting, with Tailscale's own sign-in link.
    const before = await readTailnet(async () => ({ ok: false, out: "", missing: true }), ["tailscale"], b);
    assert.equal(before.source, "builtin");
    assert.equal(before.running, false);
    assert.equal(before.authUrl, "https://login.tailscale.com/a/abc123");
    assert.deepEqual(((await b.status()) as { Exposed: number[] }).Exposed, [], "nothing let in before it is signed in");
    await b.login();
    await new Promise((r) => setTimeout(r, 400));
    const after = await readTailnet(async () => ({ ok: false, out: "", missing: true }), ["tailscale"], b);
    assert.equal(after.running, true);
    assert.equal(after.authUrl, undefined);
    assert.equal(after.peers[0]?.name, "mini");
    assert.deepEqual(((await b.status()) as { Exposed: number[] }).Exposed, [4390], "the device port, once");
    stop();
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(b.running, false);
  } finally {
    delete process.env.FRIDAY_BUILTIN_TAILNET;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("never beside an installed Tailscale, nor once turned off, nor on a test server", async () => {
  let started = 0;
  const b = { running: false, start: async () => void started++, stop: () => {}, status: async () => ({}), expose: async () => {} } as unknown as BuiltinTailnet;
  const stopA = keepBuiltin(b, { kv: kv(), installed: async () => true, devicePort: async () => null, everyMs: 50 });
  await new Promise((r) => setTimeout(r, 150));
  stopA();
  assert.equal(started, 0, "Tailscale installed: Friday's own never starts");
  const env = { FRIDAY_BUILTIN_TAILNET: "1" };
  assert.equal(await builtinWanted(kv("off"), env), false, "turned off in Settings");
  assert.equal(await builtinWanted(kv(), env), true, "on by default");
  assert.equal(await builtinWanted(kv(), { FRIDAY_NO_TELEMETRY: "1" }), false, "a test server never starts it");
  assert.equal(await builtinWanted(kv(), { FRIDAY_BUILTIN_TAILNET: "0" }), false);
});

test("its name on the tailnet, and only Tailscale's own login page offered", () => {
  assert.equal(builtinName("Arun's MacBook Pro.local"), "friday-arun-s-macbook-pro");
  assert.equal(builtinName("!!!"), "friday-computer");
  assert.equal(parseStatus({ BackendState: "NeedsLogin", AuthURL: "https://login.tailscale.com/a/xyz" }).authUrl, "https://login.tailscale.com/a/xyz");
  assert.equal(parseStatus({ BackendState: "NeedsLogin", AuthURL: "https://evil.example/a/xyz" }).authUrl, undefined);
  assert.equal(parseStatus({ BackendState: "Running", AuthURL: "https://login.tailscale.com/a/xyz" }).authUrl, undefined);
});
