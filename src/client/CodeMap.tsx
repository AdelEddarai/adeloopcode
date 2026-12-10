/**
 * Deep Dive's code map as a repo map (Arun, 2026-11-28: "can we completely redesign the code map thing with the components from the
 * affectui stuff"; of the three mockups, A, then "repo map stuff looks good" once its lines kept to the gaps). How a repo's code fits
 * together, read from its own imports with no model (code-graph.ts, code-map.ts):
 * - The parts as a treemap (the kit's Repo Map), in rows by where they sit: where the code starts (blue), the middle (violet), what
 *   it rests on (green), and a short row of what stands apart. A tile is as wide as its code and says what the part does when it
 *   has the room.
 * - Pointing at a part, or picking it, draws its links (code-map-route.ts): blue to what it uses, amber from what uses it, the rest
 *   fades. The lines keep to the gaps between tiles, a lane each, never across a tile.
 * - The picked part opens at the side: what it does, what it uses and what uses it (each a way on to that part), its files as a
 *   tree (the kit's Tree View), and the picked file's code (the kit's Code Block).
 * Arrows move between parts, Escape lets go, and a file can be found by name.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { CodeGraph } from "../code-graph.js";
import { buildMap, describeMap, type Band, type CodeMapModel } from "../code-map.js";
import { repoLayout, routeLinks, roundedPath, type MapLayout } from "../code-map-route.js";
import { Icon } from "./icons.js";
import "./code-map.css";

export type ReadCode = (file: string, start: number, end: number) => Promise<{ from: number; lines: string[]; total: number }>;

const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
const kLines = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const baseName = (f: string) => f.slice(f.lastIndexOf("/") + 1);
const dirName = (f: string) => (f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "");
const BAND_CHIP: Record<Band, string> = { start: "Starts", middle: "Middle", base: "Rests on", apart: "Stands apart" };
/** Lines read for a file's code at the side: its top, where its imports and first exports are. */
const PEEK = 80;

export function CodeMap({ graph, pages, onPage, readCode }: { graph: CodeGraph; pages: readonly { id: string; title: string; purpose?: string; files: string[] }[]; onPage: (id: string) => void; readCode?: ReadCode }) {
  const model = useMemo(() => buildMap(graph, pages), [graph, pages]);
  const said = useMemo(() => describeMap(model), [model]);
  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const layout = useMemo(() => repoLayout(model.parts, Math.max(320, size.w - 16), Math.max(320, size.h - 16)), [model, size]);
  const [sel, setSel] = useState<number | null>(null);
  // The part's panel opening or closing narrows or widens the map: measured here, before the paint, so the map is never shown
  // laid out for the old width (the observer's re-render lands a frame late, the tiles sliced at the edge or under the panel).
  const sideOpen = sel !== null;
  useLayoutEffect(() => {
    const el = stage.current;
    if (el) setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
  }, [sideOpen]);
  const [hover, setHover] = useState<number | null>(null);
  const [found, setFound] = useState<number | null>(null);
  const focus = hover ?? sel;
  const routes = useMemo(
    () => (focus === null ? [] : routeLinks(layout, focus, [...model.links.filter((l) => l.from === focus).map((l) => ({ to: l.to, kind: "uses" as const })), ...model.links.filter((l) => l.to === focus).map((l) => ({ to: l.from, kind: "by" as const }))])),
    [layout, focus, model],
  );
  const uses = useMemo(() => new Set(focus === null ? [] : model.links.filter((l) => l.from === focus).map((l) => l.to)), [model, focus]);
  const usedBy = useMemo(() => new Set(focus === null ? [] : model.links.filter((l) => l.to === focus).map((l) => l.from)), [model, focus]);
  const tiles = useRef(new Map<number, HTMLButtonElement>());
  const pick = (i: number | null, f: number | null = null) => {
    setSel(i);
    setFound(f);
    setHover(null);
  };
  // Escape lets go, wherever the focus is but a box being typed in.
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || sel === null) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, [contenteditable=true]")) return;
      setSel(null);
      setFound(null);
      setHover(null);
    };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [sel]);
  // Arrows: along the row, or to the nearest part in the row above or below.
  const move = (from: number, e: ReactKeyboardEvent) => {
    const at = layout.tiles[from];
    if (!at) return;
    const cx = at.x + at.w / 2;
    const all = layout.tiles.map((t, i) => ({ t, i })).filter((x): x is { t: NonNullable<typeof x.t>; i: number } => !!x.t);
    let to: number | undefined;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const row = all.filter((x) => x.t.row === at.row).sort((a, b) => a.t.x - b.t.x);
      const k = row.findIndex((x) => x.i === from);
      to = row[k + (e.key === "ArrowRight" ? 1 : -1)]?.i;
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const rows = [...new Set(all.map((x) => x.t.row))].sort((a, b) => a - b);
      const r = rows[rows.indexOf(at.row) + (e.key === "ArrowDown" ? 1 : -1)];
      if (r !== undefined) to = all.filter((x) => x.t.row === r).sort((a, b) => Math.abs(a.t.x + a.t.w / 2 - cx) - Math.abs(b.t.x + b.t.w / 2 - cx))[0]?.i;
    } else return;
    e.preventDefault();
    if (to === undefined) return;
    tiles.current.get(to)?.focus();
    if (sel !== null) pick(to);
  };
  const bands = (["start", "middle", "base", "apart"] as Band[]).filter((b) => model.parts.some((p) => p.band === b));
  const foot =
    focus !== null
      ? `${model.parts[focus]!.name}: uses ${plural(uses.size, "part")}, used by ${plural(usedBy.size, "part")}`
      : `${plural(model.parts.length, "part")} · ${plural(model.links.length, "link")}`;
  return (
    <div className="cm" aria-label="Code map">
      <header className="cm-head">
        <div className="cm-title">
          <h2>
            Code map <span>{plural(graph.files.length, "file")}</span>
          </h2>
          <p>{said}</p>
        </div>
        <div className="cm-tools">
          <FindFile graph={graph} onFind={(i) => pick(model.partOf[i] ?? null, i)} />
        </div>
      </header>
      <div className="cm-body">
        <div className="cm-frame">
          <div className="cm-legend" aria-hidden="true">
            {bands.map((b) => (
              <span key={b} className="cm-chip" data-band={b}>
                {BAND_CHIP[b]}
              </span>
            ))}
          </div>
          <div className="cm-stage" ref={stage} onPointerLeave={() => setHover(null)}>
            <div className="cm-plane" style={{ width: layout.width, height: layout.height }} role="group" aria-label="Parts of the code">
              {model.parts.map((part, i) => {
                const t = layout.tiles[i];
                if (!t) return null;
                const state = focus === null ? "" : i === focus ? "is-focus" : uses.has(i) ? "is-uses" : usedBy.has(i) ? "is-by" : "is-dim";
                const roomy = t.h >= 84 && t.w >= 150 && part.band !== "apart";
                return (
                  <button
                    key={part.id}
                    ref={(el) => void (el ? tiles.current.set(i, el) : tiles.current.delete(i))}
                    type="button"
                    className={`cm-tile ${state}${sel === i ? " is-sel" : ""}`}
                    data-band={part.band}
                    style={{ left: t.x, top: t.y, width: t.w, height: t.h }}
                    aria-pressed={sel === i}
                    aria-label={`${part.name}: ${plural(part.lines, "line")}, uses ${part.uses}, used by ${part.usedBy}${part.purpose ? `. ${part.purpose}` : ""}`}
                    onClick={() => pick(sel === i ? null : i)}
                    // On a real move, not on entering: the map reflowing under a still pointer (the part's panel opening) put
                    // another part under it, and that one took the highlight from the part just picked.
                    onPointerMove={() => hover !== i && setHover(i)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                    onKeyDown={(e) => move(i, e)}
                  >
                    <b>{part.name}</b>
                    {part.band !== "apart" && <span className="cm-tile-n">{kLines(part.lines)} lines</span>}
                    {roomy && part.purpose && <span className="cm-tile-say">{part.purpose}</span>}
                  </button>
                );
              })}
              {layout.more.map((m) => (
                <div key={`more-${m.band}`} className="cm-tile cm-tile-more" data-band={m.band} style={{ left: m.tile.x, top: m.tile.y, width: m.tile.w, height: m.tile.h }} title={m.parts.map((i) => model.parts[i]!.name).join(", ")}>
                  <b>+{m.n} more</b>
                </div>
              ))}
              <Wires layout={layout} routes={routes} />
            </div>
          </div>
          <p className="cm-foot" aria-live="polite">
            {foot}
          </p>
        </div>
        {sel !== null && model.parts[sel] && (
          <PartSide key={sel} graph={graph} model={model} index={sel} found={found} onClose={() => pick(null)} onPart={(i) => pick(i)} onPeek={setHover} onPage={onPage} {...(readCode ? { readCode } : {})} />
        )}
      </div>
    </div>
  );
}

/** The links, as lines in the gaps with a dot where each lands. */
function Wires({ layout, routes }: { layout: MapLayout; routes: ReturnType<typeof routeLinks> }) {
  if (!routes.length) return null;
  return (
    <svg className="cm-wires" width={layout.width} height={layout.height} aria-hidden="true">
      {routes.map((r, k) => {
        const end = r.pts[r.pts.length - 1]!;
        return (
          <g key={`${r.to}-${r.kind}-${k}`} className={r.kind === "uses" ? "uses" : "by"}>
            <path d={roundedPath(r.pts)} />
            <circle cx={end[0]} cy={end[1]} r={2.5} />
          </g>
        );
      })}
    </svg>
  );
}

type TreeNode = { name: string; path: string; files: number[]; dirs: TreeNode[] };

/** The part's files as folders and files, under the folder they share. */
function treeOf(graph: CodeGraph, files: readonly number[]): TreeNode {
  const dirs = files.map((i) => dirName(graph.files[i]!).split("/").filter(Boolean));
  const shared: string[] = [];
  for (let k = 0; dirs.length && dirs.every((d) => d[k] !== undefined && d[k] === dirs[0]![k]); k++) shared.push(dirs[0]![k]!);
  const root: TreeNode = { name: shared.join("/") || "/", path: shared.join("/"), files: [], dirs: [] };
  for (const i of files) {
    const rest = dirName(graph.files[i]!).split("/").filter(Boolean).slice(shared.length);
    let at = root;
    for (const seg of rest) {
      let next = at.dirs.find((d) => d.name === seg);
      if (!next) at.dirs.push((next = { name: seg, path: at.path ? `${at.path}/${seg}` : seg, files: [], dirs: [] }));
      at = next;
    }
    at.files.push(i);
  }
  const sort = (n: TreeNode) => {
    n.dirs.sort((a, b) => a.name.localeCompare(b.name));
    n.files.sort((a, b) => baseName(graph.files[a]!).localeCompare(baseName(graph.files[b]!)));
    n.dirs.forEach(sort);
  };
  sort(root);
  return root;
}
const countIn = (n: TreeNode): number => n.files.length + n.dirs.reduce((s, d) => s + countIn(d), 0);

/** The picked part at the side: what it is, its links, its files as a tree, and the picked file's code. */
function PartSide({
  graph,
  model,
  index,
  found,
  onClose,
  onPart,
  onPeek,
  onPage,
  readCode,
}: {
  graph: CodeGraph;
  model: CodeMapModel;
  index: number;
  found: number | null;
  onClose: () => void;
  onPart: (i: number) => void;
  onPeek: (i: number | null) => void;
  onPage: (id: string) => void;
  readCode?: ReadCode;
}) {
  const p = model.parts[index]!;
  const uses = useMemo(() => model.links.filter((l) => l.from === index).sort((a, b) => b.n - a.n), [model, index]);
  const usedBy = useMemo(() => model.links.filter((l) => l.to === index).sort((a, b) => b.n - a.n), [model, index]);
  const [list, setList] = useState<"uses" | "by" | null>(null);
  // The file it opens on: the one found, else the one the rest of the repo uses most.
  const first = useMemo(() => {
    if (found !== null && p.files.includes(found)) return found;
    const inn = new Map<number, number>();
    for (const [, b] of graph.edges) if (p.files.includes(b)) inn.set(b, (inn.get(b) ?? 0) + 1);
    return [...p.files].sort((a, b) => (inn.get(b) ?? 0) - (inn.get(a) ?? 0) || (graph.lines[b] ?? 0) - (graph.lines[a] ?? 0))[0] ?? null;
  }, [p, found, graph]);
  const [file, setFile] = useState<number | null>(first);
  const tree = useMemo(() => treeOf(graph, p.files), [graph, p]);
  const links = (ls: typeof uses, side: "to" | "from") => (
    <ul className="cm-side-list">
      {ls.map((l) => {
        const o = model.parts[l[side]]!;
        return (
          <li key={l[side]}>
            <button type="button" onClick={() => onPart(l[side])} onPointerEnter={() => onPeek(l[side])} onPointerLeave={() => onPeek(null)}>
              <span className="cm-dot" data-band={o.band} aria-hidden="true" />
              <span className="cm-side-name">{o.name}</span>
              <span className="cm-side-n">{plural(l.n, "import")}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
  return (
    <aside className="cm-side" aria-label={p.name}>
      <header className="cm-side-head">
        <div className="cm-side-top">
          <span className="cm-chip" data-band={p.band}>
            {BAND_CHIP[p.band]}
          </span>
          <button type="button" className="icon-btn tiny" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={13} />
          </button>
        </div>
        <h3>{p.name}</h3>
        {p.purpose && <p>{p.purpose}</p>}
        {p.page && (
          <button type="button" className="cm-read" onClick={() => onPage(p.page!)}>
            <Icon name="book" size={13} />
            <span>Read how it works</span>
            <Icon name="chevronRight" size={13} />
          </button>
        )}
        <div className="cm-side-chips">
          <button type="button" className="cm-chip is-uses" aria-pressed={list === "uses"} disabled={!uses.length} onClick={() => setList(list === "uses" ? null : "uses")}>
            Uses {uses.length}
          </button>
          <button type="button" className="cm-chip is-by" aria-pressed={list === "by"} disabled={!usedBy.length} onClick={() => setList(list === "by" ? null : "by")}>
            Used by {usedBy.length}
          </button>
          <span className="cm-chip">{kLines(p.lines)} lines</span>
        </div>
        {list === "uses" && links(uses, "to")}
        {list === "by" && links(usedBy, "from")}
      </header>
      <FileTree graph={graph} tree={tree} file={file} onFile={setFile} />
      {file !== null && <CodeBlock key={file} path={graph.files[file]!} {...(readCode ? { readCode } : {})} />}
    </aside>
  );
}

/** The part's files (the kit's Tree View): folders that open with a chevron, indent guides, one picked row, arrow keys as in a tree. */
function FileTree({ graph, tree, file, onFile }: { graph: CodeGraph; tree: TreeNode; file: number | null; onFile: (i: number) => void }) {
  const [shut, setShut] = useState<Set<string>>(() => new Set());
  type Row = { key: string; depth: number; dir?: TreeNode; file?: number };
  const rows: Row[] = [];
  const walk = (n: TreeNode, depth: number) => {
    rows.push({ key: `d:${n.path}`, depth, dir: n });
    if (shut.has(n.path)) return;
    for (const c of n.dirs) walk(c, depth + 1);
    for (const f of n.files) rows.push({ key: `f:${f}`, depth: depth + 1, file: f });
  };
  walk(tree, 0);
  const [at, setAt] = useState(() => Math.max(0, rows.findIndex((r) => r.file === file)));
  const list = useRef<HTMLDivElement>(null);
  const focusRow = (k: number) => {
    setAt(k);
    list.current?.querySelectorAll<HTMLElement>("[role=treeitem]")[k]?.focus();
  };
  const flip = (path: string) =>
    setShut((s) => {
      const n = new Set(s);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });
  const key = (e: ReactKeyboardEvent, k: number) => {
    const r = rows[k]!;
    if (e.key === "ArrowDown") (e.preventDefault(), focusRow(Math.min(rows.length - 1, k + 1)));
    else if (e.key === "ArrowUp") (e.preventDefault(), focusRow(Math.max(0, k - 1)));
    else if (e.key === "ArrowRight" && r.dir && shut.has(r.dir.path)) (e.preventDefault(), flip(r.dir.path));
    else if (e.key === "ArrowLeft" && r.dir && !shut.has(r.dir.path)) (e.preventDefault(), flip(r.dir.path));
    else if (e.key === "Enter" || e.key === " ") (e.preventDefault(), r.dir ? flip(r.dir.path) : onFile(r.file!));
  };
  return (
    <div className="cm-tree" role="tree" aria-label="Its files" ref={list}>
      {rows.map((r, k) => (
        <div
          key={r.key}
          role="treeitem"
          tabIndex={k === at ? 0 : -1}
          aria-level={r.depth + 1}
          aria-selected={r.file !== undefined && r.file === file}
          {...(r.dir ? { "aria-expanded": !shut.has(r.dir.path) } : {})}
          className={`cm-tree-row${r.file !== undefined && r.file === file ? " is-sel" : ""}`}
          style={{ paddingLeft: 8 + r.depth * 16 }}
          onClick={() => (setAt(k), r.dir ? flip(r.dir.path) : onFile(r.file!))}
          onKeyDown={(e) => key(e, k)}
        >
          {Array.from({ length: r.depth }, (_, d) => (
            <i key={d} className="cm-guide" style={{ left: 14 + d * 16 }} aria-hidden="true" />
          ))}
          {r.dir ? <Icon name="chevronRight" size={11} className={`cm-tree-chev${shut.has(r.dir.path) ? "" : " open"}`} /> : <span className="cm-tree-pad" />}
          <span className="cm-tree-name">{r.dir ? r.dir.name : baseName(graph.files[r.file!]!)}</span>
          <span className="cm-tree-n">{r.dir ? countIn(r.dir) : kLines(graph.lines[r.file!] ?? 0)}</span>
        </div>
      ))}
    </div>
  );
}

/** The picked file's top (the kit's Code Block): its path over it, Copy, line numbers; Open shows the whole file. */
function CodeBlock({ path, readCode }: { path: string; readCode?: ReadCode }) {
  const [got, setGot] = useState<{ from: number; lines: string[]; total: number } | { error: string } | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!readCode) return;
    let gone = false;
    readCode(path, 1, PEEK).then(
      (r) => !gone && setGot(r),
      (e: Error) => !gone && setGot({ error: e.message || "Couldn't read the file." }),
    );
    return () => void (gone = true);
  }, [path, readCode]);
  const open = () => dispatchEvent(new CustomEvent("friday:open-file", { detail: { path, line: 1 }, cancelable: true }));
  const text = got && "lines" in got ? got.lines.join("\n") : "";
  const copy = () =>
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  return (
    <section className="cm-code" aria-label={`The top of ${path}`}>
      <header className="cm-code-head">
        <span className="cm-code-path" title={path}>
          {path}
        </span>
        {text && (
          <button type="button" className="cm-code-btn" onClick={copy}>
            {copied ? "Copied" : "Copy"}
          </button>
        )}
        <button type="button" className="cm-code-btn" onClick={open}>
          Open
        </button>
      </header>
      {!readCode ? null : !got ? (
        <p className="cm-code-quiet">Reading…</p>
      ) : "error" in got ? (
        <p className="cm-code-quiet">{got.error}</p>
      ) : (
        <pre className="cm-code-body">
          {got.lines.map((l, k) => (
            <span key={k} className="cm-code-line">
              <span className="cm-code-n">{got.from + k}</span>
              {l || " "}
            </span>
          ))}
          {got.total > got.from + got.lines.length - 1 && <span className="cm-code-more">{plural(got.total - (got.from + got.lines.length - 1), "more line")}</span>}
        </pre>
      )}
    </section>
  );
}

/** Find a file by name: the first few that match; choosing one picks its part with the file open. */
function FindFile({ graph, onFind }: { graph: CodeGraph; onFind: (i: number) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const out: { i: number; score: number }[] = [];
    graph.files.forEach((f, i) => {
      const lf = f.toLowerCase();
      const b = baseName(lf);
      const score = b.startsWith(s) ? 0 : b.includes(s) ? 1 : lf.includes(s) ? 2 : -1;
      if (score >= 0) out.push({ i, score });
    });
    return out.sort((a, b) => a.score - b.score || graph.files[a.i]!.length - graph.files[b.i]!.length).slice(0, 8);
  }, [q, graph]);
  const choose = (i: number) => (onFind(i), setOpen(false), setQ(""));
  return (
    <div className="cm-find">
      <Icon name="search" size={13} />
      <input
        value={q}
        placeholder="Find a file"
        aria-label="Find a file"
        role="combobox"
        aria-expanded={open && hits.length > 0}
        onChange={(e) => (setQ(e.target.value), setOpen(true), setAt(0))}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") (e.preventDefault(), setAt((a) => Math.min(hits.length - 1, a + 1)));
          else if (e.key === "ArrowUp") (e.preventDefault(), setAt((a) => Math.max(0, a - 1)));
          else if (e.key === "Enter" && hits[at]) (e.preventDefault(), choose(hits[at]!.i));
          else if (e.key === "Escape" && q) (e.preventDefault(), setQ(""), setOpen(false));
          else if (e.key === "Escape") (e.currentTarget.blur(), setOpen(false));
        }}
      />
      {open && hits.length > 0 && (
        <ul className="cm-find-list" role="listbox">
          {hits.map((h, k) => (
            <li key={h.i} role="option" aria-selected={k === at}>
              <button type="button" onMouseDown={(e) => (e.preventDefault(), choose(h.i))}>
                <span>{baseName(graph.files[h.i]!)}</span>
                <span className="cm-file-dir">{dirName(graph.files[h.i]!)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
