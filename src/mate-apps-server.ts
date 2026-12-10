import type { MeshResult } from "./agent-mesh.js";
import { MCP_CATALOG } from "./client/mcp-catalog.js";
import { APP_ASKED, appsNote, APP_LEVELS, findApp, LEVEL_LABEL, toolLevel, within, type AppLevel, type MateApps, type ToolHint } from "./mate-apps.js";
import { readStore, type Connection } from "./runner/connections.js";
import type { Teammate } from "./teammates.js";

/**
 * Apps per crew mate on the server's side (mate-apps.ts): the line its note gets, the tools a mate on one of the person's own
 * models may call, and request_app, a mate asking the person for an app in its chat (Arun, 2026-11-30; the crew-powers mock's
 * "Give Ivy Google Calendar?").
 */

/** What the person calls an app: its directory entry's name ("Google Calendar"), or the name it was added under. */
export const appLabel = (c: Pick<Connection, "name" | "catalog">) => (c.catalog ? MCP_CATALOG.find((e) => e.id === c.catalog)?.name : undefined) ?? c.name;

const catalogName = (id: string) => MCP_CATALOG.find((e) => e.id === id)?.name;

/** The apps line of a mate's note: which apps it has, at what level and where; nothing for a mate with every app. */
export async function appsLineFor(apps: MateApps | undefined): Promise<string> {
  if (!apps) return "";
  const servers = (await readStore().catch(() => ({ servers: [] as Connection[] }))).servers;
  return appsNote(apps, (id) => {
    const c = servers.find((s) => s.id === id && s.enabled);
    return c ? `${appLabel(c)} [as ${c.name}]` : null;
  });
}

/**
 * For a mate on one of the person's own models, whose turn Friday Code runs (connection-tools.ts names its tools
 * mcp__<server>__<tool>): whether it may call one, by the app's level. Null: every app, as before.
 */
export async function appToolGate(apps: MateApps | undefined): Promise<((tool: string) => boolean) | null> {
  if (!apps) return null;
  const servers = (await readStore().catch(() => ({ servers: [] as Connection[] }))).servers;
  const levels = new Map<string, { level: AppLevel; hints: Record<string, ToolHint> }>();
  for (const s of servers) if (apps[s.id]) levels.set(s.name, { level: apps[s.id]!.level, hints: s.status?.hints ?? {} });
  return (tool) => {
    if (!tool.startsWith("mcp__")) return true;
    const [, server, ...rest] = tool.split("__");
    const h = server ? levels.get(server) : undefined;
    if (!h) return false;
    const name = rest.join("__");
    return within(toolLevel(name, h.hints[name]), h.level);
  };
}

/**
 * request_app: a crew mate asks for an app, or more of one, with why. Shown to the person as a card in its chat with Read, Draft
 * and Act (set to what it asked) and Not now / Allow; their answer comes as its next message. Refused, without a card, when the
 * app isn't connected on this computer (the person connects it first), when it has it already, or for a lane that isn't a mate.
 */
export async function requestApp(t: Teammate | null, args: Record<string, unknown>): Promise<MeshResult> {
  if (!t) return { output: "Only a crew mate asks for apps. The person gives them on its page.", isError: true };
  const asked = typeof args.app === "string" ? args.app.trim() : "";
  if (!asked) return { output: "Say which app: its name, as the person would say it (Google Calendar, Slack, GitHub).", isError: true };
  const level: AppLevel = APP_LEVELS.includes(args.level as AppLevel) ? (args.level as AppLevel) : "read";
  const why = typeof args.why === "string" ? args.why.trim() : "";
  if (!why) return { output: "Say why, in a line the person will read: what you need it for.", isError: true };
  if (!t.apps) return { output: "You have every app on this computer already, at Act. Use it.", isError: true };
  const servers = (await readStore().catch(() => ({ servers: [] as Connection[] }))).servers.filter((s) => s.enabled);
  const c = findApp(servers, asked, catalogName);
  if (!c) {
    const here = servers.map(appLabel);
    return { output: `${asked} isn't connected on this computer${here.length ? ` (connected: ${here.join(", ")})` : ""}. Tell the person you need it and why: they connect it on the MCP servers page, then you can ask again.`, isError: true };
  }
  const had = t.apps[c.id];
  if (had && within(level, had.level)) return { output: `You have ${appLabel(c)} at ${LEVEL_LABEL[had.level]} already. Use it.`, isError: true };
  return { output: `${APP_ASKED} "Give ${t.name} ${appLabel(c)}?" at ${LEVEL_LABEL[level]}, with why. End your turn now. Their answer comes as your next message, and an app given is yours from your next turn.` };
}
