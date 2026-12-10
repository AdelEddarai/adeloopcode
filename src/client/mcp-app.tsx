import { useEffect, useMemo, useRef, useState } from "react";
import type { AppScreen } from "../runner/mcp-apps.js";
import type { ToolCall } from "../types.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";
import "./gen-ui.css";
import "./mcp-app.css";

/**
 * A server's own screen for a tool a coding tool called (MCP Apps; spec 18 phase 2, Arun, 2026-11-30: "letting the coding tools them
 * self display whatever they do on the chat"): asked of this computer's runner (runner/mcp-apps.ts), which reads it through the
 * connection the tool was handed, and drawn in a frame of its own (page-csp.ts appFrameCsp: no origin, only the origins it named).
 * Friday is its host: it hands the screen the call's arguments and result, sizes it as it asks, opens links it asks to open, and
 * when it asks to call one of its server's tools or to say something to the agent, the card asks the person first.
 */

type Send = (cmd: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
/** Where the frame is served (page-csp.ts APP_FRAME_PATH). */
const APP_FRAME_PATH = "/api/app-frame";
const isDark = () => document.documentElement.classList.contains("dark");
const CALL = /^mcp__(.+?)__(.+)$/;
/** One ask per server and tool for the whole page: the answer (a screen, or none) holds until the page reloads. */
const asked = new Map<string, Promise<AppScreen | null>>();
const screenOf = (identity: Identity, server: string, tool: string) => {
  const key = `${server}|${tool}`;
  if (!asked.has(key))
    asked.set(
      key,
      hostApi<{ screen: AppScreen | null }>(identity, "/api/runner/mcpapp.screen", { method: "POST", body: JSON.stringify({ server, tool }) }).then(
        (r) => r.screen,
        () => null,
      ),
    );
  return asked.get(key)!;
};

/** The calls in a reply that went to a server's tool (never Friday's own), each with its screen if it has one. */
export function McpAppCards({ identity, calls, output, lane, send }: { identity: Identity; calls: readonly ToolCall[]; output: (id: string) => string | undefined; lane: string; send: Send }) {
  const apps = calls.filter((c) => CALL.test(c.name) && !c.name.startsWith("mcp__friday__") && output(c.id) !== undefined).slice(-3);
  return (
    <>
      {apps.map((c) => (
        <AppCard key={c.id} identity={identity} call={c} output={output(c.id) ?? ""} lane={lane} send={send} />
      ))}
    </>
  );
}

type Ask = { what: "call"; tool: string; args: Record<string, unknown>; reply: (ok: boolean) => void } | { what: "say"; text: string; reply: (ok: boolean) => void };

function AppCard({ identity, call, output, lane, send }: { identity: Identity; call: ToolCall; output: string; lane: string; send: Send }) {
  const [, server = "", tool = ""] = CALL.exec(call.name) ?? [];
  const [screen, setScreen] = useState<AppScreen | null | undefined>(undefined);
  useEffect(() => {
    let gone = false;
    void screenOf(identity, server, tool).then((s) => !gone && setScreen(s));
    return () => {
      gone = true;
    };
  }, [identity, server, tool]);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [said, setSaid] = useState("");
  if (!screen) return null;
  const answer = (ok: boolean) => {
    ask?.reply(ok);
    setAsk(null);
  };
  return (
    <div className="gu-wrap" data-kind="app">
      <section className="gc mcp-app" aria-label={`${server}: ${tool}`}>
        <header className="gc-head">
          <span className="gc-mark" aria-hidden="true">
            <Icon name="plug" size={15} />
          </span>
          <div>
            <p className="gc-title">{server}</p>
            <p className="gc-sub">{tool.replace(/_/g, " ")}</p>
          </div>
          <div className="gc-aside">
            <span className="mcp-app-from" title={`Drawn by the ${server} server, apart from Friday: it can reach only what it named`}>
              <Icon name="shield" size={12} /> {server}'s own screen
            </span>
          </div>
        </header>
        <AppFrame screen={screen} call={call} output={output} onAsk={setAsk} onSaid={setSaid} identity={identity} server={server} lane={lane} send={send} />
        {ask && (
          <div className="mcp-app-ask" role="alertdialog" aria-label={`${server} asks`}>
            <span>
              {ask.what === "call" ? (
                <>
                  {server} wants to run <code>{ask.tool}</code>
                </>
              ) : (
                <>Send to the agent: “{ask.text.length > 120 ? `${ask.text.slice(0, 120)}…` : ask.text}”</>
              )}
            </span>
            <button type="button" className="gb ghost" onClick={() => answer(false)}>
              Don't
            </button>
            <button type="button" className="gb pri" onClick={() => answer(true)} autoFocus>
              {ask.what === "call" ? "Run it" : "Send"}
            </button>
          </div>
        )}
        {said && !ask && (
          <p className="mcp-app-said" role="status">
            {said}
          </p>
        )}
      </section>
    </div>
  );
}

type Rpc = { jsonrpc: "2.0"; id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown };

function AppFrame({ screen, call, output, onAsk, onSaid, identity, server, lane, send }: { screen: AppScreen; call: ToolCall; output: string; onAsk: (a: Ask | null) => void; onSaid: (s: string) => void; identity: Identity; server: string; lane: string; send: Send }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(260);
  const args = useMemo(() => {
    try {
      const a = JSON.parse(call.arguments || "{}") as unknown;
      return a && typeof a === "object" ? (a as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }, [call.arguments]);
  const result = useMemo(() => {
    let structured: unknown;
    try {
      structured = JSON.parse(output);
    } catch {
      /* text */
    }
    return { content: [{ type: "text", text: output }], ...(structured && typeof structured === "object" ? { structuredContent: structured } : {}) };
  }, [output]);
  const src = `${APP_FRAME_PATH}?r=${encodeURIComponent(screen.csp.resources.join(","))}&c=${encodeURIComponent(screen.csp.connect.join(","))}`;
  useEffect(() => {
    const win = () => frame.current?.contentWindow ?? null;
    const post = (m: Omit<Rpc, "jsonrpc">) => win()?.postMessage({ jsonrpc: "2.0", ...m }, "*");
    const reply = (id: Rpc["id"], result: unknown) => post({ id, result });
    const fail = (id: Rpc["id"], message: string, code = -32000) => post({ id, error: { code, message } });
    type Asking = { what: "call"; tool: string; args: Record<string, unknown> } | { what: "say"; text: string };
    const confirm = (a: Asking) => new Promise<boolean>((done) => onAsk({ ...a, reply: done } as Ask));
    const on = async (e: MessageEvent) => {
      if (!win() || e.source !== win()) return;
      const m = e.data as Rpc;
      if (!m || m.jsonrpc !== "2.0" || typeof m.method !== "string") return;
      const p = m.params ?? {};
      switch (m.method) {
        case "ui/initialize":
          return reply(m.id, {
            protocolVersion: typeof p.protocolVersion === "string" ? p.protocolVersion : "2025-06-18",
            hostInfo: { name: "Friday", version: "1" },
            hostCapabilities: { openLinks: {}, serverTools: {}, logging: {} },
            hostContext: { theme: isDark() ? "dark" : "light", displayMode: "inline", availableDisplayModes: ["inline"], platform: "desktop", locale: navigator.language, toolInfo: { tool: { name: CALL.exec(call.name)?.[2] ?? call.name } } },
          });
        case "ui/notifications/initialized":
          post({ method: "ui/notifications/tool-input", params: { arguments: args } });
          post({ method: "ui/notifications/tool-result", params: result });
          return;
        case "ui/notifications/size-changed":
          if (typeof p.height === "number" && Number.isFinite(p.height)) setHeight(Math.max(80, Math.min(640, Math.ceil(p.height))));
          return;
        case "ping":
        case "ui/update-model-context":
        case "ui/request-display-mode":
          return m.id !== undefined ? reply(m.id, m.method === "ui/request-display-mode" ? { mode: "inline" } : {}) : undefined;
        case "ui/open-link": {
          const url = typeof p.url === "string" ? p.url : "";
          if (!/^https:\/\//i.test(url)) return fail(m.id, "Only https links open.");
          window.fridayDesktop?.openExternal ? void window.fridayDesktop.openExternal(url) : window.open(url, "_blank", "noopener");
          return reply(m.id, {});
        }
        case "tools/call": {
          const name = typeof p.name === "string" ? p.name : "";
          const a = p.arguments && typeof p.arguments === "object" ? (p.arguments as Record<string, unknown>) : {};
          if (!name) return fail(m.id, "Which tool?", -32602);
          if (!(await confirm({ what: "call", tool: name, args: a }))) return fail(m.id, "The person said no.");
          try {
            const r = await hostApi<{ result: unknown }>(identity, "/api/runner/mcpapp.call", { method: "POST", body: JSON.stringify({ server, tool: name, args: a }) });
            onSaid(`Ran ${name}`);
            return reply(m.id, r.result);
          } catch (err) {
            return fail(m.id, (err as Error).message || "It couldn't run.");
          }
        }
        case "ui/message": {
          const content = Array.isArray(p.content) ? p.content : p.content ? [p.content] : [];
          const text = content.map((c) => (c && typeof c === "object" && (c as { type?: string }).type === "text" ? String((c as { text?: unknown }).text ?? "") : "")).join("\n").trim();
          if (!text) return fail(m.id, "Nothing to send.", -32602);
          if (!(await confirm({ what: "say", text }))) return fail(m.id, "The person said no.");
          const r = await send({ type: "instruct", text, ...(lane !== "main" ? { lane } : {}) });
          if (r.ok) onSaid("Sent to the agent");
          return r.ok ? reply(m.id, {}) : fail(m.id, r.error ?? "It couldn't be sent.");
        }
        default:
          if (m.id !== undefined) fail(m.id, `${m.method} isn't supported here.`, -32601);
      }
    };
    const listen = (e: MessageEvent) => void on(e);
    addEventListener("message", listen);
    return () => removeEventListener("message", listen);
  }, [args, result, call.name, identity, server, lane, send, onAsk, onSaid]);
  return <iframe ref={frame} className={`mcp-app-frame${screen.borderless ? " borderless" : ""}`} src={src} name={screen.html} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" title={`${server}'s screen`} style={{ height }} />;
}
