/**
 * The Marimo card on the Plugins page (McpServers.tsx), beside Jupyter: connect a Marimo server on this computer —
 * ACode starts its own, or the person's running server by address and token — and it is the notebook environment for
 * notebook tabs (notebook-env.ts chooses which one opens). Marimo notebooks are Python files, so the frame is
 * Marimo's own editor on that file, the agent edits it with the file tools it already has, and the server's
 * `--watch` streams the edit into the open editor.
 *
 * When the installed Marimo has its code-mode MCP (0.26+), the server also exposes list_sessions and execute_code
 * over HTTP, and this card adds ACode's shim in front of it (runner/marimo-proxy.ts) as the agents' connection:
 * agents identify the open notebook, edit its .py (shown live), append cells, and run code in its kernel to check
 * results. A Marimo without the MCP dependencies still runs notebooks; the card says so plainly rather than blocking.
 *
 * Like Jupyter's, connecting runs in the background: the job's progress lives in module state, so the sheet can be
 * closed (or Plugins left) while Marimo installs and starts, and the card shows the stage on return.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Button as KitButton } from "@/components/affect/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import type { ConnectionView } from "../runner/connections.js";
import type { MarimoDetect } from "../runner/marimo.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import { marimoChanged, marimoRefresh, useMarimo } from "./marimo-state.js";
import { NotebookEnvPick } from "./NotebookEnvPick.js";
import { notebookEnvNow } from "./notebook-env.js";
import type { Identity } from "./storage.js";
import "./jupyter-connect.css";

type Op = "marimo.detect" | "marimo.start" | "marimo.connect" | "marimo.stop" | "connections.remove";

/** Detect warmed once per run (the mount effect below): importing Marimo in the runner costs seconds the sheet shouldn't spend showing dashes. */
let detectWarmed = false;

export interface MarimoConnectStatus {
  busy: string;
  note: string;
  err: string;
}

let connectStatus: MarimoConnectStatus = { busy: "", note: "", err: "" };
let connectJob: Promise<void> | null = null;
const connectListeners = new Set<() => void>();

function setConnectStatus(patch: Partial<MarimoConnectStatus>): void {
  connectStatus = { ...connectStatus, ...patch };
  for (const fn of connectListeners) fn();
}

/** The background connect's progress, wherever the person currently is. */
export function useMarimoConnectStatus(): MarimoConnectStatus {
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

function launchConnect(label: string, job: (stage: (label: string) => void) => Promise<string>): Promise<void> {
  if (connectJob) return connectJob;
  setConnectStatus({ busy: label, note: "", err: "" });
  connectJob = job((busy) => setConnectStatus({ busy }))
    .then((note) => setConnectStatus({ busy: "", note }))
    .catch((e: unknown) => setConnectStatus({ busy: "", err: e instanceof Error ? e.message : "Couldn't connect Marimo." }))
    .finally(() => {
      connectJob = null;
    });
  return connectJob;
}

export function MarimoConnect({ identity, servers, onChanged }: { identity: Identity; servers: ConnectionView[]; onChanged: () => Promise<ConnectionView[]> }) {
  const conn = useMarimo(identity);
  const status = useMarimoConnectStatus();
  const [open, setOpen] = useState(false);
  const [detect, setDetect] = useState<MarimoDetect | null>(null);
  const [url, setUrl] = useState("http://127.0.0.1:2718");
  const [token, setToken] = useState("");
  const mcpServer = servers.find((s) => s.catalog === "marimo");

  // A POST even without a body: a write to a computer has no client deadline, while a GET is cut off at 35 s (api.ts
  // waitFor), and a first start (Marimo install, a first kernel) takes longer than that.
  const post = useCallback(<T,>(op: Op, body?: unknown) => hostApi<T>(identity, `/api/runner/${op}`, { method: "POST", body: JSON.stringify(body ?? {}) }), [identity]);

  /* Warm the runner's detect cache while this card is merely on screen (only for the chosen environment), so the
     sheet opens already knowing instead of spending its first seconds on a Python import. Asked once per run;
     a failure is forgotten so the sheet's own detect can retry. */
  useEffect(() => {
    if (detectWarmed || notebookEnvNow() !== "marimo") return;
    detectWarmed = true;
    void post<MarimoDetect>("marimo.detect").catch(() => (detectWarmed = false));
  }, [post]);

  useEffect(() => {
    if (!open) return;
    void post<MarimoDetect>("marimo.detect")
      .then((d) => {
        setDetect(d);
        if (d.running) setUrl(d.running);
      })
      .catch(() => setDetect(null));
    void marimoRefresh(identity);
  }, [open, identity, post]);

  const finish = async (info: { connected: boolean; url?: string; token?: string; managed?: boolean }): Promise<string> => {
    if (!info.connected || !info.url) throw new Error("That Marimo server didn't answer.");
    marimoChanged();
    const fresh = await onChanged().catch(() => null);
    const added = (fresh ?? servers).find((s) => s.catalog === "marimo");
    await marimoRefresh(identity).catch(() => undefined);
    if (!added) return "Notebooks open in Marimo. The agent tools couldn't be added — try Connect again.";
    return added.status?.ok
      ? `Agents can work in the open notebook (${added.status.tools ?? 0} tools): edit its cells (the editor shows edits live) and run code in its kernel to check results.`
      : `Notebooks open in Marimo; the agent tools didn't answer yet (${added.status?.error ?? "retrying in the background"}). Agents still edit the .py directly.`;
  };

  const startOwn = () =>
    void launchConnect("Starting Marimo on this computer…", async (stage) => {
      stage("Starting Marimo…");
      const info = await post<{ connected: boolean; url?: string; token?: string; managed?: boolean }>("marimo.start");
      return finish(info);
    });

  const connectOwn = () =>
    void launchConnect("Connecting…", async () => {
      const info = await post<{ connected: boolean; url?: string; token?: string; managed?: boolean }>("marimo.connect", { url, token });
      return finish(info);
    });

  const disconnect = () =>
    void launchConnect("Disconnecting…", async () => {
      await post("marimo.stop");
      if (mcpServer) await post("connections.remove", { id: mcpServer.id }).catch(() => undefined);
      marimoChanged();
      await onChanged().catch(() => undefined);
      return "";
    });

  const body = (
    <>
      <NotebookEnvPick />
      <div className="jc-lines">
        <p>
          <span className={detect?.python ? "jc-yes" : "jc-no"}>{detect?.python ? "✓" : "—"}</span> Python{detect?.python ? <code> {detect.python}</code> : detect ? " not found" : " checking…"}
        </p>
        <p>
          <span className={detect?.marimo ? "jc-yes" : "jc-no"}>{detect?.marimo ? "✓" : "—"}</span> Marimo
          {detect?.marimo ? <code> {detect.marimo}</code> : !detect ? " checking…" : detect.python ? " not found — installed automatically on connect" : <> not found — install with <code>pip install marimo</code></>}
        </p>
        <p>
          <span className={detect?.mcp ? "jc-yes" : "jc-no"}>{detect?.mcp ? "✓" : "—"}</span> Agent tools
          {detect?.mcp ? <code> (code mode)</code> : !detect ? " checking…" : detect.python ? " — installed with Marimo on connect" : " — needs Python"}
        </p>
        {detect?.running && <p className="jc-dim">A Marimo server is already answering at {detect.running}.</p>}
      </div>

      {conn.connected ? (
        <div className="jc-box">
          <p className="jc-on">
            Connected{conn.managed ? " — ACode's own Marimo server" : " — your Marimo server"} at <code>{conn.url}</code>
          </p>
          <p className="jc-dim">
            Notebook tabs open the <code>.py</code> itself in Marimo's editor. The agent edits that file and the server's watch mode shows the change live.
            {mcpServer
              ? mcpServer.status?.ok
                ? ` Agent tools: ${mcpServer.status.tools ?? 0} live, so agents can edit its cells and run code in its kernel.`
                : ` Agent tools need you: ${mcpServer.status?.error ?? "didn't answer."} Agents still edit the .py directly.`
              : " The agent tools aren't connected to agents yet; they still edit the .py directly."}
          </p>
          <div className="jc-actions">
            <KitButton type="button" variant="secondary" onClick={() => void disconnect()} disabled={!!status.busy}>
              Disconnect
            </KitButton>
          </div>
        </div>
      ) : (
        <div className="jc-box">
          <div className="jc-actions">
            <KitButton type="button" variant="primary" onClick={() => void startOwn()} disabled={!!status.busy}>
              {status.busy || "Connect Marimo"}
            </KitButton>
            {status.busy && (
              <KitButton type="button" variant="secondary" onClick={() => setOpen(false)}>
                Close — keep working
              </KitButton>
            )}
          </div>
          <p className="jc-dim">
            {status.busy
              ? "Connecting in the background — close this and keep using ACode: it finishes on its own and the card shows the stage and then Connected."
              : "Starts Marimo on this computer — one click, in the background. First connect may install Marimo for Python (a minute or two), and you can leave this page while it runs."}
          </p>
          <details className="jc-byo">
            <summary>Use a server I already run</summary>
            <div className="jc-byo-fields">
              <label className="jc-field">
                Address
                <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://127.0.0.1:2718" spellCheck={false} />
              </label>
              <label className="jc-field">
                Token
                <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="The server's access token" autoComplete="off" />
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
        <Icon name="marimo" size={18} />
      </span>
      <span className="mdir-drawer-title">
        <DialogTitle>Marimo</DialogTitle>
        <DialogDescription>Reactive Python notebooks beside Board: the .py file itself, edited by you and the agent.</DialogDescription>
      </span>
    </>
  );

  return (
    <>
      <li className={`mdir-card${conn.connected ? " is-on" : ""}`} onClick={() => setOpen(true)}>
        <span className="mdir-card-top">
          <span className="mdir-mark" style={{ width: 28, height: 28 }}>
            <Icon name="marimo" size={16} />
          </span>
          <b className="mdir-name">Marimo</b>
          {conn.connected ? <span className="mdir-how">Connected</span> : null}
        </span>
        <span className="mdir-blurb">Reactive Python notebooks: the .py file itself, with the agent editing it beside you.</span>
        <span className="mdir-card-foot">
          <span className={`mdir-card-hint${conn.connected || status.busy ? " is-on" : ""}`}>{conn.connected ? conn.url : status.busy || "Python notebooks, on this computer"}</span>
          <KitButton size="sm" variant={conn.connected ? "ghost" : "secondary"} className="mdir-act" aria-label={conn.connected ? "Marimo: connected, manage" : status.busy ? `Marimo: ${status.busy}` : "Marimo: connect"} onClick={(ev) => (ev.stopPropagation(), setOpen(true))}>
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
