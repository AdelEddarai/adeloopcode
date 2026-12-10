// The code map as a repo map (Arun, 2026-11-28: of the mockups, A, "repo map stuff looks good" once its lines ran in the gaps):
// the parts as a treemap in rows by band, each tile as wide as its code, and a picked part's links drawn only in the gaps between
// tiles. Pure, so the client draws it and the tests can check that no line crosses a tile.
import type { Band } from "./code-map.js";

export const ROUTE = {
  /** The gutter between two rows, wide enough for a lane per line. */
  gap: 26,
  /** The gap between two tiles in a row. */
  col: 12,
  /** The lane down the left, for lines to a row two or more away. */
  side: 18,
  minW: 92,
  minH: 56,
  /** The row of parts linked to nothing: short chips. */
  apartH: 36,
  /** At most this many rows a band, the rest of its parts as one "+N more" tile. */
  maxRows: 3,
  radius: 5,
} as const;

export interface Tile {
  x: number;
  y: number;
  w: number;
  h: number;
  row: number;
}
export interface Row {
  top: number;
  bottom: number;
  band: Band;
}
export interface MapLayout {
  /** Each part's tile, by its index; null for a part folded into its band's "+N more". */
  tiles: (Tile | null)[];
  rows: Row[];
  /** A band's parts past its rows: how many, and the tile that says so. */
  more: { band: Band; n: number; parts: number[]; tile: Tile }[];
  width: number;
  height: number;
}

const ORDER: Band[] = ["start", "middle", "base"];

/** Widths in proportion to each one's size, none under `min`, together filling `total`. */
function share(sizes: number[], total: number, min: number): number[] {
  const n = sizes.length;
  if (!n) return [];
  if (min * n >= total) return sizes.map(() => total / n);
  const fixed = new Set<number>();
  for (;;) {
    const free = total - fixed.size * min;
    const sum = sizes.reduce((s, v, i) => (fixed.has(i) ? s : s + Math.max(1, v)), 0);
    const out = sizes.map((v, i) => (fixed.has(i) ? min : (free * Math.max(1, v)) / sum));
    const low = out.findIndex((w, i) => !fixed.has(i) && w < min);
    if (low < 0) return out;
    fixed.add(low);
  }
}

/**
 * The parts as rows of tiles, top to bottom: where the code starts, the middle, what it rests on, and a short row of what stands
 * apart. A band with more parts than fit a row at the least width takes more rows (up to `maxRows`), its parts dealt biggest first
 * to the row with the least code so far, so rows come out even.
 */
export function repoLayout(parts: readonly { lines: number; band: Band }[], width: number, height: number): MapLayout {
  const W = Math.max(ROUTE.side + ROUTE.minW, width) - ROUTE.side;
  const perRow = Math.max(1, Math.floor((W + ROUTE.col) / (ROUTE.minW + ROUTE.col)));
  const tiles: (Tile | null)[] = parts.map(() => null);
  const more: MapLayout["more"] = [];
  // Each band's rows, as lists of part indexes (a -1 entry is its "+N more").
  const planned: { band: Band; items: number[]; folded: number[] }[] = [];
  for (const band of ORDER) {
    const own = parts.map((p, i) => ({ i, lines: p.lines })).filter((x) => parts[x.i]!.band === band).sort((a, b) => b.lines - a.lines);
    if (!own.length) continue;
    const cap = perRow * ROUTE.maxRows;
    const shown = own.length > cap ? own.slice(0, cap - 1) : own;
    const folded = own.length > cap ? own.slice(cap - 1).map((x) => x.i) : [];
    const rowsN = Math.min(ROUTE.maxRows, Math.ceil((shown.length + (folded.length ? 1 : 0)) / perRow));
    const rows: { items: number[]; sum: number }[] = Array.from({ length: rowsN }, () => ({ items: [], sum: 0 }));
    for (const x of shown) {
      const r = rows.filter((q) => q.items.length < perRow).sort((a, b) => a.sum - b.sum)[0]!;
      r.items.push(x.i);
      r.sum += x.lines;
    }
    if (folded.length) {
      const r = rows.filter((q) => q.items.length < perRow).sort((a, b) => a.sum - b.sum)[0] ?? rows[rows.length - 1]!;
      r.items.push(-1);
      r.sum += folded.reduce((s, i) => s + parts[i]!.lines, 0);
    }
    for (const r of rows) planned.push({ band, items: r.items, folded });
  }
  const apart = parts.map((p, i) => ({ i, lines: p.lines })).filter((x) => parts[x.i]!.band === "apart").sort((a, b) => b.lines - a.lines);
  const apartRow = apart.length ? apart.slice(0, perRow).map((x) => x.i) : [];
  // Heights: each row its least, the rest shared by how much code it holds.
  const gaps = ROUTE.gap * Math.max(0, planned.length - 1 + (apartRow.length ? 1 : 0));
  const room = Math.max(planned.length * ROUTE.minH, height - gaps - (apartRow.length ? ROUTE.apartH : 0));
  const sumOf = (items: number[], folded: number[]) => items.reduce((s, i) => s + (i < 0 ? folded.reduce((t, j) => t + parts[j]!.lines, 0) : parts[i]!.lines), 0);
  const heights = share(planned.map((r) => sumOf(r.items, r.folded)), room, ROUTE.minH);
  const rows: Row[] = [];
  let y = 0;
  planned.forEach((r, ri) => {
    const h = heights[ri]!;
    const sizes = r.items.map((i) => (i < 0 ? r.folded.reduce((t, j) => t + parts[j]!.lines, 0) : parts[i]!.lines));
    const ws = share(sizes, W - ROUTE.col * (r.items.length - 1), ROUTE.minW);
    let x = ROUTE.side;
    r.items.forEach((i, k) => {
      const t: Tile = { x, y, w: ws[k]!, h, row: ri };
      if (i < 0) more.push({ band: r.band, n: r.folded.length, parts: r.folded, tile: t });
      else tiles[i] = t;
      x += ws[k]! + ROUTE.col;
    });
    rows.push({ top: y, bottom: y + h, band: r.band });
    y += h + ROUTE.gap;
  });
  if (apartRow.length) {
    const ws = share(apartRow.map((i) => parts[i]!.lines), W - ROUTE.col * (apartRow.length - 1), Math.min(ROUTE.minW, (W - ROUTE.col * (apartRow.length - 1)) / apartRow.length));
    let x = ROUTE.side;
    apartRow.forEach((i, k) => {
      tiles[i] = { x, y, w: ws[k]!, h: ROUTE.apartH, row: rows.length };
      x += ws[k]! + ROUTE.col;
    });
    if (apart.length > apartRow.length) {
      const last = tiles[apartRow[apartRow.length - 1]!]!;
      tiles[apartRow[apartRow.length - 1]!] = null;
      more.push({ band: "apart", n: apart.length - apartRow.length + 1, parts: [apartRow[apartRow.length - 1]!, ...apart.slice(perRow).map((x) => x.i)], tile: last });
    }
    rows.push({ top: y, bottom: y + ROUTE.apartH, band: "apart" });
    y += ROUTE.apartH;
  }
  return { tiles, rows, more, width: W + ROUTE.side, height: y };
}

export type Pt = [number, number];
export interface Route {
  to: number;
  kind: "uses" | "by";
  pts: Pt[];
}

/**
 * The picked part's links, each as square turns that stay in the gaps: out of its tile's edge, along the gutter between rows, and
 * into the other tile's edge. Two tiles side by side are bridged straight across the gap between them. A line to the same row goes
 * by whichever gutter, above or below, has fewer lines; one to a row two or more away goes along its gutter to the lane at the
 * left, down the lane, and along the far gutter. Lines sharing a gutter each get a lane in it, and ports spread on the edge.
 */
export function routeLinks(layout: MapLayout, sel: number, links: readonly { to: number; kind: "uses" | "by" }[]): Route[] {
  const S = layout.tiles[sel];
  if (!S) return [];
  const rows = layout.rows;
  const sr = S.row;
  const inRow = (r: number) =>
    layout.tiles
      .map((t, i) => ({ t, i }))
      .filter((x): x is { t: Tile; i: number } => !!x.t && x.t.row === r)
      .sort((a, b) => a.t.x - b.t.x);
  const mine = inRow(sr);
  const at = mine.findIndex((x) => x.i === sel);
  const neighbours = new Set([mine[at - 1]?.i, mine[at + 1]?.i].filter((x): x is number => x !== undefined));
  const gutterY = (g: number) => rows[g]!.bottom + ROUTE.gap / 2;
  const hasGutter = (g: number) => g >= 0 && g < rows.length - 1;
  type Plan = { to: number; kind: "uses" | "by"; T: Tile; bridge?: boolean; down?: boolean; g?: number; g2?: number; far?: boolean; lane?: number; lane2?: number; port?: number; lx?: number };
  const load = new Map<number, number>();
  const bump = (g: number) => load.set(g, (load.get(g) ?? 0) + 1);
  const plans: Plan[] = [];
  const seen = new Map<number, number>();
  for (const l of links) {
    const T = layout.tiles[l.to];
    if (!T || l.to === sel) continue;
    seen.set(l.to, (seen.get(l.to) ?? 0) + 1);
    if (T.row !== sr) {
      const down = T.row > sr;
      const g = down ? sr : sr - 1;
      const far = Math.abs(T.row - sr) > 1;
      const p: Plan = { ...l, T, down, g, far };
      if (far) p.g2 = down ? T.row - 1 : T.row;
      bump(g);
      if (far) bump(p.g2!);
      plans.push(p);
    }
  }
  for (const l of links) {
    const T = layout.tiles[l.to];
    if (!T || l.to === sel || T.row !== sr) continue;
    if (neighbours.has(l.to)) {
      plans.push({ ...l, T, bridge: true });
      continue;
    }
    const up = sr - 1;
    const below = sr;
    const down = !hasGutter(up) || (hasGutter(below) && (load.get(below) ?? 0) <= (load.get(up) ?? 0));
    const g = down ? below : up;
    bump(g);
    plans.push({ ...l, T, down, g });
  }
  // Lanes: in each gutter, the lines spread across it in the order they head along it.
  const inGutter = new Map<number, { p: Plan; second: boolean; x: number }[]>();
  for (const p of plans) {
    if (p.bridge) continue;
    (inGutter.get(p.g!) ?? inGutter.set(p.g!, []).get(p.g!)!).push({ p, second: false, x: p.far ? 0 : p.T.x });
    if (p.far) (inGutter.get(p.g2!) ?? inGutter.set(p.g2!, []).get(p.g2!)!).push({ p, second: true, x: p.T.x });
  }
  for (const list of inGutter.values()) {
    const step = Math.min(5, (ROUTE.gap - 8) / Math.max(1, list.length - 1));
    list.sort((a, b) => a.x - b.x).forEach((e, k) => {
      const off = (k - (list.length - 1) / 2) * step;
      if (e.second) e.p.lane2 = off;
      else e.p.lane = off;
    });
  }
  // Ports along the picked tile's top and bottom edges, in the order the lines head off.
  for (const down of [false, true]) {
    const list = plans.filter((p) => !p.bridge && p.down === down).sort((a, b) => (a.far ? -1 : a.T.x) - (b.far ? -1 : b.T.x));
    list.forEach((p, k) => (p.port = S.x + S.w * (0.2 + 0.6 * (list.length === 1 ? 0.5 : k / (list.length - 1)))));
  }
  // The lane down the left, one a line.
  const fars = plans.filter((p) => p.far);
  const lstep = Math.min(4, (ROUTE.side - 6) / Math.max(1, fars.length - 1));
  fars.forEach((p, k) => (p.lx = ROUTE.side / 2 + (k - (fars.length - 1) / 2) * lstep));
  const twice = new Map<number, number>();
  return plans.map((p): Route => {
    const T = p.T;
    // A part that both uses and is used by the picked one: its two lines land a little apart.
    const nth = (twice.get(p.to) ?? 0) + 1;
    twice.set(p.to, nth);
    const nudge = (seen.get(p.to) ?? 1) > 1 ? (nth === 1 ? -6 : 6) : 0;
    if (p.bridge) {
      const right = T.x > S.x;
      const yy = Math.max(S.y, T.y) + Math.min(S.h, T.h) / 2 + nudge;
      return { to: p.to, kind: p.kind, pts: [[right ? S.x + S.w : S.x, yy], [right ? T.x : T.x + T.w, yy]] };
    }
    const sy = p.down ? S.y + S.h : S.y;
    const gy = gutterY(p.g!) + (p.lane ?? 0);
    const port = p.port!;
    const into = (x: number, y: number): Pt[] => {
      const tx = (x >= T.x + 12 && x <= T.x + T.w - 12 ? x : T.x + T.w / 2) + nudge;
      // Into the edge facing where the line comes from: from above, its top; from below, its bottom.
      const ty = y < T.y ? T.y : T.y + T.h;
      return [[tx, y], [tx, ty]];
    };
    if (!p.far) return { to: p.to, kind: p.kind, pts: [[port, sy], [port, gy], ...into(port, gy)] };
    const g2y = gutterY(p.g2!) + (p.lane2 ?? 0);
    return { to: p.to, kind: p.kind, pts: [[port, sy], [port, gy], [p.lx!, gy], [p.lx!, g2y], ...into(T.x + T.w / 2, g2y)] };
  });
}

/** Square turns with rounded corners, as an SVG path. */
export function roundedPath(pts: readonly Pt[], r: number = ROUTE.radius): string {
  if (!pts.length) return "";
  let d = `M${pts[0]![0].toFixed(1)} ${pts[0]![1].toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i - 1]!;
    const [x1, y1] = pts[i]!;
    const [x2, y2] = pts[i + 1]!;
    const a = Math.min(r, Math.hypot(x1 - x0, y1 - y0) / 2);
    const c = Math.min(r, Math.hypot(x2 - x1, y2 - y1) / 2);
    const ux = Math.sign(x1 - x0), uy = Math.sign(y1 - y0), vx = Math.sign(x2 - x1), vy = Math.sign(y2 - y1);
    d += ` L${(x1 - ux * a).toFixed(1)} ${(y1 - uy * a).toFixed(1)} Q${x1.toFixed(1)} ${y1.toFixed(1)} ${(x1 + vx * c).toFixed(1)} ${(y1 + vy * c).toFixed(1)}`;
  }
  const e = pts[pts.length - 1]!;
  return `${d} L${e[0].toFixed(1)} ${e[1].toFixed(1)}`;
}
