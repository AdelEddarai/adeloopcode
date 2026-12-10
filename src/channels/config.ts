import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * What Slack and Linear need kept on this computer: their tokens, and what the person picked (which Linear team works in which
 * folder). One file beside Friday's data, this person's alone (0600), as the coding tools' MCP connections are
 * (runner/connections.ts). Nothing of it goes to the page but whether each is connected and what to show.
 */

export interface LinearConfig {
  clientId: string;
  clientSecret?: string;
  access?: string;
  refresh?: string;
  expires?: number;
  /** The app's own user in the Linear workspace, and the workspace. */
  app?: { id: string; name: string; org: string; urlKey: string; /** The workspace's id, which Linear's webhooks name it by. */ orgId?: string };
  /** The person at this computer, in Linear: only their asks run straight away. */
  me?: { id: string; name: string };
  /** A Linear team's folder on this computer, by team id: picked once, kept. */
  teams?: Record<string, string>;
  /** Those teams' names, for Settings. */
  teamNames?: Record<string, string>;
  /** When it was connected: sessions older than this are left alone. */
  since?: number;
  /** Sessions waiting for "which project": the ask and the folders offered, kept so a restart doesn't strand them. */
  choosing?: Record<string, { ask: string; folders: string[]; after: string }>;
  /** Signed in with Friday's own Linear app (builtin-apps.ts), not one of the person's. */
  builtIn?: boolean;
}

export interface SlackConfig {
  /** xoxb-: the bot's token. */
  bot: string;
  /** xapp-: the app-level token Socket Mode connects with. Empty for Friday's own app, which comes through Friday's relay. */
  app: string;
  /** Added with Friday's own Slack app (Add to Slack, spec 11): its events come through Friday's relay, not Socket Mode. */
  via?: "friday";
  team?: { id: string; name: string; url?: string };
  botUser?: string;
  /** The person at this computer, in Slack. */
  me?: { id: string; name: string };
  /** A channel's folder on this computer, by channel id. */
  channels?: Record<string, string>;
  /** Each channel's own way of running its asks ("this channel uses Codex", "plan first in this channel"): an ask's own words win. */
  runs?: Record<string, { tool?: string; model?: string; mode?: "plan" | "edits" | "full" }>;
  channelNames?: Record<string, string>;
  /** "Needs you" DMs from every thread, not only Slack's (spec 08: off unless turned on). */
  dms?: boolean;
  /** The Slack app's id, for links to its own pages (spec 11: the App-Level Tokens page, opened for the person). */
  appId?: string;
  /** When Friday last heard from Slack (ms): asks after it, while Friday was closed, are found when it's back (spec 11). */
  lastSeen?: number;
  /** Asks waiting for "which project", by "channel:thread", kept so a restart doesn't strand them. */
  choosing?: Record<string, { text: string; title: string; by: { id: string; name: string; me: boolean }; channel: string; thread: string; asked?: string; mate?: { id: string; name: string }; /** Asked in Friday's side pane: its status line and title follow the work. */ pane?: boolean; /** A race: the tools racing. */ race?: { tool: string; model?: string }[]; tool?: string; model?: string; mode?: "plan" | "edits" | "full"; /** The projects offered, for the menu's answer (it carries a number, Slack's limit on a choice's value being short). */ choices?: string[] }>;
}

export interface ChannelsFile {
  linear?: LinearConfig;
  slack?: SlackConfig;
  /** This computer's id and secret on Friday's Slack relay (src/slack-relay.ts), made the first time Add to Slack is pressed. */
  slackRelay?: { id: string; secret: string };
  /** This computer's id and secret on Friday's Linear wake-up relay (src/linear-relay.ts), made when Linear is first connected. */
  linearRelay?: { id: string; secret: string };
}

export class ChannelsConfig {
  private cache: ChannelsFile | null = null;

  constructor(readonly file: string) {}

  read(): ChannelsFile {
    if (this.cache) return this.cache;
    try {
      this.cache = existsSync(this.file) ? (JSON.parse(readFileSync(this.file, "utf8")) as ChannelsFile) : {};
    } catch {
      this.cache = {};
    }
    return this.cache;
  }

  write(next: ChannelsFile): void {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
    if (process.platform !== "win32") chmodSync(this.file, 0o600);
    this.cache = next;
  }

  patch<K extends keyof ChannelsFile>(key: K, v: ChannelsFile[K] | null): void {
    const cur = { ...this.read() };
    if (v === null) delete cur[key];
    else cur[key] = v;
    this.write(cur);
  }
}
