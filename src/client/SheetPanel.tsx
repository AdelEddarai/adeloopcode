/**
 * The spreadsheet panel (tab-bodies.tsx, kind "sheet"): a workbook as a grid — sheet tabs, a formula bar, cells a
 * person edits and the agent edits beside them, changed cells highlighted against the last seen reading.
 *
 * CSV/TSV are read and written as text through the session's own file APIs (sheet.ts). .xlsx/.xlsm go through the
 * runner's openpyxl ops (engtools.xlsx.*): dump gated by file hash so polling is cheap, writes as typed cell values
 * preserving the workbook's styles (and macros for .xlsm). Loaded only when a sheet opens.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SessionState } from "../session/projection.js";
import { cellRef, changedRefs, colName, csvWorkbook, gridExtent, valueMap, workbookCsv, type WorkbookModel } from "../sheet.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";
import { openTab } from "./tab-open.js";
import type { Send } from "./useSession.js";
import "./surfaces.css";

const MAX_RENDER_ROWS = 120;
const MAX_RENDER_COLS = 32;

const emptyWb = (): WorkbookModel => ({ sheets: [{ name: "Sheet1", cells: {} }], active: "Sheet1" });

const baselinesOf = (wb: WorkbookModel): Record<string, Record<string, string>> =>
  Object.fromEntries(wb.sheets.map((s) => [s.name, valueMap(s)]));

/** A cell's wire value for Excel: numbers as numbers, formulas as formulas, empty as a clear. */
function wireValue(raw: string): string | number | boolean | null {
  if (raw === "") return null;
  if (raw.startsWith("=")) return raw;
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(raw)) return Number(raw);
  if (/^(true|false)$/i.test(raw)) return raw.toLowerCase() === "true";
  return raw;
}

interface DumpResult {
  changed: boolean;
  hash?: string;
  truncated?: boolean;
  workbook?: WorkbookModel;
}

export function SheetPanel({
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
  lane?: string;
  cwd?: string | null;
  state: SessionState;
  send: Send;
  identity: Identity;
  shown?: boolean;
}) {
  const isCsv = /\.(csv|tsv)$/i.test(path);
  const sep = /\.tsv$/i.test(path) ? "\t" : ",";
  const [wb, setWb] = useState<WorkbookModel | null>(null);
  const [baseline, setBaseline] = useState<Record<string, Record<string, string>>>({});
  const [wasMissing, setMissing] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [err, setErr] = useState("");
  const [active, setActive] = useState("Sheet1");
  const [dirty, setDirty] = useState<Record<string, string[]>>({});
  const [focused, setFocused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const wbRef = useRef<WorkbookModel | null>(null);
  wbRef.current = wb;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const hashRef = useRef<string | undefined>(undefined);
  const lastText = useRef<string | null>(null);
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
        if (!firstErr) firstErr = e instanceof Error ? e.message : "Couldn't read the spreadsheet.";
      }
    }
    if (firstErr) throw new Error(firstErr);
    return null;
  }, [sid, invite, path, lanes]);

  const dump = useCallback(
    async (sinceHash?: string): Promise<DumpResult> => {
      if (!cwd) throw new Error("This session has no folder on this computer, so its spreadsheets can't be read here.");
      return hostApi<DumpResult>(identity, "/api/runner/engtools.xlsx.dump", { method: "POST", body: JSON.stringify({ cwd, path, ...(sinceHash ? { sinceHash } : {}) }) });
    },
    [cwd, path, identity],
  );

  const adopt = useCallback((fresh: WorkbookModel) => {
    setWb(fresh);
    setBaseline(baselinesOf(fresh));
    setActive((cur) => (fresh.sheets.some((s) => s.name === cur) ? cur : fresh.active));
    setDirty({});
    setMissing(false);
    setErr("");
  }, []);

  /* load once per path */
  useEffect(() => {
    let live = true;
    hashRef.current = undefined;
    lastText.current = null;
    const load = async () => {
      try {
        if (isCsv) {
          const text = await readText();
          if (!live) return;
          if (text === null) {
            setWb(emptyWb());
            setBaseline({});
            setMissing(true);
            return;
          }
          lastText.current = text;
          adopt(csvWorkbook(text, sep));
        } else {
          const r = await dump();
          if (!live) return;
          hashRef.current = r.hash;
          setTruncated(!!r.truncated);
          if (r.workbook) adopt(r.workbook);
        }
      } catch (e) {
        if (!live) return;
        const msg = e instanceof Error ? e.message : "Couldn't read this spreadsheet.";
        if (/^There's no file at /.test(msg)) {
          setWb(emptyWb());
          setBaseline({});
          setMissing(true);
          return;
        }
        setErr(msg);
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the agent edits the file: take its version in, keeping this person's unsaved cells */
  useEffect(() => {
    if (!shownOn || !wb) return;
    const merge = (fresh: WorkbookModel) => {
      const d = dirtyRef.current;
      const dirtyAny = Object.values(d).some((refs) => refs.length);
      if (!dirtyAny) {
        setWb(fresh);
        return;
      }
      const local = wbRef.current;
      if (!local) return setWb(fresh);
      setWb({
        ...fresh,
        sheets: fresh.sheets.map((s) => {
          const refs = new Set(d[s.name] ?? []);
          if (!refs.size) return s;
          const localSheet = local.sheets.find((x) => x.name === s.name);
          const cells = { ...s.cells };
          for (const ref of refs) {
            const lc = localSheet?.cells[ref];
            if (lc) cells[ref] = lc;
            else delete cells[ref];
          }
          return { ...s, cells };
        }),
      });
    };
    const t = setInterval(() => {
      void (async () => {
        try {
          if (isCsv) {
            const text = await readText();
            if (text === null || text === lastText.current) return;
            lastText.current = text;
            merge(csvWorkbook(text, sep));
          } else {
            const r = await dump(hashRef.current);
            if (!r.changed || !r.workbook) return;
            hashRef.current = r.hash;
            setTruncated(!!r.truncated);
            merge(r.workbook);
          }
        } catch {
          /* a poll that fails is retried next tick; the grid stays as it was */
        }
      })();
    }, 4000);
    return () => clearInterval(t);
  }, [shownOn, !!wb, path]); // eslint-disable-line react-hooks/exhaustive-deps

  const grid = wb?.sheets.find((s) => s.name === active) ?? wb?.sheets[0];
  const changed = useMemo(() => {
    if (!wb || !grid) return new Set<string>();
    return new Set(changedRefs(baseline[grid.name] ?? {}, valueMap(grid)).filter((ref) => !(dirty[grid.name] ?? []).includes(ref)));
  }, [wb, grid, baseline, dirty]);
  const agentEdits = changed.size;
  const dirtyCount = Object.values(dirty).reduce((n, refs) => n + refs.length, 0);

  const editCell = (ref: string, raw: string) => {
    if (!wb || !grid) return;
    setWb({
      ...wb,
      sheets: wb.sheets.map((s) =>
        s.name !== grid.name
          ? s
          : {
              ...s,
              cells: (() => {
                const cells = { ...s.cells };
                if (raw === "") delete cells[ref];
                else if (raw.startsWith("=")) cells[ref] = { v: cells[ref]?.v ?? "", f: raw };
                else cells[ref] = { v: raw };
                return cells;
              })(),
            },
      ),
    });
    setDirty((d) => ({ ...d, [grid.name]: [...new Set([...(d[grid.name] ?? []), ref])] }));
  };

  const save = async () => {
    const cur = wbRef.current;
    if (!cur || saving) return;
    setSaving(true);
    setErr("");
    try {
      if (isCsv) {
        const text = workbookCsv({ ...cur, active }, sep);
        const r = await send({ type: "folder.write", path, content: text, quiet: true });
        if (!r.ok) throw new Error(r.error ?? "Couldn't save the spreadsheet.");
        lastText.current = text;
      } else {
        const cells: { sheet: string; ref: string; value: string | number | boolean | null }[] = [];
        for (const [sheetName, refs] of Object.entries(dirtyRef.current)) {
          const g = cur.sheets.find((s) => s.name === sheetName);
          for (const ref of refs) {
            const cell = g?.cells[ref];
            cells.push({ sheet: sheetName, ref, value: cell ? wireValue(cell.f ?? cell.v) : null });
          }
        }
        if (!cells.length && !wasMissing) return;
        const r = await hostApi<{ hash?: string; ok?: boolean }>(identity, "/api/runner/engtools.xlsx.write", { method: "POST", body: JSON.stringify({ cwd, path, cells: cells.length ? cells : [{ sheet: active, ref: "A1", value: null }] }) });
        if (!r.ok) throw new Error("Excel didn't save.");
        hashRef.current = r.hash;
      }
      setMissing(false);
      setBaseline(baselinesOf(cur));
      setDirty({});
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save the spreadsheet.");
    } finally {
      setSaving(false);
    }
  };

  if (err && !wb)
    return (
      <div className="sh sh-err" role="alert">
        <p>{err}</p>
        <button type="button" className="nb-btn" onClick={() => openTab({ sid, spec: { kind: "file", key: path }, where: "beside" })}>
          Open as text
        </button>
      </div>
    );
  if (!wb || !grid) return <div className="sh sh-wait" aria-label="Reading the spreadsheet" />;

  const extent = gridExtent(grid);
  const rows = Math.min(MAX_RENDER_ROWS, Math.max(15, extent.rows));
  const cols = Math.min(MAX_RENDER_COLS, Math.max(8, extent.cols));
  const focusedCell = focused ? grid.cells[focused] : undefined;
  const base = path.split(/[\\/]/).pop() ?? path;
  const dir = path.slice(0, path.length - base.length);

  return (
    <div className="sh">
      <div className="sh-bar">
        <span className="nb-title" title={path}>
          <Icon name="sheet" size={14} /> {base}
          {dir && <span className="nb-dir">{dir}</span>}
        </span>
        {wasMissing && <span className="nb-chip">New spreadsheet — not saved yet</span>}
        {agentEdits > 0 && (
          <span className="nb-chip nb-chip-agent">
            Agent edited {agentEdits} {agentEdits === 1 ? "cell" : "cells"}
            <button type="button" className="nb-chip-btn" onClick={() => setBaseline(baselinesOf(wb))}>
              Accept
            </button>
          </span>
        )}
        <span className="nb-sp" />
        <button type="button" className="nb-btn" onClick={() => void save()} disabled={!dirtyCount && !wasMissing} title="Save spreadsheet">
          {saving ? "Saving…" : wasMissing ? "Save spreadsheet" : "Save"}
        </button>
      </div>
      <div className="sh-formula" aria-live="polite">
        {focused ? (
          <>
            <span className="sh-ref">{focused}</span>
            <span className="sh-ftext">{focusedCell?.f ?? focusedCell?.v ?? ""}</span>
          </>
        ) : (
          <span className="sh-fdim">Select a cell to see its formula</span>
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
      <div className="sh-scroll">
        <table className="sh-grid">
          <thead>
            <tr>
              <th className="sh-corner" aria-hidden="true" />
              {Array.from({ length: cols }, (_, c) => (
                <th key={c} className="sh-colhead">
                  {colName(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, r) => (
              <tr key={r}>
                <th className="sh-rowhead">{r + 1}</th>
                {Array.from({ length: cols }, (_, c) => {
                  const ref = cellRef(r, c);
                  const cell = grid.cells[ref];
                  const isFocused = focused === ref;
                  const value = isFocused ? (cell?.f ?? cell?.v ?? "") : (cell?.v ?? "");
                  return (
                    <td key={c} className={`sh-td${changed.has(ref) ? " is-agent" : ""}${(dirty[grid.name] ?? []).includes(ref) ? " is-dirty" : ""}`}>
                      <input
                        className="sh-cell"
                        value={value}
                        aria-label={`Cell ${ref}`}
                        onFocus={(e) => {
                          setFocused(ref);
                          e.target.select();
                        }}
                        onChange={(e) => editCell(ref, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                        }}
                        onBlur={() => setFocused((cur) => (cur === ref ? null : cur))}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {(extent.rows > MAX_RENDER_ROWS || extent.cols > MAX_RENDER_COLS || truncated) && (
          <p className="sh-note">Showing the first {rows} rows and {cols} columns — the file holds more; ask the agent for a slice, or save and reopen a smaller range.</p>
        )}
      </div>
      <div className="sh-tabs" role="tablist" aria-label="Sheets">
        {wb.sheets.map((s) => (
          <button key={s.name} type="button" role="tab" aria-selected={s.name === grid.name} className={`sh-tab${s.name === grid.name ? " on" : ""}`} onClick={() => setActive(s.name)}>
            {s.name}
            {(dirty[s.name] ?? []).length > 0 && <span className="sh-dot" aria-label="unsaved edits" />}
          </button>
        ))}
        <span className="sh-hint">{isCsv ? "CSV — edits save as text" : "Excel — edits save into the workbook"}</span>
      </div>
    </div>
  );
}
