// Friday in Slack, from this computer (spec 08, Arun 2026-11-18): over Socket Mode, an @mention, a DM or `/friday` becomes a
// thread here; plain replies in the Slack thread steer it; one status message shows the tool, its step and plan, with Stop; the
// answer goes to the thread; a teammate's ask waits for the person's Start in their DMs. Slack is a stand-in: its Web API, which
// keeps what Friday posted, and a Socket Mode WebSocket that sends events and checks each is acknowledged.
import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocketServer, type WebSocket } from "ws";
import { SlackApi, SlackError, askedOf, channelProject, channelRunAsk, cutForSlack, plainIntent, plainSlack, raceAsk, runLine, runWords, slackManifest, toMrkdwn, took, withoutMention } from "../src/channels/slack.js";
import { writeFakeClaude } from "./fake-claude.js";

const root = await mkdtemp(path.join(tmpdir(), "friday-slack-"));
process.env.HOME = path.join(root, "home");
process.env.USERPROFILE = process.env.HOME;
process.env.FRIDAY_STATE_DIR = path.join(root, "state");
process.env.FRIDAY_RUNNER_STATE = path.join(root, "runner-state.json");
process.env.FRIDAY_NO_TELEMETRY = "1";
await mkdir(process.env.HOME, { recursive: true });
// Nothing of this computer's own: FRIDAY_HOME (set wherever this runs from inside Friday) would point Friday's trash, skills
// and worktrees at the person's real ones, and a GitHub login would make the Merge button below merge for real.
process.env.FRIDAY_HOME = path.join(process.env.HOME, ".friday");
process.env.XDG_CONFIG_HOME = path.join(process.env.HOME, ".config");
process.env.GH_CONFIG_DIR = path.join(process.env.HOME, ".config", "gh");
for (const k of ["GITHUB_TOKEN", "GH_TOKEN", "GIT_CONFIG_COUNT"]) delete process.env[k];
// The person's git email, which Friday finds them in Slack by (spec 11): no pick needed. Only this file: no system config,
// whose credential helper (Xcode's git has osxkeychain) would hand `git credential fill` the person's real GitHub token.
process.env.GIT_CONFIG_GLOBAL = path.join(process.env.HOME, ".gitconfig");
process.env.GIT_CONFIG_NOSYSTEM = "1";
await (await import("node:fs/promises")).writeFile(process.env.GIT_CONFIG_GLOBAL, "[user]\n\tname = Ada\n\temail = ada@x.dev\n");
// gh signed in keeps its token in the system keychain, whatever HOME is: a `gh` first on PATH that has no login stands in.
{
  const { writeFile, chmod } = await import("node:fs/promises");
  const bin = path.join(root, "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(path.join(bin, "gh"), "#!/bin/sh\necho 'not logged in' >&2\nexit 1\n");
  await chmod(path.join(bin, "gh"), 0o755);
  await writeFile(path.join(bin, "gh.cmd"), "@echo not logged in 1>&2\r\n@exit /b 1\r\n");
  process.env.PATH = [bin, process.env.PATH].join(path.delimiter);
}
process.env.FRIDAY_CLAUDE_BIN = await writeFakeClaude(root);

// ── Slack's stand-in ───────────────────────────────────────────────────────────────────────────────────────────────────
type Msg = { channel: string; ts: string; text: string; thread_ts?: string; blocks?: { type: string; text?: { text: string }; elements?: { value?: string; text?: { text: string } }[] }[]; updated?: number };
const slack = {
  msgs: [] as Msg[],
  acks: new Set<string>(),
  responses: [] as { text: string }[],
  reactions: [] as { channel: string; ts: string; name: string; on: boolean }[],
  uploads: new Map<string, number>(),
  files: [] as { id: string; title: string; channel: string; thread?: string; comment?: string; bytes: number }[],
  views: [] as { trigger_id: string; view: { private_metadata?: string; callback_id?: string; blocks?: Record<string, any>[] } }[],
  redrawn: [] as { view_id: string; view: { callback_id?: string; blocks?: Record<string, any>[] } }[],
  ephemerals: [] as { channel: string; user: string; text: string }[],
  convs: [] as { id: string; is_im?: boolean; name?: string }[],
  history: {} as Record<string, { user: string; text: string; ts: string; thread_ts?: string; latest_reply?: string; bot_id?: string }[]>,
  /** Friday's side pane: its status lines, suggested prompts and titles, as set. */
  pane: [] as { method: string; channel_id: string; thread_ts: string; status?: string; title?: string; prompts?: unknown[] }[],
  /** Methods that answer 429 (with Retry-After) this many times before they work. */
  limit: {} as Record<string, number>,
  /** Calls made, by method, for counting retries. */
  calls: {} as Record<string, number>,
};
let fileN = 1;
let tsN = 1000;
const nextTs = () => `${tsN++}.000100`;
const people: Record<string, { id: string; name: string; profile: { display_name: string; email: string } }> = {
  UADA: { id: "UADA", name: "ada", profile: { display_name: "Ada", email: "ada@x.dev" } },
  USAM: { id: "USAM", name: "sam", profile: { display_name: "Sam", email: "sam@x.dev" } },
};
let socket: WebSocket | null = null;
const wss = new WebSocketServer({ noServer: true });
wss.on("connection", (ws) => {
  socket = ws;
  ws.on("message", (raw) => slack.acks.add(String(JSON.parse(String(raw)).envelope_id)));
  ws.send(JSON.stringify({ type: "hello" }));
});
const stand = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", () => {
    const send = (o: unknown) => (res.writeHead(200, { "content-type": "application/json" }), res.end(JSON.stringify(o)));
    if (req.url === "/respond") return (slack.responses.push(JSON.parse(raw)), send({ ok: true }));
    // Slack's upload address (files.getUploadURLExternal): the bytes, with no token.
    if (req.url?.startsWith("/upload/")) return (slack.uploads.set(req.url.slice(8), Buffer.byteLength(raw)), res.writeHead(200), res.end("OK"));
    const method = (req.url ?? "").replace(/^\/api\//, "");
    slack.calls[method] = (slack.calls[method] ?? 0) + 1;
    if (slack.limit[method]) {
      slack.limit[method]--;
      return (res.writeHead(429, { "retry-after": "1", "content-type": "application/json" }), res.end(JSON.stringify({ ok: false, error: "ratelimited" })));
    }
    const auth = String(req.headers.authorization ?? "");
    // As Slack reads them: a form always; JSON for the methods that take it, while the read methods ignore a JSON body.
    const form = String(req.headers["content-type"] ?? "").startsWith("application/x-www-form-urlencoded");
    const READS = ["users.info", "conversations.replies", "conversations.history", "chat.getPermalink", "users.lookupByEmail", "bots.info", "users.conversations", "conversations.info", "users.list"];
    const a: Record<string, any> = !raw ? {} : form ? Object.fromEntries(new URLSearchParams(raw)) : READS.includes(method) ? {} : JSON.parse(raw);
    if (method === "apps.connections.open") return send(auth === "Bearer xapp-good" ? { ok: true, url: `ws://127.0.0.1:${port}/socket` } : { ok: false, error: "invalid_auth" });
    if (auth === "Bearer xoxb-revoked") return send({ ok: false, error: "token_revoked" });
    if (auth !== "Bearer xoxb-good") return send({ ok: false, error: "invalid_auth" });
    if (method.startsWith("assistant.threads.")) return (slack.pane.push({ method, ...(a as { channel_id: string; thread_ts: string }) }), send({ ok: true }));
    if (method === "auth.test") return send({ ok: true, team: "Acme", team_id: "T1", user_id: "UBOT", bot_id: "B1", url: "https://acme.slack.com/" });
    if (method === "bots.info") return send({ ok: true, bot: { id: a.bot, app_id: "A0FRIDAY" } });
    if (method === "users.lookupByEmail") {
      const u = Object.values(people).find((p) => p.profile.email === a.email);
      return send(u ? { ok: true, user: u } : { ok: false, error: "users_not_found" });
    }
    if (method === "reactions.add" || method === "reactions.remove") return (slack.reactions.push({ channel: a.channel, ts: a.timestamp, name: a.name, on: method === "reactions.add" }), send({ ok: true }));
    if (method === "files.getUploadURLExternal") {
      const id = `F${fileN++}`;
      return send({ ok: true, upload_url: `http://127.0.0.1:${port}/upload/${id}`, file_id: id });
    }
    if (method === "files.completeUploadExternal") {
      for (const f of a.files as { id: string; title: string }[]) slack.files.push({ id: f.id, title: f.title, channel: a.channel_id, ...(a.thread_ts ? { thread: a.thread_ts } : {}), ...(a.initial_comment ? { comment: a.initial_comment } : {}), bytes: slack.uploads.get(f.id) ?? 0 });
      return send({ ok: true });
    }
    if (method === "views.open") return (slack.views.push(a as never), send({ ok: true }));
    if (method === "views.update") return (slack.redrawn.push(a as never), send({ ok: true }));
    if (method === "users.conversations") return send({ ok: true, channels: slack.convs });
    // Top-level messages only, as Slack's: a thread's replies are read with conversations.replies.
    if (method === "conversations.history") return send({ ok: true, messages: (slack.history[a.channel] ?? []).filter((m) => (!m.thread_ts || m.thread_ts === m.ts) && Number(m.ts) > Number(a.oldest ?? 0)).reverse() });
    if (method === "conversations.info") return send({ ok: true, channel: { id: a.channel, name: a.channel === "C1" ? "web" : "general" } });
    if (method === "chat.postMessage") {
      const m: Msg = { channel: a.channel, ts: nextTs(), text: a.text, ...(a.thread_ts ? { thread_ts: a.thread_ts } : {}), ...(a.blocks ? { blocks: a.blocks } : {}) };
      slack.msgs.push(m);
      return send({ ok: true, ts: m.ts, channel: a.channel });
    }
    if (method === "chat.update") {
      const m = slack.msgs.find((x) => x.channel === a.channel && x.ts === a.ts);
      if (m) Object.assign(m, { text: a.text, blocks: a.blocks, updated: (m.updated ?? 0) + 1 });
      return send({ ok: !!m, ...(m ? {} : { error: "message_not_found" }) });
    }
    if (method === "chat.postEphemeral") return (slack.ephemerals.push({ channel: a.channel, user: a.user, text: a.text }), send({ ok: true }));
    if (method === "chat.getPermalink") return send({ ok: true, permalink: `https://acme.slack.com/archives/${a.channel}/p${String(a.message_ts).replace(".", "")}` });
    if (method === "users.info") return send({ ok: true, user: people[a.user] });
    if (method === "users.list") return send({ ok: true, members: [...Object.values(people), { id: "UBOT", name: "friday", is_bot: true }] });
    if (method === "conversations.open") return send({ ok: true, channel: { id: `D-${a.users}` } });
    if (method === "conversations.replies") return send({ ok: true, messages: [...Object.values(slack.history).flat().filter((m) => m.ts === a.ts || m.thread_ts === a.ts), ...slack.msgs.filter((m) => m.ts === a.ts || m.thread_ts === a.ts).map((m) => ({ ...m, bot_id: "B1" }))].sort((x, y) => Number(x.ts) - Number(y.ts)) });
    return send({ ok: false, error: "unknown_method" });
  });
});
stand.on("upgrade", (req, sock, head) => wss.handleUpgrade(req, sock, head, (ws) => wss.emit("connection", ws, req)));
await new Promise<void>((r) => stand.listen(0, "127.0.0.1", r));
const port = (stand.address() as { port: number }).port;
process.env.FRIDAY_SLACK_URL = `http://127.0.0.1:${port}/api`;
test.after(() => (wss.close(), stand.close()));

/** Each whole-Friday test takes seconds (the longest about 20): a minute and a half is a hang, not a slow machine. */
const LIMIT = { timeout: 90_000 };

let env = 0;
/** An envelope down the socket, and Friday's acknowledgement of it. */
async function deliver(type: string, payload: Record<string, unknown>) {
  const id = `env-${env++}`;
  socket!.send(JSON.stringify({ envelope_id: id, type, payload }));
  await until(() => slack.acks.has(id), `the ack of ${type}`, 3000);
}
const event = (e: Record<string, unknown>) => deliver("events_api", { event: e });
const click = (user: string, channel: string, m: Msg, label: string) => {
  const b = m.blocks?.flatMap((x) => x.elements ?? []).find((el) => el.text?.text === label);
  assert.ok(b, `a "${label}" button on: ${m.text}`);
  return deliver("interactive", { type: "block_actions", trigger_id: "trig-click", user: { id: user }, channel: { id: channel }, message: { ts: m.ts, ...(m.thread_ts ? { thread_ts: m.thread_ts } : {}) }, actions: [{ action_id: "x", value: b.value }] });
};
const inThread = (ts: string) => slack.msgs.filter((m) => m.thread_ts === ts);
const words = (m: Msg) => [m.text, ...(m.blocks ?? []).flatMap((b) => [b.text?.text ?? "", ...((b as { elements?: { text?: string | { text: string } }[] }).elements ?? []).map((e) => (typeof e.text === "string" ? e.text : (e.text?.text ?? "")))])].join("\n");
const buttons = (m: Msg) => (m.blocks ?? []).flatMap((b) => (b.elements ?? []) as { type?: string; text?: { text: string } }[]).filter((e) => e.type === "button").map((e) => e.text?.text ?? "");
const reacted = (ts: string, name: string) => slack.reactions.filter((r) => r.ts === ts && r.name === name).at(-1)?.on === true;

async function until<T>(f: () => T | Promise<T>, what: string, ms = 30_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(slack.msgs.map((m) => [m.channel, m.thread_ts ?? "-", m.text]))}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

test("Slack's words in and Friday's out", () => {
  assert.equal(withoutMention("<@UBOT> fix the test", "UBOT"), "fix the test");
  assert.equal(plainSlack("see <https://x.dev|the docs> in <#C1|web>"), "see the docs (https://x.dev) in #web");
  assert.equal(toMrkdwn("## Done\n**Fixed** the [cart](https://x.dev/pr/1) & tests\n- one\n`a<b`"), "*Done*\n*Fixed* the <https://x.dev/pr/1|cart> &amp; tests\n• one\n`a<b`");
  assert.equal(toMrkdwn("```ts\nconst a = 1 < 2;\n```"), "```\nconst a = 1 < 2;\n```", "code kept as code");
  assert.ok(cutForSlack("x\n".repeat(3000)).length <= 2802);
  const m = slackManifest();
  assert.equal(m.settings.socket_mode_enabled, true, "nothing has to reach this computer");
  assert.ok(m.settings.event_subscriptions.bot_events.includes("message.channels"), "thread replies come too");
  assert.deepEqual(m.features.slash_commands.map((c) => c.command), ["/friday"]);
  // Spec 11: proof clips posted, the channels it's in read for missed asks, reactions both ways.
  for (const s of ["files:write", "channels:read", "reactions:read", "im:read"]) assert.ok(m.oauth_config.scopes.bot.includes(s), s);
  assert.ok(m.settings.event_subscriptions.bot_events.includes("reaction_added"));
});

test("plain words: who's asked, what a short reply means, a channel's project, how long", () => {
  const tools = [{ id: "claude", names: ["claude code", "claude"] }, { id: "codex", names: ["codex"] }, { id: "cursor", names: ["cursor"] }];
  const crew = [{ id: "m1", name: "Ivy" }, { id: "m2", name: "Rio" }];
  assert.deepEqual(askedOf("with Codex, add a dark mode toggle", tools, crew), { tool: "codex" });
  assert.deepEqual(askedOf("have Claude Code fix the flaky test", tools, crew), { tool: "claude" });
  assert.deepEqual(askedOf("Cursor: rename the prop", tools, crew), { tool: "cursor" });
  assert.deepEqual(askedOf("ask Ivy to review the last PR", tools, crew), { mate: { id: "m1", name: "Ivy" } });
  assert.deepEqual(askedOf("Rio, look at the logs", tools, crew), { mate: { id: "m2", name: "Rio" } });
  assert.deepEqual(askedOf("fix the cursor position in the editor", tools, crew), {}, "a word in passing isn't a pick");
  assert.deepEqual(askedOf("the codex of rules is wrong", tools, crew), {});
  assert.equal(plainIntent("be quiet"), "mute");
  assert.equal(plainIntent("Stop."), "stop");
  assert.equal(plainIntent("what's running?"), "status");
  assert.equal(plainIntent("stop the server from crashing on boot"), null, "an ask that starts with stop is work");
  assert.equal(channelProject("this channel is web"), "web");
  assert.equal(channelProject("use ~/code/api here"), "~/code/api");
  assert.equal(channelProject("use the new parser"), null);
  assert.deepEqual([took(40_000), took(6 * 60_000), took(72 * 60_000)], ["40 s", "6 min", "1 h 12 min"]);
});

test("a mention, a thread reply, a DM, /friday, a teammate's ask and Stop, through Socket Mode", LIMIT, async (t) => {
  const { startLocal } = await import("../src/local/start.js");
  const home = path.join(root, "friday");
  const web = path.join(root, "web");
  await mkdir(web, { recursive: true });
  const friday = await startLocal({ home, port: 0 });
  t.after(() => friday.close());
  const h = { "content-type": "application/json", "x-friday-local": "1", "x-friday-key": friday.key };
  const post = (p: string, body: unknown) => fetch(`${friday.url}${p}`, { method: "POST", headers: h, body: JSON.stringify(body) });

  // Connecting: each token checked with Slack first.
  const bad = await post("/api/channels/slack/connect", { bot: "xoxb-bad", app: "xapp-good" });
  assert.equal(bad.status, 400);
  assert.match(((await bad.json()) as { error: string }).error, /didn't accept that token/);
  assert.equal((await post("/api/channels/slack/connect", { bot: "xapp-good", app: "xoxb-good" })).status, 400, "the tokens the wrong way round");
  // Spec 11's setup: the bot token first, checked, and the app's own token page to open.
  assert.equal((await post("/api/channels/slack/check-bot", { bot: "xoxb-bad" })).status, 400);
  const checked = (await (await post("/api/channels/slack/check-bot", { bot: "xoxb-good" })).json()) as { team: string; tokenPage: string };
  assert.deepEqual(checked, { team: "Acme", tokenPage: "https://api.slack.com/apps/A0FRIDAY/general#app-level-tokens" });
  const ok = (await (await post("/api/channels/slack/connect", { bot: "xoxb-good", app: "xapp-good" })).json()) as { slack: { connected: boolean; team: string; me: { id: string } | null } };
  assert.deepEqual([ok.slack.connected, ok.slack.team, ok.slack.me?.id], [true, "Acme", "UADA"], "found by the git email, no pick");
  await until(() => socket, "Socket Mode connected");
  const ppl = (await (await fetch(`${friday.url}/api/channels/slack/people`, { headers: h })).json()) as { people: { id: string }[] };
  assert.deepEqual(ppl.people.map((p) => p.id), ["UADA", "USAM"], "people, not bots");
  await post("/api/channels/slack", { me: { id: "UADA", name: "Ada" }, channel: { id: "C1", folder: web } });
  // Try it: a hello in Ada's DMs.
  assert.equal((await post("/api/channels/slack/hello", {})).status, 200);
  await until(() => slack.msgs.find((m) => m.channel === "D-UADA" && /Hi, it's Friday/.test(m.text)), "the hello");
  const st = (await (await fetch(`${friday.url}/api/channels`, { headers: h })).json()) as { slack: { state: string; me: { name: string }; dms: boolean }; slackNewApp: string };
  assert.deepEqual([st.slack.state, st.slack.me.name, st.slack.dms], ["on", "Ada", false], "needs-you DMs off until turned on");
  assert.match(st.slackNewApp, /^https:\/\/api\.slack\.com\/apps\?new_app=1&manifest_json=/);

  // Ada mentions Friday in #web: a status message in the thread, then the answer; the status says Done, without Stop.
  await event({ type: "app_mention", user: "UADA", channel: "C1", ts: "100.1", text: "<@UBOT> fix MARKER-one" });
  await until(() => inThread("100.1").some((m) => m.text === "Got MARKER-one"), "the answer in the thread");
  const status = inThread("100.1")[0]!;
  assert.match(words(status), /\*Claude Code\* · Done in `/);
  assert.doesNotMatch(words(status), /✓ \*Claude Code\* · Done/, "one agent, finished: the head says it");
  assert.match(words(status), /✓ Fix it/, "the plan on the card");
  assert.deepEqual(buttons(status), ["Open in Friday"], "no Stop once done");
  assert.ok(slack.reactions.some((r) => r.ts === "100.1" && r.name === "eyes" && r.on), "👀 when it was picked up");
  await until(() => reacted("100.1", "white_check_mark"), "✅ when done");
  // A plain answer (nothing changed, no PR): the answer and what it took, no buttons.
  const answer = inThread("100.1").find((m) => m.text === "Got MARKER-one")!;
  assert.deepEqual(buttons(answer), []);
  assert.match(words(answer), /Claude Code · \d+ s · on your plan/);

  // A plain reply in the thread steers it: no mention needed.
  await event({ type: "message", channel_type: "channel", user: "UADA", channel: "C1", ts: "100.5", thread_ts: "100.1", text: "now MARKER-two" });
  await until(() => inThread("100.1").some((m) => m.text === "Got MARKER-two"), "the steer answered");
  // "be quiet": it stays out of the thread until it's mentioned again.
  await event({ type: "message", channel_type: "channel", user: "UADA", channel: "C1", ts: "100.51", thread_ts: "100.1", text: "be quiet" });
  await until(() => inThread("100.1").some((m) => /stay out of this thread/.test(m.text)), "muted");
  await event({ type: "message", channel_type: "channel", user: "UADA", channel: "C1", ts: "100.52", thread_ts: "100.1", text: "MARKER-muted is just us talking" });
  await new Promise((r) => setTimeout(r, 1000));
  assert.ok(!inThread("100.1").some((m) => m.text === "Got MARKER-muted"), "not heard while quiet");
  await event({ type: "app_mention", user: "UADA", channel: "C1", ts: "100.53", thread_ts: "100.1", text: "<@UBOT> MARKER-back" });
  await until(() => inThread("100.1").some((m) => m.text === "Got MARKER-back"), "heard again once mentioned");
  // Someone else's reply in a thread that isn't Friday's: nothing.
  await event({ type: "message", channel_type: "channel", user: "USAM", channel: "C1", ts: "150.2", thread_ts: "150.1", text: "MARKER-ignored" });

  // Stop, from the status message, while it works.
  await event({ type: "message", channel_type: "channel", user: "UADA", channel: "C1", ts: "100.7", thread_ts: "100.1", text: "take a while: MARKER-slow" });
  await until(() => buttons(inThread("100.1")[0]!).includes("Stop"), "Stop on the card while it works");
  assert.match(words(inThread("100.1")[0]!), /\*Claude Code\* is working in/);
  await click("UADA", "C1", inThread("100.1")[0]!, "Stop");
  await until(() => /· Stopped in/.test(words(inThread("100.1")[0]!)), "stopped from Slack");
  // "stop", in plain words, does the same.
  await event({ type: "message", channel_type: "channel", user: "UADA", channel: "C1", ts: "100.8", thread_ts: "100.1", text: "again, slowly: MARKER-slow2" });
  await until(() => buttons(inThread("100.1")[0]!).includes("Stop"), "working again");
  await event({ type: "message", channel_type: "channel", user: "UADA", channel: "C1", ts: "100.9", thread_ts: "100.1", text: "stop" });
  await until(() => /· Stopped in/.test(words(inThread("100.1")[0]!)), "stopped by saying stop");
  // Open in Friday: the window comes forward on the thread (the desktop app's opener, a stand-in here).
  const { setWindowOpener } = await import("../src/local/window-opener.js");
  const opened: string[] = [];
  const invites: (string | undefined)[] = [];
  setWindowOpener((s, inv) => (opened.push(s), invites.push(inv), true));
  await click("UADA", "C1", inThread("100.1")[0]!, "Open in Friday");
  await until(() => opened.length && slack.ephemerals.some((e) => /Opened in Friday/.test(e.text)), "opened in Friday");
  // With the way in: a thread Slack started is in none of the page's lists, and without an invite the page opened nothing.
  assert.ok(invites[0] && invites[0].length > 20, "an invite goes with it");
  await click("USAM", "C1", inThread("100.1")[0]!, "Open in Friday");
  await until(() => slack.ephemerals.some((e) => e.user === "USAM" && /Only Ada can/.test(e.text)), "only Ada opens her computer");
  assert.equal(opened.length, 1);
  setWindowOpener(null);

  // Sam asks: it waits; Ada gets a DM to Start it; Sam can't press Start for her.
  await event({ type: "app_mention", user: "USAM", channel: "C1", ts: "200.1", text: "<@UBOT> please MARKER-sam" });
  const dm = await until(() => slack.msgs.find((m) => m.channel === "D-UADA" && /Sam asked Friday/.test(m.text)), "Ada's DM");
  assert.match(JSON.stringify(inThread("200.1")[0]!.blocks), /… \*Claude Code\* · Waiting for Ada to start it/, "on the card, not only its text");
  assert.match(words(inThread("200.1")[0]!), /Asked by Sam/);
  await new Promise((r) => setTimeout(r, 800));
  assert.ok(!inThread("200.1").some((m) => m.text === "Got MARKER-sam"), "nothing ran yet");
  await click("UADA", "D-UADA", dm, "Start");
  await until(() => inThread("200.1").some((m) => m.text === "Got MARKER-sam"), "Sam's ask run once Ada started it");
  assert.equal(slack.msgs.find((m) => m.ts === dm.ts)!.text, "Started by Ada.");

  // A DM to Friday is work too, in a thread on it.
  await event({ type: "message", channel_type: "im", user: "UADA", channel: "D-UADA", ts: "300.1", text: "MARKER-dm in web" });
  await until(() => inThread("300.1").some((m) => m.text === "Got MARKER-dm"), "the DM answered in its thread");

  // "what's running?" in a DM.
  await event({ type: "message", channel_type: "im", user: "UADA", channel: "D-UADA", ts: "310.1", text: "what's running?" });
  await until(() => slack.msgs.some((m) => m.channel === "D-UADA" && /running from Slack|Nothing from Slack is running/.test(m.text)), "what's running");

  // "this channel is web", in a channel Friday has no project for: its asks go there from now on, with no question.
  await event({ type: "app_mention", user: "UADA", channel: "C2", ts: "400.1", text: "<@UBOT> this channel is web" });
  await until(() => inThread("400.1").some((m) => /asks here are worked in .*web/.test(m.text)), "the channel's project set");
  await event({ type: "app_mention", user: "UADA", channel: "C2", ts: "401.1", text: "<@UBOT> MARKER-c2" });
  await until(() => inThread("401.1").some((m) => m.text === "Got MARKER-c2"), "worked in web without asking");

  // /friday on its own lists what came from Slack.
  await deliver("slash_commands", { command: "/friday", text: "", user_id: "UADA", channel_id: "C1", response_url: `http://127.0.0.1:${port}/respond` });
  const listed = await until(() => slack.responses.at(-1), "the list");
  assert.match(listed.text, /What Friday has from Slack/);
});

test("an agent's approval comes to its Slack thread as buttons, and, with needs-you DMs on, any thread's to the person's DMs", LIMIT, async (t) => {
  const { createApp } = await import("../src/app.js");
  const { localKV } = await import("../src/local/kv.js");
  const { NO_MODELS } = await import("../src/local/no-models.js");
  const { writeFile } = await import("node:fs/promises");
  const home = path.join(root, "approvals");
  await mkdir(home, { recursive: true });
  await writeFile(path.join(home, "channels.json"), JSON.stringify({ slack: { bot: "xoxb-good", app: "xapp-good", team: { id: "T1", name: "Acme" }, botUser: "UBOT", me: { id: "UADA", name: "Ada" }, dms: true } }), { mode: 0o600 });
  const kv = await localKV(home);
  const app = await createApp({ port: 0, redisUrl: "", prefix: "friday:", secret: "s", driverGraceMs: 15_000, llm: NO_MODELS, dataDir: path.join(home, "uploads"), local: { redis: kv.redis, sub: kv.sub, user: { id: "local", name: "Ada" }, channels: path.join(home, "channels.json") }, teammatesHome: home });
  t.after(async () => (await app.close(), await kv.close()));
  await until(() => app.channels?.slack.status().state === "on", "connected");
  const made = async (title: string) => {
    const r = await fetch(`${app.url}/api/sessions`, { method: "POST", headers: { "content-type": "application/json", "x-friday-local": "1" }, body: JSON.stringify({ title }) });
    return ((await r.json()) as { sessionId: string }).sessionId;
  };
  // A thread from Slack (linked as a mention would link it), and its agent asking to run a command.
  const sid = await made("Deploy");
  await app.channels!.bridge.save({ side: "slack", ref: "C9:900.1", sid, lane: "main", by: { id: "UADA", name: "Ada", me: true }, label: "Slack thread", meta: { channel: "C9", thread: "900.1" } });
  await app.store.append(sid, { id: "agent", name: "Claude Code", kind: "agent" }, { type: "engine.approval", id: "ap1", tool: "claude", scope: "commands", items: ["npm run deploy"] });
  const ask = await until(() => inThread("900.1").find((m) => /asks to run/.test(m.text)), "the approval in the thread");
  assert.match(words(ask), /`npm run deploy`/);
  await click("USAM", "C9", ask, "Approve");
  await new Promise((r) => setTimeout(r, 300));
  assert.ok((await app.store.state(sid)).approvals.main, "Sam's press doesn't answer for Ada");
  await click("UADA", "C9", ask, "Approve");
  await until(async () => !(await app.store.state(sid)).approvals.main, "approved");
  assert.equal(slack.msgs.find((m) => m.ts === ask.ts)!.text, "Approved by Ada.");
  const said = (await app.store.events(sid)).find((e) => e.body.type === "instruction" && e.body.approval?.id === "ap1");
  assert.equal(said?.actor.via, "Slack", "it says it was answered from Slack");

  // Needs-you DMs: a thread that never touched Slack asks a question; it comes to Ada's DMs, and her press answers it.
  const other = await made("Refactor");
  await app.store.append(other, { id: "agent", name: "Claude Code", kind: "agent" }, { type: "agent.question", callId: "q1", question: "Keep the old API?", options: ["Keep it", "Drop it"], to: "local", toName: "Ada" });
  const q = await until(() => slack.msgs.find((m) => m.channel === "D-UADA" && /Keep the old API/.test(m.text)), "the question in Ada's DMs");
  assert.ok(slack.msgs.some((m) => m.channel === "D-UADA" && /In “Refactor”/.test(m.text)), "which thread it's from");
  await click("UADA", "D-UADA", q, "Drop it");
  await until(async () => (await app.store.events(other)).some((e) => e.body.type === "instruction" && e.body.text === "Drop it" && e.actor.via === "Slack"), "answered");
});

test("the live card follows a hand-off; proof and tests land in the thread; the result card has Open PR, Merge and Follow up", LIMIT, async (t) => {
  const { createApp } = await import("../src/app.js");
  const { localKV } = await import("../src/local/kv.js");
  const { NO_MODELS } = await import("../src/local/no-models.js");
  const { writeFile } = await import("node:fs/promises");
  const home = path.join(root, "result");
  await mkdir(home, { recursive: true });
  await writeFile(path.join(home, "channels.json"), JSON.stringify({ slack: { bot: "xoxb-good", app: "xapp-good", team: { id: "T1", name: "Acme" }, botUser: "UBOT", me: { id: "UADA", name: "Ada" } } }), { mode: 0o600 });
  const kv = await localKV(home);
  const app = await createApp({ port: 0, redisUrl: "", prefix: "friday:", secret: "s", driverGraceMs: 15_000, llm: NO_MODELS, dataDir: path.join(home, "uploads"), local: { redis: kv.redis, sub: kv.sub, user: { id: "local", name: "Ada" }, channels: path.join(home, "channels.json") }, teammatesHome: home });
  t.after(async () => (await app.close(), await kv.close()));
  await until(() => app.channels?.slack.status().state === "on", "connected");
  const r = await fetch(`${app.url}/api/sessions`, { method: "POST", headers: { "content-type": "application/json", "x-friday-local": "1" }, body: JSON.stringify({ title: "Fix checkout" }) });
  const sid = ((await r.json()) as { sessionId: string }).sessionId;
  // The card, as a mention would have posted it.
  const card = { channel: "C5", ts: "500.2", thread_ts: "500.1", text: "card" } as Msg;
  slack.msgs.push(card);
  await app.channels!.bridge.save({ side: "slack", ref: "C5:500.1", sid, lane: "main", lanes: ["main"], at: Date.now() - 6 * 60_000, by: { id: "UADA", name: "Ada", me: true }, label: "Slack thread", meta: { channel: "C5", thread: "500.1", status: "500.2", asked: "500.1", folder: "~/web", agents: { main: { name: "Claude Code", line: "Starting", state: "working" } }, lead: "main" } });
  const agent = (name: string) => ({ id: "agent", name, kind: "agent" as const });
  const say = (lane: string, name: string, body: Record<string, unknown>) => app.store.append(sid, agent(name), body as never, lane === "main" ? {} : { lane });
  const human = { id: "local", name: "Ada", kind: "human" as const };

  // Claude Code works, runs out of usage, and Friday hands the task to Codex: the card says so and follows Codex.
  await say("main", "Claude Code", { type: "run.started", causedBy: 1 });
  await say("main", "Claude Code", { type: "agent.message", text: "", toolCalls: [{ id: "c1", name: "Bash", arguments: { command: "npm test" } }] });
  await until(() => /Claude Code\* · /.test(words(card)) && buttons(card).includes("Stop"), "Claude Code's step on the card");
  await app.store.append(sid, human, { type: "lane.added", lane: { id: "lc", name: "Codex", agent: null, control: { kind: "open" }, controlMode: "ask", trigger: { kind: "manual" } } } as never);
  await say("main", "Claude Code", { type: "run.ended", outcome: "error", error: "Claude Code is out of usage until 5pm" });
  await app.store.append(sid, human, { type: "instruction", text: "Carry on the checkout fix", interrupt: false, handoff: { fromLane: "main", fromName: "Claude Code", toName: "Codex", reason: "Claude Code ran out of usage", carried: [] } } as never, { lane: "lc" });
  await until(() => /Claude Code handed it to Codex: Claude Code ran out of usage/.test(words(card)), "the hand-off on the card");
  assert.match(words(card), /↪ \*Claude Code\* · Handed to Codex/);
  assert.ok(!inThread("500.1").some((m) => /Stopped with an error/.test(words(m))), "a hand-off isn't the end");
  await say("lc", "Codex", { type: "run.started", causedBy: 2 });
  await say("lc", "Codex", { type: "agent.message", text: "", toolCalls: [{ id: "c2", name: "Edit", arguments: { file_path: "/w/src/cart.ts" } }] });
  await until(() => /◐ \*Codex\* · /.test(words(card)), "Codex's step on the card");
  assert.equal((await app.channels!.bridge.link(sid))!.lane, "lc", "Slack replies go to Codex now");

  // What it changed, the tests it ran and a clip of the page: the proof comes to the thread as it lands.
  await say("lc", "Codex", { type: "agent.diff", base: "abc", files: [{ path: "src/cart.ts", status: "modified", additions: 12, deletions: 3, patch: "" }, { path: "src/cart.test.ts", status: "added", additions: 30, deletions: 0, patch: "" }] });
  await say("lc", "Codex", { type: "proof.tests", run: 1, by: "agent", runs: [{ command: "npm test", ok: true, passed: 38, failed: 0, tail: "" }] });
  await until(() => inThread("500.1").find((m) => /Tests passed/.test(m.text)), "the tests in the thread");
  assert.match(words(inThread("500.1").find((m) => /Tests passed/.test(m.text))!), /✓ `npm test` · 38 passed/);
  const gif = await app.files.save(sid, { name: "after.gif", type: "image/gif", data: Buffer.from("GIF89a-after"), uploadedBy: "local" });
  const before = await app.files.save(sid, { name: "before.gif", type: "image/gif", data: Buffer.from("GIF89a-before!"), uploadedBy: "local" });
  await say("lc", "Codex", { type: "proof.clip", page: "/cart", file: gif.id, durationMs: 9000, gif: gif.id, gifBefore: before.id, summary: "The cart total counts the discount once.", by: "check" });
  await until(() => slack.files.filter((f) => f.thread === "500.1").length === 2, "the clip's GIFs in the thread");
  const [b4, after] = slack.files.filter((f) => f.thread === "500.1");
  assert.deepEqual([b4!.title, b4!.bytes, after!.title, after!.bytes], ["Before · /cart", 14, "After · /cart", 12]);
  assert.match(after!.comment!, /\*Proof\* · \/cart\nThe cart total counts the discount once\./);

  // The pull request, then the end: the result card.
  await app.store.append(sid, human, { type: "folder.committed", sha: "abc1234", branch: "fix-cart", message: "Fix cart", files: 2, pushed: true, prUrl: "https://github.com/acme/web/pull/412" } as never, { lane: "lc" });
  await until(() => inThread("500.1").find((m) => /Pull request/.test(m.text)), "the PR card");
  await say("lc", "Codex", { type: "agent.message", text: "Fixed the double discount in the cart total, with a test for it.", toolCalls: [] });
  await say("lc", "Codex", { type: "run.ended", outcome: "done" });
  const result = await until(() => inThread("500.1").find((m) => /Fixed the double discount/.test(m.text)), "the result card");
  assert.deepEqual(buttons(result), ["Open PR", "Merge", "Follow up", "Open in Friday"], "no Test it: the proof is in");
  assert.match(words(result), /Claude Code → Codex · 6 min · 2 files \+42 −3 · tests 38 passed · <https:\/\/github\.com\/acme\/web\/pull\/412\|acme\/web#412>/);
  await until(() => /\*Codex\* · Done in/.test(words(card)) && !buttons(card).includes("Stop"), "the card says Done");
  assert.match(words(card), /↪ \*Claude Code\* · Handed to Codex\n✓ \*Codex\* · Done/, "both agents' lines, since two worked on it");
  await until(() => reacted("500.1", "white_check_mark"), "✅ on the ask");

  // Merge: only Ada, and through her GitHub login (none here, so it says so).
  await click("USAM", "C5", result, "Merge");
  await until(() => slack.ephemerals.some((e) => e.user === "USAM" && /Only Ada can/.test(e.text)), "Sam can't merge");
  await click("UADA", "C5", result, "Merge");
  await until(() => slack.ephemerals.some((e) => e.user === "UADA" && /GitHub/.test(e.text)), "merging needs GitHub");

  // Follow up: a box over Slack; what's sent goes to the agent the work is with now.
  const views = slack.views.length;
  await deliver("interactive", { type: "block_actions", trigger_id: "trig-1", user: { id: "UADA" }, channel: { id: "C5" }, message: { ts: result.ts, thread_ts: "500.1" }, actions: [{ action_id: "x", value: result.blocks!.flatMap((b) => b.elements ?? []).find((e) => e.text?.text === "Follow up")!.value }] });
  await until(() => slack.views.length > views, "the Follow up box");
  assert.equal(slack.views.at(-1)!.view.private_metadata, sid);
  await deliver("interactive", { type: "view_submission", user: { id: "UADA" }, view: { callback_id: "follow_up", private_metadata: sid, state: { values: { ask: { text: { value: "Also handle an empty cart" } } } } } });
  await until(async () => (await app.store.events(sid)).some((e) => e.body.type === "instruction" && e.body.text === "Also handle an empty cart" && e.lane === "lc" && e.actor.via === "Slack"), "the follow-up to Codex");

  // A 👎 from Ada on Friday's reply: the agent hears it wasn't right.
  await event({ type: "reaction_added", user: "UADA", reaction: "-1", item_user: "UBOT", item: { type: "message", channel: "C5", ts: result.ts } });
  await until(async () => (await app.store.events(sid)).some((e) => e.body.type === "instruction" && /👎 on your last reply in Slack/.test(e.body.text)), "the 👎 heard");
});

test("asks sent while Friday was closed are found when it's back, and answered", LIMIT, async (t) => {
  const { startLocal } = await import("../src/local/start.js");
  const { writeFile } = await import("node:fs/promises");
  const home = path.join(root, "missed");
  const web = path.join(root, "web-missed");
  await mkdir(home, { recursive: true });
  await mkdir(web, { recursive: true });
  const now = Date.now();
  await writeFile(path.join(home, "channels.json"), JSON.stringify({ slack: { bot: "xoxb-good", app: "xapp-good", team: { id: "T1", name: "Acme" }, botUser: "UBOT", me: { id: "UADA", name: "Ada" }, channels: { C7: web }, lastSeen: now - 10 * 60_000 } }), { mode: 0o600 });
  slack.convs = [{ id: "C7" }];
  slack.history.C7 = [
    { user: "USAM", text: "lunch?", ts: `${Math.floor(now / 1000) - 400}.000100` },
    { user: "UADA", text: "<@UBOT> MARKER-missed please", ts: `${Math.floor(now / 1000) - 300}.000100` },
    { user: "UADA", text: "<@UBOT> MARKER-ancient", ts: `${Math.floor(now / 1000) - 3600}.000100` },
  ];
  const friday = await startLocal({ home, port: 0 });
  t.after(() => friday.close());
  const ts = slack.history.C7[1]!.ts;
  await until(() => inThread(ts).some((m) => /Friday was closed when you asked/.test(m.text)), "the sorry");
  await until(() => inThread(ts).some((m) => m.text === "Got MARKER-missed"), "the missed ask answered");
  assert.ok(!inThread(slack.history.C7[2]!.ts).length, "asked before Friday last heard from Slack: not missed");
  assert.ok(!inThread(slack.history.C7[0]!.ts).length, "not a mention");
  slack.convs = [];
});

test("an ask that names a crew mate goes to that crew mate, in a thread of its own, on the folder", LIMIT, async (t) => {
  const { createApp } = await import("../src/app.js");
  const { localKV } = await import("../src/local/kv.js");
  const { NO_MODELS } = await import("../src/local/no-models.js");
  const { writeFile } = await import("node:fs/promises");
  const was = { dry: process.env.FRIDAY_TEAMMATES_DRY, edition: process.env.FRIDAY_EDITION };
  process.env.FRIDAY_TEAMMATES_DRY = "1";
  process.env.FRIDAY_EDITION = "local";
  const home = path.join(root, "mate");
  const web = path.join(root, "web-mate");
  await mkdir(web, { recursive: true });
  await mkdir(home, { recursive: true });
  await writeFile(path.join(home, "channels.json"), JSON.stringify({ slack: { bot: "xoxb-good", app: "xapp-good", team: { id: "T1", name: "Acme" }, botUser: "UBOT", me: { id: "UADA", name: "Ada" }, channels: { C8: web } } }), { mode: 0o600 });
  const kv = await localKV(home);
  const app = await createApp({ port: 0, redisUrl: "", prefix: "friday:", secret: "s", driverGraceMs: 15_000, llm: NO_MODELS, dataDir: path.join(home, "uploads"), local: { redis: kv.redis, sub: kv.sub, user: { id: "local", name: "Ada" }, channels: path.join(home, "channels.json") }, teammatesHome: home });
  t.after(async () => {
    await app.close();
    await kv.close();
    for (const [k, v] of [["FRIDAY_TEAMMATES_DRY", was.dry], ["FRIDAY_EDITION", was.edition]] as const) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  });
  await until(() => app.channels?.slack.status().state === "on", "connected");
  const made = await fetch(`${app.url}/api/teammates`, { method: "POST", headers: { "content-type": "application/json", "x-friday-local": "1" }, body: JSON.stringify({ name: "Ivy", role: "Reviews.", tool: "claude", folder: path.join(home, "Ivy") }) });
  const ivy = ((await made.json()) as { teammates: { id: string; name: string }[] }).teammates.find((x) => x.name === "Ivy")!;
  await event({ type: "app_mention", user: "UADA", channel: "C8", ts: "800.1", text: "<@UBOT> ask Ivy to review MARKER-ivy" });
  const card = await until(() => inThread("800.1").find((m) => /Ivy/.test(words(m))), "Ivy's card");
  assert.match(words(card), /\*Ivy\*/);
  const sid = (await app.channels!.bridge.sidOf("slack", "C8:800.1"))!;
  const link = (await app.channels!.bridge.link(sid))!;
  const room = (await app.teammates.rooms()).find((r: { sid: string }) => r.sid === sid) as { thread?: string; lanes: Record<string, string> } | undefined;
  assert.equal(room?.thread, ivy.id, "a thread of Ivy's own");
  assert.equal(link.lane, room!.lanes[ivy.id]);
  await until(async () => (await app.store.events(sid)).some((e) => e.body.type === "instruction" && /MARKER-ivy/.test(e.body.text) && e.lane === link.lane), "the ask on Ivy's lane");
});

test("how it runs, said in the ask: the model, how careful, the folder; a channel's own way; what isn't a pick", () => {
  const tools = [{ id: "claude", names: ["claude code", "claude"] }, { id: "codex", names: ["codex"] }];
  assert.deepEqual(runWords("fix the login bug on Opus"), { model: "opus", tool: "claude" }, "a model brings its tool");
  assert.deepEqual(runWords("opus: fix it"), { model: "opus", tool: "claude" });
  assert.deepEqual(runWords("use gpt-6 sol to refactor"), { model: "gpt-6-sol", tool: "codex" }, "the longest name said wins");
  assert.deepEqual(runWords("with sonnet, plan first: add dark mode", "claude"), { model: "sonnet", mode: "plan" });
  assert.deepEqual(runWords("add tests in ~/code/web, ask before changes"), { mode: "edits", folder: "~/code/web" });
  assert.deepEqual(runWords("fix the plan mode toggle"), {}, "words in passing aren't a pick");
  assert.deepEqual(runWords("make the opus logo bigger"), {});
  assert.deepEqual(channelRunAsk("this channel uses Codex", tools), { tool: "codex" });
  assert.deepEqual(channelRunAsk("use Opus in this channel", tools), { model: "opus", tool: "claude" });
  assert.deepEqual(channelRunAsk("this channel: Codex, ask before changes", tools), { tool: "codex", mode: "edits" });
  assert.deepEqual(channelRunAsk("reset this channel", tools), { reset: true });
  assert.equal(channelRunAsk("this channel is web", tools), null, "a project, not a way of running");
  assert.equal(channelRunAsk("fix the bug here", tools), null);
  assert.equal(runLine({ agent: "Claude Code", tool: "claude", model: "opus", mode: "plan", folder: "~/code/web" }), "Claude Code · Opus 5.5 · Plan first · ~/code/web");
});

test("controls from Slack: help, a channel's own tool, model and care, an ask's words winning, Change on the card, and /friday's form", LIMIT, async (t) => {
  const { createApp } = await import("../src/app.js");
  const { localKV } = await import("../src/local/kv.js");
  const { NO_MODELS } = await import("../src/local/no-models.js");
  const { writeFile } = await import("node:fs/promises");
  const home = path.join(root, "controls");
  const web = path.join(root, "web-controls");
  await mkdir(web, { recursive: true });
  await mkdir(home, { recursive: true });
  await writeFile(path.join(home, "channels.json"), JSON.stringify({ slack: { bot: "xoxb-good", app: "xapp-good", team: { id: "T1", name: "Acme" }, botUser: "UBOT", me: { id: "UADA", name: "Ada" }, channels: { C11: web } } }), { mode: 0o600 });
  const kv = await localKV(home);
  const app = await createApp({ port: 0, redisUrl: "", prefix: "friday:", secret: "s", driverGraceMs: 15_000, llm: NO_MODELS, dataDir: path.join(home, "uploads"), local: { redis: kv.redis, sub: kv.sub, user: { id: "local", name: "Ada" }, channels: path.join(home, "channels.json") } });
  t.after(async () => (await app.close(), await kv.close()));
  await until(() => app.channels?.slack.status().state === "on", "connected");
  const engineOf = async (ref: string) => {
    const sid = await app.channels!.bridge.sidOf("slack", ref);
    if (!sid) return null;
    const link = (await app.channels!.bridge.link(sid))!;
    return { sid, link, engine: (await app.store.state(sid)).engines[link.lane] };
  };

  // "help": every control, in one reply.
  await event({ type: "app_mention", user: "UADA", channel: "C11", ts: "1100.1", text: "<@UBOT> help" });
  const help = await until(() => inThread("1100.1").find((m) => /How to use Friday/.test(m.text)), "the help");
  assert.match(words(help), /_on Opus_/);
  assert.match(words(help), /`\/friday` on its own/);

  // The channel's own way: plan first, then on Opus (Claude Code's); said once, kept.
  await event({ type: "app_mention", user: "UADA", channel: "C11", ts: "1100.2", text: "<@UBOT> plan first in this channel" });
  await until(() => inThread("1100.2").some((m) => /Plan first/.test(words(m))), "plan first kept");
  await event({ type: "app_mention", user: "UADA", channel: "C11", ts: "1100.3", text: "<@UBOT> use Opus in this channel" });
  const kept = await until(() => inThread("1100.3").find((m) => /Got it/.test(m.text)), "Opus kept");
  assert.match(words(kept), /Claude Code · Opus 5\.5 · Plan first/);
  // Sam can't set Ada's channel: told so, just to him, and nothing is started.
  await event({ type: "app_mention", user: "USAM", channel: "C11", ts: "1100.31", text: "<@UBOT> this channel uses Codex" });
  await until(() => slack.ephemerals.find((e) => e.user === "USAM" && /Only Ada/.test(e.text)), "Sam told");
  assert.ok(!inThread("1100.31").length, "nothing posted in the thread");

  // An ask in the channel runs that way: Claude Code on Opus, plan first; the card says so, with Change.
  await event({ type: "app_mention", user: "UADA", channel: "C11", ts: "1101.1", text: "<@UBOT> take a while: MARKER-slowc1" });
  const a = await until(async () => {
    const e = await engineOf("C11:1101.1");
    return e?.engine?.online ? e : null;
  }, "the run started");
  assert.deepEqual([a.engine!.tool, a.engine!.model, a.engine!.mode], ["claude", "opus", "plan"]);
  const card = await until(() => inThread("1101.1").find((m) => buttons(m).includes("Change")), "Change on the card");
  assert.match(words(card), /Opus 5\.5 · Plan first/);

  // Change → the form, filled in with how it runs now; sent with Sonnet and full access → restarted that way, said in the thread.
  await click("UADA", "C11", card, "Change");
  const form = await until(() => slack.views.find((v) => v.view.callback_id === "run_change"), "the Change form");
  assert.equal(form.view.private_metadata, a.sid);
  const who = form.view.blocks!.find((b) => b.block_id === "who")!;
  assert.equal(who.element.initial_option.value, "tool:claude");
  assert.equal(form.view.blocks!.find((b) => b.block_id === "mode")!.element.initial_option.value, "plan");
  await deliver("interactive", { type: "view_submission", user: { id: "UADA" }, view: { callback_id: "run_change", private_metadata: a.sid, state: { values: { who: { v: { selected_option: { value: "tool:claude" } } }, "model:claude": { v: { selected_option: { value: "sonnet" } } }, mode: { v: { selected_option: { value: "full" } } } } } } });
  await until(async () => {
    const e = await engineOf("C11:1101.1");
    return e?.engine?.model === "sonnet" && e.engine.mode === "full";
  }, "restarted on Sonnet with full access");
  await until(() => inThread("1101.1").some((m) => /Ada changed it: Claude Code · Sonnet 5\.5/.test(words(m))), "the change said in the thread");
  await until(() => /Sonnet 5\.5 · Full access/.test(words(inThread("1101.1")[0]!)), "the card says how it runs now");

  // An ask's own words win over the channel's.
  await event({ type: "app_mention", user: "UADA", channel: "C11", ts: "1102.1", text: "<@UBOT> with haiku model, ask before changes: MARKER-c2" });
  const b = await until(async () => {
    const e = await engineOf("C11:1102.1");
    return e?.engine?.online ? e : null;
  }, "the second run");
  assert.deepEqual([b.engine!.model, b.engine!.mode], ["haiku", "edits"]);

  // /friday on its own: the New task form, with the channel's way chosen; picking another tool redraws the models.
  await deliver("slash_commands", { command: "/friday", text: "", user_id: "UADA", channel_id: "C11", trigger_id: "trig-1" });
  const nt = await until(() => slack.views.find((v) => v.view.callback_id === "new_task"), "the New task form");
  const ntBlocks = nt.view.blocks!;
  assert.deepEqual(ntBlocks.map((x) => String(x.block_id ?? x.type).split(":")[0]), ["task", "who", "model", "mode", "project", "keep"]);
  assert.equal(ntBlocks.find((x) => x.block_id === "who")!.element.initial_option.value, "tool:claude");
  assert.equal(ntBlocks.find((x) => String(x.block_id).startsWith("model"))!.element.initial_option.value, "opus");
  await deliver("interactive", { type: "block_actions", user: { id: "UADA" }, view: { id: "V1", hash: "h1", callback_id: "new_task", private_metadata: nt.view.private_metadata, state: { values: { who: { v: { selected_option: { value: "auto" } } }, mode: { v: { selected_option: { value: "plan" } } } } } }, actions: [{ action_id: "v", block_id: "who", selected_option: { value: "auto" } }] });
  const redrawn = await until(() => slack.redrawn.find((r) => r.view_id === "V1"), "the form redrawn");
  assert.deepEqual(redrawn.view.blocks!.find((x) => String(x.block_id).startsWith("model"))!.element.options.map((o: { text: { text: string } }) => o.text.text), ["Friday picks"]);
  // Sent: a message saying who asked, and the work in a thread on it, as chosen; "keep" makes it the channel's way.
  await deliver("interactive", { type: "view_submission", user: { id: "UADA" }, view: { callback_id: "new_task", private_metadata: nt.view.private_metadata, state: { values: { task: { v: { value: "MARKER-c3" } }, who: { v: { selected_option: { value: "tool:claude" } } }, "model:claude": { v: { selected_option: { value: "haiku" } } }, mode: { v: { selected_option: { value: "edits" } } }, project: { v: { selected_option: { value: web } } }, keep: { v: { selected_options: [{ value: "keep" }] } } } } } });
  const root3 = await until(() => slack.msgs.find((m) => m.channel === "C11" && m.text === "Ada asked Friday: MARKER-c3"), "the ask posted");
  const c = await until(async () => {
    const e = await engineOf(`C11:${root3.ts}`);
    return e?.engine?.online ? e : null;
  }, "the form's run");
  assert.deepEqual([c.engine!.model, c.engine!.mode], ["haiku", "edits"]);
  assert.deepEqual(app.channels!.config.read().slack?.runs?.C11, { tool: "claude", model: "haiku", mode: "edits" }, "kept for the channel");

  // reset this channel: Friday's pick again.
  await event({ type: "app_mention", user: "UADA", channel: "C11", ts: "1103.1", text: "<@UBOT> reset this channel" });
  await until(() => inThread("1103.1").some((m) => /go back to Friday's pick/.test(m.text)), "reset");
  assert.equal(app.channels!.config.read().slack?.runs?.C11, undefined);
});

// ── The full pass of 2026-12-09 (Arun: "is the slack bot and linear bot ironed out?", "Yeah run full test I want everything
// perfect", "Close gaps too") ──────────────────────────────────────────────────────────────────────────────────────────────

/** Friday, with Slack connected as `cfg` says, on its own data: the app, to reach its bridge and sessions. */
async function boot(t: { after(f: () => unknown): void }, name: string, cfg: Record<string, unknown>) {
  const { createApp } = await import("../src/app.js");
  const { localKV } = await import("../src/local/kv.js");
  const { NO_MODELS } = await import("../src/local/no-models.js");
  const { writeFile } = await import("node:fs/promises");
  const home = path.join(root, name);
  await mkdir(home, { recursive: true });
  await writeFile(path.join(home, "channels.json"), JSON.stringify({ slack: { bot: "xoxb-good", app: "xapp-good", team: { id: "T1", name: "Acme" }, botUser: "UBOT", me: { id: "UADA", name: "Ada" }, ...cfg } }), { mode: 0o600 });
  const kv = await localKV(home);
  const app = await createApp({ port: 0, redisUrl: "", prefix: "friday:", secret: "s", driverGraceMs: 15_000, llm: NO_MODELS, dataDir: path.join(home, "uploads"), local: { redis: kv.redis, sub: kv.sub, user: { id: "local", name: "Ada" }, channels: path.join(home, "channels.json") }, teammatesHome: home });
  t.after(async () => (await app.close(), await kv.close()));
  await until(() => app.channels?.slack.status().state === "on", "connected");
  return app;
}
const instructed = async (app: { store: { events(sid: string): Promise<{ body: { type: string; text?: string } }[]> } }, sid: string, re: RegExp) => (await app.store.events(sid)).some((e) => e.body.type === "instruction" && re.test(e.body.text ?? ""));

test("Slack's rate limit is waited out when it's short and said when it isn't; a revoked token is said in Settings", LIMIT, async () => {
  const api = new SlackApi(() => "xoxb-good");
  slack.limit["users.info"] = 1;
  const before = slack.calls["users.info"] ?? 0;
  const t0 = Date.now();
  assert.equal((await api.user("UADA")).name, "Ada", "answered after the wait");
  assert.ok(Date.now() - t0 >= 900, "Retry-After waited out");
  assert.equal(slack.calls["users.info"]! - before, 2, "asked twice");
  slack.limit["users.info"] = 5;
  await assert.rejects(api.user("UADA"), /Slack asked Friday to slow down/);
  slack.limit["users.info"] = 0;
  let told = "";
  const revoked = new SlackApi(() => "xoxb-revoked");
  revoked.onAuthError = (e) => (told = e.message);
  await assert.rejects(revoked.post("C1", "hi"), (e: SlackError) => e.auth);
  assert.match(told, /revoked/);
});

test("missed while closed: a mention inside a thread, and a plain reply in a thread Friday works in", LIMIT, async (t) => {
  const web = path.join(root, "web-threads");
  await mkdir(web, { recursive: true });
  const now = Math.floor(Date.now() / 1000);
  // Sam's bug report two hours ago; Ada's mention under it five minutes ago, while Friday was closed (it last heard ten minutes ago).
  slack.convs = [{ id: "C9" }];
  slack.history.C9 = [
    { user: "USAM", text: "checkout is broken", ts: `${now - 7200}.000100`, thread_ts: `${now - 7200}.000100`, latest_reply: `${now - 300}.000100` },
    { user: "UADA", text: "<@UBOT> MARKER-threadmiss fix this", ts: `${now - 300}.000100`, thread_ts: `${now - 7200}.000100` },
  ];
  const app = await boot(t, "missed-threads", { channels: { C9: web }, lastSeen: Date.now() - 10 * 60_000 });
  const parent = `${now - 7200}.000100`;
  await until(() => inThread(parent).some((m) => /Friday was closed when you asked/.test(m.text)), "the sorry, in the thread");
  const sid = await until(() => app.channels!.bridge.sidOf("slack", `C9:${parent}`), "the thread's work");
  await until(() => instructed(app, sid, /MARKER-threadmiss/), "the ask sent to the agent");
  assert.ok(await instructed(app, sid, /checkout is broken/), "the thread so far goes with it");
  // Friday goes away again; Ada replies in its thread with no mention; it's passed on when Friday is back.
  const reply = `${Math.floor(Date.now() / 1000) + 1}.000200`;
  await new Promise((r) => setTimeout(r, 1200));
  slack.history.C9[0]!.latest_reply = reply;
  slack.history.C9.push({ user: "UADA", text: "MARKER-reply also check the totals", ts: reply, thread_ts: parent });
  socket!.close();
  await until(() => instructed(app, sid, /MARKER-reply also check the totals/), "the reply passed on after reconnecting", 20_000);
  slack.convs = [];
  delete slack.history.C9;
});

test("Friday's side pane: its suggested asks, an ask in a pane thread worked in that thread, its status and title", LIMIT, async (t) => {
  const web = path.join(root, "web-pane");
  await mkdir(web, { recursive: true });
  const m = slackManifest();
  assert.ok(m.features.assistant_view.suggested_prompts.length >= 3, "the pane offers asks");
  assert.ok(m.oauth_config.scopes.bot.includes("assistant:write"));
  assert.ok(m.settings.event_subscriptions.bot_events.includes("assistant_thread_started"));
  const app = await boot(t, "pane", { channels: { "D-UADA": web } });
  await event({ type: "assistant_thread_started", assistant_thread: { user_id: "UADA", channel_id: "D-UADA", thread_ts: "900.1", context: {} } });
  await until(() => slack.pane.find((p) => p.method === "assistant.threads.setSuggestedPrompts" && p.thread_ts === "900.1"), "the suggested asks");
  await event({ type: "message", channel_type: "im", user: "UADA", channel: "D-UADA", ts: "900.2", thread_ts: "900.1", text: "MARKER-pane add a footer" });
  const sid = await until(() => app.channels!.bridge.sidOf("slack", "D-UADA:900.1"), "work in the pane's thread");
  await until(() => instructed(app, sid, /MARKER-pane add a footer/), "the ask sent");
  await until(() => slack.pane.some((p) => p.method === "assistant.threads.setTitle" && p.thread_ts === "900.1" && /footer/i.test(p.title ?? "")), "the pane thread's title");
  assert.ok(slack.pane.some((p) => p.method === "assistant.threads.setStatus" && p.thread_ts === "900.1" && /^is /.test(p.status ?? "")), "the status line under the box");
  await until(() => inThread("900.1").some((m) => /Claude Code/.test(words(m))), "the card in the pane thread");
  // A plain DM thread that isn't Friday's work is an ask too; a channel thread without a mention isn't.
  await event({ type: "message", channel_type: "channel", user: "UADA", channel: "C1", ts: "901.2", thread_ts: "901.1", text: "MARKER-nope" });
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await app.channels!.bridge.sidOf("slack", "C1:901.1"), null);
});

test("race from Slack: the same ask to two tools in copies of their own, a row each, the lean, Keep (owner only)", LIMIT, async (t) => {
  const { execFileSync } = await import("node:child_process");
  const { writeFile } = await import("node:fs/promises");
  const tools = [{ id: "claude", names: ["claude code", "claude"] }, { id: "codex", names: ["codex"] }, { id: "cursor", names: ["cursor"] }];
  assert.deepEqual(raceAsk("race it: add a dark mode toggle", tools), { tools: [], task: "add a dark mode toggle" });
  assert.deepEqual(raceAsk("race Codex and Claude Code: fix the flaky test", tools), { tools: ["codex", "claude"], task: "fix the flaky test" });
  assert.equal(raceAsk("fix the race condition in the cart", tools), null);
  assert.equal(raceAsk("the race between us", tools), null);
  const repo = path.join(root, "web-race");
  await mkdir(repo, { recursive: true });
  await writeFile(path.join(repo, "README.md"), "web\n");
  const git = (...a: string[]) => execFileSync("git", a, { cwd: repo, env: { ...process.env, GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@x.dev", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "ada@x.dev" } });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "first");
  const app = await boot(t, "race", { channels: { C11: repo } });
  // Sam's "race it" isn't a race: only Ada's own asks race (it runs on her plans several times over).
  await event({ type: "app_mention", user: "USAM", channel: "C11", ts: "950.1", text: "<@UBOT> race it: MARKER-samrace" });
  const samSid = await until(() => app.channels!.bridge.sidOf("slack", "C11:950.1"), "Sam's ask held");
  assert.ok(!(await app.channels!.bridge.link(samSid))!.race, "held as one ask, not a race");
  await event({ type: "app_mention", user: "UADA", channel: "C11", ts: "960.1", text: "<@UBOT> race it: MARKER-race add a footer" });
  const sid = await until(() => app.channels!.bridge.sidOf("slack", "C11:960.1"), "the race's thread");
  const link = await until(() => app.channels!.bridge.link(sid), "linked");
  assert.equal(link.race?.length, 2, "two racers");
  const card = await until(() => inThread("960.1").find((m) => /\*Race\*/.test(words(m))), "the race card");
  assert.match(words(card), /A · Claude Code/);
  assert.match(words(card), /B · Claude Code/);
  for (const l of link.race!) await until(() => instructed(app, sid, /MARKER-race add a footer/), `racer ${l} asked`);
  await until(() => inThread("960.1").some((m) => /The race is done/.test(m.text)), "the race done", 60_000);
  await until(() => /all finished/.test(words(card)), "the card says all finished");
  const keeps = (card.blocks ?? []).filter((b) => (b as { accessory?: { text?: { text: string } } }).accessory?.text?.text.startsWith("Keep"));
  assert.equal(keeps.length, 2, "Keep on each row");
  const keepB = (keeps[1] as unknown as { accessory: { value: string } }).accessory.value;
  await deliver("interactive", { type: "block_actions", trigger_id: "t", user: { id: "USAM" }, channel: { id: "C11" }, message: { ts: card.ts, thread_ts: "960.1" }, actions: [{ action_id: "x", value: keepB }] });
  await until(() => slack.ephemerals.some((e) => e.user === "USAM" && /Only Ada can/.test(e.text)), "Sam can't keep");
  await deliver("interactive", { type: "block_actions", trigger_id: "t", user: { id: "UADA" }, channel: { id: "C11" }, message: { ts: card.ts, thread_ts: "960.1" }, actions: [{ action_id: "x", value: keepB }] });
  const kept = await until(() => inThread("960.1").find((m) => /^Kept /.test(m.text)), "kept");
  assert.deepEqual(buttons(kept), ["Open a PR", "Follow up", "Open in Friday"]);
  const after = await app.channels!.bridge.link(sid);
  assert.equal(after!.race, undefined);
  assert.equal(after!.lane, link.race![1]);
  await until(async () => !(await app.store.state(sid)).lanes.some((l) => l.id === link.race![0]), "the other racer's lane gone");
  await until(() => /kept B · Claude Code/.test(words(card)), "the card says which was kept");
});

test("a run cut off mid-turn (Friday restarting) is a note on the card, not the end", LIMIT, async (t) => {
  const app = await boot(t, "cut", {});
  const r = await fetch(`${app.url}/api/sessions`, { method: "POST", headers: { "content-type": "application/json", "x-friday-local": "1" }, body: JSON.stringify({ title: "Cut" }) });
  const sid = ((await r.json()) as { sessionId: string }).sessionId;
  const card = { channel: "C12", ts: "970.2", thread_ts: "970.1", text: "card" } as Msg;
  slack.msgs.push(card);
  await app.channels!.bridge.save({ side: "slack", ref: "C12:970.1", sid, lane: "main", lanes: ["main"], at: Date.now(), by: { id: "UADA", name: "Ada", me: true }, label: "Slack thread", meta: { channel: "C12", thread: "970.1", status: "970.2", agents: { main: { name: "Claude Code", line: "Starting", state: "working" } }, lead: "main", working: true } });
  const agent = { id: "agent", name: "Claude Code", kind: "agent" as const };
  await app.store.append(sid, agent, { type: "run.started", causedBy: 1 } as never);
  await app.store.append(sid, agent, { type: "run.ended", outcome: "error", error: "connection lost", cut: true } as never);
  await until(() => /lost its connection mid-turn/.test(words(card)), "the note on the card");
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!inThread("970.1").some((m) => m !== card && /error|Stopped/.test(words(m))), "no result card, no error");
  assert.ok(buttons(card).includes("Stop"), "still working");
});

test("a crew mate's Slack wake reads a channel by its name, and the morning brief comes as a DM", LIMIT, async (t) => {
  const app = await boot(t, "wakes", {});
  const now = Math.floor(Date.now() / 1000);
  slack.convs = [{ id: "C20", name: "updates" }];
  slack.history.C20 = [
    { user: "USAM", text: "release is out", ts: `${now - 60}.000100` },
    { user: "UBOT", text: "Friday's own", ts: `${now - 50}.000100` },
  ];
  const got = await app.channels!.slack.channelSince("updates", String(now - 3600));
  assert.deepEqual(got.messages.map((m) => [m.text, got.name(m.user!)]), [["release is out", "Sam"]], "Friday's own messages left out, people named");
  await assert.rejects(app.channels!.slack.channelSince("nowhere", "0"), /isn't in #nowhere/);
  assert.equal(await app.channels!.slack.dmPerson("*Morning brief*\n• 3 done"), true);
  assert.ok(slack.msgs.some((m) => m.channel === "D-UADA" && /Morning brief/.test(m.text)));
  slack.convs = [];
  delete slack.history.C20;
});

test("Merge from Slack only when GitHub says it can: checks passed or none, not merged or closed, no conflict", async () => {
  const { ChannelBridge } = await import("../src/channels/bridge.js");
  const kv = new Map<string, string>();
  const store = { prefix: "t:", redis: { get: async (k: string) => kv.get(k) ?? null, set: async (k: string, v: string) => void kv.set(k, v), zadd: async () => 0, zrevrange: async () => [] } };
  let st: { state: "open" | "merged" | "closed"; checks: "passing" | "failing" | "pending" | "none"; mergeable: boolean | null } = { state: "open", checks: "failing", mergeable: true };
  const merged: string[] = [];
  const bridge = new ChannelBridge({ store: store as never, handle: async () => ({ ok: true, seq: 1 }) as never, me: async () => ({ id: "local", name: "Ada" }), workspaceId: "w", startTool: async () => ({}), pickTool: async () => null, folder: async () => ({ dir: true, repo: true }), prStatus: async () => st, merge: async (url) => (merged.push(url), { ok: true }) });
  assert.match(((await bridge.merge("s1")) as { error: string }).error, /no pull request/);
  await bridge.save({ side: "slack", ref: "C:1", sid: "s1", lane: "main", by: { id: "U", name: "Ada", me: true }, label: "x", pr: "https://github.com/a/b/pull/1" });
  const said = async () => ((await bridge.merge("s1")) as { error?: string }).error ?? "merged";
  assert.match(await said(), /checks failed/);
  st = { ...st, checks: "pending" };
  assert.match(await said(), /still running/);
  st = { ...st, checks: "passing", mergeable: false };
  assert.match(await said(), /conflicts/);
  st = { state: "merged", checks: "passing", mergeable: null };
  assert.match(await said(), /already merged/);
  st = { state: "closed", checks: "passing", mergeable: null };
  assert.match(await said(), /closed/);
  assert.deepEqual(merged, [], "nothing merged yet");
  st = { state: "open", checks: "none", mergeable: true };
  assert.equal(await said(), "merged", "no checks at all: it can merge");
  st = { state: "open", checks: "passing", mergeable: null };
  assert.equal(await said(), "merged");
  assert.equal(merged.length, 2);
});

test("\"Yes, that's me\" is only for the person this computer is: Sam DMing first can't make Ada's Friday his", LIMIT, async (t) => {
  const app = await boot(t, "claim", { me: undefined });
  assert.equal(app.channels!.slack.status().me, null);
  await event({ type: "message", channel_type: "im", user: "USAM", channel: "D-USAM", ts: "980.1", text: "MARKER-claim do my thing" });
  const askSam = await until(() => slack.msgs.find((m) => m.channel === "D-USAM" && /Is this Sam/.test(m.text)), "asked Sam");
  await click("USAM", "D-USAM", askSam, "Yes, that's me");
  await until(() => slack.ephemerals.some((e) => e.user === "USAM" && /someone else's computer/.test(e.text)), "Sam refused");
  assert.equal(app.channels!.slack.status().me, null, "still nobody");
  await event({ type: "message", channel_type: "im", user: "UADA", channel: "D-UADA", ts: "981.1", text: "hello" });
  const askAda = await until(() => slack.msgs.find((m) => m.channel === "D-UADA" && /Is this Ada/.test(m.text)), "asked Ada");
  await click("UADA", "D-UADA", askAda, "Yes, that's me");
  await until(() => app.channels!.slack.status().me?.id === "UADA", "Ada is the person here");
});
