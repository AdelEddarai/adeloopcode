/**
 * The Jupyter card on the Plugins page (McpServers.tsx), beside Notion and Cloudflare: connect a Jupyter server on
 * this computer — ACode starts its own, or the person's running server by address — and it is the connector for the
 * notebook panel: its kernel runs cells in notebook tabs, and Datalayer's jupyter-mcp-server (stdio, uvx/Docker/pip
 * as this machine has) is added as a connection so agents edit and run the same cells live. The Jupyter item in the
 * views menus appears beside Board only while this connection answers (jupyter-state.ts).
 */
import { useCallback, useEffect, useState } from "react";
import { Button as KitButton } from "@/components/affect/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { jupyterMcpCommand, type McpLauncher } from "../notebook.js";
import type { ConnectionView } from "../runner/connections.js";
import type { JupyterDetect } from "../runner/jupyter.js";
import { Icon } from "./icons.js";
import { jupyterChanged, jupyterRefresh, useJupyter } from "./jupyter-state.js";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";
import "./jupyter-connect.css";

type Op = "jupyter.detect" | "jupyter.start" | "jupyter.connect" | "jupyter.stop" | "connections.add" | "connections.remove";

export function JupyterConnect({ identity, servers, onChanged }: { identity: Identity; servers: ConnectionView[]; onChanged: () => Promise<ConnectionView[]> }) {
  const conn = useJupyter(identity);
  const [open, setOpen] = useState(false);
  const [detect, setDetect] = useState<JupyterDetect | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [url, setUrl] = useState("http://127.0.0.1:8888");
  const [token, setToken] = useState("");
  const mcpServer = servers.find((s) => s.catalog === "jupyter");

  const post = useCallback(<T,>(op: Op, body?: unknown) => hostApi<T>(identity, `/api/runner/${op}`, body ? { method: "POST", body: JSON.stringify(body) } : {}), [identity]);

  useEffect(() => {
    if (!open) return;
    setErr("");
    setNote("");
    void post<JupyterDetect>("jupyter.detect")
      .then((d) => {
        setDetect(d);
        if (d.running) setUrl(d.running);
      })
      .catch(() => setDetect(null));
    void jupyterRefresh(identity);
  }, [open, identity, post]);

  /** Hand the connected server to agents over MCP; installs the agent tools in the background when no launcher exists yet. */
  const connectAgents = useCallback(
    async (serverUrl: string, serverToken: string, launcher: McpLauncher | null): Promise<string> => {
      if (!launcher) {
        setBusy("Installing the agent tools (one-time, in the background)…");
        try {
          await post("jupyter.installmcp");
        } catch (e) {
          return `The notebook panel works; the agents' live kernel tools couldn't be installed: ${e instanceof Error ? e.message : "try Connect again"}.`;
        }
        const fresh = await post<JupyterDetect>("jupyter.detect").catch(() => null);
        launcher = fresh?.mcp ?? null;
        if (!launcher) return "Agents will edit notebook files directly; the live kernel tools still couldn't be set up — try Connect again.";
      }
      if (mcpServer) return "Agents already have the live kernel tools.";
      const cmd = jupyterMcpCommand(serverUrl, serverToken, launcher, detect?.proxy);
      try {
        const r = await post<{ server: ConnectionView }>("connections.add", {
          draft: { name: "Jupyter (agents)", transport: "stdio", command: cmd.command, args: cmd.args, env: cmd.env, needs: [], catalog: "jupyter" },
          values: {},
        });
        await onChanged();
        return r.server.status?.ok ? `Agents can edit and run cells in the live kernel (${r.server.status.tools ?? 0} tools).` : `The agents' kernel tools didn't answer: ${r.server.status?.error ?? "try again from the card above"}. The notebook panel still works.`;
      } catch (e) {
        return `The agents' kernel tools couldn't be added: ${e instanceof Error ? e.message : "try again"}. The notebook panel still works.`;
      }
    },
    [identity, mcpServer, onChanged, post, detect],
  );

  const finish = async (serverUrl: string, serverToken: string, launcher: McpLauncher | null) => {
    setNote(await connectAgents(serverUrl, serverToken, launcher));
    jupyterChanged();
    await onChanged().catch(() => undefined);
  };

  const startOwn = async () => {
    setBusy("Starting Jupyter on this computer…");
    setErr("");
    try {
      const c = await post<{ connected: boolean; url?: string; token?: string }>("jupyter.start");
      if (!c.connected || !c.url) throw new Error("Jupyter didn't answer after starting.");
      await finish(c.url, c.token ?? "", detect?.mcp ?? null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't start Jupyter.");
    } finally {
      setBusy("");
    }
  };

  const connectOwn = async () => {
    setBusy("Connecting…");
    setErr("");
    try {
      const c = await post<{ connected: boolean; url?: string; token?: string }>("jupyter.connect", { url, token });
      if (!c.connected || !c.url) throw new Error("That Jupyter server didn't answer with this token.");
      await finish(c.url, c.token ?? token, detect?.mcp ?? null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't connect to that Jupyter server.");
    } finally {
      setBusy("");
    }
  };

  const disconnect = async () => {
    setBusy("Disconnecting…");
    setErr("");
    try {
      await post("jupyter.stop");
      if (mcpServer) await post("connections.remove", { id: mcpServer.id }).catch(() => undefined);
      jupyterChanged();
      await onChanged().catch(() => undefined);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't disconnect.");
    } finally {
      setBusy("");
    }
  };

  const body = (
    <>
      <div className="jc-lines">
        <p>
          <span className={detect?.python ? "jc-yes" : "jc-no"}>{detect?.python ? "✓" : "—"}</span> Python{detect?.python ? <code> {detect.python}</code> : " not found"}
        </p>
        <p>
          <span className={detect?.jupyter ? "jc-yes" : "jc-no"}>{detect?.jupyter ? "✓" : "—"}</span> Jupyter{detect?.jupyter ? <code> {detect.jupyter.split("\n")[0]}</code> : detect?.python ? " not found — installed automatically on connect" : <> not found — install with <code>pip install jupyterlab</code></>}
        </p>
        <p>
          <span className={detect?.mcp ? "jc-yes" : "jc-no"}>{detect?.mcp ? "✓" : "—"}</span> Agent kernel tools
          {detect?.mcp ? <code> ({detect.mcp})</code> : detect?.python ? " — installed automatically on connect" : " — needs Python"}
        </p>
        {detect?.running && <p className="jc-dim">A Jupyter server is already answering at {detect.running}.</p>}
      </div>

      {conn.connected ? (
        <div className="jc-box">
          <p className="jc-on">
            Connected{conn.managed ? " — ACode's own Jupyter server" : " — your Jupyter server"} at <code>{conn.url}</code>
          </p>
          <p className="jc-dim">
            Notebooks open as tabs beside Board and run on this kernel; the notebook you have open is the one the agent tools work on.
            {mcpServer ? (mcpServer.status?.ok ? ` Agent tools: ${mcpServer.status.tools ?? 0} live.` : ` Agent tools need you: ${mcpServer.status?.error ?? "didn't answer."}`) : ""}
          </p>
          <KitButton type="button" variant="secondary" onClick={() => void disconnect()} disabled={!!busy}>
            {busy || "Disconnect"}
          </KitButton>
        </div>
      ) : (
        <div className="jc-box">
          <KitButton type="button" variant="primary" onClick={() => void startOwn()} disabled={!!busy}>
            {busy || "Connect Jupyter"}
          </KitButton>
          <p className="jc-dim">Starts Jupyter on this computer and connects the agent tools — one click, in the background. First connect may install Jupyter/agent tools for Python (a minute or two).</p>
          <details className="jc-byo">
            <summary>Use a server I already run</summary>
            <div className="jc-byo-fields">
              <label className="jc-field">
                Address
                <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://localhost:8888" spellCheck={false} />
              </label>
              <label className="jc-field">
                Token
                <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="The server's token" autoComplete="off" />
              </label>
              <KitButton type="button" variant="secondary" onClick={() => void connectOwn()} disabled={!!busy || !url.trim()}>
                Connect to it
              </KitButton>
            </div>
          </details>
        </div>
      )}
      {err && (
        <p className="jc-err" role="alert">
          {err}
        </p>
      )}
      {note && <p className="jc-note">{note}</p>}
    </>
  );

  const head = (
    <>
      <span className="mdir-mark" style={{ width: 36, height: 36 }}>
        <Icon name="notebook" size={18} />
      </span>
      <span className="mdir-drawer-title">
        <DialogTitle>Jupyter</DialogTitle>
        <DialogDescription>Notebooks beside Board: cells the agent edits and runs on a live kernel.</DialogDescription>
      </span>
    </>
  );

  return (
    <>
      <li className={`mdir-card${conn.connected ? " is-on" : ""}`} onClick={() => setOpen(true)}>
        <span className="mdir-card-top">
          <span className="mdir-mark" style={{ width: 28, height: 28 }}>
            <Icon name="notebook" size={16} />
          </span>
          <b className="mdir-name">Jupyter</b>
          {conn.connected ? <span className="mdir-how">Connected</span> : null}
        </span>
        <span className="mdir-blurb">Run notebooks on a live kernel, with the agent editing and running cells beside you.</span>
        <span className="mdir-card-foot">
          <span className={`mdir-card-hint${conn.connected ? " is-on" : ""}`}>{conn.connected ? conn.url : "Python notebooks, on this computer"}</span>
          <KitButton size="sm" variant={conn.connected ? "ghost" : "secondary"} className="mdir-act" aria-label={conn.connected ? "Jupyter: connected, manage" : "Jupyter: connect"} onClick={(ev) => (ev.stopPropagation(), setOpen(true))}>
            {conn.connected ? "Manage" : "Connect"}
          </KitButton>
        </span>
      </li>
      {conn.connected ? (
        <Sheet open={open} onOpenChange={(o) => !o && setOpen(false)}>
          <SheetContent side="right" className="mdir-sheet mdir-drawer">
            <div className="mdir-drawer-head">{head}</div>
            {body}
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="mdir-sheet sm:max-w-[480px]">
            <DialogHeader>
              <div className="mdir-drawer-head">{head}</div>
            </DialogHeader>
            {body}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
