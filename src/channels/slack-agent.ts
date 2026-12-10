import path from "node:path";
import { stat } from "node:fs/promises";
import type { SessionState } from "../session/projection.js";
import { titleOf } from "../outside-agents.js";
import { UNTRUSTED_NOTE, untrusted } from "../untrusted.js";
import { ENGINE_MODEL_INFO, ENGINE_NAMES, ENGINE_TOOLS, type EngineMode, type EngineTool } from "../types.js";
import { openInWindow } from "../local/window-opener.js";
import type { ChannelBridge, ChannelLink, Facts, SideAdapter, Update } from "./bridge.js";
import type { ChannelsConfig, SlackConfig } from "./config.js";
import { scoreMany } from "../race-score.js";
import { MODE_NAMES, SUGGESTED_PROMPTS, SlackApi, SlackError, SlackSocket, askedOf, raceAsk, channelProject, channelRunAsk, cutForSlack, modelName, plainIntent, plainSlack, relayCredentials, runLine, runWords, slackRelayUrl, toMrkdwn, took, withoutMention, type RunPick, type SocketEnvelope } from "./slack.js";

/**
 * Friday in Slack (specs 08 and 11, "like Devin, but better"): an @mention, a DM, `/friday` or "Send to Friday" on a message
 * becomes work on this computer, for the coding tool Friday picks, or the one or the crew mate the ask names. The thread gets
 * one live card, edited as it goes: every agent on the work (the one that carried on after another ran out of usage, the one it
 * pulled in to help), each one's step, the plan, Stop and Open in Friday. Approvals and questions come as buttons; a plain reply
 * steers it, and short plain words do the rest ("be quiet", "stop", "what's running?"). Proof lands in the thread as it's made
 * (the clip's GIF, the tests that ran), and the end is a result card: the answer, what it took, and Open PR, Merge, Test it and
 * Follow up. Someone else's ask waits for the person's Start; asks sent while Friday was closed are found when it's back.
 */

export interface SlackAgentDeps {
  config: ChannelsConfig;
  bridge: ChannelBridge;
  projects(): Promise<{ folder: string; repo?: string }[]>;
  /** The way into a thread for this computer's window (Open in Friday on a thread Slack started, which the page hasn't opened). */
  invite?(sid: string): string;
  /** The person's email (git's), to find them in Slack without a pick. */
  email?(): Promise<string | null>;
  env?: NodeJS.ProcessEnv;
}

export interface SlackStatus {
  connected: boolean;
  state: "off" | "connecting" | "on";
  team?: string;
  me: { id: string; name: string } | null;
  dms: boolean;
  error?: string;
  channels?: { id: string; folder: string; name?: string }[];
  /** Friday's own app (Add to Slack), not one of the person's. */
  viaFriday?: boolean;
  /** Whether Add to Slack can be offered here (Friday's relay isn't turned off). */
  addable: boolean;
  /** Add to Slack pressed, and Slack's Allow not back yet. */
  adding?: boolean;
}

type By = { id: string; name: string; me: boolean };
type Event = { type: string; subtype?: string; user?: string; bot_id?: string; text?: string; channel?: string; channel_type?: string; ts?: string; thread_ts?: string; reaction?: string; item?: { type: string; channel: string; ts: string }; item_user?: string };
type Action = { action_id: string; block_id?: string; value?: string; selected_option?: { value: string } };
type FormView = { id?: string; hash?: string; callback_id?: string; private_metadata?: string; state?: { values?: Record<string, Record<string, { value?: string; selected_option?: { value: string } | null; selected_options?: { value: string }[] }>> } };
/** A model as a form gives it: none for "Friday picks", and "auto" kept only where it means Smart routing. */
const formModel = (tool: EngineTool | undefined, v?: string) => (!v || !tool ? undefined : v === "auto" && tool !== "claude" && tool !== "codex" ? undefined : v);
type AgentLine = { name: string; line: string; state: "working" | "done" | "waiting" | "error" | "stopped" | "handed" };

const short = (folder: string) => folder.replace(/^\/(Users|home)\/[^/]+/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+/, "~");
const btn = (text: string, value: object, style?: "primary" | "danger", action = "fri") => ({ type: "button", text: { type: "plain_text", text: text.slice(0, 75) }, value: JSON.stringify(value).slice(0, 2000), action_id: `${action}:${text.slice(0, 40)}:${Math.random().toString(36).slice(2, 8)}`, ...(style ? { style } : {}) });
const linkBtn = (text: string, url: string) => ({ type: "button", text: { type: "plain_text", text: text.slice(0, 75) }, url, action_id: `url:${Math.random().toString(36).slice(2, 8)}` });
const section = (text: string) => ({ type: "section", text: { type: "mrkdwn", text: cutForSlack(text) } });
const context = (text: string) => ({ type: "context", elements: [{ type: "mrkdwn", text: text.slice(0, 2000) }] });
const PLAN_MARK: Record<string, string> = { completed: "✓", inProgress: "◐", canceled: "–", pending: "○" };
const STATE_MARK: Record<AgentLine["state"], string> = { working: "◐", done: "✓", waiting: "…", error: "✕", stopped: "–", handed: "↪" };
const END_WORD: Record<string, string> = { done: "Done", waiting: "Waiting on you", error: "Stopped with an error", stopped: "Stopped" };
const REACTION: Record<string, string> = { done: "white_check_mark", waiting: "hourglass_flowing_sand", error: "x", stopped: "black_square_for_stop" };
/** "owner/repo#12" from a GitHub pull request link. */
const prName = (url: string) => url.replace(/^https?:\/\/(www\.)?github\.com\//, "").replace(/\/pull\//, "#");
/** The tools as people name them: "Claude Code", "claude", "Codex"… */
const TOOL_NAMES = ENGINE_TOOLS.map((t) => ({ id: t, names: [...new Set([ENGINE_NAMES[t], t, ...(t === "claude" ? ["Claude"] : [])].map((n) => n.toLowerCase()))] }));
/** "help" in Slack: every control, said the way it's said. */
const HELP = [
  "*Ask in your own words. Add any of these and Friday runs it that way:*",
  "• _with Codex_, _have Cursor do it_, _ask Ivy_: who does it (a coding tool or a crew mate)",
  "• _on Opus_, _with GPT-6.2 Sol_, _haiku model_: the model",
  "• _plan first_, _ask before changes_, _full access_: how careful it is",
  "• _in ~/code/web_: the folder (or name the project)",
  "*For a channel:* _this channel is web_, _this channel uses Codex_, _plan first in this channel_. _reset this channel_ goes back to Friday's pick.",
  "*Every choice in one form:* `/friday` on its own. `/friday status` is what's running.",
  "*While it works:* reply in the thread to steer it, *Change* on its card to switch tool, model or mode, _stop_, _be quiet_.",
].join("\n");
const HELP_ASK = /^(help|\?|what can you do|how do (i|you) (use|work)( you| this)?|commands|options)\??$/i;
/** A way of working, for the forms. */
const MODE_OPTIONS = (["full", "edits", "plan"] as EngineMode[]).map((m) => ({ text: { type: "plain_text", text: MODE_NAMES[m] }, description: { type: "plain_text", text: m === "full" ? "Works straight through" : m === "edits" ? "Asks you before it changes files or runs commands" : "Writes a plan for you first, changes nothing" }, value: m }));
const opt = (text: string, value: string, description?: string) => ({ text: { type: "plain_text", text: text.slice(0, 75) }, value: value.slice(0, 150), ...(description ? { description: { type: "plain_text", text: description.slice(0, 75) } } : {}) });
/** A tool's models for a form's menu: its own list, Smart routing first; "Friday picks" when no tool is chosen. */
function modelOptions(tool: EngineTool | undefined) {
  if (!tool) return [opt("Friday picks", "")];
  const list = (ENGINE_MODEL_INFO[tool] ?? []).filter((m) => !m.gate);
  const rows = list.map((m) => opt(m.id === "auto" ? (tool === "claude" || tool === "codex" ? "Smart: picked for each message" : "Auto") : m.label, m.id || "auto"));
  return rows.length ? rows.slice(0, 100) : [opt("Its own default", "auto")];
}
/** Every value of a submitted form or a form being changed, by block (a block id's part before ":"). */
function formValues(view: { state?: { values?: Record<string, Record<string, { value?: string; selected_option?: { value: string } | null; selected_options?: { value: string }[] }>> } }) {
  const out: Record<string, { value?: string; selected?: string; selectedAll?: string[] }> = {};
  for (const [block, v] of Object.entries(view.state?.values ?? {}))
    for (const e of Object.values(v)) out[block.split(":")[0]!] = { ...(e.value != null ? { value: e.value } : {}), ...(e.selected_option ? { selected: e.selected_option.value } : {}), ...(e.selected_options ? { selectedAll: e.selected_options.map((o) => o.value) } : {}) };
  return out;
}
/** How far back asks missed while Friday was closed are looked for. */
const MISSED_BACK_MS = 24 * 3600_000;
/** How old a thread can be and still have a reply missed while Friday was closed found in it. */
const MISSED_THREADS_BACK_MS = 7 * 24 * 3600_000;

export class SlackAgent implements SideAdapter {
  readonly side = "slack" as const;
  private api: SlackApi;
  private socket: SlackSocket;
  private seen = new Set<string>();
  private error = "";
  private keepSeen: NodeJS.Timeout | null = null;
  /** Add to Slack pressed: the connection goes to Friday's relay until Slack's Allow comes back. */
  private adding = false;
  private wantUrl: ((url: string) => void) | null = null;

  constructor(private d: SlackAgentDeps) {
    this.api = new SlackApi(() => this.cfg()?.bot ?? "", d.env ?? process.env);
    this.socket = new SlackSocket(
      () => this.cfg()?.app ?? "",
      (e) => this.envelope(e),
      d.env ?? process.env,
      (s, err) => {
        this.error = err ?? "";
        if (s === "on") {
          void this.missed().catch((e) => console.error("[slack] missed", (e as Error).message));
          void this.nameMe();
        }
      },
      () => this.relayRoute(),
    );
    // The bot token refused on any call (revoked, the app removed from the workspace): said in Settings, not only in a log.
    this.api.onAuthError = (e) => (this.error = e.message);
  }

  private env(): NodeJS.ProcessEnv {
    return this.d.env ?? process.env;
  }

  /** Friday's relay, for its own Slack app (Add to Slack): this computer's id on it, and its secret. */
  private relayRoute(): { url: string; headers: Record<string, string> } | null {
    if (this.cfg()?.via !== "friday" && !this.adding) return null;
    const url = slackRelayUrl(this.env());
    const creds = this.d.config.read().slackRelay;
    return url && creds ? { url: `${url}?id=${creds.id}`, headers: { "x-friday-secret": creds.secret } } : null;
  }

  private cfg(): SlackConfig | undefined {
    return this.d.config.read().slack;
  }

  private save(patch: Partial<SlackConfig>): void {
    const cur = this.cfg();
    if (!cur) return;
    this.d.config.patch("slack", { ...cur, ...patch });
  }

  status(): SlackStatus {
    const c = this.cfg();
    return {
      connected: !!c,
      state: this.socket.state,
      ...(c?.team ? { team: c.team.name } : {}),
      me: c?.me ?? null,
      dms: !!c?.dms,
      ...(this.error || this.socket.lastError ? { error: this.error || this.socket.lastError } : {}),
      channels: Object.entries(c?.channels ?? {}).map(([id, folder]) => ({ id, folder, ...(c?.channelNames?.[id] ? { name: c.channelNames[id] } : {}) })),
      ...(c?.via === "friday" ? { viaFriday: true } : {}),
      addable: !!slackRelayUrl(this.env()),
      ...(this.adding ? { adding: true } : {}),
    };
  }

  /**
   * Add to Slack (spec 11): this computer joins Friday's relay (an id and secret it makes itself, no account), asks it for Slack's
   * Allow page, and hands that to the page to open. When the person presses Allow, the relay sends the bot token and who they are
   * down this connection (`installed`), and Friday is in their Slack: no app to make, no token to paste.
   */
  async addToSlack(): Promise<{ url: string }> {
    if (!slackRelayUrl(this.env())) throw new Error("Friday's relay is turned off here (FRIDAY_RELAY=off). Use a Slack app of your own instead.");
    if (!this.d.config.read().slackRelay) this.d.config.patch("slackRelay", relayCredentials());
    const wasRelay = this.cfg()?.via === "friday" || this.adding;
    this.adding = true;
    if (!wasRelay || this.socket.state === "off") {
      this.socket.close();
      void this.socket.open();
    }
    const until = Date.now() + 10_000;
    while (this.socket.state !== "on") {
      if (Date.now() > until) throw new Error(`Couldn't reach Friday's relay${this.socket.lastError ? `: ${this.socket.lastError}` : ""}. Check the internet connection and try again.`);
      await new Promise((r) => setTimeout(r, 150));
    }
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => ((this.wantUrl = null), reject(new Error("Friday's relay didn't answer. Try again."))), 10_000);
      this.wantUrl = (url) => (clearTimeout(t), (this.wantUrl = null), resolve({ url }));
      if (!this.socket.send({ type: "install" })) (clearTimeout(t), reject(new Error("Friday's relay connection dropped. Try again.")));
    });
  }

  /** Slack's Allow, back from the relay: the bot token and the workspace kept, the person known. */
  private installed(m: { bot?: string; team?: { id: string; name: string }; botUser?: string; appId?: string; me?: { id: string; name: string } }): void {
    if (!m.bot || !m.team) return;
    const kept = this.cfg();
    this.d.config.patch("slack", { bot: m.bot, app: "", via: "friday", team: m.team, botUser: m.botUser ?? "", ...(m.appId ? { appId: m.appId } : {}), lastSeen: Date.now(), ...(m.me ? { me: m.me } : kept?.me ? { me: kept.me } : {}), ...(kept?.channels ? { channels: kept.channels, channelNames: kept.channelNames ?? {} } : {}), ...(kept?.dms ? { dms: true } : {}) });
    this.adding = false;
    this.error = "";
    this.keepSeen ??= setInterval(() => this.noteSeen(), 60_000);
    this.keepSeen.unref?.();
    void this.nameMe();
  }

  /** The person's Slack name, when the install didn't bring it (the relay's lookup came back empty, and it said "You"). */
  private async nameMe(): Promise<void> {
    const me = this.cfg()?.me;
    if (!me || (me.name && me.name !== "You")) return;
    const u = await this.api.user(me.id).catch(() => null);
    if (u?.name && this.cfg()?.me?.id === me.id) this.save({ me: { id: me.id, name: u.name } });
  }

  // ── Setup (spec 11: about two minutes) ──────────────────────────────────────────────────────────────────────────────

  /**
   * The bot token alone, checked: which workspace, and the app's own App-Level Tokens page, so the person goes straight to the
   * one thing left to make there rather than hunting for it.
   */
  async checkBot(bot: string): Promise<{ team: string; tokenPage: string }> {
    const t = bot.trim();
    if (!/^xoxb-/.test(t)) throw new Error("The bot token starts with xoxb-. It's under OAuth & Permissions on the app's page, after Install to Workspace.");
    const who = await this.api.appOf(t);
    return { team: who.team.name, tokenPage: who.appId ? `https://api.slack.com/apps/${who.appId}/general#app-level-tokens` : "https://api.slack.com/apps" };
  }

  /** The two tokens, checked with Slack before they're kept; then the person found by their email, so their asks run at once. */
  async connect(o: { bot: string; app: string }): Promise<SlackStatus> {
    const bot = o.bot.trim();
    const app = o.app.trim();
    if (!/^xoxb-/.test(bot)) throw new Error("The bot token starts with xoxb-. It's under OAuth & Permissions on the app's page.");
    if (!/^xapp-/.test(app)) throw new Error("The app-level token starts with xapp-. Make one on the app's page under App-Level Tokens, with connections:write.");
    const who = await this.api.appOf(bot);
    await this.api.call("apps.connections.open", {}, app);
    this.socket.close();
    const kept = this.cfg();
    this.d.config.patch("slack", { bot, app, team: who.team, botUser: who.botUser, ...(who.appId ? { appId: who.appId } : {}), lastSeen: Date.now(), ...(kept?.me ? { me: kept.me } : {}), ...(kept?.channels ? { channels: kept.channels, channelNames: kept.channelNames ?? {} } : {}) });
    if (!this.cfg()?.me) {
      const email = await this.d.email?.().catch(() => null);
      const me = email ? await this.api.byEmail(email) : null;
      if (me) this.save({ me });
    }
    this.error = "";
    void this.socket.open();
    return this.status();
  }

  start(): void {
    if (!this.cfg()) return;
    void this.socket.open();
    // When Friday last heard from Slack, kept now and then: asks after it are the ones it missed while closed.
    this.keepSeen ??= setInterval(() => this.noteSeen(), 60_000);
    this.keepSeen.unref?.();
  }

  stop(): void {
    this.noteSeen();
    if (this.keepSeen) clearInterval(this.keepSeen);
    this.keepSeen = null;
    this.socket.close();
  }

  private noteSeen(): void {
    if (this.socket.state === "on" && this.cfg()) this.save({ lastSeen: Date.now() });
  }

  async disconnect(): Promise<void> {
    // Friday's own app: the relay forgets this computer's workspaces too.
    if (this.cfg()?.via === "friday") this.socket.send({ type: "forget" });
    this.adding = false;
    this.socket.close();
    this.d.config.patch("slack", null);
    this.error = "";
  }

  people() {
    return this.api.people();
  }

  setMe(me: { id: string; name: string } | null): void {
    this.save(me ? { me } : { me: undefined });
  }

  setDms(on: boolean): void {
    this.save({ dms: on });
  }

  setChannel(id: string, folder: string | null, name?: string): void {
    const channels = { ...(this.cfg()?.channels ?? {}) };
    const channelNames = { ...(this.cfg()?.channelNames ?? {}) };
    if (folder) channels[id] = folder;
    else delete channels[id];
    if (folder && name) channelNames[id] = name;
    if (!folder) delete channelNames[id];
    this.save({ channels, channelNames });
    // Its name, for Settings, when it wasn't known.
    if (folder && !name && !id.startsWith("D"))
      void this.api
        .call<{ channel: { name?: string } }>("conversations.info", { channel: id })
        .then((r) => r.channel.name && this.cfg()?.channels?.[id] && this.save({ channelNames: { ...(this.cfg()?.channelNames ?? {}), [id]: r.channel.name } }))
        .catch(() => {});
  }

  /** A hello in the person's DMs, for Settings' "Try it". */
  async hello(): Promise<void> {
    const me = this.cfg()?.me;
    if (!me) throw new Error("Pick yourself first, so Friday knows whose DMs are yours.");
    const dm = await this.api.dm(me.id);
    await this.api.post(dm, "Hi, it's Friday. Mention me in a channel, or DM me a task, and your coding tools take it on, on your computer.", {
      blocks: [section("*Hi, it's Friday.* Mention me in a channel, or DM me a task, and your coding tools take it on, on your computer."), context("Try: _fix the flaky checkout test_ · _ask Ivy to review the last PR_ · _with Codex, add a dark mode toggle_ · _what's running?_")],
    });
  }

  // ── What Slack sends ────────────────────────────────────────────────────────────────────────────────────────────────

  private once(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value!);
    return true;
  }

  private async envelope(e: SocketEnvelope): Promise<void> {
    const p = e.payload ?? {};
    // From Friday's relay (Add to Slack): the Allow page asked for, and the install once Allow is pressed.
    if (e.type === "install_url") return void this.wantUrl?.(String((e as unknown as { url?: string }).url ?? ""));
    if (e.type === "installed") return this.installed(e as never);
    if (e.type === "events_api") {
      const ev = (p.event ?? {}) as Event;
      if (ev.type === "reaction_added") return this.reaction(ev);
      // Friday's side pane opened (Slack's AI apps pane): the asks it offers to start with.
      if (ev.type === "assistant_thread_started") {
        const at = (p.event as { assistant_thread?: { channel_id?: string; thread_ts?: string } }).assistant_thread;
        if (at?.channel_id && at.thread_ts) await this.api.panePrompts(at.channel_id, at.thread_ts, SUGGESTED_PROMPTS);
        return;
      }
      if (!this.once(`${ev.channel}:${ev.ts}:${ev.type}`)) return;
      if (ev.type === "app_mention") return this.mention(ev);
      if (ev.type === "message") return this.message(ev);
      return;
    }
    if (e.type === "interactive") return this.interactive(p);
    if (e.type === "slash_commands") return this.command(p as { text?: string; user_id: string; channel_id: string; response_url?: string; trigger_id?: string });
  }

  private async who(user: string): Promise<By> {
    const me = this.cfg()?.me;
    const name = me?.id === user ? me.name : await this.api.user(user).then((u) => u.name).catch(() => "Someone");
    return { id: user, name, me: !!me && me.id === user };
  }

  /** @Friday in a channel or a thread: work on what was asked, or say it to the thread's work if there is some. */
  private async mention(ev: Event, missed = false): Promise<void> {
    if (!ev.user || !ev.channel || !ev.ts || ev.bot_id) return;
    const thread = ev.thread_ts ?? ev.ts;
    const text = plainSlack(withoutMention(ev.text ?? "", this.cfg()?.botUser));
    const by = await this.who(ev.user);
    const sid = await this.d.bridge.sidOf("slack", `${ev.channel}:${thread}`);
    if (sid) {
      // Mentioned again: heard again, if it was told to be quiet.
      const link = await this.d.bridge.link(sid);
      if (link?.meta?.muted) await this.d.bridge.save({ ...link, meta: { ...link.meta, muted: false } });
      if (await this.plain(sid, text, by, ev.channel, thread)) return;
      await this.d.bridge.say(sid, text, by);
      if (by.me) await this.api.react(ev.channel, ev.ts, "eyes").catch(() => {});
      return;
    }
    if (!text) return void (await this.api.post(ev.channel, "What should I work on? Mention me with the task.", { thread }));
    if (HELP_ASK.test(text)) return void (await this.api.post(ev.channel, "How to use Friday in Slack", { thread, blocks: [section(HELP)] }));
    if (await this.setsRun(text, ev.channel, thread, by)) return;
    if (await this.setsProject(text, ev.channel, thread, by)) return;
    if (missed) await this.api.post(ev.channel, `Sorry, Friday was closed when you asked. ${by.me ? "On it now." : "Picking it up now."}`, { thread }).catch(() => {});
    // Asked partway through a conversation: what was said before it goes with the ask, as others' words.
    let earlier = "";
    if (ev.thread_ts) {
      const msgs = await this.api.replies(ev.channel, ev.thread_ts, 30).catch(() => []);
      const lines = await Promise.all(msgs.filter((m) => m.ts !== ev.ts && !m.bot_id && m.text?.trim()).slice(-20).map(async (m) => `${m.user ? (await this.who(m.user)).name : "Someone"}: ${plainSlack(m.text).slice(0, 1200)}`));
      earlier = lines.join("\n");
    }
    await this.begin({ channel: ev.channel, thread, text, by, earlier, asked: ev.ts });
  }

  /** A message: a reply in a thread Friday works in, or a DM. Mentions come as app_mention too, so they're left to it. */
  private async message(ev: Event, missed = false): Promise<void> {
    if (!ev.user || !ev.channel || !ev.ts || ev.bot_id || (ev.subtype && ev.subtype !== "thread_broadcast")) return;
    const bot = this.cfg()?.botUser;
    if (bot && ev.text?.includes(`<@${bot}`)) return;
    const text = plainSlack(ev.text ?? "").trim();
    if (!text) return;
    const by = await this.who(ev.user);
    if (ev.thread_ts) {
      const sid = await this.d.bridge.sidOf("slack", `${ev.channel}:${ev.thread_ts}`);
      if (sid) {
        const link = await this.d.bridge.link(sid);
        // Told to be quiet: it stays out of the thread until it's mentioned again.
        if (link?.meta?.muted) return;
        if (await this.plain(sid, text, by, ev.channel, ev.thread_ts)) return;
        return void (await this.d.bridge.say(sid, text, by));
      }
      // A reply naming a folder, to "which project?".
      const ref = `${ev.channel}:${ev.thread_ts}`;
      if (this.cfg()?.choosing?.[ref] && by.me && /^[~/]|^[A-Za-z]:\\/.test(text)) return this.chose(ref, text.replace(/^~(?=[\\/])/, process.env.HOME ?? "~"));
      if (this.cfg()?.choosing?.[ref]) return;
      // In a DM, a thread is an ask too: Friday's side pane is a thread in its DMs, and each new one there is a new ask (Arun,
      // 2026-12-09: "Close gaps too"). In a channel, only a mention starts work.
      if (ev.channel_type !== "im") return;
      return this.dmAsk(ev, text, by, ev.thread_ts, missed);
    }
    if (ev.channel_type !== "im") return;
    return this.dmAsk(ev, text, by, undefined, missed);
  }

  /**
   * A DM: "is this you?" while Friday doesn't know who the person is; "what's running?"; otherwise work, in a thread on it. `pane`
   * is the side-pane thread it was said in (its replies, status and title go there); a plain DM gets a thread on the message.
   */
  private async dmAsk(ev: Event, text: string, by: By, pane: string | undefined, missed: boolean): Promise<void> {
    const channel = ev.channel!;
    const thread = pane ?? ev.ts!;
    const opts = pane ? { thread: pane } : {};
    if (!this.cfg()?.me && !missed) {
      await this.api.post(channel, `Is this ${by.name}, whose computer Friday runs on?`, { ...opts, blocks: [section(`Is this *${by.name}*, whose computer Friday runs on? Your asks then start straight away; anyone else's wait for you.`), { type: "actions", elements: [btn("Yes, that's me", { k: "me" }, "primary")] }] });
      return;
    }
    if (plainIntent(text) === "status") return this.running(channel, pane);
    if (HELP_ASK.test(text)) return void (await this.api.post(channel, "How to use Friday in Slack", { ...opts, blocks: [section(HELP)] }));
    if (await this.setsRun(text, channel, thread, by)) return;
    if (await this.setsProject(text, channel, thread, by)) return;
    if (missed) await this.api.post(channel, "Sorry, Friday was closed when you sent this. On it now.", { thread }).catch(() => {});
    if (pane) await this.api.paneStatus(channel, pane, "is getting started…");
    await this.begin({ channel, thread, text, by, earlier: "", asked: ev.ts!, ...(pane ? { pane: true } : {}) });
  }

  /** Short plain words in a thread Friday works in: be quiet, stop. True when that's what it was. */
  private async plain(sid: string, text: string, by: By, channel: string, thread: string): Promise<boolean> {
    const what = plainIntent(text);
    if (!what || what === "status") return false;
    if (!by.me) return false;
    const link = await this.d.bridge.link(sid);
    if (!link) return false;
    if (what === "mute") {
      await this.d.bridge.save({ ...link, meta: { ...link.meta, muted: true } });
      await this.api.post(channel, "I'll stay out of this thread until you mention me again. The work carries on.", { thread }).catch(() => {});
      return true;
    }
    const r = await this.d.bridge.stop(sid);
    if (!r.ok) await this.api.post(channel, r.error, { thread }).catch(() => {});
    return true;
  }

  /** "this channel uses Codex", "plan first in this channel", "reset this channel": how the channel's asks run from now on. */
  private async setsRun(text: string, channel: string, thread: string, by: By): Promise<boolean> {
    const pick = channelRunAsk(text, TOOL_NAMES);
    if (!pick) return false;
    if (!by.me) {
      await this.api.ephemeral(channel, by.id, `Only ${this.cfg()?.me?.name ?? "the person whose Friday this is"} can set how this channel's asks run.`, thread).catch(() => {});
      return true;
    }
    const runs = { ...(this.cfg()?.runs ?? {}) };
    if (pick.reset) {
      delete runs[channel];
      this.save({ runs });
      await this.api.post(channel, "Done: asks here go back to Friday's pick of tool and model, with full access.", { thread }).catch(() => {});
      return true;
    }
    const cur = runs[channel] ?? {};
    // A new tool drops a model that was the old one's.
    const next = { ...cur, ...(pick.tool ? { tool: pick.tool } : {}), ...(pick.model ? { model: pick.model } : pick.tool && pick.tool !== cur.tool ? { model: undefined } : {}), ...(pick.mode ? { mode: pick.mode } : {}) };
    runs[channel] = Object.fromEntries(Object.entries(next).filter(([, v]) => v)) as typeof next;
    this.save({ runs });
    const line = runLine({ agent: next.tool ? ENGINE_NAMES[next.tool as EngineTool] : "Friday's pick", tool: next.tool as EngineTool | undefined, model: next.model, mode: (next.mode as EngineMode | undefined) ?? "full" });
    await this.api.post(channel, `Got it: asks here run with ${line}.`, { thread, blocks: [section(`Got it: asks here run with *${line}*${next.mode ? "" : " · Full access"}.`), context("An ask's own words still win (_with Cursor_, _on Sonnet_). Say _reset this channel_ to go back to Friday's pick.")] }).catch(() => {});
    return true;
  }

  /** "this channel is web": the channel's asks go to that project from now on. True when that's what it was. */
  private async setsProject(text: string, channel: string, thread: string, by: By): Promise<boolean> {
    const named = channelProject(text);
    if (!named) return false;
    if (!by.me) return false;
    const folder = await this.projectNamed(named);
    if (!folder) {
      await this.api.post(channel, `I can't find a project called ${named} on this computer. Say its full path, like ~/code/${named}.`, { thread }).catch(() => {});
      return true;
    }
    this.setChannel(channel, folder);
    await this.api.post(channel, `Got it: asks here are worked in ${short(folder)}.`, { thread }).catch(() => {});
    return true;
  }

  private async projectNamed(named: string): Promise<string | null> {
    if (/^[~/]|^[A-Za-z]:\\/.test(named)) {
      const p = named.replace(/^~(?=[\\/]|$)/, process.env.HOME ?? "~");
      return path.isAbsolute(p) ? p : null;
    }
    const low = named.toLowerCase();
    const ps = await this.d.projects();
    return ps.find((p) => p.folder.split(/[\\/]/).filter(Boolean).at(-1)?.toLowerCase() === low || p.repo?.toLowerCase() === low || p.repo?.toLowerCase().endsWith(`/${low}`))?.folder ?? null;
  }

  /** What's running from Slack, newest first, each with Stop. */
  private async running(channel: string, thread?: string): Promise<void> {
    const links = await this.d.bridge.links("slack", 15);
    const live = links.filter((l) => l.meta?.working);
    if (!live.length) return void (await this.api.post(channel, "Nothing from Slack is running. Mention me with a task, or DM it to me.", thread ? { thread } : {}));
    await this.api.post(channel, `${live.length} running from Slack`, {
      ...(thread ? { thread } : {}),
      blocks: [
        section(`*${live.length === 1 ? "One thing" : `${live.length} things`} running from Slack*`),
        ...live.slice(0, 10).flatMap((l) => [{ type: "section", text: { type: "mrkdwn", text: cutForSlack(`*${String(l.meta?.title ?? l.label)}*\n${String(l.meta?.lead ? ((l.meta.agents as Record<string, AgentLine>)?.[String(l.meta.lead)]?.name ?? "") : "")}${l.url ? ` · <${l.url}|the thread>` : ""}`) }, accessory: btn("Stop", { k: "stop", sid: l.sid }, "danger") }]),
      ],
    });
  }

  /** `/friday` on its own: what's running. `/friday <ask>`: work on it, in a thread on a message saying who asked. */
  private async command(p: { text?: string; user_id: string; channel_id: string; response_url?: string; trigger_id?: string }): Promise<void> {
    const reply = (text: string) => (p.response_url ? fetch(p.response_url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ response_type: "ephemeral", text }) }).catch(() => {}) : this.api.ephemeral(p.channel_id, p.user_id, text).catch(() => {}));
    const text = (p.text ?? "").trim();
    const by = await this.who(p.user_id);
    // On its own: the form with every choice (who, model, how careful, project). "status" is what's running.
    if (!text && p.trigger_id) {
      const chan = this.cfg()?.runs?.[p.channel_id] ?? {};
      const view = await this.runForm({ kind: "new_task", meta: JSON.stringify({ c: p.channel_id }), channel: p.channel_id, pick: { tool: chan.tool as EngineTool | undefined, model: chan.model, mode: chan.mode } });
      const opened = await this.api.modal(p.trigger_id, view).then(() => true, (e: SlackError) => (console.error("[slack] form", e.message), false));
      if (opened) return;
    }
    if (HELP_ASK.test(text)) return void (await reply(HELP));
    if (!text || /^(status|running|list|what'?s running)$/i.test(text)) {
      const links = await this.d.bridge.links("slack", 10);
      return void (await reply(links.length ? `What Friday has from Slack, newest first:\n${links.map((l) => `• ${l.meta?.working ? "◐ " : ""}${String(l.meta?.title ?? l.label)}${l.url ? ` <${l.url}|open>` : ""}`).join("\n")}` : "Nothing from Slack yet. Mention @Friday with a task, or `/friday <task>`."));
    }
    const root = await this.api.post(p.channel_id, `${by.name} asked Friday: ${text}`).catch((e: Error) => (void reply(e.message), null));
    if (root) await this.begin({ channel: p.channel_id, thread: root.ts, text, by, earlier: "" });
  }

  /** A 👎 from the person on one of Friday's replies in a thread it works in: the agent hears it wasn't right. */
  private async reaction(ev: Event): Promise<void> {
    if (!ev.item || ev.item.type !== "message" || !ev.user || ev.item_user !== this.cfg()?.botUser) return;
    if (!/^(-1|thumbsdown)$/.test(ev.reaction ?? "")) return;
    if (!this.once(`react:${ev.item.channel}:${ev.item.ts}:${ev.reaction}:${ev.user}`)) return;
    const by = await this.who(ev.user);
    if (!by.me) return;
    const msg = await this.api.call<{ messages: { ts: string; thread_ts?: string }[] }>("conversations.replies", { channel: ev.item.channel, ts: ev.item.ts, limit: 1 }).catch(() => null);
    const thread = msg?.messages[0]?.thread_ts ?? ev.item.ts;
    const sid = await this.d.bridge.sidOf("slack", `${ev.item.channel}:${thread}`);
    if (sid) await this.d.bridge.say(sid, "👎 on your last reply in Slack: that wasn't right. If it isn't clear what was wrong, ask one short question in the thread.", by);
  }

  private async interactive(p: Record<string, unknown>): Promise<void> {
    const user = (p.user as { id: string } | undefined)?.id ?? "";
    const by = await this.who(user);
    const channel = (p.channel as { id: string } | undefined)?.id ?? (p.container as { channel_id?: string } | undefined)?.channel_id ?? "";
    // "Send to Friday" on a message.
    if (p.type === "message_action" && p.callback_id === "send_to_friday") {
      const m = (p.message ?? {}) as { text?: string; ts: string; thread_ts?: string; user?: string };
      const text = plainSlack(m.text ?? "").trim();
      if (!text || !channel) return;
      const author = m.user && m.user !== user ? (await this.who(m.user)).name : "";
      return this.begin({ channel, thread: m.thread_ts ?? m.ts, text: author ? untrusted(`Slack, written by ${author}`, text) : text, by, earlier: "", title: text, asked: m.ts });
    }
    // A form's "Who does it" changed: the models are that tool's, and a crew mate has none.
    if (p.type === "block_actions" && p.view) {
      const view = p.view as FormView;
      if (!((p.actions ?? []) as Action[]).some((a) => a.block_id === "who") || (view.callback_id !== "new_task" && view.callback_id !== "run_change")) return;
      const f = formValues(view);
      const who = f.who?.selected ?? "auto";
      const tool = who.startsWith("tool:") ? (who.slice(5) as EngineTool) : undefined;
      const meta = view.callback_id === "new_task" ? (JSON.parse(view.private_metadata || "{}") as { c?: string }) : {};
      const next = await this.runForm({ kind: view.callback_id, meta: view.private_metadata ?? "", ...(meta.c ? { channel: meta.c } : {}), task: f.task?.value, folder: f.project?.selected, keep: !!f.keep?.selectedAll?.length, pick: { tool, mode: (f.mode?.selected as EngineMode | undefined) ?? "full", ...(who.startsWith("mate:") ? { mate: who.slice(5) } : {}) } });
      if (view.id) await this.api.updateView(view.id, next, view.hash).catch((e: SlackError) => console.error("[slack] form", e.message));
      return;
    }
    if (p.type === "view_submission" && (p.view as FormView | undefined)?.callback_id === "new_task") return this.newTask(p.view as FormView, by);
    if (p.type === "view_submission" && (p.view as FormView | undefined)?.callback_id === "run_change") return this.changed(p.view as FormView, by);
    // The Follow up box, sent.
    if (p.type === "view_submission") {
      const view = (p.view ?? {}) as { callback_id?: string; private_metadata?: string; state?: { values?: Record<string, Record<string, { value?: string }>> } };
      if (view.callback_id !== "follow_up" || !by.me) return;
      const text = Object.values(view.state?.values ?? {}).flatMap((b) => Object.values(b)).map((v) => v.value ?? "").join("\n").trim();
      if (text && view.private_metadata) await this.d.bridge.say(view.private_metadata, text, by);
      return;
    }
    if (p.type !== "block_actions") return;
    const message = (p.message ?? {}) as { ts: string; thread_ts?: string };
    for (const a of (p.actions ?? []) as Action[]) {
      if (a.action_id.startsWith("url:")) continue;
      let v: Record<string, string>;
      try {
        v = JSON.parse(a.selected_option?.value ?? a.value ?? "{}") as Record<string, string>;
      } catch {
        continue;
      }
      const tell = (text: string) => this.api.ephemeral(channel, user, text, message.thread_ts).catch(() => {});
      // "Yes, that's me": the person tells Friday who they are, while it doesn't know.
      if (v.k === "me") {
        if (this.cfg()?.me) {
          await tell(`Friday already runs for ${this.cfg()!.me!.name}. Change it in Friday's Settings › Integrations.`);
          continue;
        }
        // Only the person this computer is: anyone in the workspace can DM Friday first, and whoever is "me" has their asks run on
        // this computer's coding plans (personal plans run their owner's work only). When the computer's git email is known, the
        // Slack account pressing has to have it too; Settings' picker stays the way for anyone else.
        const mine = (await this.d.email?.().catch(() => null))?.toLowerCase();
        const theirs = mine ? (await this.api.user(user).catch(() => null))?.email?.toLowerCase() : undefined;
        if (mine && theirs !== mine) {
          await tell("This Friday runs on someone else's computer, so it can't be yours from here. If it is yours, pick yourself in Friday's Settings › Connections › Slack.");
          continue;
        }
        this.setMe({ id: user, name: by.name });
        await this.api.update(channel, message.ts, `Thanks, ${by.name}. Your asks start straight away now.`, [section(`Thanks, *${by.name}*. Your asks start straight away now. DM me a task, or mention me in a channel.`)]).catch(() => {});
        continue;
      }
      // Only the person whose computer this is answers for it.
      if (!by.me) {
        await tell(`Only ${this.cfg()?.me?.name ?? "the person whose Friday this is"} can do that.`);
        continue;
      }
      const done = (text: string) => this.api.update(channel, message.ts, text, [section(text)]).catch(() => {});
      if (v.k === "ap") {
        const r = await this.d.bridge.approve(v.sid!, v.id!, v.a !== "0", { task: v.a === "task", lane: v.lane, side: "slack" });
        await done(r.ok ? (v.a === "0" ? `Denied by ${by.name}.` : v.a === "task" ? `Allowed for this task by ${by.name}.` : `Approved by ${by.name}.`) : r.error);
      } else if (v.k === "q") {
        const r = await this.d.bridge.answer(v.sid!, v.t!, { lane: v.lane, side: "slack" });
        await done(r.ok ? `${by.name} answered: ${v.t}` : r.error);
      } else if (v.k === "stop") {
        const r = await this.d.bridge.stop(v.sid!);
        if (!r.ok) await tell(r.error);
      } else if (v.k === "start") {
        const r = await this.d.bridge.promote(v.sid!);
        await done(r.ok ? `Started by ${by.name}.` : r.error);
      } else if (v.k === "decline") {
        const r = await this.d.bridge.decline(v.sid!);
        await done(r.ok ? `${by.name} passed on this.` : r.error);
        const l = r.ok ? await this.d.bridge.link(v.sid!) : null;
        if (l) await this.api.post(String(l.meta?.channel), `${by.name} passed on this one.`, { thread: String(l.meta?.thread) }).catch(() => {});
      } else if (v.k === "proj") {
        const folder = v.folder ?? this.cfg()?.choosing?.[v.ref!]?.choices?.[Number(v.i)];
        if (!folder) {
          await tell("That question is old. Ask again.");
          continue;
        }
        await done(`Working in ${short(folder)}.`);
        await this.chose(v.ref!, folder);
      } else if (v.k === "open") {
        await tell(openInWindow(v.sid!, this.d.invite?.(v.sid!)) ? "Opened in Friday on your computer." : "Friday's window isn't open on your computer. Open Friday, and the thread is in its sidebar.");
      } else if (v.k === "keep") {
        const r = await this.d.bridge.keep(v.sid!, v.lane!);
        if (!r.ok) {
          await tell(r.error);
          continue;
        }
        const l = await this.d.bridge.link(v.sid!);
        if (l) {
          l.meta = { ...l.meta, raced: true, working: false, ended: "done", lead: v.lane, run: undefined };
          await this.d.bridge.save(l);
          await this.setCard(l);
          const kept = (l.meta.racers as Record<string, { reply: string; facts: Facts }> | undefined)?.[v.lane!];
          await this.api.post(String(l.meta.channel), `Kept ${r.agent}.`, { thread: String(l.meta.thread), blocks: [section(`*Kept ${r.agent}* (${by.name}). The others' copies are gone.${kept?.reply ? `\n${cutForSlack(toMrkdwn(kept.reply), 2000)}` : ""}`), { type: "actions", elements: [btn("Open a PR", { k: "pr", sid: v.sid! }, "primary"), btn("Follow up", { k: "follow", sid: v.sid! }), btn("Open in Friday", { k: "open", sid: v.sid! })] }] }).catch(() => {});
        }
      } else if (v.k === "pr") {
        const r = await this.d.bridge.say(v.sid!, "Commit this work on a new branch and open a pull request for it, with a short description of what changed and how it was tested.", by);
        await tell(r.ok ? "Asked it to open a pull request. It comes to this thread." : r.error);
      } else if (v.k === "test") {
        const r = await this.d.bridge.testIt(v.sid!);
        await tell(r.ok ? "Testing it. The proof comes to this thread." : r.error);
      } else if (v.k === "merge") {
        const r = await this.d.bridge.merge(v.sid!);
        const l = await this.d.bridge.link(v.sid!);
        if (!r.ok) await tell(r.error);
        else if (l) {
          await this.api.post(String(l.meta?.channel), `Merged by ${by.name}.`, { thread: String(l.meta?.thread), blocks: [section(`*Merged* by ${by.name}: <${l.pr}|${prName(l.pr ?? "")}>${r.note ? `\n${r.note}` : ""}`)] }).catch(() => {});
          if (l.meta?.asked) await this.api.react(String(l.meta.channel), String(l.meta.asked), "rocket").catch(() => {});
        }
      } else if (v.k === "change") {
        const trigger = String(p.trigger_id ?? "");
        const now = await this.d.bridge.runOf(v.sid!);
        const l = await this.d.bridge.link(v.sid!);
        const run = (l?.meta?.run ?? {}) as RunPick;
        if (trigger) await this.api.modal(trigger, await this.runForm({ kind: "run_change", meta: v.sid!, pick: { tool: now?.tool ?? run.tool, model: now?.model ?? run.model, mode: now?.mode ?? run.mode ?? "full" } })).catch((e: SlackError) => tell(e.message));
      } else if (v.k === "follow") {
        const trigger = String(p.trigger_id ?? "");
        if (trigger)
          await this.api
            .modal(trigger, {
              type: "modal",
              callback_id: "follow_up",
              private_metadata: v.sid,
              title: { type: "plain_text", text: "Follow up" },
              submit: { type: "plain_text", text: "Send" },
              close: { type: "plain_text", text: "Cancel" },
              blocks: [{ type: "input", block_id: "ask", label: { type: "plain_text", text: "What next?" }, element: { type: "plain_text_input", action_id: "text", multiline: true, placeholder: { type: "plain_text", text: "Also handle the empty cart, and add a test for it" } } }],
            })
            .catch((e: SlackError) => tell(e.message));
      }
    }
  }

  // ── Forms: every choice in one place (/friday on its own, Change on a card) ───────────────────────────────────────────

  /** The New task form, or the Change form for a running thread: who does it, the model, how careful, and (new) the project. */
  private async runForm(o: { kind: "new_task" | "run_change"; meta: string; pick: RunPick & { mate?: string }; channel?: string; task?: string; folder?: string; keep?: boolean }): Promise<Record<string, unknown>> {
    const fresh = o.kind === "new_task";
    const ready = await this.d.bridge.tools();
    const tools = (ready.length ? [...ready] : ENGINE_TOOLS.filter((t) => t !== "acp")) as EngineTool[];
    if (o.pick.tool && !tools.includes(o.pick.tool)) tools.unshift(o.pick.tool);
    const crew = fresh ? (await this.d.bridge.crew()).slice(0, 50) : [];
    const toolOpts = [...(fresh ? [opt("Friday picks", "auto")] : []), ...tools.slice(0, 99).map((t) => opt(ENGINE_NAMES[t], `tool:${t}`))];
    const mateOpts = crew.map((m) => opt(`${m.name} (crew)`, `mate:${m.id}`));
    const whoNow = o.pick.mate ? `mate:${o.pick.mate}` : o.pick.tool ? `tool:${o.pick.tool}` : "auto";
    const whoInit = [...toolOpts, ...mateOpts].find((x) => x.value === whoNow);
    const models = o.pick.mate ? [] : modelOptions(o.pick.tool);
    const modelInit = models.find((m) => m.value === (o.pick.model || (o.pick.tool ? "auto" : "")));
    const projects = fresh ? (await this.d.projects()).filter((p) => p.folder.length <= 150).slice(0, 100) : [];
    const projectOpts = projects.map((p) => opt(`${p.folder.split(/[\\/]/).filter(Boolean).at(-1) ?? p.folder}  ${short(p.folder)}`, p.folder));
    const folder = o.folder ?? (o.channel ? this.cfg()?.channels?.[o.channel] : undefined);
    const projectInit = projectOpts.find((x) => x.value === folder);
    const plain = (text: string) => ({ type: "plain_text", text });
    const blocks = [
      ...(fresh ? [{ type: "input", block_id: "task", label: plain("What should it do?"), element: { type: "plain_text_input", action_id: "v", multiline: true, ...(o.task ? { initial_value: o.task } : {}), placeholder: plain("Fix the checkout total when a coupon is removed, and add a test") } }] : []),
      { type: "input", block_id: "who", dispatch_action: true, label: plain("Who does it"), element: { type: "static_select", action_id: "v", ...(mateOpts.length ? { option_groups: [{ label: plain("Coding tools"), options: toolOpts }, { label: plain("Crew"), options: mateOpts }] } : { options: toolOpts }), ...(whoInit ? { initial_option: whoInit } : {}) } },
      ...(models.length ? [{ type: "input", block_id: `model:${o.pick.tool ?? "auto"}`, optional: true, label: plain("Model"), element: { type: "static_select", action_id: "v", options: models, ...(modelInit ? { initial_option: modelInit } : {}) } }] : []),
      ...(o.pick.mate ? [context("A crew mate works with its own tool, model and way of working, as set on its page.")] : [{ type: "input", block_id: "mode", label: plain("How careful"), element: { type: "radio_buttons", action_id: "v", options: MODE_OPTIONS, initial_option: MODE_OPTIONS.find((m) => m.value === (o.pick.mode ?? "full")) } }]),
      ...(projectOpts.length ? [{ type: "input", block_id: "project", optional: true, label: plain("Project"), element: { type: "static_select", action_id: "v", placeholder: plain("Found from the ask"), options: projectOpts, ...(projectInit ? { initial_option: projectInit } : {}) } }] : []),
      ...(fresh && o.channel && !o.channel.startsWith("D") ? [{ type: "input", block_id: "keep", optional: true, label: plain("This channel"), element: { type: "checkboxes", action_id: "v", options: [opt("Keep these choices for this channel", "keep")], ...(o.keep ? { initial_options: [opt("Keep these choices for this channel", "keep")] } : {}) } }] : []),
      ...(fresh ? [] : [context("A new model or way of working restarts the agent on the same work. Another tool carries the task on from where it is, beside the first.")]),
    ];
    return { type: "modal", callback_id: o.kind, private_metadata: o.meta, title: plain(fresh ? "New task for Friday" : "Change how it runs"), submit: plain(fresh ? "Start" : "Change"), close: plain("Cancel"), blocks };
  }

  /** Who a form says: a tool, a crew mate, or Friday's pick. */
  private async whoOf(v: string | undefined): Promise<{ tool?: EngineTool; mate?: { id: string; name: string } }> {
    if (v?.startsWith("tool:")) return { tool: v.slice(5) as EngineTool };
    if (v?.startsWith("mate:")) {
      const m = (await this.d.bridge.crew()).find((x) => x.id === v.slice(5));
      return m ? { mate: m } : {};
    }
    return {};
  }

  /** The New task form, sent: a message in the channel saying who asked, and the work in a thread on it, run as chosen. */
  private async newTask(view: FormView, by: By): Promise<void> {
    const f = formValues(view);
    const task = f.task?.value?.trim();
    const channel = (JSON.parse(view.private_metadata || "{}") as { c?: string }).c;
    if (!task || !channel) return;
    const who = await this.whoOf(f.who?.selected);
    const pick: RunPick & { mate?: { id: string; name: string } } = who.mate ? { mate: who.mate } : { ...(who.tool ? { tool: who.tool } : {}), ...(formModel(who.tool, f.model?.selected) ? { model: formModel(who.tool, f.model?.selected)! } : {}), mode: (f.mode?.selected as EngineMode | undefined) ?? "full" };
    const folder = f.project?.selected;
    if (f.keep?.selectedAll?.includes("keep") && by.me) {
      this.save({ runs: { ...(this.cfg()?.runs ?? {}), [channel]: Object.fromEntries(Object.entries({ tool: pick.tool, model: pick.model, mode: pick.mode === "full" ? undefined : pick.mode }).filter(([, v]) => v)) } });
      if (folder) this.setChannel(channel, folder);
    }
    const root = await this.api.post(channel, `${by.name} asked Friday: ${task}`).catch((e: SlackError) => (void this.api.ephemeral(channel, by.id, `Couldn't post here: ${e.message}. Invite @Friday to the channel first.`).catch(() => {}), null));
    if (root) await this.begin({ channel, thread: root.ts, text: task, by, earlier: "", pick, ...(folder ? { folder } : {}) });
  }

  /** The Change form, sent: the thread's agent restarted on a new model or way of working, or the task moved to another tool. */
  private async changed(view: FormView, by: By): Promise<void> {
    const sid = view.private_metadata ?? "";
    const link = sid ? await this.d.bridge.link(sid) : null;
    if (!link || !by.me) return;
    const f = formValues(view);
    const who = await this.whoOf(f.who?.selected);
    const before = await this.d.bridge.runOf(sid);
    const tool = who.tool ?? before?.tool;
    const to = { ...(who.tool ? { tool: who.tool } : {}), ...(f.model?.selected ? { model: f.model.selected } : {}), mode: (f.mode?.selected as EngineMode | undefined) ?? before?.mode ?? "full" };
    const channel = String(link.meta?.channel ?? "");
    const thread = String(link.meta?.thread ?? "");
    const r = await this.d.bridge.change(sid, to);
    if (!r.ok) return void (await this.api.post(channel, `Couldn't change it: ${r.error}`, { thread }).catch(() => {}));
    const fresh = (await this.d.bridge.link(sid)) ?? link;
    fresh.meta = { ...fresh.meta, run: { ...(tool ? { tool } : {}), ...(to.model ? { model: to.model } : {}), mode: to.mode } };
    await this.d.bridge.save(fresh);
    const line = runLine({ agent: r.agent ?? (tool ? ENGINE_NAMES[tool] : "The agent"), tool, model: to.model, mode: to.mode });
    const moved = !!who.tool && who.tool !== before?.tool;
    await this.api.post(channel, `${by.name} changed it: ${line}`, { thread, blocks: [context(`${moved ? "↪" : "⚙"} ${by.name} changed it: *${line}*${to.mode === "full" ? " · Full access" : ""}${moved ? `. ${r.agent} carries the task on from where it is.` : ""}`)] }).catch(() => {});
    await this.setCard(fresh);
  }

  // ── Starting ────────────────────────────────────────────────────────────────────────────────────────────────────────

  private async begin(o: { channel: string; thread: string; text: string; by: By; earlier: string; title?: string; asked?: string; pick?: RunPick & { mate?: { id: string; name: string } }; folder?: string; pane?: boolean }): Promise<void> {
    const ref = `${o.channel}:${o.thread}`;
    const task = [o.by.me ? o.text : untrusted(`Slack, asked by ${o.by.name}`, o.text), o.earlier ? `${untrusted("Slack, the thread so far", o.earlier)}\n\n${UNTRUSTED_NOTE}` : "", "Asked in Slack. When you need a decision, ask it as a question; it goes to the thread as buttons. A question that needs no change to the code gets a plain answer, with no pull request."].filter(Boolean).join("\n\n");
    // How it runs: a form's choices as made; else the ask's own words (who, model, how careful, folder), then the channel's own
    // way, then Friday's pick. A channel's model goes only with its own tool.
    let run: RunPick & { mate?: { id: string; name: string } };
    let named = o.folder;
    // "race it" (the person's own ask): the same task to two or three tools, each in its own copy, one card with a row each.
    const race = !o.pick && o.by.me ? raceAsk(o.text, TOOL_NAMES) : null;
    if (o.pick) run = o.pick;
    else {
      const asked = askedOf(o.text, TOOL_NAMES, await this.d.bridge.crew());
      const words = runWords(o.text, asked.tool as EngineTool | undefined);
      const chan = this.cfg()?.runs?.[o.channel] ?? {};
      const tool = (asked.tool as EngineTool | undefined) ?? words.tool ?? (chan.tool as EngineTool | undefined);
      run = asked.mate ? { mate: asked.mate } : { ...(tool ? { tool } : {}), ...(words.model ? { model: words.model } : chan.model && (!chan.tool || chan.tool === tool) ? { model: chan.model } : {}), ...((words.mode ?? chan.mode) ? { mode: (words.mode ?? chan.mode)! } : {}) };
      if (words.folder) {
        const p = await this.projectNamed(words.folder);
        if (p && (await stat(p).then((x) => x.isDirectory(), () => false))) named = p;
      }
    }
    if (o.asked) await this.api.react(o.channel, o.asked, "eyes").catch(() => {});
    const folder = named ?? (await this.folderFor(o.channel, o.text));
    const racers = race ? await this.racers(race.tools as EngineTool[]) : undefined;
    const raceTask = race ? task.replace(o.text, race.task) : task;
    const wait = { text: race ? raceTask : task, title: o.title ?? (race ? race.task : o.text), by: o.by, channel: o.channel, thread: o.thread, ...(o.asked ? { asked: o.asked } : {}), ...(o.pane ? { pane: true } : {}), ...(racers ? { race: racers } : run.mate ? { mate: run.mate } : {}), ...(!racers && run.tool ? { tool: run.tool } : {}), ...(!racers && run.model ? { model: run.model } : {}), ...(!racers && run.mode ? { mode: run.mode } : {}) };
    if (typeof folder !== "string") {
      this.save({ choosing: { ...(this.cfg()?.choosing ?? {}), [ref]: { ...wait, choices: folder.choices.slice(0, 100) } } });
      if (!folder.choices.length) return void (await this.api.post(o.channel, "Which folder on this computer is this in? Reply here with its full path.", { thread: o.thread }));
      const pick =
        folder.choices.length <= 5
          ? { type: "actions", elements: folder.choices.map((f) => btn(short(f).split(/[\\/]/).at(-1) || f, { k: "proj", ref, folder: f })) }
          : { type: "actions", elements: [{ type: "static_select", action_id: `proj:${ref}`, placeholder: { type: "plain_text", text: "Choose a project" }, options: folder.choices.slice(0, 100).map((f, i) => ({ text: { type: "plain_text", text: (short(f).split(/[\\/]/).at(-1) || f).slice(0, 75) }, description: { type: "plain_text", text: short(f).slice(0, 75) }, value: JSON.stringify({ k: "proj", ref, i: String(i) }) })) }] };
      await this.api.post(o.channel, "Which project is this in?", { thread: o.thread, blocks: [section("Which project is this in?"), pick, context("Or reply with a folder's full path. Friday keeps the answer for this channel; say _this channel is web_ to change it.")] });
      return;
    }
    await this.launch(ref, wait, folder);
  }

  /** The racers for a race: the tools it named, then the ready ones Friday ranks first, two or three in all. */
  private async racers(named: EngineTool[]): Promise<{ tool: EngineTool }[]> {
    const ready = await this.d.bridge.tools();
    const list = [...named];
    for (const t of ready) if (list.length < 2 && !list.includes(t)) list.push(t);
    // One tool ready: it races itself, as the IDE's race allows ("a model against itself shows how steady it is").
    if (list.length === 1) list.push(list[0]!);
    return list.slice(0, 3).map((tool) => ({ tool }));
  }

  private async chose(ref: string, folder: string): Promise<void> {
    const w = this.cfg()?.choosing?.[ref];
    if (!w) return;
    const rest = { ...(this.cfg()?.choosing ?? {}) };
    delete rest[ref];
    this.save({ choosing: rest });
    this.setChannel(w.channel, folder);
    await this.launch(ref, w, folder);
  }

  private async launch(ref: string, w: NonNullable<SlackConfig["choosing"]>[string], folder: string): Promise<void> {
    const { channel, thread, by } = w;
    const permalink = await this.api.call<{ permalink: string }>("chat.getPermalink", { channel, message_ts: thread }).then((r) => r.permalink).catch(() => undefined);
    const title = titleOf(plainSlack(w.title)) || "From Slack";
    if (w.pane) await this.api.paneTitle(channel, thread, title);
    if (w.race) return this.launchRace(ref, w, folder, title, permalink);
    let started: Awaited<ReturnType<ChannelBridge["start"]>>;
    try {
      started = await this.d.bridge.start({ side: "slack", ref, title, task: w.text, folder, by, label: "Slack thread", ...(w.tool ? { tool: w.tool as EngineTool } : {}), ...(w.model ? { model: w.model } : {}), ...(w.mode ? { mode: w.mode } : {}), ...(w.mate ? { mate: w.mate } : {}), ...(permalink ? { url: permalink } : {}), meta: { channel, thread, ...(w.asked ? { asked: w.asked } : {}), ...(w.pane ? { pane: true } : {}) } });
    } catch (e) {
      if (w.pane) await this.api.paneStatus(channel, thread, "");
      if (w.asked) await this.api.react(channel, w.asked, "eyes", false).catch(() => {});
      return void (await this.api.post(channel, `Couldn't start: ${(e as Error).message}`, { thread }).catch(() => {}));
    }
    const link = await this.d.bridge.link(started.sid);
    if (!link) return;
    const me = this.cfg()?.me;
    link.meta = { ...link.meta, tool: started.agent, folder: short(folder), title, lead: link.lane, ...(w.mate ? {} : { run: { ...(started.tool ? { tool: started.tool } : {}), ...(w.model ? { model: w.model } : {}), mode: w.mode ?? "full" } }), agents: { [link.lane]: { name: started.agent, line: started.held ? `Waiting for ${me?.name ?? "the person whose Friday this is"} to start it` : "Starting", state: started.held ? "waiting" : "working" } } satisfies Record<string, AgentLine>, ...(started.held ? {} : { working: true }) };
    const status = await this.api.post(channel, this.cardText(link), { thread, blocks: this.card(link) }).catch(() => null);
    link.meta = { ...link.meta, status: status?.ts ?? "" };
    await this.d.bridge.save(link);
    // Someone else's ask: the person decides, from their DMs.
    if (started.held && me) {
      const dm = await this.api.dm(me.id).catch(() => null);
      if (dm) {
        const text = `${by.name} asked Friday in Slack: ${plainSlack(w.title).slice(0, 400)}`;
        await this.api.post(dm, text, { blocks: [section(`${text}${permalink ? `\n<${permalink}|See the thread>` : ""}`), { type: "actions", elements: [btn("Start", { k: "start", sid: started.sid }, "primary"), btn("Decline", { k: "decline", sid: started.sid })] }, context(`It runs on your computer, with ${runLine({ agent: started.agent, tool: started.tool, model: w.model, mode: w.mode })}, in ${short(folder)}.`)] }).catch(() => {});
      }
    }
  }

  /**
   * A race from Slack: one thread, a lane per racer in a copy of its own, and one card with a row each (the IDE's race card, in
   * Slack). Each racer's end fills its row with what it came to and a Keep button; when the last one ends, the thread is told which
   * the evidence leans toward. Keep (owner only) throws the others' copies away.
   */
  private async launchRace(ref: string, w: NonNullable<SlackConfig["choosing"]>[string], folder: string, title: string, permalink?: string): Promise<void> {
    const { channel, thread, by } = w;
    let r: Awaited<ReturnType<ChannelBridge["startRace"]>>;
    try {
      r = await this.d.bridge.startRace({ side: "slack", ref, title, task: w.text, folder, tools: w.race!.map((x) => ({ tool: x.tool as EngineTool })), by, label: "Slack thread", ...(permalink ? { url: permalink } : {}), meta: { channel, thread, ...(w.asked ? { asked: w.asked } : {}), ...(w.pane ? { pane: true } : {}) } });
    } catch (e) {
      if (w.pane) await this.api.paneStatus(channel, thread, "");
      if (w.asked) await this.api.react(channel, w.asked, "eyes", false).catch(() => {});
      return void (await this.api.post(channel, `Couldn't start the race: ${(e as Error).message}`, { thread }).catch(() => {}));
    }
    const link = await this.d.bridge.link(r.sid);
    if (!link) return;
    const agents = Object.fromEntries(r.lanes.map((l, i) => [l.lane, { name: `${"ABC"[i]} · ${l.agent}`, line: "Starting", state: "working" } satisfies AgentLine]));
    link.meta = { ...link.meta, tool: "Race", folder: short(folder), title, lead: link.lane, agents, working: true };
    const status = await this.api.post(channel, this.cardText(link), { thread, blocks: this.card(link) }).catch(() => null);
    link.meta = { ...link.meta, status: status?.ts ?? "" };
    await this.d.bridge.save(link);
  }

  /** Where a channel's work goes: its folder, else a project the ask names, else the only one; or the choices to ask. */
  private async folderFor(channel: string, text: string): Promise<string | { choices: string[] }> {
    const kept = this.cfg()?.channels?.[channel];
    if (kept) return kept;
    const projects = (await this.d.projects()).slice(0, 100);
    const low = text.toLowerCase();
    const named = projects.filter((p) => {
      const base = p.folder.split(/[\\/]/).filter(Boolean).at(-1)?.toLowerCase() ?? "";
      return (base.length > 2 && new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(low)) || (!!p.repo && low.includes(p.repo.toLowerCase()));
    });
    if (named.length === 1) return named[0]!.folder;
    if (projects.length === 1) return projects[0]!.folder;
    return { choices: projects.map((p) => p.folder) };
  }

  // ── Crew mates hearing Slack (spec 24 wave 3) ──────────────────────────────────────────────────────────────────────────

  /** Names by Slack user id, looked up once each. */
  private names = new Map<string, string>();

  /**
   * A channel's messages newer than `oldest` (Slack's ts), for a crew mate's "a Slack message lands in #channel" wake (Arun,
   * 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY AGENTS"): by its name or id, among the channels Friday's app
   * is in. Read-only. Throws in plain words when Slack isn't connected or Friday isn't in that channel.
   */
  async channelSince(channel: string, oldest: string): Promise<{ messages: { ts: string; text?: string; user?: string; bot_id?: string; subtype?: string }[]; name(id: string): string }> {
    const c = this.cfg();
    if (!c?.bot) throw new Error("Slack isn't connected. Connect it in Settings › Slack.");
    let id = /^[CGD][A-Z0-9]{6,}$/.test(channel) ? channel : Object.entries(c.channelNames ?? {}).find(([, n]) => n === channel)?.[0];
    if (!id) {
      const all = await this.api.conversations("public_channel,private_channel");
      id = all.find((x) => x.name === channel)?.id;
      if (id) this.save({ channelNames: { ...(c.channelNames ?? {}), [id]: channel } });
    }
    if (!id) throw new Error(`Friday's Slack app isn't in #${channel}. Invite it there (/invite @Friday).`);
    const messages = (await this.api.history(id, oldest, 50)).filter((m) => m.user !== c.botUser);
    for (const m of messages) if (m.user && !this.names.has(m.user)) this.names.set(m.user, (await this.api.user(m.user).catch(() => null))?.name ?? "");
    return { messages, name: (u) => this.names.get(u) || "someone" };
  }

  /** A direct message to the person at this computer, in Slack (the morning brief, when they turn it on). False when it can't. */
  async dmPerson(text: string): Promise<boolean> {
    const c = this.cfg();
    if (!c?.bot || !c.me?.id) return false;
    const ch = await this.api.dm(c.me.id);
    await this.api.post(ch, text);
    return true;
  }

  // ── Missed while closed (spec 11) ───────────────────────────────────────────────────────────────────────────────────

  /**
   * Asks sent while Friday was closed: Socket Mode doesn't keep them, so when it's back it reads the channels it's in and its DMs
   * since it last heard from Slack (a day at most) for mentions and DMs nobody answered, and takes each as just asked.
   */
  private async missed(): Promise<void> {
    const c = this.cfg();
    if (!c?.botUser) return;
    // Friday's own app: the relay kept what came while this computer was away, and gives it now.
    if (c.via === "friday") return void this.save({ lastSeen: Date.now() });
    const since = c.lastSeen ?? 0;
    this.save({ lastSeen: Date.now() });
    if (!since) return;
    const oldest = Math.max(since, Date.now() - MISSED_BACK_MS) / 1000;
    const mention = `<@${c.botUser}`;
    const mine = (m: { user?: string; bot_id?: string; subtype?: string }) => !m.user || !!m.bot_id || (!!m.subtype && m.subtype !== "thread_broadcast") || m.user === c.botUser;
    for (const conv of await this.api.conversations("public_channel,private_channel,im").catch(() => [])) {
      // Top-level messages since then, and threads started up to a week back that someone replied in since then.
      const msgs = await this.api.history(conv.id, String(Math.max(0, Date.now() - MISSED_THREADS_BACK_MS) / 1000), 200).catch(() => []);
      for (const m of msgs) {
        if (Number(m.ts) > oldest && !mine(m)) {
          const ref = `${conv.id}:${m.thread_ts ?? m.ts}`;
          if (!(await this.d.bridge.sidOf("slack", ref))) {
            // Answered already (Friday replied in its thread while it could): left alone.
            const replies = await this.api.replies(conv.id, m.ts, 20).catch(() => []);
            if (!replies.some((r) => r.bot_id || r.user === c.botUser)) {
              if (conv.is_im) {
                if (this.once(`${conv.id}:${m.ts}:message`)) await this.message({ type: "message", channel_type: "im", user: m.user, channel: conv.id, ts: m.ts, text: m.text }, true);
              } else if (m.text.includes(mention) && this.once(`${conv.id}:${m.ts}:app_mention`)) await this.mention({ type: "app_mention", user: m.user, channel: conv.id, ts: m.ts, text: m.text }, true);
            }
          }
        }
        // Replies in a thread since then (Arun, 2026-12-09: "Close gaps too"; spec 11 left them out): a mention in any thread, a
        // reply in a thread Friday works in (no mention needed there), or a new ask in a DM's thread (the side pane).
        if (!m.latest_reply || Number(m.latest_reply) <= oldest) continue;
        const linked = !!(await this.d.bridge.sidOf("slack", `${conv.id}:${m.ts}`));
        const thread = (await this.api.replies(conv.id, m.ts, 100).catch(() => [])).filter((r) => r.ts !== m.ts);
        for (const [i, r] of thread.entries()) {
          if (Number(r.ts) <= oldest || mine(r)) continue;
          const named = r.text.includes(mention);
          if (!named && !linked && !conv.is_im) continue;
          // Answered after it (Friday replied below it while it could): left alone. In a thread Friday works in, every reply counts.
          if (!linked && thread.slice(i + 1).some((x) => x.bot_id || x.user === c.botUser)) continue;
          const ev: Event = { type: named ? "app_mention" : "message", user: r.user, channel: conv.id, ts: r.ts, thread_ts: m.ts, text: r.text, ...(conv.is_im ? { channel_type: "im" } : {}) };
          if (!this.once(`${conv.id}:${r.ts}:${ev.type}`)) continue;
          if (named) await this.mention(ev, true);
          else await this.message(ev, true);
        }
      }
    }
  }

  // ── Friday's work, as Slack shows it ────────────────────────────────────────────────────────────────────────────────

  private agents(link: ChannelLink): Record<string, AgentLine> {
    return (link.meta?.agents as Record<string, AgentLine> | undefined) ?? {};
  }

  /** The card's words for notifications and screen readers: who, doing what. */
  private cardText(link: ChannelLink): string {
    const lead = this.agents(link)[String(link.meta?.lead ?? link.lane)];
    return `${lead?.name ?? "Friday"}: ${lead?.line ?? "working"}`;
  }

  /**
   * The live card: who's on it and where, each agent's line (the one it handed to, the one it pulled in), the plan, the hand-offs
   * said, when it was asked, and Stop and Open in Friday while it works.
   */
  private card(link: ChannelLink): unknown[] {
    if (link.race || link.meta?.raced) return this.raceCard(link);
    const agents = this.agents(link);
    const lead = agents[String(link.meta?.lead ?? link.lane)];
    const working = !!link.meta?.working;
    const ended = link.meta?.ended as string | undefined;
    const where = link.meta?.folder ? ` in \`${String(link.meta.folder)}\`` : "";
    const head = ended ? `*${lead?.name ?? "Friday"}* · ${END_WORD[ended] ?? "Done"}${where}` : working ? `*${lead?.name ?? "Friday"}* is working${where}` : `*${lead?.name ?? "Friday"}*${where}`;
    // Each agent's line while it works, or when more than one worked on it; one agent, finished, is said by the head alone.
    const list = Object.values(agents);
    const lines = working || list.length > 1 || list.some((a) => a.state === "waiting") ? list.map((a) => `${STATE_MARK[a.state]} *${a.name}* · ${a.line}`) : [];
    const plan = (link.meta?.plan as { content: string; status: string }[] | undefined) ?? [];
    const notes = (link.meta?.notes as string[] | undefined) ?? [];
    const at = link.at ? Math.floor(link.at / 1000) : 0;
    const run = link.meta?.run as RunPick | undefined;
    const how = run ? [run.model && run.model !== "auto" ? modelName(run.tool, run.model) : "", MODE_NAMES[run.mode ?? "full"]].filter(Boolean).join(" · ") : "";
    const asked = [how, link.by.me ? "" : `Asked by ${link.by.name}`, at ? `Started <!date^${at}^{time}|just now>` : ""].filter(Boolean).join(" · ");
    return [
      section(head),
      ...(lines.length ? [section(lines.join("\n"))] : []),
      ...(plan.length ? [section(plan.map((p) => `${PLAN_MARK[p.status] ?? "○"} ${p.content}`).join("\n"))] : []),
      ...notes.slice(-3).map((n) => context(n)),
      ...(asked ? [context(asked)] : []),
      { type: "actions", elements: [...(working ? [btn("Stop", { k: "stop", sid: link.sid }, "danger")] : []), ...(run && !ended ? [btn("Change", { k: "change", sid: link.sid })] : []), btn("Open in Friday", { k: "open", sid: link.sid })] },
    ];
  }

  /**
   * A race's card: a row per racer (its step while it works; what it came to, and Keep, once it's done), the lean once all are,
   * and Stop while any runs. After Keep, the kept one's row alone, said as kept.
   */
  private raceCard(link: ChannelLink): unknown[] {
    const agents = this.agents(link);
    const racers = (link.meta?.racers as Record<string, { facts: Facts; outcome: string }> | undefined) ?? {};
    const kept = link.meta?.kept as string | undefined;
    const where = link.meta?.folder ? ` in \`${String(link.meta.folder)}\`` : "";
    const lanes = kept ? [kept] : (link.race ?? Object.keys(agents));
    const going = lanes.filter((l) => agents[l]?.state === "working");
    const head = kept ? `*Race* · kept ${agents[kept]?.name ?? "one"}${where}` : going.length ? `*Race* · ${lanes.length} agents on the same task${where}` : `*Race* · all finished${where}. Keep one.`;
    const rows = lanes.map((l) => {
      const a = agents[l];
      const f = racers[l]?.facts;
      const line = f ? this.racerLine(f, racers[l]!.outcome) : (a?.line ?? "Starting");
      const text = `${STATE_MARK[a?.state ?? "working"]} *${a?.name ?? "Racer"}* · ${line}`;
      const canKeep = !kept && !!link.race && a?.state !== "working";
      return { type: "section", text: { type: "mrkdwn", text: cutForSlack(text, 2000) }, ...(canKeep ? { accessory: btn(lanes.length > 1 && link.meta?.lean === l ? "Keep (leans this way)" : "Keep", { k: "keep", sid: link.sid, lane: l }, link.meta?.lean === l ? "primary" : undefined) } : {}) };
    });
    const why = !kept && !going.length && link.meta?.leanWhy ? [context(String(link.meta.leanWhy))] : [];
    const at = link.at ? Math.floor(link.at / 1000) : 0;
    return [
      section(head),
      ...rows,
      ...why,
      ...((link.meta?.notes as string[] | undefined) ?? []).slice(-2).map((n) => context(n)),
      ...(at ? [context(`Each in a copy of its own · Started <!date^${at}^{time}|just now>`)] : []),
      { type: "actions", elements: [...(going.length ? [btn("Stop", { k: "stop", sid: link.sid }, "danger")] : []), btn("Open in Friday", { k: "open", sid: link.sid })] },
    ];
  }

  /** "Done · 3 files +40 −12 · tests 12 passed · 4 min": a racer's row once it ends. */
  private racerLine(f: Facts, outcome: string): string {
    return [END_WORD[outcome] ?? "Done", f.files ? `${f.files} file${f.files === 1 ? "" : "s"} +${f.added} −${f.removed}` : "no changes", f.tests ? (f.tests.failed ? `tests ${f.tests.failed} failing` : `tests ${f.tests.passed} passed`) : "tests not run", f.ms ? took(f.ms) : ""].filter(Boolean).join(" · ");
  }

  private async setCard(link: ChannelLink): Promise<void> {
    const ts = String(link.meta?.status ?? "");
    const channel = String(link.meta?.channel ?? "");
    if (!ts || !channel) return;
    await this.api.update(channel, ts, this.cardText(link), this.card(link)).catch((e: SlackError) => console.error("[slack] card", e.message));
  }

  async update(link: ChannelLink, u: Update, s: SessionState): Promise<void> {
    const channel = String(link.meta?.channel ?? "");
    const thread = String(link.meta?.thread ?? "");
    if (!channel) return;
    // Read again: two updates of one event may come one after the other, and each keeps what the one before it set.
    link = (await this.d.bridge.link(link.sid)) ?? link;
    const agents = { ...this.agents(link) };
    const keep = async (meta: Record<string, unknown>) => {
      link.meta = { ...link.meta, ...meta };
      await this.d.bridge.save(link);
    };
    try {
      if (u.kind === "working") {
        const lane = u.lane ?? link.lane;
        agents[lane] = { name: agents[lane]?.name ?? u.agent ?? String(link.meta?.tool ?? "The agent"), line: "Working", state: "working" };
        await keep({ agents, working: true, ended: undefined });
        await this.setCard(link);
        if (link.meta?.pane) await this.api.paneStatus(channel, thread, `is working with ${agents[lane]!.name}…`);
      }
      if (u.kind === "step") {
        const lane = u.lane ?? link.lane;
        agents[lane] = { name: agents[lane]?.name ?? u.agent ?? "The agent", line: u.text, state: "working" };
        await keep({ agents });
        await this.setCard(link);
        if (link.meta?.pane) await this.api.paneStatus(channel, thread, `is working: ${u.text}`);
      }
      if (u.kind === "note") {
        await keep({ notes: [...((link.meta?.notes as string[]) ?? []), u.text] });
        await this.setCard(link);
      }
      if (u.kind === "racerEnded") await this.racerEnded(link, agents, channel, thread, u);
      if (u.kind === "plan") {
        await keep({ plan: u.entries });
        await this.setCard(link);
      }
      if (u.kind === "handoff") {
        const was = String(link.meta?.lead ?? "");
        if (agents[was]) agents[was] = { ...agents[was]!, line: `Handed to ${u.to}`, state: "handed" };
        agents[u.lane] = { name: u.to, line: "Carrying on", state: "working" };
        await keep({ agents, lead: u.lane, notes: [...((link.meta?.notes as string[]) ?? []), `${u.from} handed it to ${u.to}: ${u.why}.`] });
        await this.setCard(link);
      }
      if (u.kind === "helper") {
        agents[u.lane] = { name: u.agent, line: u.why || "Helping", state: "working" };
        const lead = agents[String(link.meta?.lead ?? link.lane)]?.name ?? "The agent";
        await keep({ agents, notes: [...((link.meta?.notes as string[]) ?? []), `${lead} brought in ${u.agent}${u.why ? `: ${u.why}` : ""}.`] });
        await this.setCard(link);
      }
      if (u.kind === "laneEnded") {
        if (agents[u.lane] && agents[u.lane]!.state !== "handed") agents[u.lane] = { ...agents[u.lane]!, line: END_WORD[u.outcome] ?? "Done", state: u.outcome };
        await keep({ agents });
        await this.setCard(link);
      }
      if (u.kind === "pr") await this.api.post(channel, `Pull request: ${u.url}`, { thread, blocks: [section(`*Pull request* · <${u.url}|${prName(u.url)}>`), { type: "actions", elements: [linkBtn("Open PR", u.url)] }] });
      if (u.kind === "approval") await this.askApproval(channel, thread, link.sid, u);
      if (u.kind === "question") await this.askQuestion(channel, thread, link.sid, u);
      if (u.kind === "clip") await this.postClip(link, channel, thread, u);
      if (u.kind === "tests") await this.postTests(link, channel, thread, u);
      if (u.kind === "ended") await this.ended(link, agents, channel, thread, u, s);
    } catch (e) {
      console.error("[slack] update", (e as Error).message);
    }
  }

  /** One racer done: its row says what it came to; the last one's end says which way the evidence leans, with Keep on each row. */
  private async racerEnded(link: ChannelLink, agents: Record<string, AgentLine>, channel: string, thread: string, u: Extract<Update, { kind: "racerEnded" }>): Promise<void> {
    if (agents[u.lane]) agents[u.lane] = { ...agents[u.lane]!, line: END_WORD[u.outcome] ?? "Done", state: u.outcome };
    const racers = { ...((link.meta?.racers as Record<string, { facts: Facts; outcome: string; reply: string }>) ?? {}), [u.lane]: { facts: u.facts, outcome: u.outcome, reply: u.reply } };
    link.meta = { ...link.meta, agents, racers };
    if (u.all) {
      const lanes = link.race ?? [];
      const verdict = scoreMany(lanes.map((l) => {
        const f = racers[l]?.facts;
        return { id: l, name: agents[l]?.name ?? l, tests: f?.tests ? (f.tests.failed ? "fail" : "pass") : "none", red: racers[l]?.outcome === "error" ? 1 : 0, files: f?.files ?? 0, added: f?.added ?? 0, removed: f?.removed ?? 0, seconds: Math.round((f?.ms ?? 0) / 1000), tokens: null, commands: 0, finished: true } as const;
      }));
      link.meta = { ...link.meta, working: false, lean: verdict.lean ?? undefined, leanWhy: verdict.why };
    }
    await this.d.bridge.save(link);
    await this.setCard(link);
    if (!u.all) return;
    if (link.meta?.asked) {
      await this.api.react(channel, String(link.meta.asked), "eyes", false).catch(() => {});
      await this.api.react(channel, String(link.meta.asked), "checkered_flag").catch(() => {});
    }
    const lean = link.meta?.lean ? agents[String(link.meta.lean)]?.name : null;
    await this.api.post(channel, `The race is done.${lean ? ` It leans toward ${lean}.` : ""} Keep one on the card.`, { thread, blocks: [section(`*The race is done.* ${lean ? `It leans toward *${lean}*: ` : ""}${String(link.meta?.leanWhy ?? "")}`), context("Keep one on the card above. The others' copies are thrown away.")] }).catch(() => {});
  }

  /** A proof clip: its GIF in the thread (and the page before it, beside it), with what changed in the agent's words. */
  private async postClip(link: ChannelLink, channel: string, thread: string, u: Extract<Update, { kind: "clip" }>): Promise<void> {
    await this.d.bridge.save({ ...link, meta: { ...link.meta, proof: true } });
    const comment = `*Proof* · ${u.page}${u.summary ? `\n${u.summary.slice(0, 600)}` : ""}`;
    if (!u.gif) return void (await this.api.post(channel, `Proof clip of ${u.page}`, { thread, blocks: [section(`${comment}\n_The clip is in Friday._`), { type: "actions", elements: [btn("Open in Friday", { k: "open", sid: link.sid })] }] }));
    try {
      const [after, before] = await Promise.all([this.d.bridge.file(link.sid, u.gif), u.gifBefore ? this.d.bridge.file(link.sid, u.gifBefore) : null]);
      if (!after) throw new Error("gone");
      if (before) await this.api.upload({ channel, thread, bytes: before, filename: "before.gif", title: `Before · ${u.page}` });
      await this.api.upload({ channel, thread, bytes: after, filename: "after.gif", title: `${before ? "After" : "Proof"} · ${u.page}`, comment });
    } catch (e) {
      // No files:write (an app made before spec 11), or the file's gone: said, with the way to it.
      const why = e instanceof SlackError && e.code === "missing_scope" ? "Slack didn't let Friday post the clip: the app needs files:write. Create it again from Friday's Settings to add it." : "The clip couldn't be posted here.";
      await this.api.post(channel, why, { thread, blocks: [section(`${comment}\n_${why}_`), { type: "actions", elements: [btn("Open in Friday", { k: "open", sid: link.sid })] }] });
    }
  }

  /** The tests that ran on the change: each command, passed or failed, its counts, and the failing ones by name. */
  private async postTests(link: ChannelLink, channel: string, thread: string, u: Extract<Update, { kind: "tests" }>): Promise<void> {
    await this.d.bridge.save({ ...link, meta: { ...link.meta, proof: true } });
    const ok = u.runs.every((r) => r.ok);
    const lines = u.runs.slice(0, 6).map((r) => {
      const counts = [r.passed !== undefined ? `${r.passed} passed` : "", r.failed ? `${r.failed} failed` : ""].filter(Boolean).join(", ");
      return `${r.ok ? "✓" : "✕"} \`${r.command.slice(0, 120)}\`${counts ? ` · ${counts}` : ""}${r.failing?.length ? `\n      ${r.failing.slice(0, 4).join(", ")}` : ""}`;
    });
    await this.api.post(channel, `Tests ${ok ? "passed" : "failed"}`, { thread, blocks: [section(`*Tests ${ok ? "passed" : "failed"}*\n${lines.join("\n")}`)] });
  }

  /**
   * The end: the card says how it ended, the ask gets its reaction, and the result card says what it did. A plain answer (nothing
   * changed, no PR) is the answer alone; work that changed things gets what it took and Open PR, Merge, Test it and Follow up.
   */
  private async ended(link: ChannelLink, agents: Record<string, AgentLine>, channel: string, thread: string, u: Extract<Update, { kind: "ended" }>, s: SessionState): Promise<void> {
    const lead = String(link.meta?.lead ?? link.lane);
    if (agents[lead]) agents[lead] = { ...agents[lead]!, line: u.outcome === "error" && u.error ? `Stopped with an error: ${u.error.slice(0, 200)}` : (END_WORD[u.outcome] ?? "Done"), state: u.outcome };
    link.meta = { ...link.meta, agents, working: false, ended: u.outcome };
    await this.d.bridge.save(link);
    await this.setCard(link);
    const asked = String(link.meta?.asked ?? "");
    if (asked) {
      await this.api.react(channel, asked, "eyes", false).catch(() => {});
      await this.api.react(channel, asked, REACTION[u.outcome] ?? "white_check_mark").catch(() => {});
    }
    if (u.outcome === "stopped" && !u.reply.trim()) return;
    const f: Facts | undefined = u.facts;
    const pr = link.pr ?? s.pr?.url ?? null;
    const changed = !!f?.files || !!pr;
    const reply = u.reply.trim() ? toMrkdwn(u.reply) : u.outcome === "error" ? "It stopped before it could finish." : "Done.";
    // Named as the card names them (a crew mate by its name, a tool by its own).
    const names = [...new Set(Object.values(agents).map((a) => a.name))];
    const facts = f ? this.factsLine({ ...f, agents: names.length ? names : f.agents }, pr, changed ? await this.d.bridge.prState(link.sid) : null) : "";
    if (!changed) return void (await this.api.post(channel, u.reply.slice(0, 300) || "Done.", { thread, blocks: [section(cutForSlack(reply, 2900)), ...(facts ? [context(facts)] : [])] }));
    const actions = [...(pr ? [linkBtn("Open PR", pr), btn("Merge", { k: "merge", sid: link.sid }, "primary")] : []), ...(!link.meta?.proof && f?.files ? [btn("Test it", { k: "test", sid: link.sid })] : []), btn("Follow up", { k: "follow", sid: link.sid }), btn("Open in Friday", { k: "open", sid: link.sid })];
    await this.api.post(channel, u.reply.slice(0, 300) || "Done.", { thread, blocks: [section(cutForSlack(reply, 2900)), ...(facts ? [context(facts)] : []), { type: "actions", elements: actions }] });
  }

  /** "Claude Code → Codex · 6 min · 4 files +120 −30 · tests 38 passed · PR checks passing": what it took, in a line. */
  private factsLine(f: Facts, pr: string | null, st: { checks: string; state: string } | null): string {
    const tests = f.tests ? (f.tests.failed ? `tests ${f.tests.failed} failing` : `tests ${f.tests.passed} passed`) : "";
    const prBit = pr ? `<${pr}|${prName(pr)}>${st ? (st.state === "merged" ? " merged" : st.checks === "none" ? "" : ` checks ${st.checks}`) : ""}` : "";
    return [f.agents.join(" → "), f.ms ? took(f.ms) : "", f.files ? `${f.files} file${f.files === 1 ? "" : "s"} +${f.added} −${f.removed}` : "", tests, prBit, "on your plan"].filter(Boolean).join(" · ");
  }

  private async askApproval(channel: string, thread: string, sid: string, u: Extract<Update, { kind: "approval" }>): Promise<void> {
    const what = u.items.map((i) => `\`${i.slice(0, 300)}\``).join("\n");
    const text = `${u.agent} asks to run:\n${what}${u.why ? `\n_${u.why}_` : ""}`;
    await this.api.post(channel, `${u.agent} asks to run ${u.items[0] ?? "a command"}`, {
      ...(thread ? { thread } : {}),
      blocks: [section(text), { type: "actions", elements: [btn("Approve", { k: "ap", sid, id: u.id, a: "1", lane: u.lane }, "primary"), btn("Allow for this task", { k: "ap", sid, id: u.id, a: "task", lane: u.lane }), btn("Deny", { k: "ap", sid, id: u.id, a: "0", lane: u.lane }, "danger")] }],
    });
  }

  private async askQuestion(channel: string, thread: string, sid: string, u: Extract<Update, { kind: "question" }>): Promise<void> {
    await this.api.post(channel, `${u.agent} asks: ${u.question}`, {
      ...(thread ? { thread } : {}),
      blocks: [section(`*${u.agent} asks:* ${toMrkdwn(u.question)}`), ...(u.options.length ? [{ type: "actions", elements: u.options.slice(0, 5).map((o) => btn(o, { k: "q", sid, t: o.slice(0, 1500), lane: u.lane })) }] : []), context(thread ? "Or reply in this thread." : "Or answer in Friday.")],
    });
  }

  /** "Needs you" DMs, when on: an approval or a question from any of the person's threads. */
  async elsewhere(sid: string, u: Extract<Update, { kind: "approval" | "question" }>, s: SessionState): Promise<void> {
    const c = this.cfg();
    if (!c?.dms || !c.me || this.socket.state !== "on") return;
    const dm = await this.api.dm(c.me.id).catch(() => null);
    if (!dm) return;
    await this.api.post(dm, `In “${s.title}”`, { blocks: [context(`In “${s.title}”`)] }).catch(() => {});
    if (u.kind === "approval") await this.askApproval(dm, "", sid, u).catch(() => {});
    else await this.askQuestion(dm, "", sid, u).catch(() => {});
  }
}
