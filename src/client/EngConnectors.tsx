/**
 * The engineering connectors on the Plugins page (McpServers.tsx), beside Jupyter: Excel, KiCad, SPICE and Arduino,
 * each a card whose sheet detects what this machine has (launchers, the app, the MCP command — runner engtools.detect),
 * adds the tool's MCP server as a stdio connection with one click (engtools.ts launchFor), and shows the real
 * handshake answer. Connected, each lights its surface beside Board in the views menus (surfaces.ts): Spreadsheet for
 * Excel, Schematic for KiCad; SPICE and Arduino work through those surfaces and the Terminal.
 */
import { useCallback, useEffect, useState } from "react";
import { Button as KitButton } from "@/components/affect/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { ENG_TOOL_INFO, launchFor, type EngToolId } from "../engtools.js";
import type { ConnectionView } from "../runner/connections.js";
import type { EngDetect } from "../runner/engtools.js";
import { Icon, type IconName } from "./icons.js";
import { engtoolsChanged } from "./surfaces.js";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";
import "./jupyter-connect.css";

const TOOLS: { id: EngToolId; icon: IconName }[] = [
  { id: "excel", icon: "sheet" },
  { id: "kicad", icon: "schematic" },
  { id: "spice", icon: "zap" },
  { id: "arduino", icon: "terminalSquare" },
];

export function EngConnectors({ identity, servers, onChanged }: { identity: Identity; servers: ConnectionView[]; onChanged: () => Promise<ConnectionView[]> }) {
  const [openId, setOpenId] = useState<EngToolId | null>(null);
  const [detect, setDetect] = useState<EngDetect | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  const post = useCallback(
    <T,>(op: string, body?: unknown) =>
      hostApi<T>(identity, `/api/runner/${op}`, body ? { method: "POST", body: JSON.stringify(body) } : {}),
    [identity],
  );

  useEffect(() => {
    if (!openId) return;
    setErr("");
    void post<EngDetect>("engtools.detect")
      .then(setDetect)
      .catch(() => setDetect(null));
  }, [openId, post]);

  const serverOf = (id: EngToolId) => servers.find((s) => s.catalog === id);

  const connect = async (id: EngToolId) => {
    const info = ENG_TOOL_INFO[id];
    const presence = detect?.tools[id];
    const launch = presence ? launchFor(id, presence) : null;
    if (!launch) {
      setErr(info.installHint);
      return;
    }
    setBusy("Connecting…");
    setErr("");
    try {
      const r = await post<{ server: ConnectionView }>("connections.add", {
        draft: { name: info.name, transport: "stdio", command: launch.command, args: launch.args, env: launch.env, needs: [], catalog: id },
        values: {},
      });
      await onChanged();
      engtoolsChanged();
      if (!r.server.status?.ok) setErr(r.server.status?.error ?? "It didn't answer. Install its app (see above), then try again.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't connect it.");
    } finally {
      setBusy("");
    }
  };

  const disconnect = async (id: EngToolId) => {
    const s = serverOf(id);
    if (!s) return;
    setBusy("Disconnecting…");
    setErr("");
    try {
      await post("connections.remove", { id: s.id });
      await onChanged();
      engtoolsChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't disconnect it.");
    } finally {
      setBusy("");
    }
  };

  const openTool = openId ? TOOLS.find((t) => t.id === openId)! : null;
  const openInfo = openId ? ENG_TOOL_INFO[openId] : null;
  const openServer = openId ? serverOf(openId) : undefined;
  const presence = openId ? detect?.tools[openId] : undefined;
  const launch = openId && presence ? launchFor(openId, presence) : null;

  const body = openTool && openInfo && (
    <>
      <div className="jc-lines">
        <p>
          <span className={presence?.app ? "jc-yes" : "jc-no"}>{presence?.app ? "✓" : "—"}</span>
          {openInfo.needsApp ? (
            <>
              {openInfo.needsApp}
              {presence?.app ? " found" : <> not found — {openInfo.installHint}</>}
            </>
          ) : (
            "No app needed — it edits the files directly"
          )}
        </p>
        <p>
          <span className={launch ? "jc-yes" : "jc-no"}>{launch ? "✓" : "—"}</span>
          {launch ? (
            <>
              Launches with <code>{launch.command}</code>
            </>
          ) : (
            <>No launcher yet — {openInfo.installHint}</>
          )}
        </p>
        {detect && (
          <p className="jc-dim">
            This machine: uvx {detect.present.uvx ? "✓" : "—"} · npx {detect.present.npx ? "✓" : "—"} · Docker {detect.present.docker ? "✓" : "—"}
            {detect.python ? ` · Python ${detect.python}` : ""}
          </p>
        )}
      </div>
      {openServer ? (
        <div className="jc-box">
          <p className="jc-on">
            {openServer.status?.ok ? `Connected — ${openServer.status.tools ?? 0} tools live` : "Connected, but it didn't answer"}
          </p>
          {openServer.status?.error && <p className="jc-err">{openServer.status.error}</p>}
          <KitButton type="button" variant="secondary" onClick={() => void disconnect(openTool.id)} disabled={!!busy}>
            {busy || "Disconnect"}
          </KitButton>
        </div>
      ) : (
        <div className="jc-box">
          <KitButton type="button" variant="primary" onClick={() => void connect(openTool.id)} disabled={!!busy || !launch} title={launch ? undefined : openInfo.installHint}>
            {busy || `Connect ${openInfo.name}`}
          </KitButton>
        </div>
      )}
      {err && (
        <p className="jc-err" role="alert">
          {err}
        </p>
      )}
    </>
  );

  const head = openTool && openInfo && (
    <>
      <span className="mdir-mark" style={{ width: 36, height: 36 }}>
        <Icon name={openTool.icon} size={18} />
      </span>
      <span className="mdir-drawer-title">
        <DialogTitle>{openInfo.name}</DialogTitle>
        <DialogDescription>{openInfo.blurb}</DialogDescription>
      </span>
    </>
  );

  return (
    <>
      <ul className="mdir-cards jc-row" aria-label="Engineering tools">
        {TOOLS.map(({ id, icon }) => {
          const info = ENG_TOOL_INFO[id];
          const s = serverOf(id);
          const on = !!s?.status?.ok;
          return (
            <li key={id} className={`mdir-card${on ? " is-on" : ""}`} onClick={() => setOpenId(id)}>
              <span className="mdir-card-top">
                <span className="mdir-mark" style={{ width: 28, height: 28 }}>
                  <Icon name={icon} size={16} />
                </span>
                <b className="mdir-name">{info.name}</b>
                {on && <span className="mdir-how">Connected</span>}
              </span>
              <span className="mdir-blurb">{info.blurb}</span>
              <span className="mdir-card-foot">
                <span className={`mdir-card-hint${on ? " is-on" : ""}`}>{on ? `${s.status?.tools ?? 0} tools live` : s ? "needs you" : "Runs on this computer"}</span>
                <KitButton
                  size="sm"
                  variant={s ? "ghost" : "secondary"}
                  className="mdir-act"
                  aria-label={`${info.name}: ${on ? "connected, manage" : s ? "needs you, manage" : "connect"}`}
                  onClick={(ev) => (ev.stopPropagation(), setOpenId(id))}
                >
                  {s ? "Manage" : "Connect"}
                </KitButton>
              </span>
            </li>
          );
        })}
      </ul>
      {openTool && openServer ? (
        <Sheet open onOpenChange={(o) => !o && setOpenId(null)}>
          <SheetContent side="right" className="mdir-sheet mdir-drawer">
            <div className="mdir-drawer-head">{head}</div>
            {body}
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog open={!!openTool} onOpenChange={(o) => !o && setOpenId(null)}>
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
