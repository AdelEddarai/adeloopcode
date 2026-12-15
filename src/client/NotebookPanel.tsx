/**
 * The notebook tab (tab-bodies.tsx, kind "notebook"): the real JupyterLab, framed on the tab — its own cells, menus,
 * kernel and outputs, exactly as Jupyter draws them, served by the Jupyter server connected in Plugins. An .ipynb
 * click or the views menu's Jupyter item lands here; a starter notebook that doesn't exist yet is created first so
 * JupyterLab opens a real empty notebook. Agents edit the same file on disk and through the Jupyter MCP server, and
 * JupyterLab shows those changes itself.
 *
 * JupyterLab wears ACode's theme: the runner writes its theme setting (dark/light) before the frame loads, and a
 * theme toggle in ACode re-keys the prep below so the frame reloads in the new theme. Opening a notebook also
 * tells the runner (jupyter.open): that notebook becomes the agents' MCP default, so an agent asked to work in
 * Jupyter edits the notebook on screen instead of hunting for another one.
 *
 * The server can only open files under its root: when a project lives outside the current root (another drive, or a
 * server started from home before Windows roots defaulted to the drive), ACode's own managed server is restarted once
 * with a root that covers the file. A server the person runs themselves is used as it is. Loaded only when a notebook
 * opens; the JupyterLab page itself is a webview in the desktop app and an iframe in the browser.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SessionState } from "../session/projection.js";
import { isNotebookPath, jupyterLabUrl, jupyterRelativePath, jupyterVolumeRoot, newNotebook, serializeNotebook } from "../notebook.js";
import { jupyterRefresh, useJupyter } from "./jupyter-state.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import { openTab } from "./tab-open.js";
import type { Send } from "./useSession.js";
import { currentTheme, type Identity, type Theme } from "./storage.js";
import "./notebook.css";

type Prep = { key: string; phase: "working" | "ready" | "error"; msg?: string };

export function NotebookPanel({
  sid,
  invite,
  path,
  lane,
  cwd,
  state,
  send,
  identity,
  shown,
}: {
  sid: string;
  invite: string;
  path: string;
  /** The lane whose change last touched this file, when the session knows one. */
  lane?: string;
  cwd?: string | null;
  state: SessionState;
  send: Send;
  identity: Identity;
  shown?: boolean;
}) {
  const conn = useJupyter(identity);
  const [prep, setPrep] = useState<Prep | null>(null);
  const [attempt, setAttempt] = useState(0);
  const prepRef = useRef(prep);
  prepRef.current = prep;
  const shownOn = shown !== false;
  const desktop = typeof window !== "undefined" && !!window.acodeDesktop;
  // ACode's theme as showing (storage.ts currentTheme reads the class back): JupyterLab follows it below.
  const [theme, setTheme] = useState<Theme>(() => currentTheme());
  useEffect(() => {
    const watch = new MutationObserver(() => setTheme(currentTheme()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => watch.disconnect();
  }, []);

  const lanes = useMemo(() => [...new Set([lane, ...Object.keys(state.engines ?? {})].filter((x): x is string => !!x))], [lane, state.engines]);

  /* Pick up a connection made or changed in Plugins while a notebook tab was already showing. */
  useEffect(() => {
    if (shownOn && identity) void jupyterRefresh(identity);
  }, [shownOn, identity]);

  const readText = useCallback(async (): Promise<string | null> => {
    let firstErr = "";
    for (const l of lanes) {
      try {
        const r = (await fetch(`/api/sessions/${encodeURIComponent(sid)}/repo?op=read&raw=1&path=${encodeURIComponent(path)}&invite=${encodeURIComponent(invite)}${l ? `&lane=${encodeURIComponent(l)}` : ""}`).then((x) => x.json())) as { output?: string; error?: string };
        if (!r.error) return r.output ?? "";
        // A notebook a runner still calls "not a text file" exists all the same: the probe only asks existence.
        if (isNotebookPath(path) && /isn't a text file/.test(r.error)) return "";
        if (!/^There's no file at /.test(r.error) && !firstErr) firstErr = r.error;
      } catch (e) {
        if (!firstErr) firstErr = e instanceof Error ? e.message : "Couldn't read the notebook.";
      }
    }
    if (firstErr) throw new Error(firstErr);
    return null;
  }, [sid, invite, path, lanes]);

  const rel = useMemo(() => jupyterRelativePath(conn.rootDir, cwd, path), [conn.rootDir, cwd, path]);
  const abs = useMemo(() => `${String(cwd ?? "").replace(/\\/g, "/").replace(/\/+$/, "")}/${path.replace(/\\/g, "/").replace(/^\/+/, "")}`, [cwd, path]);
  const needsReroot = !!(conn.connected && conn.managed && rel === null && cwd);
  const outside = !!(conn.connected && !conn.managed && rel === null && cwd);
  const url = useMemo(
    () => (conn.connected && conn.url && rel !== null && rel !== "" ? jupyterLabUrl(conn.url, conn.token ?? "", rel) : null),
    [conn.connected, conn.url, conn.token, rel],
  );
  const key = url ? `${conn.url}|${rel}|${path}|${theme}` : "";

  /* A project outside the managed server's root: restart ACode's own server once on a root that covers the file. */
  useEffect(() => {
    if (!needsReroot) return;
    let live = true;
    setPrep({ key: `reroot|${abs}`, phase: "working", msg: "Opening this folder in JupyterLab…" });
    hostApi(identity, "/api/runner/jupyter.start", { method: "POST", body: JSON.stringify({ rootDir: jupyterVolumeRoot(abs) }) })
      .then(() => jupyterRefresh(identity))
      .catch((e: unknown) => {
        if (live) setPrep({ key: `reroot|${abs}`, phase: "error", msg: e instanceof Error ? e.message : "Couldn't open this folder in JupyterLab." });
      });
    return () => {
      live = false;
    };
  }, [needsReroot, abs, identity, attempt]);

  /* Make sure the file exists (a starter notebook is created empty) before handing the tab to JupyterLab. */
  useEffect(() => {
    if (!conn.connected || !url || needsReroot || rel === null) return;
    const have = prepRef.current;
    if (have?.key === key) return;
    let live = true;
    setPrep({ key, phase: "working", msg: "Opening in JupyterLab…" });
    void (async () => {
      try {
        const text = await readText();
        if (text === null) {
          const r = send ? await send({ type: "folder.write", path, content: serializeNotebook(newNotebook()), quiet: true }) : { ok: false, error: "Not connected" };
          if (!r.ok) throw new Error(r.error ?? "Couldn't create the notebook.");
        }
        // JupyterLab wears ACode's theme: set from the runner before the frame loads (a toggle re-keys this prep,
        // so the frame reloads dark or light). A server that refuses the setting still opens, in its own theme.
        await hostApi(identity, "/api/runner/jupyter.theme", { method: "POST", body: JSON.stringify({ theme }) }).catch(() => undefined);
        if (live) setPrep({ key, phase: "ready" });
      } catch (e) {
        if (live) setPrep({ key, phase: "error", msg: e instanceof Error ? e.message : "Couldn't open this notebook." });
      }
    })();
    return () => {
      live = false;
    };
  }, [conn.connected, url, needsReroot, rel, key, path, send, readText, attempt, theme, identity]);

  const readyNow = !!key && prep?.key === key && prep.phase === "ready";

  /* The notebook on screen is the agents' notebook: the runner points their MCP tools at it (its default notebook,
     DOCUMENT_ID, token included), so "work in Jupyter" lands here, not on some other notebook the agent finds. */
  useEffect(() => {
    if (!readyNow || !rel) return;
    void hostApi(identity, "/api/runner/jupyter.open", { method: "POST", body: JSON.stringify({ path: rel }) }).catch(() => undefined);
  }, [readyNow, rel, identity]);

  const openAsText = useCallback(() => {
    openTab({ sid, spec: { kind: "file", key: path }, where: "beside" });
  }, [sid, path]);

  const openPlugins = () => {
    history.pushState(null, "", "/?view=mcp");
    dispatchEvent(new PopStateEvent("popstate"));
  };

  const base = path.split(/[\\/]/).pop() ?? path;
  const retry = () => {
    setPrep(null);
    setAttempt((n) => n + 1);
  };

  if (!conn.connected)
    return (
      <div className="nb">
        <div className="nb-card">
          <span className="nb-logo">
            <Icon name="notebook" size={40} />
          </span>
          <h2>Notebooks open in JupyterLab</h2>
          <p>
            Connect Jupyter once in Plugins and <code>{base}</code> opens in JupyterLab itself — the real Jupyter interface, right inside this tab.
          </p>
          <div className="nb-actions">
            <button type="button" className="nb-btn nb-primary" onClick={openPlugins}>
              Connect Jupyter in Plugins
            </button>
            <button type="button" className="nb-btn" onClick={openAsText}>
              Open as text
            </button>
          </div>
        </div>
      </div>
    );

  if (outside)
    return (
      <div className="nb">
        <div className="nb-card">
          <span className="nb-logo">
            <Icon name="notebook" size={40} />
          </span>
          <h2>This notebook is outside your Jupyter server</h2>
          <p>
            Your server only opens files under <code>{conn.rootDir ?? "its root folder"}</code>. Start Jupyter from this notebook's folder, or disconnect it in Plugins and let ACode start its own server.
          </p>
          <div className="nb-actions">
            <button type="button" className="nb-btn" onClick={openAsText}>
              Open as text
            </button>
          </div>
        </div>
      </div>
    );

  const ready = readyNow;
  if (!ready) {
    const failed = prep?.phase === "error";
    return (
      <div className="nb">
        <div className="nb-card">
          <span className="nb-logo">
            <Icon name="notebook" size={36} />
          </span>
          <h2>{failed ? "Couldn't open JupyterLab" : "Opening JupyterLab…"}</h2>
          <p className={failed ? "nb-err" : "nb-dim"} role={failed ? "alert" : "status"}>
            {prep?.msg ?? "Opening in JupyterLab…"}
          </p>
          {failed && (
            <div className="nb-actions">
              <button type="button" className="nb-btn nb-primary" onClick={retry}>
                Try again
              </button>
              <button type="button" className="nb-btn" onClick={openAsText}>
                Open as text
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="nb nb-live">
      {desktop ? (
        <webview key={`${url}|${attempt}`} className="nb-frame" src={url!} partition="persist:preview" />
      ) : (
        <iframe
          key={`${url}|${attempt}`}
          className="nb-frame"
          src={url!}
          title={`JupyterLab — ${base}`}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals"
          referrerPolicy="no-referrer"
          allow="clipboard-read; clipboard-write"
        />
      )}
    </div>
  );
}
