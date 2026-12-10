import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cellNumber, columnType, csvText, mergeEdit, rowIndex, tableOf, type ColumnType, type TableView } from "../artifact-model.js";
import type { ArtifactPresence } from "../artifact-presence.js";
import { Icon, type IconName } from "./icons.js";
import { mateOn } from "./Teammates.js";
import { MenuButton, type MenuItem } from "./ui.js";
import { colourOf, copyText, Cursors, download, fileName, homeMate, InFoot, nameOf, Seg, tintOf, typingIn, useInMore, usePresenceSpots, Who, type KindProps } from "./work-kit.js";

/**
 * A Table (Arun, 2026-11-30: "combine some of them"): one set of rows, seen as a Grid to type in (affectUI Data Table), a Board of
 * cards grouped by status (Delegate Board), a Calendar by date, a Chart, or a Form whose every answer is a row. Changes are saved as
 * the person makes them; a mate setting a cell has its pointer on that cell, the value typing in.
 */

type T = { cols: string[]; rows: string[][] };

const TYPE_ICON: Record<ColumnType, IconName | string> = { text: "file", number: "#", money: "$", percent: "%", date: "clock", status: "check", person: "user", check: "check", link: "link" };
const TYPE_WORD: Record<ColumnType, string> = { text: "Text", number: "Number", money: "Money", percent: "Percent", date: "Date", status: "Status", person: "Person", check: "Checkbox", link: "Link" };

const money = (n: number) => (Number.isInteger(n) ? `$${n.toLocaleString()}` : `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const shortDate = (s: string) => {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s.trim()) ? `${s.trim()}T12:00:00` : s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString([], { month: "short", day: "numeric" });
};
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const isTrue = (v: string) => /^(true|yes|y|x|✓|done|1)$/i.test(v.trim());

/** The column a pointer's cell names, and its row, in the table as it is. */
function cellAt(t: T, cell: { row: string; column: string } | undefined): [number, number] | null {
  if (!cell) return null;
  const r = rowIndex(t, cell.row);
  const c = t.cols.findIndex((x) => x.toLowerCase() === cell.column.trim().toLowerCase());
  return r >= 0 && c >= 0 ? [r, c] : null;
}

export function TableKind(p: KindProps) {
  const t = useMemo(() => tableOf(p.edit.body), [p.edit.body]);
  // One it was made as; one that was a Form (no longer offered) opens as its grid of answers.
  const made = p.a.meta?.view as string | undefined;
  const view: TableView = made === "board" || made === "calendar" || made === "chart" ? made : "grid";
  const types = useMemo(() => t.cols.map((c, j) => columnType(c, t.rows.map((r) => r[j] ?? ""), p.a.meta?.types)), [t, p.a.meta?.types]);
  // The person's own undo and redo, of what they did here: each their change alone, taken back out of the table as it is now, so a
  // mate's rows written since stay. When a mate rewrote that same part, it says so rather than writing over them.
  const past = useRef<{ before: string; after: string }[]>([]);
  const future = useRef<{ before: string; after: string }[]>([]);
  const write = (next: T, now = false) => {
    const after = csvText([next.cols, ...next.rows]);
    past.current = [...past.current, { before: p.edit.body, after }].slice(-50);
    future.current = [];
    p.edit.change(after, { now });
  };
  const back = (from: string, to: string) => {
    const into = mergeEdit(from, to, p.edit.body);
    if (into === null) return (dispatchEvent(new CustomEvent("friday:notice", { detail: "Can't undo that: a mate has changed it since" })), false);
    p.edit.change(into, { now: true });
    return true;
  };
  const undo = () => {
    const x = past.current.pop();
    if (!x) return;
    if (back(x.after, x.before)) future.current.push(x);
  };
  const redo = () => {
    const x = future.current.pop();
    if (!x) return;
    if (back(x.before, x.after)) past.current.push(x);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" || typingIn(e.target)) return;
      // Only where the person is: in the table, or nowhere in particular while it is on screen (not a hidden panel's).
      const table = document.querySelector<HTMLElement>(".art-table");
      const at = e.target instanceof Node && table?.contains(e.target);
      if (!table || (!at && (e.target !== document.body || !table.offsetParent))) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  });
  const setCell = (r: number, c: number, v: string) => {
    if ((t.rows[r]?.[c] ?? "") === v) return;
    const rows = t.rows.map((x) => [...x, ...Array(Math.max(0, t.cols.length - x.length)).fill("")]);
    if (!rows[r]) return;
    rows[r]![c] = v;
    write({ cols: t.cols, rows });
  };
  const addRow = (vals: Record<number, string> = {}) => {
    write({ cols: t.cols, rows: [...t.rows, t.cols.map((_, j) => vals[j] ?? "")] }, true);
    return t.rows.length;
  };
  const tp: TP = { p, t, types, write, setCell, addRow };
  useInMore(() => [
    { label: "CSV", icon: "download" as IconName, onSelect: () => download(`${fileName(p.a.title)}.csv`, p.edit.body, "text/csv") },
    { label: "Copy as a table", hint: "For Sheets or Excel", icon: "copy" as IconName, onSelect: () => copyText([t.cols, ...t.rows].map((r) => r.map(tsvCell).join("\t")).join("\n"), "Copied as a table") },
    { label: "Copy as Markdown", icon: "copy" as IconName, onSelect: () => copyText(mdTable(t), "Copied as Markdown") },
  ]);
  return (
    <div className="art-table" data-view={view}>
      {/* A table is the one thing it was made as, a grid, a board, a calendar, a chart or a form; it isn't switched between them
          (Arun, 2026-11-30: "get rid of these options because it needs to be one dedicated thing"). Its bar holds its own tools. */}
      <div className="art-tbar">
        <span className="art-tbar-end" id="art-tbar-end" />
      </div>
      {view === "board" ? <Board {...tp} /> : view === "calendar" ? <Calendar {...tp} /> : view === "chart" ? <Chart {...tp} /> : <Grid {...tp} />}
    </div>
  );
}

type TP = { p: KindProps; t: T; types: ColumnType[]; write: (t: T, now?: boolean) => void; setCell: (r: number, c: number, v: string) => void; addRow: (vals?: Record<number, string>) => number };

const mdTable = (t: T) => [t.cols, t.cols.map(() => "---"), ...t.rows].map((r) => `| ${r.map((c) => c.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>")).join(" | ")} |`).join("\n");
/** A cell as Sheets and Excel read a pasted one: quoted when it holds a tab, a line break or a quote. */
const tsvCell = (c: string) => (/[\t\n\r"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);

/** The table's end of the view bar, from inside a view. */
function BarEnd({ children }: { children: ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => setEl(document.getElementById("art-tbar-end")), []);
  return el ? <Portal el={el}>{children}</Portal> : null;
}
const Portal = ({ el, children }: { el: HTMLElement; children: ReactNode }) => createPortal(children, el);

/** A value as its column's type shows it. */
function Cell({ v, type }: { v: string; type: ColumnType }) {
  if (!v.trim()) return null;
  if (type === "money") return <>{cellNumber(v) !== null && /^[\s$€£]*-?[\d,.]+\s*$/.test(v) ? money(cellNumber(v)!) : v}</>;
  if (type === "status") return <span className={`art-tint ${tintOf(v)}`}>{v}</span>;
  if (type === "date") return <>{shortDate(v)}</>;
  if (type === "link") return <span className="art-link">{v.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40)}</span>;
  if (type === "person") {
    const lane = laneNamed(v);
    return (
      <span className="art-person">
        {lane ? <Who lane={lane} size={16} /> : /^you$/i.test(v.trim()) ? <span className="art-you" style={{ width: 16, height: 16 }} /> : <span className="art-initial">{v.trim()[0]?.toUpperCase()}</span>}
        {v}
      </span>
    );
  }
  return <>{v}</>;
}

/** A mate's lane by its name, for a person column. */
function laneNamed(name: string): string | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  const el = document.querySelectorAll("[data-lane-name]");
  for (const x of el) if ((x as HTMLElement).dataset.laneName?.toLowerCase() === n) return (x as HTMLElement).dataset.lane ?? null;
  return null;
}

/** Lanes by name, drawn once so person columns can find a mate's face. */
function LaneNames({ mates }: { mates: string[] }) {
  return (
    <span hidden>
      {mates.map((l) => (
        <i key={l} data-lane={l} data-lane-name={mateOn(l)?.name ?? ""} />
      ))}
    </span>
  );
}

/** A row as itself, to find it again after a mate adds or takes out rows above it. */
const keyOf = (row?: readonly string[]) => (row ?? []).join("\u0001");
/** Where a row the person is working on is now: where it was, else wherever it moved, else where it was (it was rewritten). */
function rowAt(t: T, hint: number, key: string): number {
  if (keyOf(t.rows[hint]) === key) return hint;
  const at = t.rows.findIndex((r) => keyOf(r) === key);
  return at >= 0 ? at : hint;
}

// ── Grid ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function Grid({ p, t, types, write, setCell, addRow }: TP) {
  // The cell being typed in, and the rows ticked, held by what the row says (a mate's row added above must not move them).
  const [cur, setCurAt] = useState<{ r: number; c: number; draft: string; key: string } | null>(null);
  const setCur = (x: { r: number; c: number; draft: string } | null) => setCurAt(x && { ...x, key: keyOf(t.rows[x.r]) });
  const curR = cur ? rowAt(t, cur.r, cur.key) : -1;
  const [picked, setSel] = useState<Set<string>>(new Set());
  const sel = useMemo(() => new Set(t.rows.flatMap((r, i) => (picked.has(keyOf(r)) ? [i] : []))), [t, picked]);
  const tick = (i: number, on: boolean) => setSel((s) => { const n = new Set(s); n[on ? "add" : "delete"](keyOf(t.rows[i])); return n; });
  // The cell the arrows are on, one Tab stop for the whole grid.
  const [focus, setFocus] = useState<[number, number]>([0, 0]);
  const [sort, setSort] = useState<{ c: number; dir: 1 | -1 } | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ c: number; v: string } | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLTableElement>(null);
  const order = useMemo(() => {
    let idx = t.rows.map((_, i) => i);
    if (filter?.trim()) idx = idx.filter((i) => t.rows[i]!.some((c) => c.toLowerCase().includes(filter.trim().toLowerCase())));
    if (sort) {
      const ty = types[sort.c];
      idx.sort((a, b) => {
        const x = t.rows[a]![sort.c] ?? "";
        const y = t.rows[b]![sort.c] ?? "";
        const nx = cellNumber(x);
        const ny = cellNumber(y);
        const d = (ty === "number" || ty === "money" || ty === "percent") && nx !== null && ny !== null ? nx - ny : ty === "date" ? new Date(x).getTime() - new Date(y).getTime() : x.localeCompare(y, undefined, { numeric: true });
        return d * sort.dir;
      });
    }
    return idx;
  }, [t, sort, filter, types]);
  const getAnchor = (pr: ArtifactPresence) => {
    const at = cellAt(t, pr.cell);
    if (at) return page.current?.querySelector(`[data-cell="${at[0]}:${at[1]}"]`) ?? null;
    if (pr.anchor) {
      const r = t.rows.findIndex((row) => row.some((c) => c && c === pr.anchor));
      if (r >= 0) return page.current?.querySelector(`[data-row="${r}"]`) ?? null;
    }
    return null;
  };
  const { spots } = usePresenceSpots({ a: p.a, here: p.here, page, layer, tick: t, getAnchor, marks: false });
  // A mate's value typing into its cell.
  const liveCells = new Map<string, { lane: string; v: string }>();
  for (const x of p.here) {
    const at = x.live ? cellAt(t, x.cell) : null;
    if (at && x.typing !== undefined) liveCells.set(`${at[0]}:${at[1]}`, { lane: x.lane, v: x.typing });
  }
  const changed = new Map<string, string>();
  for (const c of p.a.changes) if (c.after) changed.set(c.after.trim(), c.lane);
  const commit = (move?: [number, number]) => {
    if (!cur) return;
    setCell(curR, cur.c, cur.draft);
    if (!move) return setCur(null);
    const vi = order.indexOf(curR);
    let c = cur.c + move[1];
    let v = vi + move[0];
    if (c >= t.cols.length) (c = 0, v++);
    if (c < 0) (c = t.cols.length - 1, v--);
    const r = order[v];
    if (r === undefined) return setCur(null);
    setCur({ r, c, draft: t.rows[r]?.[c] ?? "" });
  };
  const colMenu = (c: number): MenuItem[] => [
    { heading: "Type" },
    ...(Object.keys(TYPE_WORD) as ColumnType[]).map((ty) => ({ label: TYPE_WORD[ty], checked: types[c] === ty, onSelect: () => void p.setMeta({ types: { [t.cols[c]!]: ty } }) })),
    { heading: t.cols[c]! },
    { label: "Sort A → Z", icon: "arrowUp" as IconName, onSelect: () => setSort({ c, dir: 1 }) },
    { label: "Sort Z → A", icon: "arrowDown" as IconName, onSelect: () => setSort({ c, dir: -1 }) },
    { label: "Rename", icon: "pencil" as IconName, onSelect: () => setRenaming({ c, v: t.cols[c]! }) },
    { label: "Add a column after", icon: "plus" as IconName, onSelect: () => write({ cols: [...t.cols.slice(0, c + 1), freshCol(t), ...t.cols.slice(c + 1)], rows: t.rows.map((r) => [...r.slice(0, c + 1), "", ...r.slice(c + 1)]) }, true) },
    { label: "Delete column", icon: "trash" as IconName, danger: true, onSelect: () => write({ cols: t.cols.filter((_, j) => j !== c), rows: t.rows.map((r) => r.filter((_, j) => j !== c)) }, true) },
  ];
  const sums = t.cols.map((_, j) => {
    const ty = types[j];
    if (ty !== "number" && ty !== "money" && ty !== "percent") return "";
    const ns = order.map((i) => cellNumber(t.rows[i]![j] ?? "")).filter((n): n is number => n !== null);
    if (!ns.length) return "";
    const sum = ns.reduce((a, b) => a + b, 0);
    if (ty === "percent") return `avg ${Math.round((sum / ns.length) * 10) / 10}%`;
    return ty === "money" ? `sum ${money(Math.round(sum * 100) / 100)}` : `sum ${Math.round(sum * 100) / 100}`;
  });
  // Its row filtered away or its column gone: the first cell shown takes the Tab stop.
  const fr: [number, number] = order.includes(focus[0]) && focus[1] < t.cols.length ? focus : [order[0] ?? -1, 0];
  const curText = cur ? `${t.rows[curR]?.[0] ?? ""} · ${t.cols[cur.c]}: ${cur.draft}` : "";
  return (
    <div className="art-scroll art-grid-scroll">
      <LaneNames mates={p.mates} />
      <BarEnd>
        {filter !== null ? (
          <input className="art-filter" autoFocus value={filter} onChange={(e) => setFilter(e.target.value)} onBlur={() => !filter.trim() && setFilter(null)} onKeyDown={(e) => e.key === "Escape" && setFilter(null)} placeholder="Filter rows…" aria-label="Filter rows" />
        ) : (
          <button type="button" className="art-tbtn" onClick={() => setFilter("")}>
            <Icon name="search" size={13} />
            Filter
          </button>
        )}
        {sort ? (
          <button type="button" className="art-tbtn on" onClick={() => setSort(null)} title="Stop sorting">
            {t.cols[sort.c]} {sort.dir > 0 ? "↑" : "↓"}
            <Icon name="x" size={11} />
          </button>
        ) : (
          <MenuButton className="art-tbtn" label="Sort" text="Sort" icon="chevronsUpDown" width={200} items={() => t.cols.map((c, j) => ({ label: c, onSelect: () => setSort({ c: j, dir: 1 }) }))} />
        )}
        <button type="button" className="art-tbtn" onClick={() => write({ cols: [...t.cols, freshCol(t)], rows: t.rows.map((r) => [...r, ""]) }, true)}>
          <Icon name="plus" size={13} />
          Column
        </button>
      </BarEnd>
      <div className="art-paper art-grid-paper" ref={layer}>
        <table className="art-grid" ref={page}>
          <thead>
            <tr>
              <th className="art-grid-check">
                <label className="art-check-hit">
                <input type="checkbox" aria-label="Select every row" checked={order.length > 0 && order.every((i) => sel.has(i))} onChange={(e) => setSel(e.target.checked ? new Set(order.map((i) => keyOf(t.rows[i]))) : new Set())} />
                </label>
              </th>
              {t.cols.map((c, j) => (
                <th key={j} className={`is-${types[j]}`}>
                  {renaming?.c === j ? (
                    <input
                      className="art-col-in"
                      autoFocus
                      value={renaming.v}
                      onChange={(e) => setRenaming({ c: j, v: e.target.value })}
                      onBlur={() => {
                        const v = renaming.v.trim();
                        if (v && v !== c) {
                          write({ cols: t.cols.map((x, k) => (k === j ? v : x)), rows: t.rows }, true);
                          // A type set by hand is kept under its new name.
                          const set = p.a.meta?.types?.[c];
                          if (set) void p.setMeta({ types: { [v]: set } });
                        }
                        setRenaming(null);
                      }}
                      onKeyDown={(e) => (e.key === "Enter" ? (e.currentTarget as HTMLInputElement).blur() : e.key === "Escape" && setRenaming(null))}
                      aria-label="Column name"
                    />
                  ) : (
                    <MenuButton
                      className="art-col"
                      label={`${c}: type, sort, rename`}
                      text={c}
                      mark={<span className="art-col-ic">{typeof TYPE_ICON[types[j]!] === "string" && (TYPE_ICON[types[j]!] as string).length === 1 ? TYPE_ICON[types[j]!] : <Icon name={TYPE_ICON[types[j]!] as IconName} size={12} />}</span>}
                      caret="chevronDown"
                      width={210}
                      maxHeight={420}
                      items={() => colMenu(j)}
                    />
                  )}
                </th>
              ))}
              <th className="art-grid-pad" />
            </tr>
          </thead>
          <tbody>
            {order.map((i) => {
              const row = t.rows[i]!;
              const line = csvText([row]).trim();
              const by = changed.get(line);
              return (
                <tr key={i} data-row={i} className={`${sel.has(i) ? "sel " : ""}${by ? "is-changed" : ""}`} style={by ? { ["--who" as string]: colourOf(by) } : undefined}>
                  <td className="art-grid-check">
                    {/* The whole cell is the box's to press, not only its 16px. */}
                    <label className="art-check-hit">
                      <input type="checkbox" aria-label={`Select ${row[0] || `row ${i + 1}`}`} checked={sel.has(i)} onChange={(e) => tick(i, e.target.checked)} />
                    </label>
                  </td>
                  {t.cols.map((_, j) => {
                    const v = row[j] ?? "";
                    const ty = types[j]!;
                    const live = liveCells.get(`${i}:${j}`);
                    const on = curR === i && cur?.c === j;
                    const edit = () => (ty === "check" ? setCell(i, j, isTrue(v) ? "" : "yes") : (cur && commit(), setCur({ r: i, c: j, draft: v })));
                    return (
                      <td
                        key={j}
                        data-cell={`${i}:${j}`}
                        tabIndex={on ? -1 : fr[0] === i && fr[1] === j ? 0 : -1}
                        onFocus={() => setFocus([i, j])}
                        onKeyDown={(e) => {
                          if (on || e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " " || e.key === "F2") return void (e.preventDefault(), edit());
                          const vi = order.indexOf(i);
                          const to = e.key === "ArrowDown" ? [order[vi + 1], j] : e.key === "ArrowUp" ? [order[vi - 1], j] : e.key === "ArrowRight" ? [i, j + 1] : e.key === "ArrowLeft" ? [i, j - 1] : null;
                          if (!to || to[0] === undefined || to[1]! < 0 || to[1]! >= t.cols.length) return;
                          e.preventDefault();
                          (page.current?.querySelector(`[data-cell="${to[0]}:${to[1]}"]`) as HTMLElement | null)?.focus();
                        }}
                        className={`is-${ty}${on ? " on" : ""}${live ? " is-live" : ""}`}
                        style={live ? { ["--who" as string]: colourOf(live.lane) } : undefined}
                        onClick={edit}
                      >
                        {on ? (
                          <input
                            className="art-cell-in"
                            autoFocus
                            value={cur.draft}
                            onChange={(e) => setCur({ ...cur, draft: e.target.value })}
                            onBlur={() => commit()}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") (e.preventDefault(), commit([e.shiftKey ? -1 : 1, 0]));
                              else if (e.key === "Tab") (e.preventDefault(), commit([0, e.shiftKey ? -1 : 1]));
                              else if (e.key === "Escape") (e.preventDefault(), setCur(null), (e.currentTarget.closest("td") as HTMLElement | null)?.focus());
                            }}
                            aria-label={`${t.cols[j]} of ${row[0] || `row ${i + 1}`}`}
                          />
                        ) : live ? (
                          <span className="art-cell-typing">
                            {live.v}
                            <i className="art-caret" />
                          </span>
                        ) : ty === "check" ? (
                          <input type="checkbox" readOnly checked={isTrue(v)} tabIndex={-1} aria-label={t.cols[j]} />
                        ) : (
                          <Cell v={v} type={ty} />
                        )}
                      </td>
                    );
                  })}
                  <td className="art-grid-pad" />
                </tr>
              );
            })}
            {order.length > 0 && sums.some(Boolean) && (
              <tr className="art-grid-sum">
                <td />
                {t.cols.map((_, j) => (
                  <td key={j} className={`is-${types[j]}`}>
                    {j === 0 ? `${order.length} ${order.length === 1 ? "row" : "rows"}` : sums[j]}
                  </td>
                ))}
                <td />
              </tr>
            )}
          </tbody>
        </table>
        <div className="art-grid-more">
          <button type="button" className="art-tbtn" onClick={() => (setFilter(null), setCur({ r: addRow(), c: 0, draft: "" }))}>
            <Icon name="plus" size={13} />
            Add row
          </button>
          {sel.size > 0 && (
            <button type="button" className="art-tbtn danger" onClick={() => (write({ cols: t.cols, rows: t.rows.filter((_, i) => !sel.has(i)) }, true), setSel(new Set()))}>
              <Icon name="trash" size={13} />
              Delete {sel.size} row{sel.size === 1 ? "" : "s"}
            </button>
          )}
          <span className="art-sp" />
          <span className="art-hint">Click a cell to type · Tab to move · Enter for the next row</span>
        </div>
        <div className="art-layer">
          <Cursors spots={spots} here={p.here} events={p.events} follow={p.follow} caret={false} />
        </div>
      </div>
      <InFoot>
        <span>
          {t.rows.length} row{t.rows.length === 1 ? "" : "s"}
          {filter?.trim() ? ` · ${order.length} shown` : ""}
        </span>
        {curText && <span className="art-foot-cell">{curText}</span>}
      </InFoot>
    </div>
  );
}

const freshCol = (t: T) => {
  let n = t.cols.length + 1;
  while (t.cols.includes(`Column ${n}`)) n++;
  return `Column ${n}`;
};

// ── Board ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const ORDER = [/^(to ?do|backlog|new|not started|idea)/i, /^(doing|in progress|working|active|started)/i, /^(review|waiting|blocked|on hold)/i, /^(done|shipped|complete)/i];
const rank = (v: string) => {
  const i = ORDER.findIndex((r) => r.test(v.trim()));
  return i < 0 ? 1.5 : i;
};

export function boardGroup(t: T, types: ColumnType[], set?: string): number {
  const named = set ? t.cols.findIndex((c) => c.toLowerCase() === set.toLowerCase()) : -1;
  if (named >= 0) return named;
  const status = types.findIndex((x, j) => x === "status" && j > 0);
  if (status >= 0) return status;
  const few = t.cols.findIndex((_, j) => j > 0 && new Set(t.rows.map((r) => r[j] ?? "")).size <= 8 && types[j] !== "number" && types[j] !== "money");
  return few >= 0 ? few : Math.min(1, t.cols.length - 1);
}

function Board({ p, t, types, write, setCell, addRow }: TP) {
  const g = boardGroup(t, types, p.a.meta?.groupBy);
  const title = 0;
  const who = types.findIndex((x) => x === "person");
  const when = types.findIndex((x) => x === "date");
  const groups = useMemo(() => [...new Set(t.rows.map((r) => (r[g] ?? "").trim()))].sort((a, b) => rank(a) - rank(b)), [t, g]);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // The card open and the new card being named, held by what the row says, as in the grid.
  const [opened, setOpened] = useState<{ r: number; key: string } | null>(null);
  const setOpen = (r: number | null) => setOpened(r === null ? null : { r, key: keyOf(t.rows[r]) });
  const open = opened ? rowAt(t, opened.r, opened.key) : null;
  const [naming, setNaming] = useState<{ r: number; v: string } | null>(null);
  const cancelName = useRef(false);
  const layer = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const getAnchor = (pr: ArtifactPresence) => {
    const at = cellAt(t, pr.cell);
    const r = at ? at[0] : pr.anchor ? t.rows.findIndex((row) => row.some((c) => c && c === pr.anchor)) : -1;
    return r >= 0 ? (page.current?.querySelector(`[data-card="${r}"]`) ?? null) : null;
  };
  const { spots } = usePresenceSpots({ a: p.a, here: p.here, page, layer, tick: t, getAnchor, marks: false });
  const moving = new Map<number, string>();
  for (const x of p.here) {
    const at = x.live ? cellAt(t, x.cell) : null;
    if (at && at[1] === g) moving.set(at[0], x.lane);
  }
  const add = (group: string) => {
    // A one-column table has nothing to group by: it gets a Status column, the new card in it.
    if (g === title) {
      write({ cols: [...t.cols, "Status"], rows: [...t.rows.map((r) => [...r, group]), [...t.cols.map(() => ""), group]] }, true);
      void p.setMeta({ groupBy: "Status" });
      return setNaming({ r: t.rows.length, v: "" });
    }
    const r = addRow({ [g]: group, [title]: "" });
    setNaming({ r, v: "" });
  };
  return (
    <div className="art-scroll art-board-scroll">
      <LaneNames mates={p.mates} />
      <BarEnd>
        <MenuButton className="art-tbtn" label="Group by" text={`Group: ${t.cols[g] ?? "—"}`} width={200} items={() => t.cols.map((c, j) => ({ label: c, checked: j === g, onSelect: () => void p.setMeta({ groupBy: c }) }))} />
        <button type="button" className="art-tbtn" onClick={() => add(groups[0] ?? "To do")}>
          <Icon name="plus" size={13} />
          Card
        </button>
      </BarEnd>
      <div className="art-paper art-board" ref={layer}>
        <div className="art-board-cols" ref={page}>
          {(groups.length ? groups : ["To do"]).map((grp) => {
            const cards = t.rows.map((r, i) => ({ r, i })).filter((x) => (x.r[g] ?? "").trim() === grp);
            return (
              <section
                key={grp}
                className={`art-board-col${over === grp ? " over" : ""}`}
                onDragOver={(e) => (e.preventDefault(), setOver(grp))}
                onDragLeave={() => setOver((o) => (o === grp ? null : o))}
                onDrop={() => (drag !== null && setCell(drag, g, grp), setDrag(null), setOver(null))}
                aria-label={grp || "No status"}
              >
                <header>
                  <b>{grp || "No status"}</b>
                  <span className={`art-tint ${tintOf(grp)}`}>{cards.length}</span>
                  <button type="button" className="icon-btn tiny" onClick={() => add(grp)} aria-label={`Add a card to ${grp}`}>
                    <Icon name="plus" size={12} />
                  </button>
                </header>
                {cards.map(({ r, i }) => {
                  const mover = moving.get(i);
                  return (
                    <div
                      key={i}
                      data-card={i}
                      className={`art-card-b${drag === i ? " lifted" : ""}${mover ? " is-moving" : ""}`}
                      style={mover ? { ["--who" as string]: colourOf(mover) } : undefined}
                      draggable
                      onDragStart={() => setDrag(i)}
                      onDragEnd={() => (setDrag(null), setOver(null))}
                      onClick={() => setOpen(i)}
                      role="button"
                      tabIndex={naming?.r === i ? -1 : 0}
                      aria-label={`Open ${r[title] || "Untitled"}`}
                      onKeyDown={(e) => e.target === e.currentTarget && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setOpen(i))}
                    >
                      <span className="art-grip" aria-hidden="true">
                        ⠿
                      </span>
                      {naming?.r === i ? (
                        <input
                          className="art-card-in"
                          autoFocus
                          value={naming.v}
                          placeholder="Card title"
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setNaming({ r: i, v: e.target.value })}
                          onBlur={() => {
                            // Escape takes the new card back out; Enter or clicking away keeps it, named (or out, left empty).
                            const keep = naming.v.trim() && !cancelName.current;
                            cancelName.current = false;
                            if (keep) setCell(i, title, naming.v.trim());
                            else write({ cols: t.cols, rows: t.rows.filter((_, k) => k !== i) }, true);
                            setNaming(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.nativeEvent.isComposing) (e.currentTarget as HTMLInputElement).blur();
                            else if (e.key === "Escape") (e.preventDefault(), (cancelName.current = true), (e.currentTarget as HTMLInputElement).blur());
                          }}
                          aria-label="Card title"
                        />
                      ) : (
                        <b>{r[title] || "Untitled"}</b>
                      )}
                      <span className="art-card-meta">
                        {who >= 0 && r[who] && <Cell v={r[who]!} type="person" />}
                        {when >= 0 && r[when] && <span>{shortDate(r[when]!)}</span>}
                        {t.cols.map((c, j) => (j !== g && j !== title && j !== who && j !== when && types[j] === "status" && r[j] ? <span key={j} className={`art-tint ${tintOf(r[j]!)}`}>{r[j]}</span> : null))}
                      </span>
                    </div>
                  );
                })}
              </section>
            );
          })}
        </div>
        <div className="art-layer">
          <Cursors spots={spots} here={p.here} events={p.events} follow={p.follow} caret={false} />
          {open !== null && t.rows[open] && <RowCard t={t} types={types} r={open} setCell={setCell} onClose={() => setOpen(null)} onDelete={() => (write({ cols: t.cols, rows: t.rows.filter((_, k) => k !== open) }, true), setOpen(null))} />}
        </div>
      </div>
      <InFoot>
        <span>
          {t.rows.length} card{t.rows.length === 1 ? "" : "s"}
        </span>
      </InFoot>
    </div>
  );
}

/** A row opened as a card: each of its fields, to change. */
function RowCard({ t, types, r, setCell, onClose, onDelete }: { t: T; types: ColumnType[]; r: number; setCell: TP["setCell"]; onClose: () => void; onDelete: () => void }) {
  const row = t.rows[r]!;
  const [vals, setVals] = useState(row);
  // A mate's change comes in, but never over the field being typed in.
  const typing = useRef<number | null>(null);
  useEffect(() => setVals((v) => (t.rows[r] ?? []).map((x, k) => (k === typing.current ? (v[k] ?? x) : x))), [t, r]);
  return (
    <div className="art-rowcard" role="dialog" aria-label={row[0] || "Row"} onClick={(e) => e.stopPropagation()}>
      <div className="art-rowcard-head">
        <b>{row[0] || "Untitled"}</b>
        <button type="button" className="icon-btn tiny" onClick={onClose} aria-label="Close">
          <Icon name="x" size={13} />
        </button>
      </div>
      {t.cols.map((c, j) => (
        <label key={j} className="art-rowcard-field">
          <span>{c}</span>
          <input
            value={vals[j] ?? ""}
            type={types[j] === "date" && /^\d{4}-\d{2}-\d{2}$/.test(vals[j] ?? "") ? "date" : "text"}
            onChange={(e) => setVals((v) => v.map((x, k) => (k === j ? e.target.value : x)).concat(j >= v.length ? [e.target.value] : []))}
            onFocus={() => (typing.current = j)}
            onBlur={() => ((typing.current = null), setCell(r, j, vals[j] ?? ""))}
            onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), setCell(r, j, vals[j] ?? ""), onClose())}
          />
        </label>
      ))}
      <div className="art-rowcard-foot">
        <button type="button" className="btn small ghost danger" onClick={onDelete}>
          <Icon name="trash" size={12} />
          Delete
        </button>
        <span className="art-sp" />
        <button type="button" className="btn small" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}

// ── Calendar ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function Calendar({ p, t, types, write, setCell, addRow }: TP) {
  const set = p.a.meta?.dateCol ? t.cols.findIndex((c) => c.toLowerCase() === p.a.meta!.dateCol!.toLowerCase()) : -1;
  const d = set >= 0 ? set : types.findIndex((x) => x === "date");
  const dated = useMemo(() => (d < 0 ? [] : t.rows.map((r, i) => ({ i, at: new Date(/^\d{4}-\d{2}-\d{2}$/.test((r[d] ?? "").trim()) ? `${r[d]!.trim()}T12:00:00` : (r[d] ?? "")) })).filter((x) => !Number.isNaN(x.at.getTime()))), [t, d]);
  const first = dated.map((x) => x.at).sort((a, b) => a.getTime() - b.getTime()).find((x) => x.getTime() >= Date.now() - 86400e3 * 31) ?? dated[0]?.at ?? new Date();
  const [month, setMonth] = useState(() => new Date(first.getFullYear(), first.getMonth(), 1));
  const [drag, setDrag] = useState<number | null>(null);
  const [opened, setOpened] = useState<{ r: number; key: string } | null>(null);
  const setOpen = (r: number | null) => setOpened(r === null ? null : { r, key: keyOf(t.rows[r]) });
  const open = opened ? rowAt(t, opened.r, opened.key) : null;
  const [adding, setAdding] = useState<{ day: string; v: string } | null>(null);
  // A day with more than fits, opened to show them all.
  const [full, setFull] = useState<string | null>(null);
  const status = types.findIndex((x, j) => x === "status" && j > 0);
  const layer = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const getAnchor = (pr: ArtifactPresence) => {
    const at = cellAt(t, pr.cell);
    return at ? (page.current?.querySelector(`[data-ev="${at[0]}"]`) ?? null) : null;
  };
  const { spots } = usePresenceSpots({ a: p.a, here: p.here, page, layer, tick: t, getAnchor, marks: false });
  if (d < 0)
    return (
      <div className="art-scroll art-empty-view">
        <p>A calendar needs a date column.</p>
        <button type="button" className="btn small" onClick={() => (write({ cols: [...t.cols, "Date"], rows: t.rows.map((r) => [...r, ""]) }, true), void p.setMeta({ dateCol: "Date", types: { Date: "date" } }))}>
          <Icon name="plus" size={13} />
          Add a Date column
        </button>
      </div>
    );
  const start = new Date(month);
  start.setDate(1 - ((start.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, k) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + k));
  const today = ymd(new Date());
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  return (
    <div className="art-scroll art-cal-scroll">
      <BarEnd>
        <button type="button" className="icon-btn tiny" onClick={() => shift(-1)} aria-label="Last month">
          <Icon name="arrowLeft" size={13} />
        </button>
        <b className="art-cal-month">{month.toLocaleDateString([], { month: "long", year: "numeric" })}</b>
        <button type="button" className="icon-btn tiny" onClick={() => shift(1)} aria-label="Next month">
          <Icon name="arrowRight" size={13} />
        </button>
        <button type="button" className="art-tbtn" onClick={() => setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>
          Today
        </button>
        {types.filter((x) => x === "date").length > 1 && <MenuButton className="art-tbtn" label="Date column" text={t.cols[d]!} width={180} items={() => t.cols.map((c, j) => (types[j] === "date" ? { label: c, checked: j === d, onSelect: () => void p.setMeta({ dateCol: c }) } : null))} />}
      </BarEnd>
      <div className="art-paper art-cal" ref={layer}>
        <div className="art-cal-grid" ref={page}>
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => (
            <span key={w} className="art-cal-wd">
              {w}
            </span>
          ))}
          {days.map((day) => {
            const key = ymd(day);
            const evs = dated.filter((x) => ymd(x.at) === key);
            return (
              <div
                key={key}
                className={`art-cal-day${day.getMonth() !== month.getMonth() ? " out" : ""}${key === today ? " today" : ""}`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => (drag !== null && setCell(drag, d, key), setDrag(null))}
                onDoubleClick={() => setAdding({ day: key, v: "" })}
              >
                <span className="art-cal-n">{day.getDate()}</span>
                <button type="button" className="icon-btn tiny art-cal-add" onClick={() => setAdding({ day: key, v: "" })} aria-label={`Add on ${day.toLocaleDateString([], { month: "long", day: "numeric" })}`}>
                  <Icon name="plus" size={11} />
                </button>
                {evs.slice(0, full === key ? evs.length : 4).map((x) => (
                  <button key={x.i} type="button" data-ev={x.i} className={`art-cal-ev ${status >= 0 ? tintOf(t.rows[x.i]![status] ?? "") : "blue"}`} draggable onDragStart={() => setDrag(x.i)} onClick={() => setOpen(x.i)} title={t.rows[x.i]![0]}>
                    {t.rows[x.i]![0] || "Untitled"}
                  </button>
                ))}
                {evs.length > 4 && (
                  <button type="button" className="art-cal-more" onClick={() => setFull((f) => (f === key ? null : key))} aria-expanded={full === key}>
                    {full === key ? "Fewer" : `${evs.length - 4} more`}
                  </button>
                )}
                {adding?.day === key && (
                  <input
                    className="art-cal-in"
                    autoFocus
                    value={adding.v}
                    placeholder="New"
                    onChange={(e) => setAdding({ day: key, v: e.target.value })}
                    onBlur={() => (adding.v.trim() && addRow({ 0: adding.v.trim(), [d]: key }), setAdding(null))}
                    onKeyDown={(e) => (e.key === "Enter" && !e.nativeEvent.isComposing ? (e.currentTarget as HTMLInputElement).blur() : e.key === "Escape" && (e.preventDefault(), setAdding(null)))}
                    aria-label={`New on ${key}`}
                  />
                )}
              </div>
            );
          })}
        </div>
        <div className="art-layer">
          <Cursors spots={spots} here={p.here} events={p.events} follow={p.follow} caret={false} />
          {open !== null && t.rows[open] && <RowCard t={t} types={types} r={open} setCell={setCell} onClose={() => setOpen(null)} onDelete={() => (write({ cols: t.cols, rows: t.rows.filter((_, k) => k !== open) }, true), setOpen(null))} />}
        </div>
      </div>
      <InFoot>
        <span>
          {dated.length} dated · {t.rows.length - dated.length} without a date
        </span>
      </InFoot>
    </div>
  );
}

// ── Chart ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const SERIES = ["var(--t-blue)", "var(--t-green)", "var(--t-amber)", "var(--t-purple)"];

export function chartOf(t: T, types: ColumnType[], set?: { x?: string; y?: string[]; type?: "bar" | "line" }) {
  const idx = (n?: string) => (n ? t.cols.findIndex((c) => c.toLowerCase() === n.toLowerCase()) : -1);
  const num = (j: number) => types[j] === "number" || types[j] === "money" || types[j] === "percent";
  let x = idx(set?.x);
  if (x < 0) x = Math.max(0, types.findIndex((_, j) => !num(j)));
  let ys = (set?.y ?? []).map(idx).filter((j) => j >= 0);
  if (!ys.length) ys = t.cols.map((_, j) => j).filter((j) => j !== x && num(j)).slice(0, 3);
  const type = set?.type ?? (types[x] === "date" ? "line" : "bar");
  return { x, ys, type };
}

export function ChartSvg({ t, types, x, ys, type, height = 300 }: { t: T; types: ColumnType[]; x: number; ys: number[]; type: "bar" | "line"; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setW(Math.max(240, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const rows = t.rows.slice(0, 60);
  const vals = ys.map((j) => rows.map((r) => cellNumber(r[j] ?? "") ?? 0));
  const max = Math.max(1, ...vals.flat());
  const min = Math.min(0, ...vals.flat());
  const nice = (n: number) => {
    const p = 10 ** Math.floor(Math.log10(Math.abs(n) || 1));
    return Math.ceil(n / p) * p;
  };
  const top = nice(max);
  const L = 44;
  const B = 26;
  const H = height;
  const W = w;
  const inner = W - L - 12;
  const step = inner / Math.max(1, rows.length);
  const yOf = (v: number) => 10 + (H - B - 10) * (1 - (v - min) / (top - min || 1));
  const fmt = (v: number, j: number) => (types[j] === "money" ? money(v) : types[j] === "percent" ? `${v}%` : v.toLocaleString());
  const label = (s: string) => (types[x] === "date" ? shortDate(s) : s.length > 12 ? `${s.slice(0, 11)}…` : s);
  const every = Math.ceil(rows.length / Math.max(1, Math.floor(inner / 64)));
  return (
    <div className="art-chart" ref={box}>
      <svg width={W} height={H} role="img" aria-label={`${ys.map((j) => t.cols[j]).join(", ")} by ${t.cols[x]}`} onMouseLeave={() => setHover(null)}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const v = min + (top - min) * f;
          return (
            <g key={f}>
              <line x1={L} x2={W - 8} y1={yOf(v)} y2={yOf(v)} className="art-chart-grid" />
              <text x={L - 6} y={yOf(v) + 4} textAnchor="end" className="art-chart-tick">
                {fmt(Math.round(v * 100) / 100, ys[0] ?? 0)}
              </text>
            </g>
          );
        })}
        {rows.map((r, i) => (
          <g key={i} onMouseEnter={() => setHover(i)}>
            <rect x={L + i * step} y={0} width={step} height={H - B} fill="transparent" />
            {i % every === 0 && (
              <text x={L + i * step + step / 2} y={H - 8} textAnchor="middle" className="art-chart-tick">
                {label(r[x] ?? "")}
              </text>
            )}
          </g>
        ))}
        {type === "bar"
          ? vals.map((vs, s) =>
              vs.map((v, i) => {
                const bw = Math.max(3, (step * 0.7) / vals.length);
                const bx = L + i * step + step * 0.15 + s * bw;
                return <rect key={`${s}-${i}`} x={bx} y={Math.min(yOf(v), yOf(0))} width={bw - 1} height={Math.abs(yOf(0) - yOf(v))} rx={2} fill={SERIES[s % SERIES.length]} opacity={hover === null || hover === i ? 1 : 0.45} pointerEvents="none" />;
              }),
            )
          : vals.map((vs, s) => (
              <g key={s} pointerEvents="none">
                {s === 0 && vals.length === 1 && <path d={`M${L + step / 2},${yOf(0)} ${vs.map((v, i) => `L${L + i * step + step / 2},${yOf(v)}`).join(" ")} L${L + (vs.length - 1) * step + step / 2},${yOf(0)} Z`} fill={SERIES[0]} opacity={0.1} />}
                <path d={vs.map((v, i) => `${i ? "L" : "M"}${L + i * step + step / 2},${yOf(v)}`).join(" ")} fill="none" stroke={SERIES[s % SERIES.length]} strokeWidth={2} strokeLinejoin="round" />
                {vs.map((v, i) => (hover === i || i === vs.length - 1 ? <circle key={i} cx={L + i * step + step / 2} cy={yOf(v)} r={3.5} fill={SERIES[s % SERIES.length]} /> : null))}
              </g>
            ))}
        {hover !== null && <line x1={L + hover * step + step / 2} x2={L + hover * step + step / 2} y1={10} y2={H - B} className="art-chart-hair" />}
      </svg>
      {hover !== null && rows[hover] && (
        <div className="art-chart-tip" style={{ left: Math.min(W - 160, L + hover * step + step / 2 + 8) }}>
          <b>{label(rows[hover]![x] ?? "")}</b>
          {ys.map((j, s) => (
            <span key={j}>
              <i style={{ background: SERIES[s % SERIES.length] }} />
              {t.cols[j]} <b>{fmt(vals[s]![hover]!, j)}</b>
            </span>
          ))}
        </div>
      )}
      {ys.length > 1 && (
        <div className="art-chart-legend">
          {ys.map((j, s) => (
            <span key={j}>
              <i style={{ background: SERIES[s % SERIES.length] }} />
              {t.cols[j]}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Chart({ p, t, types }: TP) {
  const c = chartOf(t, types, p.a.meta?.chart);
  const set = (chart: Record<string, unknown>) => void p.setMeta({ chart: { x: t.cols[c.x], y: c.ys.map((j) => t.cols[j]), type: c.type, ...chart } });
  const numeric = t.cols.map((_, j) => j).filter((j) => types[j] === "number" || types[j] === "money" || types[j] === "percent");
  return (
    <div className="art-scroll art-chart-scroll">
      <BarEnd>
        <MenuButton className="art-tbtn" label="Along" text={`Along: ${t.cols[c.x] ?? "—"}`} width={190} items={() => t.cols.map((col, j) => ({ label: col, checked: j === c.x, onSelect: () => set({ x: col }) }))} />
        <MenuButton
          className="art-tbtn"
          label="Measure"
          text={`Measure: ${c.ys.map((j) => t.cols[j]).join(", ") || "—"}`}
          width={200}
          items={() => numeric.map((j) => ({ label: t.cols[j]!, checked: c.ys.includes(j), multi: true, onSelect: () => set({ y: (c.ys.includes(j) ? c.ys.filter((x) => x !== j) : [...c.ys, j]).map((k) => t.cols[k]) }) }))}
        />
        <Seg label="Chart type" value={c.type} onChange={(v) => set({ type: v })} options={[{ id: "bar", label: "Bar" }, { id: "line", label: "Line" }]} />
      </BarEnd>
      <div className="art-paper art-chart-paper">
        {c.ys.length ? <ChartSvg t={t} types={types} x={c.x} ys={c.ys} type={c.type} height={340} /> : <p className="art-side-empty">A chart needs a column of numbers. Set a column's type to Number or Money in the Grid.</p>}
      </div>
      <InFoot>
        <span>
          {t.rows.length} point{t.rows.length === 1 ? "" : "s"}
          {t.rows.length > 60 ? " · first 60 shown" : ""}
        </span>
      </InFoot>
    </div>
  );
}
