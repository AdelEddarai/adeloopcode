import { randomBytes } from "node:crypto";
import { WebSocket } from "ws";
import { ENGINE_MODEL_INFO, ENGINE_TOOLS, type EngineMode, type EngineTool } from "../types.js";

/**
 * Friday in Slack, from this computer (spec 08): Slack's side only. The person makes a Slack app of their own from the manifest
 * below (one link that fills in Slack's new-app form), installs it, and pastes its two tokens. Friday then holds a Socket Mode
 * connection: Slack sends mentions, thread replies, DMs, button presses, `/friday` and the "Send to Friday" shortcut down it, and
 * nothing has to reach this computer from outside. Replies go out with Slack's Web API.
 *
 * The hosted Team edition's Slack app (src/slack.ts) is a different thing: one app for many workspaces, over HTTP events.
 */

/**
 * A Web API call's body. Slack's read methods (users.info, conversations.replies and .history, chat.getPermalink,
 * users.lookupByEmail, bots.info) take their arguments only as a form and ignore a JSON body, so arguments that are all plain
 * values go as a form, which every method takes; blocks and file lists go as JSON, which the methods that take them accept.
 */
export function slackBody(args: Record<string, unknown>, token: string): { headers: Record<string, string>; body: string } {
  const plain = Object.values(args).every((v) => v === null || ["string", "number", "boolean"].includes(typeof v));
  if (!plain) return { headers: { "content-type": "application/json; charset=utf-8", authorization: `Bearer ${token}` }, body: JSON.stringify(args) };
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(args)) if (v != null) form.set(k, String(v));
  return { headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Bearer ${token}` }, body: form.toString() };
}

/** Slack's Web API, or a stand-in's (tests). */
export const slackApiBase = (env: NodeJS.ProcessEnv = process.env) => env.FRIDAY_SLACK_URL?.replace(/\/+$/, "") || "https://slack.com/api";

/**
 * Friday's Slack relay (src/slack-relay.ts, spec 11's Add to Slack): where this computer's connection for Friday's own Slack app
 * goes. Friday's hosted service, beside the reach relay, unless FRIDAY_SLACK_RELAY names another (wss://…) or FRIDAY_RELAY is off.
 */
export function slackRelayUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  // Friday's own Slack app and its relay are Arun's build's (Arun, 2026-12-09); the open-source edition uses an app of your own.
  return null;
}

/** A fresh id and secret for this computer's connection to the Slack relay, kept in channels.json. */
export function relayCredentials(): { id: string; secret: string } {
  return { id: randomBytes(16).toString("hex"), secret: randomBytes(32).toString("base64url") };
}

/**
 * What the app asks for: mentions and DMs, posting and editing its own messages, reading the threads it's in, and who people are;
 * spec 11 adds posting proof clips (files), the channels it's in (asks missed while Friday was closed), and reactions both ways
 * (👀 on an ask, 👎 on a reply as feedback).
 */
export const SLACK_BOT_SCOPES = ["app_mentions:read", "chat:write", "channels:history", "groups:history", "im:history", "mpim:history", "im:write", "im:read", "channels:read", "groups:read", "users:read", "users:read.email", "commands", "reactions:write", "reactions:read", "files:write", "assistant:write"];

/**
 * Friday in Slack's AI side pane (Slack's "Agents & AI apps": the app's own pane beside any channel, Arun 2026-12-09: "Close gaps
 * too"): what it says it is there, and the asks it offers to start with.
 */
export const ASSISTANT_DESCRIPTION = "Your coding tools and crew, on your own computer. Ask for a fix, a review or an answer.";
export const SUGGESTED_PROMPTS = [
  { title: "What's running?", message: "what's running?" },
  { title: "Fix something", message: "Fix the flaky checkout test, and add a test for it" },
  { title: "Ask a question", message: "Where do we set the session timeout?" },
  { title: "Race two tools", message: "Race it: add a dark mode toggle to settings" },
];

/** The app, as Slack's "From a manifest" form takes it. */
export function slackManifest(name = "Friday") {
  return {
    display_information: { name, description: "Your coding agents, from Slack. Runs on your own computer.", background_color: "#141414" },
    features: {
      bot_user: { display_name: name, always_online: false },
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      assistant_view: { assistant_description: ASSISTANT_DESCRIPTION, suggested_prompts: SUGGESTED_PROMPTS },
      slash_commands: [{ command: "/friday", description: "Start work, or see what's running", usage_hint: "[what to do]", should_escape: false }],
      shortcuts: [{ name: "Send to Friday", type: "message", callback_id: "send_to_friday", description: "Turn this message into work for Friday" }],
    },
    oauth_config: { scopes: { bot: SLACK_BOT_SCOPES } },
    settings: {
      event_subscriptions: { bot_events: ["app_mention", "message.im", "message.channels", "message.groups", "reaction_added", "assistant_thread_started"] },
      interactivity: { is_enabled: true },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    },
  };
}

/** Slack's new-app page with Friday's manifest filled in. */
export const slackNewAppUrl = () => `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest()))}`;

export class SlackError extends Error {
  constructor(
    readonly code: string,
    /** The token was refused: connecting again won't help until a new one is pasted. */
    readonly auth = false,
  ) {
    super(SLACK_WORDS[code] ?? `Slack said ${code}.`);
  }
}

const SLACK_WORDS: Record<string, string> = {
  invalid_auth: "Slack didn't accept that token. Copy it again from the app's page.",
  not_authed: "Slack didn't get a token.",
  account_inactive: "That Slack app was removed or its tokens revoked.",
  token_revoked: "That token was revoked in Slack.",
  missing_scope: "The app is missing a permission. Create it again from Friday's link, which asks for all of them.",
  not_in_channel: "Friday isn't in that channel. Invite it with /invite @Friday.",
  channel_not_found: "Friday can't see that channel. Invite it with /invite @Friday.",
  ratelimited: "Slack asked Friday to slow down. It tries again in a minute.",
  timeout: "Slack didn't answer in time. Friday keeps trying.",
  unreachable: "Friday can't reach Slack. Check the internet connection; Friday keeps trying.",
  http_500: "Slack isn't answering right now. Friday keeps trying.",
  http_502: "Slack isn't answering right now. Friday keeps trying.",
  http_503: "Slack isn't answering right now. Friday keeps trying.",
  http_504: "Slack isn't answering right now. Friday keeps trying.",
};

/** The longest Retry-After waited out in a call (seconds): longer is said rather than waited for. */
const SLACK_RETRY_MAX_S = Number(process.env.FRIDAY_SLACK_RETRY_MAX_S) || 20;

const AUTH_CODES = new Set(["invalid_auth", "not_authed", "account_inactive", "token_revoked"]);

/** Slack's Web API with one token. Slack answers 200 with `ok: false` for most failures, so each call reads that. */
export class SlackApi {
  constructor(
    private token: () => string,
    private env: NodeJS.ProcessEnv = process.env,
  ) {}

  /** Told when Slack refuses the bot token on any call (revoked, the app removed), so Settings can say so. */
  onAuthError: ((e: SlackError) => void) | null = null;

  /**
   * One call. Slack's rate limit (429) says how long to wait in Retry-After: a short wait is waited out and the call made again, at
   * most twice, so a burst of card edits isn't lost; a long one is said. A Slack that isn't answering (5xx, a timeout) is tried once
   * more after a second.
   */
  async call<T = Record<string, unknown>>(method: string, args: Record<string, unknown> = {}, token = this.token()): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(`${slackApiBase(this.env)}/${method}`, { method: "POST", ...slackBody(args, token), signal: AbortSignal.timeout(15_000) }).catch((e: Error) => {
        if (attempt < 1) return null;
        throw new SlackError(e.name === "TimeoutError" ? "timeout" : "unreachable");
      });
      if (!r) {
        await new Promise((w) => setTimeout(w, 1000));
        continue;
      }
      if (r.status === 429) {
        const wait = Number(r.headers.get("retry-after") ?? "1");
        if (attempt < 2 && Number.isFinite(wait) && wait <= SLACK_RETRY_MAX_S) {
          await new Promise((w) => setTimeout(w, Math.max(0, wait) * 1000 + 50));
          continue;
        }
        throw new SlackError("ratelimited");
      }
      if (r.status >= 500 && attempt < 1) {
        await new Promise((w) => setTimeout(w, 1000));
        continue;
      }
      const j = (await r.json().catch(() => ({ ok: false, error: `http_${r.status}` }))) as { ok: boolean; error?: string } & T;
      if (!j.ok) {
        const e = new SlackError(j.error ?? "unknown", AUTH_CODES.has(j.error ?? ""));
        if (e.auth && token === this.token()) this.onAuthError?.(e);
        throw e;
      }
      return j;
    }
  }

  post(channel: string, text: string, o: { thread?: string; blocks?: unknown[] } = {}) {
    return this.call<{ ts: string; channel: string }>("chat.postMessage", { channel, text, ...(o.thread ? { thread_ts: o.thread } : {}), ...(o.blocks ? { blocks: o.blocks } : {}), unfurl_links: false, unfurl_media: false });
  }

  update(channel: string, ts: string, text: string, blocks?: unknown[]) {
    return this.call("chat.update", { channel, ts, text, ...(blocks ? { blocks } : {}) });
  }

  ephemeral(channel: string, user: string, text: string, thread?: string) {
    return this.call("chat.postEphemeral", { channel, user, text, ...(thread ? { thread_ts: thread } : {}) });
  }

  async user(id: string): Promise<{ id: string; name: string; email?: string }> {
    const r = await this.call<{ user: { id: string; real_name?: string; name: string; profile?: { display_name?: string; real_name?: string; email?: string } } }>("users.info", { user: id });
    const u = r.user;
    return { id: u.id, name: u.profile?.display_name || u.profile?.real_name || u.real_name || u.name, ...(u.profile?.email ? { email: u.profile.email } : {}) };
  }

  async people(): Promise<{ id: string; name: string; email?: string }[]> {
    const r = await this.call<{ members: { id: string; name: string; real_name?: string; deleted?: boolean; is_bot?: boolean; profile?: { display_name?: string; real_name?: string; email?: string } }[] }>("users.list", { limit: 500 });
    return r.members.filter((m) => !m.deleted && !m.is_bot && m.id !== "USLACKBOT").map((m) => ({ id: m.id, name: m.profile?.display_name || m.profile?.real_name || m.real_name || m.name, ...(m.profile?.email ? { email: m.profile.email } : {}) }));
  }

  /** A thread's messages, oldest first. */
  async replies(channel: string, ts: string, limit = 40): Promise<{ user?: string; bot_id?: string; text: string; ts: string }[]> {
    const r = await this.call<{ messages: { user?: string; bot_id?: string; text: string; ts: string }[] }>("conversations.replies", { channel, ts, limit });
    return r.messages;
  }

  async dm(user: string): Promise<string> {
    const r = await this.call<{ channel: { id: string } }>("conversations.open", { users: user });
    return r.channel.id;
  }

  /** A reaction on a message, or taken off; one already there (or already gone) is fine. */
  async react(channel: string, ts: string, name: string, on = true): Promise<void> {
    await this.call(on ? "reactions.add" : "reactions.remove", { channel, timestamp: ts, name }).catch((e: SlackError) => {
      if (!["already_reacted", "no_reaction"].includes(e.code)) throw e;
    });
  }

  /** The person with this email in the workspace, if there is one. */
  async byEmail(email: string): Promise<{ id: string; name: string } | null> {
    const r = await this.call<{ user: { id: string; real_name?: string; name: string; profile?: { display_name?: string; real_name?: string } } }>("users.lookupByEmail", { email }).catch(() => null);
    const u = r?.user;
    return u ? { id: u.id, name: u.profile?.display_name || u.profile?.real_name || u.real_name || u.name } : null;
  }

  /** The app this bot token belongs to (auth.test gives the bot, bots.info its app), for the link to that app's own pages. */
  async appOf(token: string): Promise<{ team: { id: string; name: string; url?: string }; botUser: string; appId?: string }> {
    const who = await this.call<{ team: string; team_id: string; url?: string; user_id: string; bot_id?: string }>("auth.test", {}, token);
    const bot = who.bot_id ? await this.call<{ bot: { app_id?: string } }>("bots.info", { bot: who.bot_id }, token).catch(() => null) : null;
    return { team: { id: who.team_id, name: who.team, ...(who.url ? { url: who.url } : {}) }, botUser: who.user_id, ...(bot?.bot.app_id ? { appId: bot.bot.app_id } : {}) };
  }

  /**
   * A file into a thread (a proof clip's GIF), Slack's way since 2025: ask for an upload address, send the bytes there, then say
   * where it goes. `title` is what Slack shows over it.
   */
  async upload(o: { channel: string; thread?: string; bytes: Buffer; filename: string; title: string; comment?: string }): Promise<void> {
    const got = await this.call<{ upload_url: string; file_id: string }>("files.getUploadURLExternal", { filename: o.filename, length: o.bytes.length });
    const sent = await fetch(got.upload_url, { method: "POST", body: new Uint8Array(o.bytes), signal: AbortSignal.timeout(60_000) });
    if (!sent.ok) throw new SlackError(`upload_${sent.status}`);
    await this.call("files.completeUploadExternal", { files: [{ id: got.file_id, title: o.title }], channel_id: o.channel, ...(o.thread ? { thread_ts: o.thread } : {}), ...(o.comment ? { initial_comment: o.comment } : {}) });
  }

  /**
   * The line under the message box in Friday's side pane ("is working…"), cleared with "" or by Friday's next message there. Only
   * a side-pane thread has one; anywhere else Slack says no, which is fine, since the card says it too.
   */
  async paneStatus(channel: string, thread: string, status: string): Promise<void> {
    await this.call("assistant.threads.setStatus", { channel_id: channel, thread_ts: thread, status: status.slice(0, 120) }).catch(() => {});
  }

  /** A side-pane thread's opening: the asks it offers, and later its title (the task's). */
  async panePrompts(channel: string, thread: string, prompts: { title: string; message: string }[]): Promise<void> {
    await this.call("assistant.threads.setSuggestedPrompts", { channel_id: channel, thread_ts: thread, title: "Try one, or ask in your own words", prompts }).catch(() => {});
  }

  async paneTitle(channel: string, thread: string, title: string): Promise<void> {
    await this.call("assistant.threads.setTitle", { channel_id: channel, thread_ts: thread, title: title.slice(0, 80) }).catch(() => {});
  }

  /** A form over Slack (the Follow up box), opened from a button press's trigger. */
  modal(trigger: string, view: Record<string, unknown>) {
    return this.call("views.open", { trigger_id: trigger, view });
  }

  /** An open form, redrawn (a menu that changes with another's choice: the models for the tool picked). */
  updateView(id: string, view: Record<string, unknown>, hash?: string) {
    return this.call("views.update", { view_id: id, view, ...(hash ? { hash } : {}) });
  }

  /** The conversations the bot is in, of the kinds asked for. */
  async conversations(types: string): Promise<{ id: string; name?: string; is_im?: boolean }[]> {
    const r = await this.call<{ channels: { id: string; name?: string; is_im?: boolean }[] }>("users.conversations", { types, limit: 200, exclude_archived: true });
    return r.channels;
  }

  /** A conversation's top-level messages since a time (seconds, Slack's ts), oldest first. */
  async history(channel: string, oldest: string, limit = 50): Promise<{ user?: string; bot_id?: string; text: string; ts: string; thread_ts?: string; subtype?: string; latest_reply?: string; reply_count?: number }[]> {
    const r = await this.call<{ messages: { user?: string; bot_id?: string; text: string; ts: string; thread_ts?: string; subtype?: string; latest_reply?: string; reply_count?: number }[] }>("conversations.history", { channel, oldest, limit });
    return [...r.messages].reverse();
  }
}

// ── Socket Mode ────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SocketEnvelope {
  envelope_id?: string;
  type: string;
  payload?: Record<string, unknown>;
  reason?: string;
}

/**
 * One Socket Mode connection, kept up: opened with the app-level token, each envelope acknowledged at once (Slack retries one
 * that isn't, within three seconds), and opened again when Slack says it's about to drop it or the line goes quiet.
 */
export class SlackSocket {
  private ws: WebSocket | null = null;
  private closed = false;
  private retry = 0;
  private timer: NodeJS.Timeout | null = null;
  state: "off" | "connecting" | "on" = "off";
  lastError = "";

  constructor(
    private appToken: () => string,
    private onEnvelope: (e: SocketEnvelope) => void | Promise<void>,
    private env: NodeJS.ProcessEnv = process.env,
    private onState: (s: "off" | "connecting" | "on", error?: string) => void = () => {},
    /** Where to connect instead of Slack's Socket Mode (Friday's relay, for its own app): the address and what to send with it. */
    private through: () => { url: string; headers: Record<string, string> } | null = () => null,
  ) {}

  /** A message up the connection (to Friday's relay: asking for the Add to Slack link, forgetting this computer). */
  send(o: Record<string, unknown>): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(o));
    return true;
  }

  async open(): Promise<void> {
    this.closed = false;
    if (this.ws) return;
    this.set("connecting");
    let url: string;
    const via = this.through();
    try {
      url = via ? via.url : (await new SlackApi(() => this.appToken(), this.env).call<{ url: string }>("apps.connections.open", {}, this.appToken())).url;
    } catch (e) {
      this.lastError = (e as Error).message;
      this.set("off", this.lastError);
      if (!(e instanceof SlackError && e.auth)) this.later();
      return;
    }
    const ws = new WebSocket(url, via ? { headers: via.headers } : {});
    this.ws = ws;
    let alive = Date.now();
    const quiet = setInterval(() => {
      // Slack pings every so often; nothing for two minutes is a line that died without closing.
      if (Date.now() - alive > 120_000) ws.terminate();
    }, 30_000);
    ws.on("ping", () => (alive = Date.now()));
    ws.on("message", (raw) => {
      alive = Date.now();
      let e: SocketEnvelope;
      try {
        e = JSON.parse(String(raw)) as SocketEnvelope;
      } catch {
        return;
      }
      if (e.envelope_id) ws.send(JSON.stringify({ envelope_id: e.envelope_id }));
      if (e.type === "hello") {
        this.retry = 0;
        this.lastError = "";
        this.set("on");
        return;
      }
      if (e.type === "disconnect") return void ws.close();
      void Promise.resolve(this.onEnvelope(e)).catch((err) => console.error("[slack]", err));
    });
    ws.on("error", (err) => (this.lastError = err.message));
    ws.on("close", () => {
      clearInterval(quiet);
      if (this.ws === ws) this.ws = null;
      this.set(this.closed ? "off" : "connecting", this.lastError || undefined);
      if (!this.closed) this.later();
    });
  }

  private later(): void {
    if (this.closed || this.timer) return;
    const wait = Math.min(60_000, 1000 * 2 ** this.retry++);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.open();
    }, wait);
    this.timer.unref?.();
  }

  private set(s: "off" | "connecting" | "on", error?: string) {
    this.state = s;
    this.onState(s, error);
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.ws?.close();
    this.ws = null;
    this.set("off");
  }
}

// ── Words ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "<@U123> fix the test" → "fix the test": the mention is how it was asked, not what. */
export function withoutMention(text: string, botUser?: string): string {
  const re = botUser ? new RegExp(`<@${botUser}(\\|[^>]*)?>`, "g") : /<@[A-Z0-9]+(\|[^>]*)?>/g;
  return text.replace(re, "").replace(/[ \t]+/g, " ").trim();
}

/** Slack's markup as plain words: links, channels and people. */
export function plainSlack(text: string): string {
  return text
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, "$2 ($1)")
    .replace(/<(https?:[^>]+)>/g, "$1")
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, "#$1")
    .replace(/<@[A-Z0-9]+\|([^>]+)>/g, "@$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * An agent's Markdown as Slack's mrkdwn: **bold** to *bold*, links to <url|text>, headings to bold lines, and code kept as code.
 * Code blocks are left as they are; everything else is escaped as Slack asks (&, <, >).
 */
export function toMrkdwn(md: string): string {
  const parts = md.split(/(```[\s\S]*?```)/g);
  return parts
    .map((p, i) => {
      if (i % 2 === 1) return p.replace(/^```[\w-]*\n/, "```\n");
      return p
        .split(/(`[^`\n]+`)/g)
        .map((q, j) =>
          j % 2 === 1
            ? q
            : q
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")
                .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "<$2|$1>")
                .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
                .replace(/\*\*([^*\n]+)\*\*/g, "*$1*")
                .replace(/__([^_\n]+)__/g, "*$1*")
                .replace(/~~([^~\n]+)~~/g, "~$1~")
                .replace(/^(\s*)[-*]\s+/gm, "$1• "),
        )
        .join("");
    })
    .join("");
}

/** Text cut to Slack's limit for a section block (3000) with room to spare, at a line where it can. */
export function cutForSlack(text: string, max = 2800): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const nl = cut.lastIndexOf("\n");
  return `${(nl > max * 0.6 ? cut.slice(0, nl) : cut).trimEnd()}\n…`;
}

// ── Plain words (spec 11): who to ask and what to do, said the way people say it, with no commands to learn ───────────────

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Who an ask names to do it: a coding tool ("with Codex", "have Claude Code do it", "Cursor: fix…") or a crew mate ("ask Ivy",
 * "Ivy, look at…"). A crew mate wins over a tool of the same name; nothing named is Friday's own pick (routing.ts).
 */
export function askedOf(text: string, tools: { id: string; names: string[] }[], crew: { id: string; name: string }[]): { tool?: string; mate?: { id: string; name: string } } {
  const t = text.trim();
  const named = (name: string, verbs: string) => new RegExp(`(^|[\\s(])(${verbs})\\s+${esc(name)}\\b|^@?${esc(name)}[:,]\\s`, "i").test(t);
  const mate = crew.find((m) => m.name.trim().length > 1 && named(m.name.trim(), "ask|have|let|get|tell|with"));
  if (mate) return { mate: { id: mate.id, name: mate.name } };
  for (const tool of tools) for (const n of [...tool.names].sort((a, b) => b.length - a.length)) if (n.length > 2 && named(n, "with|using|use|via|on|have|let|ask|get")) return { tool: tool.id };
  return {};
}

/** What a short reply means when it isn't work: be quiet in this thread, stop the run, or what's running. */
export function plainIntent(text: string): "mute" | "stop" | "status" | null {
  const t = text.trim().toLowerCase().replace(/[.!?]+$/, "");
  if (/^(be quiet|quiet|shh+|hush|mute|stop (reading|listening)( to)?( this)?( thread)?|stay out of (this|it)( thread)?|not you)$/.test(t)) return "mute";
  if (/^(stop|cancel|halt|abort|stop it|stop working|stop that)$/.test(t)) return "stop";
  if (/^(what'?s running|what is running|what are you (doing|working on)|status|what'?s going on|anything running)$/.test(t)) return "status";
  return null;
}

/**
 * A race, said in the ask (Arun, 2026-12-09: "Close gaps too"; the IDE's Race): "race it", "race this", "race Codex and Claude Code",
 * "Codex vs Cursor, race them". The tools it names, in the order named; fewer than two named means Friday picks the rest from those
 * ready. Null when it isn't a race ("fix the race condition" isn't).
 */
export function raceAsk(text: string, tools: { id: string; names: string[] }[]): { tools: string[]; task: string } | null {
  const t = text.trim();
  const said = /(^|[\s,(])(race (it|this|them|those)|as a race)\b/i.test(t);
  const pair = /(^|[\s,(])race\s+(.{2,40}?)\s+(?:and|vs\.?|versus|against)\s+/i.exec(t);
  const named = (s: string) => tools.filter((x) => x.names.some((n) => new RegExp(`\\b${esc(n)}\\b`, "i").test(s)));
  if (!said && !(pair && named(pair[2]!).length)) return null;
  // The tools named in the part of the ask that says "race" (up to a colon, a full stop or a new line), in the order named.
  const clause = t.split(/[:.;\n]/).find((c) => /(^|[\s,(])race\b/i.test(c)) ?? "";
  const order = tools
    .map((x) => ({ id: x.id, at: Math.min(...x.names.map((n) => clause.search(new RegExp(`\\b${esc(n)}\\b`, "i"))).filter((i) => i >= 0), Infinity) }))
    .filter((x) => x.at < Infinity)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.id);
  // What each racer is asked: the ask without a leading "race …:" or a trailing ", race it".
  const task = t
    .replace(/^\s*race\b[^:\n]{0,80}:\s*/i, "")
    .replace(/^\s*race (it|this|them)\s*[,.-]\s*/i, "")
    .replace(/[,.;]?\s*race (it|this|them|those)\s*[.!]?\s*$/i, "")
    .trim();
  return { tools: [...new Set(order)].slice(0, 3), task: task || t };
}

/** "this channel is web", "use ~/code/web here", "work in web for this channel": the project a channel's asks go to. */
export function channelProject(text: string): string | null {
  const m = /^(?:this channel is|this channel'?s (?:project|repo) is|(?:use|work in)\s+(.+?)\s+(?:here|in this channel|for this channel))\s*(.*?)\s*\.?$/i.exec(text.trim());
  if (!m) return null;
  const v = (m[1] ?? m[2] ?? "").trim().replace(/^`|`$/g, "");
  return v || null;
}

/** "6 min", "40 s", "1 h 12 min": how long, as a person says it. */
export function took(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${Math.max(1, s)} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

// ── How it runs, said in the ask (Arun, 2026-11-24: "add more controls over the slack in the chat... like what coding tool to run
// and stuff.... like be very advanced but simple with it") ────────────────────────────────────────────────────────────────

/** The tool, model, way of working and folder an ask or a channel names; anything unnamed is Friday's own pick. */
export type RunPick = { tool?: EngineTool; model?: string; mode?: EngineMode; folder?: string };

/** A way of working, as people say it. */
export const MODE_NAMES: Record<EngineMode, string> = { full: "Full access", edits: "Ask before changes", plan: "Plan first" };

/** A model's short name for a line: "Opus 5.5", or the id when it isn't listed. */
export const modelName = (tool: EngineTool | undefined, id: string) => (tool ? ENGINE_MODEL_INFO[tool]?.find((m) => m.id === id)?.label : undefined) ?? ENGINE_MODEL_INFO.claude.concat(...ENGINE_TOOLS.map((t) => ENGINE_MODEL_INFO[t])).find((m) => m.id === id)?.label ?? id;

/** The names a model goes by in an ask: its label ("Opus 5.5"), its id ("claude-opus-4-8", "opus"), and a Latest one's family ("Opus"). */
function modelNames(tool: EngineTool): { id: string; names: string[] }[] {
  return (ENGINE_MODEL_INFO[tool] ?? [])
    // A gated model (Claude Mythos) is never offered from Slack: its access check is the computer's setting's (runner/mythos.ts).
    .filter((m) => m.id && m.id !== "auto" && !m.gate)
    .map((m) => {
      // A Latest model's family alone: "Opus" for Opus 5.5, "Sol" for GPT-6.2 Sol.
      const family = m.group === "Latest" ? (/^([A-Za-z]+) [\d.]+$/.exec(m.label)?.[1] ?? /^[A-Za-z]+-[\d.]+ ([A-Za-z]+)$/.exec(m.label)?.[1]) : undefined;
      return { id: m.id, names: [...new Set([m.label, m.id, ...(family ? [family] : [])].map((n) => n.toLowerCase()).filter((n) => n.length > 2))] };
    });
}

/**
 * What an ask says about how to run it, beside who does it (askedOf): a model ("on Opus", "with GPT-6 Sol", "model haiku",
 * "opus: fix…"), a way of working ("plan first", "just plan", "ask before changes", "full access") and a folder ("in ~/code/web").
 * A model named without a tool brings its tool (Opus is Claude Code's). Words that only look like it ("fix the plan mode toggle")
 * aren't taken: each has to be said as an instruction.
 */
export function runWords(text: string, tool?: EngineTool): RunPick {
  const t = text.trim();
  const low = t.toLowerCase();
  const out: RunPick = {};
  const said = (name: string) => new RegExp(`(^|[\\s(,])(on|with|using|use|via|model|run on)\\s+${esc(name)}(?![\\w.-])|(^|[\\s(,])${esc(name)}\\s+model\\b|^@?${esc(name)}[:,]\\s`, "i").test(t);
  const order = tool ? [tool] : (["claude", ...ENGINE_TOOLS.filter((x) => x !== "claude")] as EngineTool[]);
  // The longest name said wins: "GPT-6 Sol" over GPT-6 Luna's "gpt-6"; a tool earlier in the order wins a tie.
  let best: { tool: EngineTool; id: string; len: number } | null = null;
  for (const tl of order) for (const m of modelNames(tl)) for (const n of m.names) if ((!best || n.length > best.len) && said(n)) best = { tool: tl, id: m.id, len: n.length };
  if (best) {
    out.model = best.id;
    if (!tool) out.tool = best.tool;
  }
  if (/(^|[\s,(])(plan (it )?first|just (make a )?plan|plan only|only (make a )?plan|use plan mode|plan mode on|don'?t change anything,? just plan)\b/.test(low)) out.mode = "plan";
  else if (/(^|[\s,(])(ask (me )?(before|first)( (any )?(changes|changing|edits|editing|you change anything))?|ask before (changes|changing|edits))\b/.test(low)) out.mode = "edits";
  else if (/(^|[\s,(])(full access|no need to ask|don'?t ask( me)?( first)?)\b/.test(low)) out.mode = "full";
  const folder = /(?:^|[\s(])(?:in|inside|under)\s+(~(?:\/[^\s,;)]*)?|\/[^\s,;)]+|[A-Za-z]:\\[^\s,;)]+)/.exec(t)?.[1];
  if (folder) out.folder = folder.replace(/[.:]$/, "");
  return out;
}

/**
 * "this channel uses Codex", "use Opus in this channel", "plan first in this channel", "this channel: Codex, Sonnet, ask before
 * changes", "reset this channel": a channel's own way of running its asks, kept until it's changed. Null when it isn't that.
 */
export function channelRunAsk(text: string, tools: { id: string; names: string[] }[]): (RunPick & { reset?: true }) | null {
  const t = text.trim().replace(/[.!]+$/, "");
  if (t.length > 120 || !/\b(this channel|in here|here)\b/i.test(t)) return null;
  if (/^(reset|clear|forget)( the)? (this )?channel'?s? (settings|defaults|tool|model)|^(reset|clear) this channel$|^this channel uses friday'?s pick$/i.test(t)) return { reset: true };
  if (!/^(this channel( uses| runs| is on| works with)?[:\s]|(always |by default )?(use|run|plan|ask|work with|on)\b.*\b(here|in this channel|for this channel)$|(here|in this channel),? (use|always|run))/i.test(t)) return null;
  const tool = askedOf(t.replace(/^this channel( uses| runs| is on| works with)?[:\s]\s*/i, "use "), tools, []).tool as EngineTool | undefined;
  const words = runWords(t.replace(/^this channel( uses| runs| is on| works with)?[:\s]\s*/i, "use ").replace(/,\s*/g, ", use "), tool);
  const pick: RunPick = { ...(tool ? { tool } : {}), ...words };
  delete pick.folder;
  return pick.tool || pick.model || pick.mode ? pick : null;
}

/** "Claude Code · Opus 5.5 · Plan first": how a task runs, in a line. */
export function runLine(p: { agent: string; tool?: EngineTool; model?: string; mode?: EngineMode; folder?: string }): string {
  return [p.agent, p.model && p.model !== "auto" ? modelName(p.tool, p.model) : "", p.mode && p.mode !== "full" ? MODE_NAMES[p.mode] : "", p.folder ?? ""].filter(Boolean).join(" · ");
}

