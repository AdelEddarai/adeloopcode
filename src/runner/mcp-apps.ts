import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mountedServers, type Mounted } from "./connections.js";

/**
 * MCP Apps (the MCP UI extension, io.modelcontextprotocol/ui): a server's tool can name a screen of its own (`_meta.ui.resourceUri`,
 * a `ui://` HTML resource) for a host to show with the tool's result. Claude Code and the other coding tools don't show them, so
 * Friday does (spec 18 phase 2; Arun, 2026-11-30: "letting the coding tools them self display whatever they do on the chat"): when
 * a coding tool calls such a tool, the chat asks here for its screen, read through the same connection the tool was handed
 * (connections.ts mountedServers: the person's own servers, signed in as they set them up), and the screen's own button presses
 * call that server's tools back through here, each after the person says yes in the chat (client/mcp-app.tsx).
 */

export interface AppScreen {
  html: string;
  /** The origins it says it loads from and talks to (`_meta.ui.csp`): its frame allows those and nothing else. */
  csp: { connect: string[]; resources: string[] };
  /** It asks to be drawn without a border of the host's. */
  borderless?: boolean;
}

const IDLE_MS = 5 * 60_000;
const LIST_MS = 5 * 60_000;
const kept = new Map<string, { client: Client; at: number; tools?: { at: number; list: { name: string; _meta?: Record<string, unknown> }[] } }>();

/** A server's name as a tool call spells it: Claude Code keeps letters, digits, `_` and `-`. */
const callName = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");

/** The server a tool call's `mcp__<server>__…` names, among those handed to the tools. */
async function serverNamed(name: string): Promise<Mounted | null> {
  const all = await mountedServers("friday").catch(() => [] as Mounted[]);
  return all.find((m) => m.name === name || callName(m.name) === name) ?? null;
}

async function clientFor(m: Mounted): Promise<Client> {
  const key = `${m.transport}|${m.url ?? m.command}|${m.name}`;
  const was = kept.get(key);
  if (was) return ((was.at = Date.now()), was.client);
  const client = new Client({ name: "Friday", version: "1" }, { capabilities: {} });
  const headers = m.headers ?? {};
  const transport =
    m.transport === "stdio"
      ? new StdioClientTransport({ command: m.command!, args: m.args ?? [], env: { ...(process.env as Record<string, string>), ...(m.env ?? {}) }, stderr: "ignore" })
      : m.transport === "sse"
        ? new SSEClientTransport(new URL(m.url!), { requestInit: { headers } })
        : new StreamableHTTPClientTransport(new URL(m.url!), { requestInit: { headers } });
  await client.connect(transport, { timeout: 20_000 });
  kept.set(key, { client, at: Date.now() });
  return client;
}

// Connections left alone a while are closed: a stdio server is a process of its own.
setInterval(() => {
  for (const [k, v] of kept)
    if (Date.now() - v.at > IDLE_MS) {
      kept.delete(k);
      void v.client.close().catch(() => {});
    }
}, 60_000).unref();

const origins = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [])
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.trim())
    .filter((x) => /^(https|wss):\/\/[a-z0-9.*-]+(:\d{1,5})?$/i.test(x))
    .slice(0, 20);

/** The screen a server's tool names, or null: no such server, no such tool, or no screen of its own. */
export async function appScreen(server: string, tool: string): Promise<AppScreen | null> {
  const m = await serverNamed(server);
  if (!m) return null;
  const client = await clientFor(m);
  const entry = [...kept.values()].find((v) => v.client === client)!;
  if (!entry.tools || Date.now() - entry.tools.at > LIST_MS) {
    const list: { name: string; _meta?: Record<string, unknown> }[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const r = await client.listTools(cursor ? { cursor } : {}, { timeout: 20_000 });
      list.push(...(r.tools as typeof list));
      cursor = r.nextCursor;
      if (!cursor) break;
    }
    entry.tools = { at: Date.now(), list };
  }
  const t = entry.tools.list.find((x) => x.name === tool);
  const meta = t?._meta ?? {};
  const ui = (meta.ui && typeof meta.ui === "object" ? meta.ui : {}) as { resourceUri?: unknown };
  const uri = typeof ui.resourceUri === "string" ? ui.resourceUri : typeof meta["ui/resourceUri"] === "string" ? (meta["ui/resourceUri"] as string) : "";
  if (!uri.startsWith("ui://")) return null;
  const r = await client.readResource({ uri }, { timeout: 20_000 });
  const c = r.contents.find((x) => x.uri === uri) ?? r.contents[0];
  if (!c) return null;
  const html = "text" in c && typeof c.text === "string" ? c.text : "blob" in c && typeof c.blob === "string" ? Buffer.from(c.blob, "base64").toString("utf8") : "";
  if (!html.trim()) return null;
  const cm = ((c as { _meta?: Record<string, unknown> })._meta?.ui ?? {}) as { csp?: { connectDomains?: unknown; resourceDomains?: unknown }; prefersBorder?: unknown };
  return { html: html.slice(0, 2_000_000), csp: { connect: origins(cm.csp?.connectDomains), resources: origins(cm.csp?.resourceDomains) }, ...(cm.prefersBorder === false ? { borderless: true } : {}) };
}

/** One of the server's tools, called for its screen (a press the person said yes to). */
export async function appCall(server: string, tool: string, args: Record<string, unknown>): Promise<unknown> {
  const m = await serverNamed(server);
  if (!m) throw new Error(`There's no ${server} server here.`);
  const client = await clientFor(m);
  return client.callTool({ name: tool, arguments: args }, undefined, { timeout: 60_000 });
}
