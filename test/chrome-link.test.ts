// Friday for Chrome's link (src/chrome-link.ts): pairing with the code on screen, which requests the extension's token lets in,
// commands down its socket and their answers, and a go-ahead's one-use pass.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { WebSocket } from "ws";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ChromeLink, chromeBrowsers, chromeRequest, chromeSocket, chromeTool, keepExtension, visibleExtensionFolder, type ChromeKV, type ChromeMate } from "../src/chrome-link.js";

const EXT = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

function kv(): ChromeKV & { rows: Map<string, string> } {
  const rows = new Map<string, string>();
  return {
    rows,
    hget: async (_k, f) => rows.get(f) ?? null,
    hset: async (_k, f, v) => void rows.set(f, v),
    hdel: async (_k, f) => void rows.delete(f),
    hgetall: async () => Object.fromEntries(rows),
  };
}

/** The extension's end of the socket: what Friday sent it, and a way to answer. */
class FakeSocket extends EventEmitter {
  readyState = 1;
  sent: Record<string, unknown>[] = [];
  closed: [number, string] | null = null;
  send(s: string) {
    this.sent.push(JSON.parse(s) as Record<string, unknown>);
  }
  close(code: number, why: string) {
    this.closed = [code, why];
    this.readyState = 3;
    this.emit("close");
  }
  say(m: unknown) {
    this.emit("message", Buffer.from(JSON.stringify(m)));
  }
}
const tick = () => new Promise((r) => setTimeout(r, 5));
// A command's deadline timer is unref'd (it never holds Friday open), so a test awaiting one would let Node's loop run dry on a
// quiet CI runner and cancel the file ("Promise resolution is still pending", public CI for v0.4.10 and v0.4.11): this holds it.
const alive = setInterval(() => {}, 1000);
after(() => clearInterval(alive));

async function paired(link: ChromeLink) {
  const { code } = link.newCode();
  const r = await link.pair(code, "Chrome on Mac");
  assert.ok("token" in r);
  return r;
}

async function connected(link: ChromeLink) {
  const p = await paired(link);
  const ws = new FakeSocket();
  link.attach(ws as unknown as WebSocket);
  ws.say({ t: "hello", token: p.token });
  await tick();
  return { ws, ...p };
}

test("a code pairs one Chrome once; its token is kept only as a hash", async () => {
  const store = kv();
  const link = new ChromeLink({ kv: store, prefix: "t:", friday: "http://127.0.0.1:4321" });
  const { code } = link.newCode();
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const r = await link.pair(code.toLowerCase().replace("-", " "), "Chrome on Mac");
  assert.ok("token" in r);
  assert.ok(![...store.rows.values()].some((v) => v.includes(r.token)), "the token itself is never kept");
  assert.equal((await link.check(r.token))?.name, "Chrome on Mac");
  assert.equal(await link.check("x".repeat(43)), null);
  // Used: the same code again is refused.
  const again = await link.pair(code, "Other");
  assert.ok("status" in again && again.status === 401);
  // Kept across a restart: a new link on the same store knows the token.
  const later = new ChromeLink({ kv: store, prefix: "t:", friday: "http://127.0.0.1:4321" });
  assert.equal((await later.check(r.token))?.id, r.id);
});

test("the key left in the extension's folder pairs it with no code; a key from another start doesn't", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "friday-ext-"));
  const link = new ChromeLink({ kv: kv(), prefix: "t:", friday: "http://127.0.0.1:4321" });
  await link.stamp(dir);
  assert.equal(await readFile(path.join(dir, "pair.json"), "utf8").catch(() => null), null, "no extension there, nothing left");
  await writeFile(path.join(dir, "manifest.json"), "{}");
  await link.stamp(dir);
  const f = JSON.parse(await readFile(path.join(dir, "pair.json"), "utf8")) as { base: string; key: string };
  assert.equal(f.base, "http://127.0.0.1:4321");
  const r = await link.pair(undefined, "Chrome on Mac", f.key);
  assert.ok("token" in r && (await link.check(r.token)), "paired, and its token works");
  const other = new ChromeLink({ kv: kv(), prefix: "t:", friday: "http://127.0.0.1:4321" });
  const no = await other.pair(undefined, "Chrome", f.key);
  assert.ok("status" in no && no.status === 401 && /earlier Friday/.test(no.error));
});

test("five wrong codes end the one on screen, and ten tries a minute is the most", async () => {
  let now = 1_000_000;
  const link = new ChromeLink({ kv: kv(), prefix: "t:", friday: "", now: () => now });
  const { code } = link.newCode();
  for (let i = 0; i < 5; i++) assert.ok("status" in (await link.pair("AAAA-AAAA", "")));
  const r = await link.pair(code, "");
  assert.ok("status" in r && /Too many wrong|run out/.test(r.error), "the right code no longer works");
  assert.equal(link.shownCode(), null);
  now += 61_000;
  link.newCode();
  for (let i = 0; i < 10; i++) await link.pair("BBBB-BBBB", "");
  const limited = await link.pair("BBBB-BBBB", "");
  assert.ok("status" in limited && limited.status === 429);
  // And a code runs out after ten minutes.
  now += 61_000;
  const c2 = link.newCode();
  now += 11 * 60_000;
  const old = await link.pair(c2.code, "");
  assert.ok("status" in old && /run out/.test(old.error));
});

test("only the extension's few routes, with its token, on this computer's own address, go through as Chrome's", () => {
  const h = (o: Record<string, string> = {}) => ({ host: "127.0.0.1:4321", origin: EXT, "x-friday-chrome": "tok", ...o });
  assert.equal(chromeRequest("GET", "/api/chrome/crew", h()), "token");
  assert.equal(chromeRequest("GET", "/api/sessions/abcd1234/history", h()), "token");
  assert.equal(chromeRequest("POST", "/api/sessions/abcd1234/instruct", h()), "token");
  assert.equal(chromeRequest("POST", "/api/needs-you/answer", h()), "token");
  assert.equal(chromeRequest("POST", "/api/teammates/abcd1234/stop", h()), "token");
  // The service worker's GET may carry no Origin at all.
  assert.equal(chromeRequest("GET", "/api/chrome/crew", { host: "localhost:4321", "x-friday-chrome": "tok" }), "token");
  // Pairing: from an extension's page only, no token needed (the code is checked).
  assert.equal(chromeRequest("POST", "/api/chrome/pair", { host: "127.0.0.1:4321", origin: EXT }), "pair");
  assert.equal(chromeRequest("POST", "/api/chrome/pair", { host: "127.0.0.1:4321" }), null);
  // Everything else is Friday's usual rules: not the extension's.
  for (const [m, p] of [["POST", "/api/chrome/code"], ["GET", "/api/chrome"], ["DELETE", "/api/chrome/browsers/abcdef123456"], ["POST", "/api/runner/start"], ["GET", "/api/teammates"], ["DELETE", "/api/teammates/abcd1234"], ["POST", "/api/teammates/abcd1234/visit"], ["GET", "/"]] as const) assert.equal(chromeRequest(m, p, h()), null, `${m} ${p}`);
  assert.equal(chromeRequest("GET", "/api/chrome/crew", h({ origin: "https://evil.example" })), null, "another site's page");
  assert.equal(chromeRequest("GET", "/api/chrome/crew", h({ host: "evil.example:4321" })), null, "a rebound name");
  assert.equal(chromeRequest("GET", "/api/chrome/crew", { host: "127.0.0.1:4321", origin: EXT }), null, "no token");
  assert.equal(chromeRequest("GET", "/api/chrome/crew", h({ origin: "chrome-extension://short" })), null);
  assert.ok(chromeSocket("/chrome/ws", { host: "127.0.0.1:4321", origin: EXT }));
  assert.ok(!chromeSocket("/chrome/ws", { host: "127.0.0.1:4321", origin: "https://evil.example" }));
  assert.ok(!chromeSocket("/ws", { host: "127.0.0.1:4321", origin: EXT }));
});

test("a socket says hello with its token; without one it is closed", async () => {
  const link = new ChromeLink({ kv: kv(), prefix: "t:", friday: "http://127.0.0.1:4321" });
  const bad = new FakeSocket();
  link.attach(bad as unknown as WebSocket);
  bad.say({ t: "hello", token: "y".repeat(43) });
  await tick();
  assert.deepEqual(bad.closed, [4001, "Not paired"]);
  assert.equal(link.connected(), false);
  const { ws } = await connected(link);
  assert.equal(link.connected(), true);
  assert.deepEqual(ws.sent[0], { t: "ok", friday: "http://127.0.0.1:4321", name: "Chrome on Mac" });
  ws.say({ t: "ping" });
  assert.deepEqual(ws.sent.at(-1), { t: "pong" });
  assert.equal((await link.view()).browsers[0]?.connected, true);
});

test("a command goes down the socket and its answer comes back; a Chrome that goes answers what waited", async () => {
  const link = new ChromeLink({ kv: kv(), prefix: "t:", friday: "" });
  const mate: ChromeMate = { id: "m1", name: "Ivy", tint: "#9a7cf0" };
  assert.match((await link.command(mate, { action: "list_tabs" })).output, /isn't connected/);
  const { ws, id } = await connected(link);
  const p = link.command(mate, { action: "read", tab: 5 });
  const cmd = ws.sent.at(-1)!;
  assert.equal(cmd.t, "cmd");
  assert.deepEqual(cmd.mate, mate);
  assert.deepEqual(cmd.ask, { action: "read", tab: 5 });
  ws.say({ t: "res", id: cmd.id, ok: true, output: "Pricing — https://linework.app/pricing", tab: 5 });
  assert.deepEqual(await p, { ok: true, output: "Pricing — https://linework.app/pricing", tab: 5 });
  // Too slow: said so.
  assert.match((await link.command(mate, { action: "read" }, { ms: 20 })).output, /didn't answer within/);
  // Stopped by the mate's own call ending: Chrome is told to stop too.
  const ac = new AbortController();
  const q = link.command(mate, { action: "read" }, { signal: ac.signal });
  ac.abort("Stopped by a message.");
  assert.equal((await q).output, "Stopped by a message.");
  assert.equal(ws.sent.at(-1)!.t, "cancel");
  // Gone mid-command.
  const r = link.command(mate, { action: "read" });
  ws.close(1000, "");
  assert.match((await r).output, /disconnected/);
  assert.equal(link.connected(), false);
  // Forgotten in Settings: its token stops working.
  assert.ok(await link.forget(id));
  assert.equal((await link.view()).browsers.length, 0);
});

test("a click that sends waits for a go-ahead: the runner is handed a pass, which does that one click once", async () => {
  const link = new ChromeLink({ kv: kv(), prefix: "t:", friday: "" });
  const tool = chromeTool(link, async (sid) => sid === "team", async (sid, lane) => (sid === "team" && lane === "ivy" ? { id: "m1", name: "Ivy", tint: "#9a7cf0" } : null));
  // Offered to a crew mate before any Chrome connects (its tool list is read once, at its start), and says so when called then.
  assert.equal(await tool.offered("team"), true, "offered with no Chrome connected yet");
  assert.match((await tool.call("team", "ivy", { action: "list_tabs" })).output, /isn't connected to Friday right now/);
  const { ws } = await connected(link);
  assert.equal(await tool.offered("team"), true);
  assert.equal(await tool.offered("coding-session"), false);
  assert.match((await tool.call("team", "someone", { action: "list_tabs" })).output, /Only a crew mate/);
  assert.match((await tool.call("team", "ivy", { action: "open", url: "chrome://settings" })).output, /web page/);

  // The extension reads the button's own words: "Post it" waits for the person.
  const first = tool.call("team", "ivy", { action: "click", ref: 7 });
  await tick();
  const c1 = ws.sent.at(-1)!;
  assert.equal(c1.approved, undefined);
  ws.say({ t: "res", id: c1.id, ok: false, output: "", tab: 42, needs: { label: "Post it", url: "https://x.com/compose" } });
  const r1 = await first;
  assert.equal(r1.isError, true);
  assert.equal(r1.goAhead?.tag, "outside");
  assert.equal(r1.goAhead?.item, "Click “Post it” on x.com in Chrome");
  assert.ok(!r1.output.includes(r1.goAhead!.pass), "the agent never hears the pass");

  // Another lane, or a made-up pass, is refused; the right one does the click, with the words the person agreed to.
  assert.match((await tool.call("team", "ivy", { action: "click", ref: 7, __pass: "0".repeat(32) })).output, /used already or is too old/);
  const second = tool.call("team", "ivy", { action: "click", ref: 99, __pass: r1.goAhead!.pass });
  await tick();
  const c2 = ws.sent.at(-1)!;
  assert.deepEqual(c2.ask, { action: "click", ref: 7, tab: 42 }, "the click agreed to, not what the call says now");
  assert.equal(c2.approved, "Post it");
  ws.say({ t: "res", id: c2.id, ok: true, output: "Clicked button “Post it”.", tab: 42 });
  assert.equal((await second).output, "Clicked button “Post it”.");
  // Once.
  assert.match((await tool.call("team", "ivy", { action: "click", ref: 7, __pass: r1.goAhead!.pass })).output, /used already/);

  // Buying is money, deleting is deleting.
  const buy = tool.call("team", "ivy", { action: "click", ref: 3 });
  await tick();
  ws.say({ t: "res", id: ws.sent.at(-1)!.id, ok: false, output: "", needs: { label: "Buy now", url: "https://shop.test/" } });
  assert.equal((await buy).goAhead?.tag, "money");

  // A screenshot comes back as a picture for the mate.
  const shot = tool.call("team", "ivy", { action: "screenshot" });
  await tick();
  ws.say({ t: "res", id: ws.sent.at(-1)!.id, ok: true, output: "Tab 42: Pricing", image: { data: "AAAA", mime: "image/jpeg" } });
  assert.deepEqual((await shot).content?.[0], { type: "image", data: "AAAA", mimeType: "image/jpeg" });
});

test("a pass is for its own lane and runs out", async () => {
  let now = 0;
  const link = new ChromeLink({ kv: kv(), prefix: "t:", friday: "", now: () => now });
  const p = link.passFor("team", "ivy", { action: "click", ref: 1 }, "Send");
  assert.equal(link.takePass("team", "rex", p), null);
  const q = link.passFor("team", "ivy", { action: "click", ref: 1 }, "Send");
  now += 16 * 60_000;
  assert.equal(link.takePass("team", "ivy", q), null);
  const r = link.passFor("team", "ivy", { action: "click", ref: 1 }, "Send");
  assert.deepEqual(link.takePass("team", "ivy", r), { ask: { action: "click", ref: 1 }, label: "Send" });
});

test("the extension's folder: one a person can see, kept up to date there and where an earlier Friday put it", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "friday-chrome-folder-"));
  assert.equal(visibleExtensionFolder("/Users/ada"), path.join("/Users/ada", "Friday", "Friday for Chrome"));
  const from = path.join(root, "extension");
  await mkdir(from);
  await writeFile(path.join(from, "manifest.json"), '{"version":"1"}');
  const dest = visibleExtensionFolder(root);
  const old = path.join(root, ".friday", "chrome-extension");
  await mkdir(old, { recursive: true });
  await writeFile(path.join(old, "manifest.json"), '{"version":"0"}');
  await keepExtension(from, dest, [old]);
  assert.equal(await readFile(path.join(dest, "manifest.json"), "utf8"), '{"version":"1"}');
  assert.equal(await readFile(path.join(old, "manifest.json"), "utf8"), '{"version":"1"}', "a Chrome loaded from the old folder gets this build too");
  // A new build's extension replaces the one there; a folder never made isn't made.
  await writeFile(path.join(from, "manifest.json"), '{"version":"2"}');
  await keepExtension(from, dest, [path.join(root, "never")]);
  assert.equal(await readFile(path.join(dest, "manifest.json"), "utf8"), '{"version":"2"}');
});

test("the browsers that take the extension, found where each installs on macOS, Windows and Linux, Chrome first and Arc last", () => {
  const mac = new Set(["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Arc.app/Contents/MacOS/Arc", "/Users/ada/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]);
  const onMac = chromeBrowsers("darwin", {}, "/Users/ada", (p) => mac.has(p));
  assert.deepEqual(onMac.map((b) => [b.id, b.page]), [["chrome", "chrome://extensions"], ["edge", "edge://extensions"], ["arc", "chrome://extensions"]]);
  assert.equal(onMac[0]!.bin, "/Users/ada/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
  const win = new Set(["C:\\Users\\ada\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"]);
  const onWin = chromeBrowsers("win32", { ProgramFiles: "C:\\Program Files", LOCALAPPDATA: "C:\\Users\\ada\\AppData\\Local" }, "C:\\Users\\ada", (p) => win.has(p));
  assert.deepEqual(onWin.map((b) => b.id), ["chrome", "brave"]);
  const onLinux = chromeBrowsers("linux", {}, "/home/ada", () => false, (n) => (n === "chromium-browser" ? "/usr/bin/chromium-browser" : null));
  assert.deepEqual(onLinux, [{ id: "chromium", name: "Chromium", page: "chrome://extensions", bin: "/usr/bin/chromium-browser" }]);
});
