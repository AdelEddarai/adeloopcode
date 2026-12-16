/**
 * The notebook tab (tab-bodies.tsx, kind "notebook"): a real notebook environment framed on the tab — JupyterLab or
 * Marimo, whichever the person picked (notebook-env.ts) — with its own cells, menus, kernel and outputs, served by
 * the server connected in Plugins. An .ipynb click, the views menu's item or the starter file lands here. Jupyter
 * opens a starter .ipynb (created empty first); Marimo opens a .py notebook, created from its own template when the
 * starter doesn't exist yet.
 *
 * The environment switch sits on the tab's own bar, so choosing is one press wherever a notebook is open. Jupyter
 * cannot open Marimo's .py notebooks and Marimo cannot open .ipynb files: each tab says so plainly, and a Jupyter
 * notebook offers a real `marimo convert` (the original kept) to open it in Marimo.
 *
 * Both environments wear ACode's theme: Jupyter's own theme setting or Marimo's private config is written from the
 * runner before the frame loads, and a theme toggle re-keys the frame. Opening a Jupyter notebook also tells the
 * runner (jupyter.open) so the agents' MCP default is the notebook on screen. Marimo needs no such report: its
 * notebooks are the Python files agents already edit, and its server watches them (`--watch`), streaming the agent's
 * changes into the editor; its MCP names the open session and runs code in that kernel.
 *
 * The server can only open files under its root: when a project lives outside it (another drive), ACode's own managed
 * server is restarted once on a root that covers the file. A server the person runs themselves is used as it is.
 * Loaded only when a notebook opens; the page itself is a webview in the desktop app and an iframe in the browser.
 *
 * Returning to a notebook tab is meant to be instant: a prepared tab is remembered by its URL (prep below), and a
 * managed server left running is started again without a trip through Plugins — no repeated probes or theme writes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SessionState } from "../session/projection.js";
import { isMarimoNotebook, isNotebookPath, jupyterLabUrl, jupyterRelativePath, jupyterVolumeRoot, marimoEditUrl, newMarimoNotebook, newNotebook, serializeNotebook } from "../notebook.js";
import { jupyterRefresh, jupyterSetCached, useJupyter, type JupyterConn } from "./jupyter-state.js";
import { marimoRefresh, marimoSetCached, useMarimo, type MarimoConn } from "./marimo-state.js";
import { setNotebookEnv, useNotebookEnv } from "./notebook-env.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import { openTab } from "./tab-open.js";
import type { Send } from "./useSession.js";
import { currentTheme, type Identity, type Theme } from "./storage.js";
import "./notebook.css";

type Prep = { key: string; phase: "working" | "ready" | "error"; msg?: string; bad?: "not-marimo" | "marimo-in-jupyter" };

/** Tabs prepared in this run, by URL: coming back to one skips the existence probe and the theme write. */
const readyPrep = new Set<string>();
/** Files whose existence (and kind, for the environment guards) is proven, by env|url|path: a theme toggle then
 * re-checks only the theme, not the whole file again. */
const existenceReady = new Set<string>();
/** Files the person explicitly opened in the ill-fitting environment anyway ("Open anyway"), by existence key. */
const forceOpen = new Set<string>();
/** The theme last written per environment (a toggle back has to write again). */
const themeSet: Record<string, string> = {};
/** Notebooks already reported to the agents (Jupyter's DOCUMENT_ID), by server + path. */
const openedRel = new Set<string>();
/** Managed servers already started by a tab, so a failing one doesn't retry on every redraw. */
const autoTried = new Set<string>();

const envLabel = (env: "jupyter" | "marimo"): string => (env === "marimo" ? "Marimo" : "JupyterLab");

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
  const env = useNotebookEnv();
  const jup = useJupyter(identity);
  const mar = useMarimo(identity);
  const conn = env === "marimo" ? mar : jup;
  const label = envLabel(env);
  const [prep, setPrep] = useState<Prep | null>(null);
  const [boot, setBoot] = useState<Prep | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [converting, setConverting] = useState(false);
  const [convertErr, setConvertErr] = useState("");
  /** The .py this notebook converts to already exists: the card offers open-existing / new-name / replace. */
  const [convertConflict, setConvertConflict] = useState(false);
  const prepRef = useRef(prep);
  prepRef.current = prep;
  const frameRef = useRef<unknown>(null);
  const shownOn = shown !== false;
  const desktop = typeof window !== "undefined" && !!window.acodeDesktop;
  // ACode's theme as showing (storage.ts currentTheme reads the class back): both environments follow it below.
  const [theme, setTheme] = useState<Theme>(() => currentTheme());
  useEffect(() => {
    const watch = new MutationObserver(() => setTheme(currentTheme()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => watch.disconnect();
  }, []);

  const lanes = useMemo(() => [...new Set([lane, ...Object.keys(state.engines ?? {})].filter((x): x is string => !!x))], [lane, state.engines]);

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
  /** A Jupyter notebook cannot be Marimo's file: the tab offers the real conversion instead of a broken frame. */
  const convert = env === "marimo" && isNotebookPath(path);
  const url = useMemo(
    () =>
      conn.connected && conn.url && rel !== null && rel !== "" && !convert
        ? env === "marimo"
          ? marimoEditUrl(conn.url, conn.token ?? "", rel)
          : jupyterLabUrl(conn.url, conn.token ?? "", rel)
        : null,
    [conn.connected, conn.url, conn.token, rel, env, convert],
  );
  const key = url ? `${env}|${url}|${rel}|${path}|${theme}` : "";
  /** The proof-of-existence half of `key` (no theme): what a theme toggle can skip re-proving. */
  const existKey = url ? `${env}|${url}|${rel}|${path}` : "";

  /* A managed server saved from an earlier run (or closed in Plugins) is started again on the way in, not a trip to
     Plugins: one start, in the background, and the tab waits on its own stage. */
  const autoKey = `${env}|${conn.url ?? ""}`;
  useEffect(() => {
    if (!shownOn || conn.connected || !conn.url || conn.managed === false) return;
    if (autoTried.has(autoKey)) return;
    autoTried.add(autoKey);
    setBoot({ key: autoKey, phase: "working", msg: `Starting ${label}…` });
    /* One boot, on the right root: Marimo always gets the project folder (its file explorer then shows the
       project, not the whole drive it otherwise roots at); Jupyter gets the file's volume root when the saved
       root doesn't cover the file — otherwise it boots wide of the project and the reroot below boots it all
       over again. A root already covering the file is reused by the runner without a restart. */
    hostApi(identity, `/api/runner/${env}.start`, {
      method: "POST",
      body: JSON.stringify(env === "marimo" ? (cwd ? { rootDir: cwd } : {}) : rel === null && cwd ? { rootDir: jupyterVolumeRoot(abs) } : {}),
    })
      .then((raw) => {
        // The start's own answer is the connection: apply it instead of re-probing the server we just started.
        const info = raw as { connected?: boolean } | null;
        if (info?.connected) return env === "marimo" ? marimoSetCached(identity, info as MarimoConn) : jupyterSetCached(identity, info as JupyterConn);
        return env === "marimo" ? marimoRefresh(identity) : jupyterRefresh(identity);
      })
      .then(() => setBoot(null))
      .catch((e: unknown) => {
        // A failure here is worth one retry on the next visit (a port freed, a slow first boot): don't remember it.
        autoTried.delete(autoKey);
        setBoot({ key: autoKey, phase: "error", msg: e instanceof Error ? e.message : `Couldn't start ${label}.` });
      });
  }, [shownOn, conn.connected, conn.url, conn.managed, autoKey, env, identity, label, attempt, abs, rel, cwd]);

  /* A project outside the managed server's root: restart ACode's own server once on a root that covers the file.
     Only the tab on screen may move the server: two background tabs on different volumes would otherwise restart
     it back and forth, each flip killing the other's kernels. */
  useEffect(() => {
    if (!needsReroot || !shownOn) return;
    let live = true;
    setPrep({ key: `reroot|${abs}`, phase: "working", msg: `Opening this folder in ${label}…` });
    hostApi(identity, `/api/runner/${env}.start`, { method: "POST", body: JSON.stringify({ rootDir: env === "marimo" && cwd ? cwd : jupyterVolumeRoot(abs) }) })
      .then((raw) => {
        const info = raw as { connected?: boolean } | null;
        if (info?.connected) return env === "marimo" ? marimoSetCached(identity, info as MarimoConn) : jupyterSetCached(identity, info as JupyterConn);
        return env === "marimo" ? marimoRefresh(identity) : jupyterRefresh(identity);
      })
      .catch((e: unknown) => {
        if (live) setPrep({ key: `reroot|${abs}`, phase: "error", msg: e instanceof Error ? e.message : `Couldn't open this folder in ${label}.` });
      });
    return () => {
      live = false;
    };
  }, [needsReroot, shownOn, abs, cwd, identity, attempt, env, label]);

  /* Make sure the file exists (a starter notebook is created for the environment) before handing the tab to it. */
  useEffect(() => {
    if (!conn.connected || !url || needsReroot || rel === null || convert) return;
    /* A tab restored behind another (or in a background group) waits its turn: booting every hidden editor at
       once is seconds of CPU and RAM for notebooks nobody is looking at. Shown, it preps then — in parallel. */
    if (!shownOn) return;
    /* Whether the server already wears this theme (or the theme step doesn't apply: a BYO Marimo keeps its own). */
    const themeDone = !(env === "jupyter" || conn.managed) || themeSet[env] === theme;
    const have = prepRef.current;
    if (have?.key === key && (have.phase !== "ready" || themeDone)) return;
    if (readyPrep.has(key) && themeDone) {
      setPrep({ key, phase: "ready" });
      return;
    }
    let live = true;
    setPrep({ key, phase: "working", msg: `Opening in ${label}…` });
    void (async () => {
      try {
        /* The theme write doesn't depend on the file probe, so it runs beside it instead of after it: the tab
           waits for the slower of the two, not both in turn. A refusal still opens the notebook. */
        const themeOp =
          themeSet[env] !== theme && (env === "jupyter" || conn.managed)
            ? hostApi(identity, `/api/runner/${env === "marimo" ? "marimo" : "jupyter"}.theme`, { method: "POST", body: JSON.stringify({ theme }) })
                .then(() => (themeSet[env] = theme))
                .catch(() => undefined)
            : Promise.resolve();
        if (!existenceReady.has(existKey)) {
          const text = await readText();
          if (text === null) {
            const content = env === "marimo" ? newMarimoNotebook() : serializeNotebook(newNotebook());
            const r = send ? await send({ type: "folder.write", path, content, quiet: true }) : { ok: false, error: "Not connected" };
            if (!r.ok) throw new Error(r.error ?? "Couldn't create the notebook.");
          } else if (env === "marimo" && !isMarimoNotebook(text) && !forceOpen.has(existKey)) {
            // Marimo would rewrite a plain script in its own format on save: don't hand it one unasked.
            if (live) setPrep({ key, phase: "error", bad: "not-marimo", msg: `This Python file isn't a Marimo notebook.` });
            return;
          } else if (env === "jupyter" && /\.py$/i.test(path) && isMarimoNotebook(text) && !forceOpen.has(existKey)) {
            // JupyterLab would open a Marimo notebook as plain text, away from its cells: say so, and let the person choose.
            if (live) setPrep({ key, phase: "error", bad: "marimo-in-jupyter", msg: `This is a Marimo notebook, not a Jupyter one.` });
            return;
          }
          existenceReady.add(existKey);
        }
        // JupyterLab/Marimo wear ACode's theme: set from the runner before the frame loads (a toggle re-keys this
        // prep, so the frame reloads dark or light). Marimo reads its theme from the config home ACode gives the server
        // it starts, so a server the person runs themselves keeps its own theme.
        await themeOp;
        readyPrep.add(key);
        if (live) setPrep({ key, phase: "ready" });
      } catch (e) {
        if (live) setPrep({ key, phase: "error", msg: e instanceof Error ? e.message : "Couldn't open this notebook." });
      }
    })();
    return () => {
      live = false;
    };
  }, [conn.connected, conn.managed, url, needsReroot, rel, key, path, send, readText, attempt, theme, identity, env, label, convert, shownOn]);

  const readyNow = !!key && prep?.key === key && prep.phase === "ready";

  /* The framed editor must not be throttled into a dead session while its pane (or its whole session, kept
     hidden by App) is put away: Chromium throttles timers in backgrounded pages, the editor's socket heartbeat
     lapses, and on return it reloads and restarts its kernel from scratch. Electron switches that off per guest
     (the desktop app; a browser iframe has no such switch, but there the pane likewise stays laid out). */
  useEffect(() => {
    if (!desktop || !readyNow) return;
    const wv = frameRef.current as {
      getWebContents?: () => { setBackgroundThrottling?: (allowed: boolean) => void };
      addEventListener: (n: string, f: () => void) => void;
      removeEventListener: (n: string, f: () => void) => void;
    } | null;
    if (!wv?.getWebContents) return;
    const off = () => {
      try {
        wv.getWebContents?.().setBackgroundThrottling?.(false);
      } catch {
        /* the guest doesn't take the switch; the server's session lifetime covers the gap */
      }
    };
    off();
    wv.addEventListener("did-attach", off);
    wv.addEventListener("dom-ready", off);
    return () => {
      wv.removeEventListener("did-attach", off);
      wv.removeEventListener("dom-ready", off);
    };
  }, [desktop, readyNow, url, attempt]);

  /* The notebook on screen is the agents' notebook: the runner points their MCP tools at it (its default notebook,
     DOCUMENT_ID, token included), so "work in Jupyter" lands here, not on some other notebook the agent finds. */
  useEffect(() => {
    if (!readyNow || !rel || env !== "jupyter" || !conn.url) return;
    const k = `${conn.url}|${rel}`;
    if (openedRel.has(k)) return;
    openedRel.add(k);
    void hostApi(identity, "/api/runner/jupyter.open", { method: "POST", body: JSON.stringify({ path: rel }) }).catch(() => openedRel.delete(k));
  }, [readyNow, rel, identity, env, conn.url]);

  /* The Marimo twin: the runner remembers which .py is open so the agents' Marimo tools (marimo-proxy.ts) aim
     their execute/append at this notebook instead of guessing a session. */
  useEffect(() => {
    if (!readyNow || env !== "marimo" || !abs) return;
    const k = `marimo|${abs}`;
    if (openedRel.has(k)) return;
    openedRel.add(k);
    void hostApi(identity, "/api/runner/marimo.open", { method: "POST", body: JSON.stringify({ path: abs }) }).catch(() => openedRel.delete(k));
  }, [readyNow, env, abs, identity]);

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
    if (conn.url) autoTried.delete(autoKey);
    setBoot(null);
    setAttempt((n) => n + 1);
  };

  /** The person's explicit "open it anyway": remembered for this file, so the environment guards don't re-ask. */
  const openAnyway = () => {
    if (existKey) forceOpen.add(existKey);
    retry();
  };

  /* A Jupyter notebook opened in Marimo: convert it (the original kept) and open the .py it makes. When that
     .py already exists (very often the empty Marimo starter), the card stops dead-ending on the refusal and
     offers the three honest ways forward: open the existing file, convert under a new name, or replace it
     (the runner backs the current file up to .bak first). */
  const convertedPath = path.replace(/\.ipynb$/i, ".py");
  const altConvertedPath = path.replace(/\.ipynb$/i, "-converted.py");
  const convertNow = (targetRel: string = convertedPath, overwrite = false) => {
    if (!cwd || converting) return;
    setConverting(true);
    setConvertErr("");
    setConvertConflict(false);
    const to = `${String(cwd).replace(/\\/g, "/").replace(/\/+$/, "")}/${targetRel.replace(/\\/g, "/").replace(/^\/+/, "")}`;
    hostApi<{ ok: boolean; path: string }>(identity, "/api/runner/marimo.convert", { method: "POST", body: JSON.stringify({ from: abs, to, ...(overwrite ? { overwrite: true } : {}) }) })
      .then(() => openTab({ sid, spec: { kind: "notebook", key: targetRel }, where: "beside" }))
      .catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : "The notebook couldn't be converted.";
        if (/already a file at/.test(msg)) setConvertConflict(true);
        else setConvertErr(msg);
      })
      .finally(() => setConverting(false));
  };

  const bar = (
    <div className="nb-bar">
      <span className="nb-bar-file" title={path}>
        {base}
      </span>
      {env === "jupyter" && jup.connected && jup.runtime && jup.runtime !== "local" && (
        <span
          className="nb-runtime"
          title={`Kernels run on ${jup.runtime === "colab" ? "Google Colab" : "Kaggle"}${jup.remote?.host ? ` (${jup.remote.host})` : ""}; notebook files stay on this computer.`}
        >
          {jup.runtime === "colab" ? "Colab" : "Kaggle"}
        </span>
      )}
      <span className="nb-envs" role="group" aria-label="Notebook environment">
        <button type="button" className="nb-env" aria-pressed={env === "jupyter"} onClick={() => setNotebookEnv("jupyter")}>
          Jupyter
        </button>
        <button type="button" className="nb-env" aria-pressed={env === "marimo"} onClick={() => setNotebookEnv("marimo")}>
          Marimo
        </button>
      </span>
      <button type="button" className="nb-bar-link" onClick={openAsText}>
        Open as text
      </button>
    </div>
  );

  const body = () => {
    if (convert) {
      return (
        <div className="nb-body nb-center">
          <div className="nb-card">
            <span className="nb-logo">
              <Icon name="marimo" size={40} />
            </span>
            <h2>Marimo notebooks are Python files</h2>
            <p>
              <code>{base}</code> is a Jupyter notebook. Convert it to <code>{convertedPath.split(/[\\/]/).pop()}</code> and open it in Marimo — the original stays as it is.
            </p>
            {!cwd && <p className="nb-dim">Open this notebook from a project folder to convert it beside itself.</p>}
            {convertConflict && (
              <p className="nb-err" role="alert">
                <code>{convertedPath.split(/[\\/]/).pop()}</code> already exists. Open it as it is, convert this notebook under a new name, or replace it — replacing first keeps the current file as{" "}
                <code>{convertedPath.split(/[\\/]/).pop()}.bak</code>.
              </p>
            )}
            {convertErr && (
              <p className="nb-err" role="alert">
                {convertErr}
              </p>
            )}
            <div className="nb-actions">
              {cwd && !convertConflict && (
                <button type="button" className="nb-btn nb-primary" onClick={() => convertNow()} disabled={converting}>
                  {converting ? "Converting…" : "Convert and open"}
                </button>
              )}
              {convertConflict && (
                <>
                  <button
                    type="button"
                    className="nb-btn nb-primary"
                    onClick={() => openTab({ sid, spec: { kind: "notebook", key: convertedPath }, where: "beside" })}
                    disabled={converting}
                  >
                    Open existing {convertedPath.split(/[\\/]/).pop()}
                  </button>
                  <button type="button" className="nb-btn" onClick={() => convertNow(altConvertedPath)} disabled={converting}>
                    Convert as {altConvertedPath.split(/[\\/]/).pop()}
                  </button>
                  <button type="button" className="nb-btn" onClick={() => convertNow(convertedPath, true)} disabled={converting}>
                    {converting ? "Converting…" : `Replace ${convertedPath.split(/[\\/]/).pop()}`}
                  </button>
                </>
              )}
              <button type="button" className="nb-btn" onClick={() => setNotebookEnv("jupyter")}>
                Use Jupyter
              </button>
              <button type="button" className="nb-btn" onClick={openAsText}>
                Open as text
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (!conn.connected) {
      if (boot?.phase === "working") {
        return (
          <div className="nb-body nb-center">
            <div className="nb-card">
              <span className="nb-logo">
                <Icon name={env === "marimo" ? "marimo" : "notebook"} size={36} />
              </span>
              <h2>{`Starting ${label}…`}</h2>
              <p className="nb-dim" role="status">
                {boot.msg ?? `Starting ${label}…`}
              </p>
            </div>
          </div>
        );
      }
      return (
        <div className="nb-body nb-center">
          <div className="nb-card">
            <span className="nb-logo">
              <Icon name={env === "marimo" ? "marimo" : "notebook"} size={40} />
            </span>
            <h2>{`Notebooks open in ${label}`}</h2>
            <p>
              Connect {env === "marimo" ? "Marimo" : "Jupyter"} once in Plugins and <code>{base}</code> opens in {label} itself — the real interface, right inside this tab.
            </p>
            <p className="nb-dim">One click starts it on this computer; the first connect installs it in the background.</p>
            {env === "jupyter" && jup.error && boot?.phase !== "error" && (
              <p className="nb-err" role="alert">
                {jup.error}
              </p>
            )}
            {boot?.phase === "error" && (
              <p className="nb-err" role="alert">
                {boot.msg}
              </p>
            )}
            <div className="nb-actions">
              <button type="button" className="nb-btn nb-primary" onClick={openPlugins}>
                Connect in Plugins
              </button>
              <button type="button" className="nb-btn" onClick={() => setNotebookEnv(env === "marimo" ? "jupyter" : "marimo")}>
                Use {envLabel(env === "marimo" ? "jupyter" : "marimo")}
              </button>
              {boot?.phase === "error" && (
                <button type="button" className="nb-btn" onClick={retry}>
                  Try starting again
                </button>
              )}
              <button type="button" className="nb-btn" onClick={openAsText}>
                Open as text
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (outside) {
      return (
        <div className="nb-body nb-center">
          <div className="nb-card">
            <span className="nb-logo">
              <Icon name={env === "marimo" ? "marimo" : "notebook"} size={40} />
            </span>
            <h2>This notebook is outside your {env === "marimo" ? "Marimo" : "Jupyter"} server</h2>
            <p>
              Your server only opens files under <code>{conn.rootDir ?? "its root folder"}</code>. Start {env === "marimo" ? "Marimo" : "Jupyter"} from this notebook's folder, or disconnect it in Plugins and let ACode start its own server.
            </p>
            <div className="nb-actions">
              <button type="button" className="nb-btn" onClick={openAsText}>
                Open as text
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (!readyNow) {
      const failed = prep?.phase === "error";
      return (
        <div className="nb-body nb-center">
          <div className="nb-card">
            <span className="nb-logo">
              <Icon name={env === "marimo" ? "marimo" : "notebook"} size={36} />
            </span>
            <h2>{failed ? (prep?.bad === "not-marimo" ? "This isn't a Marimo notebook" : prep?.bad === "marimo-in-jupyter" ? "This is a Marimo notebook" : `Couldn't open ${label}`) : `Opening ${label}…`}</h2>
            <p className={failed ? "nb-err" : "nb-dim"} role={failed ? "alert" : "status"}>
              {prep?.bad === "not-marimo"
                ? `${base} is a plain Python file: Marimo would rewrite it in its own format when it saves. ACode won't do that unless you ask.`
                : prep?.bad === "marimo-in-jupyter"
                  ? `${base} is a Marimo notebook: JupyterLab can only show it as plain text, away from its cells. Open it in Marimo, or use JupyterLab anyway.`
                  : (prep?.msg ?? `Opening in ${label}…`)}
            </p>
            {failed && (
              <div className="nb-actions">
                {prep?.bad === "not-marimo" ? (
                  <button type="button" className="nb-btn nb-primary" onClick={openAnyway}>
                    Open in Marimo anyway
                  </button>
                ) : prep?.bad === "marimo-in-jupyter" ? (
                  <>
                    <button type="button" className="nb-btn nb-primary" onClick={() => setNotebookEnv("marimo")}>
                      Open in Marimo
                    </button>
                    <button type="button" className="nb-btn" onClick={openAnyway}>
                      Use JupyterLab anyway
                    </button>
                  </>
                ) : (
                  <button type="button" className="nb-btn nb-primary" onClick={retry}>
                    Try again
                  </button>
                )}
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
      <div className="nb-body nb-live">
        {desktop ? (
          // A partition of the notebooks' own: Jupyter and Marimo both live on 127.0.0.1 (cookies are per host, not
          // port), so the browser preview's session must not meet theirs, and their sessions persist across restarts.
          <webview key={`${url}|${attempt}`} ref={(el) => (frameRef.current = el)} className="nb-frame" src={url!} partition="persist:notebook" />
        ) : (
          <iframe
            key={`${url}|${attempt}`}
            className="nb-frame"
            src={url!}
            title={`${label} — ${base}`}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals"
            referrerPolicy="no-referrer"
            allow="clipboard-read; clipboard-write"
          />
        )}
      </div>
    );
  };

  return (
    <div className="nb">
      {bar}
      {body()}
    </div>
  );
}
