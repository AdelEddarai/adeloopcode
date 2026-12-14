/**
 * The notebook panel (tab-bodies.tsx, kind "notebook"): an .ipynb as cells — code in the app's CodeMirror editor,
 * markdown rendered, outputs under the cell that made them — run on a real local Jupyter kernel (jupyter-client.ts)
 * and saved through the session's own file write (folder.write, as FileView saves).
 *
 * The agent stays first-class here: coding tools edit the file on disk (and, when Jupyter is connected in Plugins,
 * through its live kernel over MCP), and the panel re-reads it while showing, marking cells whose source changed
 * since it was last seen whole with their line diff inline — agent edits read as edits, not as a new JSON file.
 * Loaded only when a notebook opens; CodeMirror and the markdown stack ride this chunk, never the first load.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SessionState } from "../session/projection.js";
import { cellKey, diffCells, kernelNameOf, newNotebook, parseNotebook, serializeNotebook, stripAnsi, type CellDiff, type NbCell, type NbDoc, type NbOutput } from "../notebook.js";
import { JupyterClient, type KernelConnection, type KernelSpecInfo } from "./jupyter-client.js";
import { useJupyter } from "./jupyter-state.js";
import { Icon } from "./icons.js";
import { openOutside } from "./openOutside.js";
import type { Identity } from "./storage.js";
import { openTab } from "./tab-open.js";
import type { Send } from "./useSession.js";
import "./notebook.css";

const MirrorEditor = lazy(() => import("./mirror-editor.js"));
const MarkdownDoc = lazy(() => import("./MarkdownDoc.js").then((m) => ({ default: m.MarkdownDoc })));

const cloneCells = (cells: NbCell[]): NbCell[] => JSON.parse(JSON.stringify(cells)) as NbCell[];

/** Notebook HTML output without its teeth: scripts, frames and handlers stripped, the table it usually is kept. */
function cleanHtml(html: string): string {
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script, style, iframe, object, embed, form, link, meta, base").forEach((el) => el.remove());
    doc.querySelectorAll("*").forEach((el) => {
      for (const attr of [...el.attributes]) {
        const name = attr.name.toLowerCase();
        if (name.startsWith("on") || ((name === "href" || name === "src") && /^\s*javascript:/i.test(attr.value))) el.removeAttribute(attr.name);
      }
    });
    return doc.body.innerHTML;
  } catch {
    return "";
  }
}

type KernelState = "off" | "starting" | "idle" | "busy" | "dead";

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
  /** The lane whose change last touched this file, when the session knows one (diffCells lane, tab-bodies). */
  lane?: string;
  cwd?: string | null;
  state: SessionState;
  send: Send;
  identity: Identity;
  shown?: boolean;
}) {
  const conn = useJupyter(identity);
  const [doc, setDoc] = useState<NbDoc | null>(null);
  const [baseline, setBaseline] = useState<NbCell[]>([]);
  const [dirty, setDirty] = useState<string[]>([]);
  const [missing, setMissing] = useState(false);
  const [err, setErr] = useState("");
  const [kernel, setKernel] = useState<KernelState>("off");
  const [running, setRunning] = useState<number | null>(null);
  const [specs, setSpecs] = useState<KernelSpecInfo[]>([]);
  const [kernelName, setKernelName] = useState<string | null>(null);
  const [editingMd, setEditingMd] = useState<number[]>([]);
  const [busyMsg, setBusyMsg] = useState("");

  const docRef = useRef<NbDoc | null>(null);
  docRef.current = doc;
  const dirtyRef = useRef<string[]>(dirty);
  dirtyRef.current = dirty;
  const lastText = useRef<string | null>(null);
  const clientRef = useRef<JupyterClient | null>(null);
  const connRef = useRef<KernelConnection | null>(null);
  const kernelIdRef = useRef<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const shownOn = shown !== false;

  const lanes = useMemo(() => [...new Set([lane, ...Object.keys(state.engines ?? {})].filter((x): x is string => !!x))], [lane, state.engines]);

  const readText = useCallback(async (): Promise<string | null> => {
    let firstErr = "";
    for (const l of lanes) {
      try {
        const r = (await fetch(`/api/sessions/${encodeURIComponent(sid)}/repo?op=read&raw=1&path=${encodeURIComponent(path)}&invite=${encodeURIComponent(invite)}${l ? `&lane=${encodeURIComponent(l)}` : ""}`).then((x) => x.json())) as { output?: string; error?: string };
        if (!r.error) return r.output ?? "";
        if (!/^There's no file at /.test(r.error) && !firstErr) firstErr = r.error;
      } catch (e) {
        if (!firstErr) firstErr = e instanceof Error ? e.message : "Couldn't read the notebook.";
      }
    }
    if (firstErr) throw new Error(firstErr);
    return null;
  }, [sid, invite, path, lanes]);

  const adopt = useCallback((fresh: NbDoc, text: string) => {
    lastText.current = text;
    setDoc(fresh);
    setBaseline(cloneCells(fresh.cells));
    setDirty([]);
    setMissing(false);
    setErr("");
  }, []);

  /* load once (and reload when the path changes) */
  useEffect(() => {
    let live = true;
    lastText.current = null;
    readText()
      .then((text) => {
        if (!live) return;
        if (text === null) {
          const fresh = newNotebook();
          setDoc(fresh);
          setBaseline([]);
          setMissing(true);
          return;
        }
        try {
          adopt(parseNotebook(text), text);
        } catch (e) {
          setErr(e instanceof Error ? e.message : "Couldn't read this notebook.");
        }
      })
      .catch((e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the agent edits the file on disk: take its version in (keeping this person's unsaved cells), diffs against the baseline */
  useEffect(() => {
    if (!shownOn || !doc) return;
    const t = setInterval(() => {
      void readText()
        .then((text) => {
          if (text === null || text === lastText.current) return;
          let fresh: NbDoc;
          try {
            fresh = parseNotebook(text);
          } catch {
            return;
          }
          lastText.current = text;
          const dirtyNow = dirtyRef.current;
          if (!dirtyNow.length) {
            setDoc(fresh);
            return;
          }
          setDoc({
            ...fresh,
            cells: fresh.cells.map((c, i) => {
              const k = cellKey(c, i);
              const local = docRef.current?.cells.find((lc, li) => cellKey(lc, li) === k);
              return dirtyNow.includes(k) && local ? { ...c, source: local.source, execution_count: local.execution_count, outputs: local.outputs } : c;
            }),
          });
        })
        .catch(() => undefined);
    }, 3000);
    return () => clearInterval(t);
  }, [shownOn, !!doc, path]); // eslint-disable-line react-hooks/exhaustive-deps

  const diffs: CellDiff[] = useMemo(() => (doc ? diffCells(baseline, doc.cells) : []), [baseline, doc]);
  const agentEdits = diffs.filter((d, i) => d.status !== "same" && !dirty.includes(cellKey(doc!.cells[i]!, i))).length;

  const saveDoc = useCallback(
    async (d: NbDoc | null = docRef.current): Promise<boolean> => {
      if (!d || !send) return false;
      const text = serializeNotebook(d);
      const r = await send({ type: "folder.write", path, content: text, quiet: true });
      if (!r.ok) {
        setErr(r.error ?? "Couldn't save the notebook. Check the machine is still connected, then try again.");
        return false;
      }
      lastText.current = text;
      setMissing(false);
      setBaseline(cloneCells(d.cells));
      setDirty([]);
      setErr("");
      return true;
    },
    [path, send],
  );

  const editCell = (i: number, source: string) => {
    setDoc((d) => (d ? { ...d, cells: d.cells.map((c, j) => (j === i ? { ...c, source } : c)) } : d));
    const c = docRef.current?.cells[i];
    if (c) setDirty((cur) => [...new Set([...cur, cellKey(c, i)])]);
  };

  const sessionPath = useCallback((): string => {
    if (conn.rootDir && cwd) {
      const root = conn.rootDir.replace(/\\/g, "/").replace(/\/+$/, "");
      const abs = `${cwd.replace(/\\/g, "/").replace(/\/+$/, "")}/${path}`;
      if (abs.startsWith(`${root}/`)) return abs.slice(root.length + 1);
    }
    return path;
  }, [conn.rootDir, cwd, path]);

  const ensureKernel = useCallback(async (): Promise<KernelConnection> => {
    if (connRef.current && kernelIdRef.current && kernel !== "dead") return connRef.current;
    if (!conn.connected || !conn.url) throw new Error("Connect Jupyter in Plugins first (Customize › Plugins).");
    setKernel("starting");
    setBusyMsg("Starting the kernel…");
    const client = clientRef.current ?? new JupyterClient(conn.url, conn.token ?? "");
    clientRef.current = client;
    const specsRes = await client.kernelspecs().catch(() => ({ default: "python3", specs: [] as KernelSpecInfo[] }));
    setSpecs(specsRes.specs);
    const wanted = kernelName ?? kernelNameOf(docRef.current ?? newNotebook());
    const name = specsRes.specs.some((s) => s.name === wanted) ? wanted : specsRes.default;
    setKernelName(name);
    const s = await client.createSession(sessionPath(), path.split(/[\\/]/).pop() ?? path, name);
    kernelIdRef.current = s.kernelId;
    sessionIdRef.current = s.sessionId;
    const kc = client.connect(s.kernelId);
    connRef.current = kc;
    await kc.ready;
    setKernel("idle");
    setBusyMsg("");
    return kc;
  }, [conn.connected, conn.url, conn.token, kernelName, sessionPath, path, kernel]);

  /* the kernel belongs to this panel: ending the panel ends its session */
  useEffect(
    () => () => {
      connRef.current?.close();
      connRef.current = null;
      const client = clientRef.current;
      if (client && sessionIdRef.current) void client.deleteSession(sessionIdRef.current);
      kernelIdRef.current = null;
      sessionIdRef.current = null;
    },
    [],
  );

  const runCell = useCallback(
    async (i: number): Promise<boolean> => {
      const d = docRef.current;
      const cell = d?.cells[i];
      if (!d || !cell || cell.cell_type !== "code") return true;
      try {
        if (dirtyRef.current.length) await saveDoc(d);
        const kc = await ensureKernel();
        setKernel("busy");
        setRunning(i);
        const res = await kc.execute(cell.source);
        setDoc((cur) =>
          cur
            ? {
                ...cur,
                cells: cur.cells.map((c, j) =>
                  j === i ? { ...c, outputs: res.outputs, execution_count: res.count ?? (typeof c.execution_count === "number" ? c.execution_count + 1 : 1) } : c,
                ),
              }
            : cur,
        );
        setKernel("idle");
        setRunning(null);
        return !res.outputs.some((o) => o.output_type === "error");
      } catch (e) {
        setKernel(connRef.current ? "idle" : "off");
        setRunning(null);
        setErr(e instanceof Error ? e.message : "The kernel didn't answer.");
        return false;
      }
    },
    [ensureKernel, saveDoc],
  );

  const runAll = async () => {
    const d = docRef.current;
    if (!d) return;
    for (let i = 0; i < d.cells.length; i++) {
      if (d.cells[i]!.cell_type !== "code") continue;
      if (!(await runCell(i))) break;
    }
  };

  const restartKernel = async () => {
    const client = clientRef.current;
    const kid = kernelIdRef.current;
    if (!client || !kid) return;
    setBusyMsg("Restarting the kernel…");
    try {
      await client.restartKernel(kid);
      connRef.current?.close();
      const kc = client.connect(kid);
      connRef.current = kc;
      await kc.ready;
      setKernel("idle");
    } catch (e) {
      setKernel("dead");
      setErr(e instanceof Error ? e.message : "The kernel didn't restart.");
    } finally {
      setBusyMsg("");
    }
  };

  const addCell = (cell_type: "code" | "markdown") => {
    const fresh: NbCell =
      cell_type === "code"
        ? { id: `acode-${Date.now().toString(36)}`, cell_type, source: "", metadata: {}, execution_count: null, outputs: [], extra: {} }
        : { id: `acode-${Date.now().toString(36)}`, cell_type, source: "", metadata: {}, extra: {} };
    setDoc((d) => (d ? { ...d, cells: [...d.cells, fresh] } : d));
    setDirty((cur) => [...cur, cellKey(fresh, docRef.current?.cells.length ?? 0)]);
  };

  const deleteCell = (i: number) => {
    const c = docRef.current?.cells[i];
    setDoc((d) => (d ? { ...d, cells: d.cells.filter((_, j) => j !== i) } : d));
    if (c) setDirty((cur) => cur.filter((k) => k !== cellKey(c, i)));
  };

  if (err && !doc)
    return (
      <div className="nb nb-err" role="alert">
        <p>{err}</p>
        <button type="button" className="nb-btn" onClick={() => openTab({ sid, spec: { kind: "file", key: path }, where: "beside" })}>
          Open as text
        </button>
      </div>
    );
  if (!doc) return <div className="nb nb-wait" aria-label="Reading the notebook" />;

  const base = path.split(/[\\/]/).pop() ?? path;
  const dir = path.slice(0, path.length - base.length);
  const canRun = conn.connected;

  return (
    <div className="nb">
      <div className="nb-bar">
        <span className="nb-title" title={path}>
          <Icon name="notebook" size={14} /> {base}
          {dir && <span className="nb-dir">{dir}</span>}
        </span>
        {missing && <span className="nb-chip">New notebook — not saved yet</span>}
        {agentEdits > 0 && (
          <span className="nb-chip nb-chip-agent">
            Agent edited {agentEdits} {agentEdits === 1 ? "cell" : "cells"}
            <button type="button" className="nb-chip-btn" onClick={() => setBaseline(cloneCells(doc.cells))}>
              Accept
            </button>
          </span>
        )}
        <span className="nb-sp" />
        <span className={`nb-kernel is-${kernel}`} title={canRun ? "Jupyter kernel" : "Connect Jupyter in Plugins to run cells"}>
          <i />
          {kernel === "off" ? (canRun ? "Kernel off" : "Jupyter not connected") : kernel === "starting" ? (busyMsg || "Starting…") : kernel === "busy" ? "Running…" : kernel === "dead" ? "Kernel stopped" : "Kernel ready"}
        </span>
        {specs.length > 1 && (
          <select className="nb-spec" value={kernelName ?? kernelNameOf(doc)} onChange={(e) => setKernelName(e.target.value)} aria-label="Kernel" disabled={kernel === "busy" || kernel === "starting"}>
            {specs.map((s) => (
              <option key={s.name} value={s.name}>
                {s.displayName}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="nb-btn" onClick={() => void saveDoc()} disabled={!dirty.length && !missing} title="Save notebook (⌘S in a cell)">
          {missing ? "Save notebook" : "Save"}
        </button>
        <button type="button" className="nb-btn" onClick={() => void runAll()} disabled={!canRun || kernel === "busy" || kernel === "starting"} title={canRun ? "Run all cells" : "Connect Jupyter in Plugins first"}>
          Run all
        </button>
        {kernel === "busy" ? (
          <button
            type="button"
            className="nb-btn"
            onClick={() => {
              const c = clientRef.current;
              if (c && kernelIdRef.current) void c.interruptKernel(kernelIdRef.current);
            }}
          >
            Interrupt
          </button>
        ) : (
          <button type="button" className="nb-btn" onClick={() => void restartKernel()} disabled={!kernelIdRef.current} title="Restart the kernel">
            Restart kernel
          </button>
        )}
        {canRun && conn.url && (
          <button type="button" className="nb-btn" onClick={() => openOutside(`${conn.url}/lab/tree/${sessionPath().split("/").map(encodeURIComponent).join("/")}`)} title="Open this notebook in JupyterLab">
            JupyterLab
          </button>
        )}
      </div>
      {err && (
        <p className="nb-errline" role="alert">
          {err}
          <button type="button" className="nb-chip-btn" onClick={() => setErr("")}>
            Dismiss
          </button>
        </p>
      )}

      <div className="nb-cells">
        {doc.cells.map((cell, i) => {
          const key = cellKey(cell, i);
          const diff = diffs[i];
          const isDirty = dirty.includes(key);
          const isRunning = running === i;
          return (
            <section key={key} className={`nb-cell nb-${cell.cell_type}${diff && diff.status !== "same" && !isDirty ? " nb-changed" : ""}${isRunning ? " is-running" : ""}`}>
              <div className="nb-gutter">
                {cell.cell_type === "code" && (
                  <>
                    <span className="nb-in">In [{cell.execution_count ?? " "}]:</span>
                    <button
                      type="button"
                      className="nb-run"
                      onClick={() => void runCell(i)}
                      disabled={!canRun || running !== null}
                      title={canRun ? "Run cell" : "Connect Jupyter in Plugins to run cells"}
                      aria-label={`Run cell ${i + 1}`}
                    >
                      {isRunning ? "…" : "▶"}
                    </button>
                  </>
                )}
                {cell.cell_type === "markdown" && <span className="nb-mdmark">md</span>}
              </div>
              <div className="nb-main">
                {cell.cell_type === "code" ? (
                  <Suspense fallback={<pre className="nb-src">{cell.source}</pre>}>
                    <MirrorEditor path={`${path}.cell${i}.py`} value={cell.source} onChange={(v) => editCell(i, v)} onSave={() => void saveDoc()} />
                  </Suspense>
                ) : cell.cell_type === "markdown" && !editingMd.includes(i) ? (
                  <div className="nb-md" onDoubleClick={() => setEditingMd((cur) => [...cur, i])} title="Double-click to edit">
                    <Suspense fallback={<pre className="nb-src">{cell.source}</pre>}>
                      <MarkdownDoc text={cell.source || "*Empty markdown cell — double-click to write.*"} path={path} />
                    </Suspense>
                  </div>
                ) : (
                  <Suspense fallback={<textarea className="nb-textarea" value={cell.source} onChange={(e) => editCell(i, e.target.value)} rows={3} aria-label="Cell source" />}>
                    <MirrorEditor
                      path={`${path}.cell${i}.${cell.cell_type === "markdown" ? "md" : "txt"}`}
                      value={cell.source}
                      onChange={(v) => editCell(i, v)}
                      onSave={() => {
                        void saveDoc();
                        setEditingMd((cur) => cur.filter((x) => x !== i));
                      }}
                    />
                  </Suspense>
                )}

                {diff && diff.status === "changed" && !isDirty && (
                  <div className="nb-diff" aria-label="Changed since you last saw this notebook">
                    {diff.rows.map((r, j) =>
                      r.kind === "same" ? null : (
                        <div key={j} className={`nb-diffrow is-${r.kind}`}>
                          <span>{r.kind === "add" ? "+" : "−"}</span>
                          <code>{r.text || " "}</code>
                        </div>
                      ),
                    )}
                  </div>
                )}
                {diff?.status === "added" && !isDirty && <div className="nb-added">New cell from the agent</div>}

                {cell.cell_type === "code" && cell.outputs && cell.outputs.length > 0 && (
                  <div className="nb-outs">
                    {cell.outputs.map((o, j) => (
                      <OutputView key={j} o={o} count={cell.execution_count} first={j === 0} />
                    ))}
                  </div>
                )}
                <div className="nb-cell-acts">
                  {isDirty && <span className="nb-dirty">unsaved</span>}
                  {cell.cell_type === "markdown" && !editingMd.includes(i) && (
                    <button type="button" className="nb-mini" onClick={() => setEditingMd((cur) => [...cur, i])}>
                      Edit
                    </button>
                  )}
                  <button type="button" className="nb-mini" onClick={() => deleteCell(i)} disabled={isRunning} aria-label={`Delete cell ${i + 1}`}>
                    Delete cell
                  </button>
                </div>
              </div>
            </section>
          );
        })}
      </div>

      <div className="nb-add">
        <button type="button" className="nb-btn" onClick={() => addCell("code")}>
          + Code cell
        </button>
        <button type="button" className="nb-btn" onClick={() => addCell("markdown")}>
          + Markdown cell
        </button>
        {!canRun && <span className="nb-note">Connect Jupyter in Plugins (Customize › Plugins) to run cells on a live kernel — viewing, editing and agent diffs work without it.</span>}
      </div>
    </div>
  );
}

function OutputView({ o, count, first }: { o: NbOutput; count?: number | null; first: boolean }) {
  if (o.output_type === "stream") {
    const text = stripAnsi(Array.isArray(o.text) ? o.text.join("") : String(o.text ?? ""));
    if (!text) return null;
    return (
      <div className="nb-out">
        {first && <span className="nb-outlabel">Out:</span>}
        <pre className={`nb-stream${o.name === "stderr" ? " is-err" : ""}`}>{text}</pre>
      </div>
    );
  }
  if (o.output_type === "error") {
    const text = stripAnsi([...(o.traceback ?? []), `${o.ename ?? "Error"}: ${o.evalue ?? ""}`].join("\n"));
    return (
      <div className="nb-out">
        {first && <span className="nb-outlabel">Err:</span>}
        <pre className="nb-error">{text}</pre>
      </div>
    );
  }
  const data = o.data ?? {};
  const html = typeof data["text/html"] === "string" ? data["text/html"] : null;
  const svg = typeof data["image/svg+xml"] === "string" ? (data["image/svg+xml"] as string) : null;
  const png = typeof data["image/png"] === "string" ? data["image/png"] : null;
  const jpg = typeof data["image/jpeg"] === "string" ? data["image/jpeg"] : null;
  if (html) return <div className="nb-out-html" dangerouslySetInnerHTML={{ __html: cleanHtml(html) }} />;
  if (svg) return <div className="nb-out-html" dangerouslySetInnerHTML={{ __html: cleanHtml(svg) }} />;
  if (png || jpg)
    return (
      <div className="nb-out">
        {first && <span className="nb-outlabel">Out[{count ?? " "}]:</span>}
        <img className="nb-img" src={`data:image/${png ? "png" : "jpeg"};base64,${png ?? jpg}`} alt="Cell output" />
      </div>
    );
  const text = data["text/plain"];
  if (typeof text === "string" || Array.isArray(text)) {
    const t = stripAnsi(Array.isArray(text) ? text.join("") : text);
    if (!t) return null;
    return (
      <div className="nb-out">
        {first && <span className="nb-outlabel">Out[{count ?? " "}]:</span>}
        <pre className="nb-stream">{t}</pre>
      </div>
    );
  }
  const json = data["application/json"];
  if (json !== undefined)
    return (
      <pre className="nb-stream">{JSON.stringify(json, null, 2)}</pre>
    );
  return null;
}
