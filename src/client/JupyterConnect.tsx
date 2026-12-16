/**
 * The Jupyter card on the Plugins page (McpServers.tsx), beside Notion and Cloudflare: connect a Jupyter server on
 * this computer — ACode starts its own, or the person's running server by address — and it is the connector for the
 * notebook panel: its kernel runs cells in notebook tabs, and Datalayer's jupyter-mcp-server (stdio, uvx/Docker/pip
 * as this machine has) is added as a connection so agents edit and run the same cells live. The Jupyter item in the
 * views menus appears beside Board only while this connection answers (jupyter-state.ts).
 *
 * Connecting runs in the background by design: the job's progress lives in module state (below), not in this sheet,
 * so the person can close the sheet — or leave Plugins entirely — while Jupyter starts and the agent tools install,
 * and the card still shows the stage when they come back. One job at a time; a second click joins the running one.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button as KitButton } from "@/components/affect/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { jupyterMcpCommand, type McpLauncher } from "../notebook.js";
import type { ConnectionView } from "../runner/connections.js";
import type { JupyterDetect, JupyterRuntime } from "../runner/jupyter.js";
import { Icon } from "./icons.js";
import { jupyterChanged, jupyterRefresh, useJupyter } from "./jupyter-state.js";
import { hostApi } from "./local.js";
import { NotebookEnvPick } from "./NotebookEnvPick.js";
import { notebookEnvNow } from "./notebook-env.js";
import type { Identity } from "./storage.js";
import "./jupyter-connect.css";

type Op = "jupyter.detect" | "jupyter.start" | "jupyter.connect" | "jupyter.connectremote" | "jupyter.stop" | "connections.add" | "connections.remove" | "connections.test";

const runtimeLabel = (r: JupyterRuntime): string => (r === "colab" ? "Google Colab" : r === "kaggle" ? "Kaggle" : "this computer");

/** Detect warmed once per run (the mount effect below): importing JupyterLab in the runner costs seconds the sheet shouldn't spend showing dashes. */
let detectWarmed = false;

/* ── background connect status ───────────────────────────────────────────────────
 * One connect job at a time, its stage kept here rather than in the component: closing the sheet or navigating
 * away from Plugins neither cancels it nor loses its progress — the card shows the stage, and the outcome (note
 * or plain error) is waiting in the sheet when the person returns. */
export interface JupyterConnectStatus {
  busy: string;
  note: string;
  err: string;
}

let connectStatus: JupyterConnectStatus = { busy: "", note: "", err: "" };
let connectJob: Promise<void> | null = null;
const connectListeners = new Set<() => void>();

function setConnectStatus(patch: Partial<JupyterConnectStatus>): void {
  connectStatus = { ...connectStatus, ...patch };
  for (const fn of connectListeners) fn();
}

/** The background connect's progress, wherever the person currently is. */
export function useJupyterConnectStatus(): JupyterConnectStatus {
  return useSyncExternalStore(
    (fn) => {
      connectListeners.add(fn);
      return () => {
        connectListeners.delete(fn);
      };
    },
    () => connectStatus,
  );
}

/** Clear a previous note or error when the person picks another runtime or starts editing the link. */
function clearConnectMessages(): void {
  if (!connectStatus.note && !connectStatus.err) return;
  setConnectStatus({ note: "", err: "" });
}

/** Run one connect/disconnect job in the background; re-clicking while it runs joins it instead of starting another. */
function launchConnect(label: string, job: (stage: (label: string) => void) => Promise<string>): Promise<void> {
  if (connectJob) return connectJob;
  setConnectStatus({ busy: label, note: "", err: "" });
  connectJob = job((busy) => setConnectStatus({ busy }))
    .then((note) => setConnectStatus({ busy: "", note }))
    .catch((e: unknown) => setConnectStatus({ busy: "", err: e instanceof Error ? e.message : "Couldn't connect Jupyter." }))
    .finally(() => {
      connectJob = null;
    });
  return connectJob;
}

export function JupyterConnect({ identity, servers, onChanged }: { identity: Identity; servers: ConnectionView[]; onChanged: () => Promise<ConnectionView[]> }) {
  const conn = useJupyter(identity);
  const status = useJupyterConnectStatus();
  const [open, setOpen] = useState(false);
  const [detect, setDetect] = useState<JupyterDetect | null>(null);
  const [url, setUrl] = useState("http://127.0.0.1:8888");
  const [token, setToken] = useState("");
  const [runtime, setRuntime] = useState<JupyterRuntime>(() => conn.runtime ?? "local");
  const [remoteUrl, setRemoteUrl] = useState("");
  const pickedRuntime = useRef(false);
  const mcpServer = servers.find((s) => s.catalog === "jupyter");

  // Always a POST, even without a body: a write to a computer has no client deadline, while a GET is cut off at 35 s
  // (api.ts waitFor) — and a first start (a JupyterLab install, a slow first answer) or the agent-tools install can
  // take minutes. Sent as a GET, the sheet said "ACode didn't answer in 35 s." while the runner was still working.
  const post = useCallback(<T,>(op: Op, body?: unknown) => hostApi<T>(identity, `/api/runner/${op}`, { method: "POST", body: JSON.stringify(body ?? {}) }), [identity]);

  /* Warm the runner's detect cache while this card is merely on screen (only for the chosen environment), so the
     sheet opens already knowing instead of spending its first seconds on a Python import. Asked once per run;
     a failure is forgotten so the sheet's own detect can retry. */
  useEffect(() => {
    if (detectWarmed || notebookEnvNow() !== "jupyter") return;
    detectWarmed = true;
    void post<JupyterDetect>("jupyter.detect").catch(() => (detectWarmed = false));
  }, [post]);

  useEffect(() => {
    if (!open) {
      pickedRuntime.current = false;
      return;
    }
    void post<JupyterDetect>("jupyter.detect")
      .then((d) => {
        setDetect(d);
        if (d.running) setUrl(d.running);
      })
      .catch(() => setDetect(null));
    void jupyterRefresh(identity);
  }, [open, identity, post]);

  /* A saved or connected runtime is the one the card opens on, until the person picks another. */
  useEffect(() => {
    if (open && !pickedRuntime.current && !status.busy) setRuntime(conn.runtime ?? "local");
  }, [open, conn.runtime, status.busy]);

  const pickRuntime = (r: JupyterRuntime) => {
    pickedRuntime.current = true;
    setRuntime(r);
    clearConnectMessages();
  };

  /** Hand the connected server to agents over MCP; installs the agent tools in the background when no launcher exists yet. */
  const connectAgents = useCallback(
    async (serverUrl: string, serverToken: string, launcher: McpLauncher | null, stage: (label: string) => void): Promise<string> => {
      if (!launcher) {
        stage("Installing the agent tools (one-time, in the background)…");
        try {
          await post("jupyter.installmcp");
        } catch (e) {
          return `The notebook panel works; the agents' live kernel tools couldn't be installed: ${e instanceof Error ? e.message : "try Connect again"}.`;
        }
        const fresh = await post<JupyterDetect>("jupyter.detect").catch(() => null);
        launcher = fresh?.mcp ?? null;
        if (!launcher) return "Agents will edit notebook files directly; the live kernel tools still couldn't be set up — try Connect again.";
      }
      if (mcpServer) {
        if (mcpServer.status?.ok) return "Agents already have the live kernel tools.";
        stage("Retrying the agent tools…");
        const r = await post<{ server: ConnectionView }>("connections.test", { id: mcpServer.id }).catch(() => null);
        return r?.server.status?.ok
          ? `Agents can edit and run cells in the live kernel (${r.server.status.tools ?? 0} tools).`
          : `The agents' kernel tools still didn't answer: ${r?.server.status?.error ?? "try again"}. The notebook panel still works.`;
      }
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

  const finish = async (serverUrl: string, serverToken: string, launcher: McpLauncher | null, stage: (label: string) => void): Promise<string> => {
    const note = await connectAgents(serverUrl, serverToken, launcher, stage);
    jupyterChanged();
    await onChanged().catch(() => undefined);
    return note;
  };

  const startOwn = () =>
    void launchConnect("Starting Jupyter on this computer…", async (stage) => {
      // `runtime: "local"` switches back from a saved Colab/Kaggle runtime: ACode stops the tunnel and starts
      // its normal local server instead of resuming the remote one.
      const c = await post<{ connected: boolean; url?: string; token?: string }>("jupyter.start", { runtime: "local" });
      if (!c.connected || !c.url) throw new Error("Jupyter didn't answer after starting.");
      return finish(c.url, c.token ?? "", detect?.mcp ?? null, stage);
    });

  const connectOwn = () =>
    void launchConnect("Connecting…", async (stage) => {
      const c = await post<{ connected: boolean; url?: string; token?: string }>("jupyter.connect", { url, token });
      if (!c.connected || !c.url) throw new Error("That Jupyter server didn't answer with this token.");
      return finish(c.url, c.token ?? token, detect?.mcp ?? null, stage);
    });

  const connectRemote = () => {
    if (runtime === "local" || !remoteUrl.trim() || status.busy) return;
    const label = runtimeLabel(runtime);
    const kind = runtime;
    void launchConnect(`Connecting ${label}…`, async (stage) => {
      stage(`Checking the ${label} runtime…`);
      const c = await post<{ connected: boolean; url?: string; token?: string }>("jupyter.connectremote", { kind, url: remoteUrl.trim() });
      if (!c.connected || !c.url) throw new Error(`The ${label} runtime didn't answer.`);
      stage("Starting Jupyter with the remote kernel…");
      return finish(c.url, c.token ?? "", detect?.mcp ?? null, stage);
    });
  };

  /** A server that is already connected but whose agent tools aren't set up (or are failing): jupyter.start answers
   * at once when the server is up and re-syncs the agents' token and proxy; then the connection is added or retried. */
  const connectAgentsNow = () =>
    void launchConnect("Connecting the agent tools…", async (stage) => {
      const c = await post<{ connected: boolean; url?: string; token?: string }>("jupyter.start");
      if (!c.connected || !c.url) throw new Error("Jupyter isn't answering right now. Try Connect Jupyter again.");
      return finish(c.url, c.token ?? "", detect?.mcp ?? null, stage);
    });

  /** Resume a Colab/Kaggle runtime saved from an earlier ACode run: jupyter.start (no local override) reopens its
   * tunnel and the local gateway server, refusing plainly when the runtime or its link is gone. */
  const resumeSaved = () =>
    void launchConnect("Resuming the saved runtime…", async (stage) => {
      stage("Reconnecting the saved runtime…");
      const c = await post<{ connected: boolean; url?: string; token?: string }>("jupyter.start");
      if (!c.connected || !c.url) throw new Error("The saved runtime didn't answer.");
      return finish(c.url, c.token ?? "", detect?.mcp ?? null, stage);
    });

  const disconnect = () =>
    void launchConnect("Disconnecting…", async () => {
      await post("jupyter.stop");
      if (mcpServer) await post("connections.remove", { id: mcpServer.id }).catch(() => undefined);
      setRemoteUrl("");
      jupyterChanged();
      await onChanged().catch(() => undefined);
      return "";
    });

  const connRuntime: JupyterRuntime = conn.runtime ?? "local";
  const connectedHere = conn.connected && connRuntime === runtime;
  const switchNote =
    conn.connected && connRuntime !== runtime ? (
      <p className="jc-dim">
        Currently connected to {connRuntime === "local" ? (conn.managed ? "ACode's local Jupyter" : "your Jupyter server") : runtimeLabel(connRuntime)}. Connecting {runtime === "local" ? "Jupyter here" : `to ${runtimeLabel(runtime)}`} will replace it.
      </p>
    ) : null;

  const closeWhileBusy = status.busy ? (
    <KitButton type="button" variant="secondary" onClick={() => setOpen(false)}>
      Close — keep working
    </KitButton>
  ) : null;
  const agentLine = mcpServer
    ? mcpServer.status?.ok
      ? ` Agent tools: ${mcpServer.status.tools ?? 0} live.`
      : ` Agent tools need you: ${mcpServer.status?.error ?? "didn't answer."}`
    : " The agent tools aren't connected to agents yet.";

  const remoteForm = (kind: "colab" | "kaggle") => {
    const label = runtimeLabel(kind);
    const savedHere = connRuntime === kind && !conn.connected && !!conn.remote;
    return (
      <div className="jc-box">
        {switchNote}
        {savedHere && (
          <>
            <div className="jc-actions">
              <KitButton type="button" variant="primary" onClick={() => void resumeSaved()} disabled={!!status.busy}>
                {status.busy || `Resume ${label} runtime`}
              </KitButton>
              {closeWhileBusy}
            </div>
            <p className={conn.error ? "jc-err" : "jc-dim"} role={conn.error ? "alert" : undefined}>
              {conn.error ?? `A ${label} runtime (${conn.remote?.host}) is saved from last time. Keep it running in your browser and resume it — or paste a fresh link below to use another.`}
            </p>
          </>
        )}
        <p className="jc-dim">
          {savedHere ? "Paste a fresh link to replace it: " : ""}Keep a {label} runtime running in your browser{kind === "colab" ? " (pick a GPU in Runtime → Change runtime type)" : " with a GPU accelerator selected"}. The notebook, project files and agent tools stay on this computer; cells run
          in the {label} runtime&apos;s own filesystem, so download datasets there inside the notebook.
        </p>
        {kind === "colab" ? (
          <ol className="jc-steps">
            <li>
              In Colab open DevTools → <b>Network</b> → filter <b>WS</b>, then run a cell.
            </li>
            <li>
              Click the <code>…/api/kernels/…/channels</code> request and copy its full URL (it contains <code>colab-runtime-proxy-token=…</code>).
            </li>
            <li>Paste it here. The link is a secret and stops working when the runtime does; paste a fresh one if it expires.</li>
          </ol>
        ) : (
          <ol className="jc-steps">
            <li>In Kaggle open your notebook with an accelerator and start the session.</li>
            <li>
              Open <b>Run → Kaggle Jupyter Server</b> and copy the <b>VS Code Compatible URL</b> under Manually Connect — or the <code>…/proxy/api/kernels/…/channels</code> WebSocket URL from DevTools → Network → WS.
            </li>
            <li>Paste it here. It carries a session secret; it stops working when Kaggle ends the session.</li>
          </ol>
        )}
        <label className="jc-field">
          {kind === "colab" ? "Colab channels URL" : "Kaggle Jupyter Server URL"}
          <input
            type="password"
            value={remoteUrl}
            onChange={(e) => {
              setRemoteUrl(e.target.value);
              clearConnectMessages();
            }}
            placeholder={kind === "colab" ? "wss://…/api/kernels/…/channels?…colab-runtime-proxy-token=…" : "https://…/proxy  or  wss://…/proxy/api/kernels/…/channels"}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <div className="jc-actions">
          <KitButton type="button" variant={savedHere ? "secondary" : "primary"} onClick={() => void connectRemote()} disabled={!!status.busy || !remoteUrl.trim()}>
            {status.busy || (savedHere ? `Use fresh link` : `Connect ${label}`)}
          </KitButton>
          {!savedHere && closeWhileBusy}
        </div>
        {status.busy && (
          <p className="jc-dim">Connecting in the background — close this and keep using ACode: it finishes on its own and the card shows the stage and then Connected.</p>
        )}
      </div>
    );
  };

  const body = (
    <>
      <NotebookEnvPick />
      <div className="jc-env">
        <span>Kernel runtime</span>
        <span className="jc-env-seg" role="group" aria-label="Kernel runtime">
          {(["local", "colab", "kaggle"] as const).map((r) => (
            <button key={r} type="button" aria-pressed={runtime === r} onClick={() => pickRuntime(r)}>
              {r === "local" ? "Local" : r === "colab" ? "Google Colab" : "Kaggle"}
            </button>
          ))}
        </span>
      </div>
      <div className="jc-lines">
        <p>
          <span className={detect?.python ? "jc-yes" : "jc-no"}>{detect?.python ? "✓" : "—"}</span> Python{detect?.python ? <code> {detect.python}</code> : detect ? " not found" : " checking…"}
        </p>
        <p>
          <span className={detect?.jupyter ? "jc-yes" : "jc-no"}>{detect?.jupyter ? "✓" : "—"}</span> Jupyter{detect?.jupyter ? <code> {detect.jupyter.split("\n")[0]}</code> : !detect ? " checking…" : detect.python ? " not found — installed automatically on connect" : <> not found — install with <code>pip install jupyterlab</code></>}
        </p>
        <p>
          <span className={detect?.mcp ? "jc-yes" : "jc-no"}>{detect?.mcp ? "✓" : "—"}</span> Agent kernel tools
          {detect?.mcp ? <code> ({detect.mcp})</code> : !detect ? " checking…" : detect.python ? " — installed automatically on connect" : " — needs Python"}
        </p>
        {detect?.running && runtime === "local" && <p className="jc-dim">A Jupyter server is already answering at {detect.running}.</p>}
      </div>

      {connectedHere ? (
        <div className="jc-box">
          <p className="jc-on">
            {connRuntime === "local" ? (
              <>
                Connected{conn.managed ? " — ACode's own Jupyter server" : " — your Jupyter server"} at <code>{conn.url}</code>
              </>
            ) : (
              <>
                Connected — {runtimeLabel(connRuntime)} runtime <code>{conn.remote?.host ?? ""}</code>
              </>
            )}
          </p>
          <p className="jc-dim">
            {connRuntime === "local"
              ? "Notebooks open as tabs beside Board and run on this kernel; the notebook you have open is the one the agent tools work on."
              : `JupyterLab stays on this computer with your notebook files; its kernels run on ${runtimeLabel(connRuntime)} (${conn.remote?.host ?? "remote runtime"}). Keep the runtime alive in your browser — if it stops or its link expires, connect again with a fresh link.`}
            {agentLine}
          </p>
          <div className="jc-actions">
            {(!mcpServer || !mcpServer.status?.ok) && (
              <KitButton type="button" variant="primary" onClick={() => void connectAgentsNow()} disabled={!!status.busy}>
                {status.busy || (mcpServer ? "Retry agent tools" : "Connect agent tools")}
              </KitButton>
            )}
            <KitButton type="button" variant="secondary" onClick={() => void disconnect()} disabled={!!status.busy}>
              Disconnect
            </KitButton>
          </div>
        </div>
      ) : runtime === "colab" || runtime === "kaggle" ? (
        remoteForm(runtime)
      ) : (
        <div className="jc-box">
          {switchNote}
          <div className="jc-actions">
            <KitButton type="button" variant="primary" onClick={() => void startOwn()} disabled={!!status.busy}>
              {status.busy || "Connect Jupyter"}
            </KitButton>
            {closeWhileBusy}
          </div>
          <p className="jc-dim">
            {status.busy
              ? "Connecting in the background — close this and keep using ACode: it finishes on its own and the card shows the stage and then Connected."
              : "Starts Jupyter on this computer and connects the agent tools — one click, in the background. First connect may install Jupyter/agent tools for Python (a minute or two), and you can leave this page while it runs."}
          </p>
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
              <KitButton type="button" variant="secondary" onClick={() => void connectOwn()} disabled={!!status.busy || !url.trim()}>
                Connect to it
              </KitButton>
            </div>
          </details>
        </div>
      )}
      {status.err && (
        <p className="jc-err" role="alert">
          {status.err}
        </p>
      )}
      {status.note && <p className="jc-note">{status.note}</p>}
    </>
  );

  const head = (
    <>
      <span className="mdir-mark" style={{ width: 36, height: 36 }}>
        <Icon name="notebook" size={18} />
      </span>
      <span className="mdir-drawer-title">
        <DialogTitle>Jupyter</DialogTitle>
        <DialogDescription>Notebooks beside Board: cells the agent edits and runs on a local, Colab or Kaggle kernel.</DialogDescription>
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
        <span className="mdir-blurb">Run notebooks on a live kernel — on this computer or a Google Colab / Kaggle GPU runtime — with the agent editing and running cells beside you.</span>
        <span className="mdir-card-foot">
          <span className={`mdir-card-hint${conn.connected || status.busy ? " is-on" : ""}`}>
            {conn.connected ? (connRuntime !== "local" ? `${runtimeLabel(connRuntime)} · ${conn.remote?.host ?? "remote"}` : conn.url) : status.busy || (conn.error ? `${runtimeLabel(connRuntime)} · reconnect needed` : conn.remote ? `${runtimeLabel(connRuntime)} · saved — resume in Plugins` : "Local, Google Colab or Kaggle kernels")}
          </span>
          <KitButton size="sm" variant={conn.connected ? "ghost" : "secondary"} className="mdir-act" aria-label={conn.connected ? "Jupyter: connected, manage" : status.busy ? `Jupyter: ${status.busy}` : "Jupyter: connect"} onClick={(ev) => (ev.stopPropagation(), setOpen(true))}>
            {conn.connected ? "Manage" : status.busy ? "Starting…" : "Connect"}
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
