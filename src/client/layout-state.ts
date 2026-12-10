/**
 * The split's layouts: up to four threads in view, arranged by a preset (Arun, 2026-12-06: "Also fix the layout stuff like split to
 * be able to handle like 4 threads in view or something be customizable but also clean and visible"). Pure, on top of the tab
 * groups' own layout (tab-layout.ts): a preset only rearranges its groups into a shape, so what draws them, sizes them, drags their
 * tabs and keeps them per thread stays the same. split-layout.tsx draws the control and the panes' headers; layout-state.test.ts
 * pins this.
 *
 * A pane is a thread in view: this session's own chat (kind "thread") or another thread's live chat (kind "chat"). The side views
 * (the Thread tab, Changes, the browser, the check) are a docked column to the right of the panes, or pinned as a pane of the grid.
 */
import * as L from "./tab-layout.js";

export type Preset = "single" | "cols2" | "cols3" | "grid" | "main2" | "rows";
export const PRESETS: readonly Preset[] = ["single", "cols2", "cols3", "grid", "main2", "rows"];
export const PRESET_NAME: Record<Preset, string> = { single: "Single", cols2: "2 columns", cols3: "3 columns", grid: "2×2 grid", main2: "1 big + 2 stacked", rows: "Rows" };
/** What each is for, on its tooltip. */
export const PRESET_TIP: Record<Preset, string> = {
  single: "One thread at a time, the others as tabs",
  cols2: "Two threads side by side",
  cols3: "Three threads side by side",
  grid: "Four threads, two over two",
  main2: "One thread large, two stacked beside it",
  rows: "Threads stacked full width, for a wide screen",
};

/** The most threads in view at once: this one and three others. */
export const MAX_PANES = 4;
/** A pane narrower than this can't hold a readable reply and its message box: the window drops to a preset that fits. */
export const PANE_MIN_W = 320;
/** And shorter than this, stacked. */
export const PANE_MIN_H = 240;
/** Under this a pane is compact: its message box folds to one line until it has the keyboard. */
export const COMPACT_W = 420;

/** How many panes a preset shows. */
export const slotsOf = (p: Preset): number => ({ single: 1, cols2: 2, cols3: 3, grid: 4, main2: 3, rows: 4 })[p];

/** A tab that is a thread in view. */
export const isPane = (t: L.Tab): boolean => t.kind === "thread" || t.kind === "chat";

/** The threads in view, as tab ids, in the order they sit on screen. */
export function panes(l: L.Layout): string[] {
  return L.allTabs(l).flatMap(({ tab }) => (isPane(tab) ? [tab.id] : []));
}

/** The groups that show a thread (any of their tabs a pane), in screen order. */
export function paneGroups(l: L.Layout): string[] {
  return L.groupOrder(l.root).filter((g) => l.groups[g]?.tabs.some(isPane));
}

/** The side views' groups: every group with no thread in it. */
export function sideGroups(l: L.Layout): string[] {
  return L.groupOrder(l.root).filter((g) => !l.groups[g]?.tabs.some(isPane));
}

/** The thread a group shows: its pane in front, else its first pane. */
export function paneOf(l: L.Layout, gid: string): L.Tab | null {
  const g = l.groups[gid];
  if (!g) return null;
  return g.tabs.find((t) => t.id === g.active && isPane(t)) ?? g.tabs.find(isPane) ?? null;
}

/** A thread's session id, from its pane's tab. */
export const sidOf = (t: L.Tab): string => t.key;

/**
 * Whether `m` panes fit a preset in this much room (pixels). Two panes of any preset are two columns; a grid and the big-and-stacked
 * one of three or four need two columns' width and two (or three) stacked panes' height.
 */
export function fits(p: Preset, m: number, w: number, h: number): boolean {
  const n = Math.max(1, Math.min(slotsOf(p), m));
  if (n === 1) return w >= PANE_MIN_W;
  if (p === "rows") return w >= PANE_MIN_W && n * PANE_MIN_H <= h;
  if (p === "grid") return n <= 2 ? n * PANE_MIN_W <= w : 2 * PANE_MIN_W <= w && 2 * PANE_MIN_H <= h;
  if (p === "main2") return n <= 2 ? n * PANE_MIN_W <= w : 2 * PANE_MIN_W <= w && (n - 1) * PANE_MIN_H <= h;
  return n * PANE_MIN_W <= w;
}

/** Where each preset falls back to, nearest first, when the window can't hold it. */
const FALLBACK: Record<Preset, Preset[]> = {
  single: [],
  cols2: ["single"],
  cols3: ["main2", "cols2", "single"],
  grid: ["main2", "cols3", "cols2", "single"],
  main2: ["cols2", "single"],
  rows: ["grid", "cols2", "single"],
};

/** The preset to draw: the one chosen where it fits, else the nearest that does (Single always does, as one pane at a time). */
export function fitPreset(p: Preset, m: number, w: number, h: number): Preset {
  if (fits(p, m, w, h)) return p;
  return FALLBACK[p].find((q) => fits(q, m, w, h)) ?? "single";
}

/** A preset for this many threads, when none was chosen: side by side up to three, then the grid. */
export function autoPreset(n: number, w = Infinity, h = Infinity): Preset {
  const want: Preset = n <= 1 ? "single" : n === 2 ? "cols2" : n === 3 ? "cols3" : "grid";
  return fitPreset(want, n, w, h);
}

/** A preset's shape over these groups (as many as it shows, or fewer). */
function shape(p: Preset, ids: string[]): L.Node {
  const g = (i: number): L.Node => ({ g: ids[i]! });
  const even = (dir: "row" | "col", kids: L.Node[]): L.Node => (kids.length === 1 ? kids[0]! : { dir, kids, sizes: kids.map(() => 100 / kids.length) });
  const n = ids.length;
  if (n === 1) return g(0);
  if (p === "rows") return even("col", ids.map((_, i) => g(i)));
  if (p === "grid" && n >= 3) return even("col", [even("row", [g(0), g(1)]), even("row", ids.slice(2).map((_, i) => g(i + 2)))]);
  if (p === "main2" && n >= 3) return { dir: "row", kids: [g(0), even("col", ids.slice(1).map((_, i) => g(i + 1)))], sizes: [60, 40] };
  return even("row", ids.map((_, i) => g(i)));
}

export interface ApplyOpts {
  /** The side views' column as wide as this, in pixels, docked to the right of the panes. */
  sideW?: number;
  /** The side views as a pane of the grid rather than a column beside it. */
  pinned?: boolean;
}

/**
 * The layout rearranged into a preset: each thread in a group of its own (what else shared its group stays with the first thread
 * that had it), as many groups as the preset shows, the threads past that as tabs of the last one; the side views docked to the
 * right in one column, or pinned as the grid's last pane. The thread with the keyboard keeps it.
 */
export function applyPreset(l: L.Layout, p: Preset, o: ApplyOpts = {}): L.Layout {
  const order = panes(l);
  if (!order.length) return l;
  const n = JSON.parse(JSON.stringify(l)) as L.Layout;
  const focusPane = paneOf(l, l.focus)?.id ?? null;
  let seq = n.seq;
  const fresh = (): string => {
    seq += 1;
    const id = `g${seq}`;
    n.groups[id] = { id, tabs: [], active: null, mru: [] };
    return id;
  };
  // Each thread's group: the one it is in, unless a thread before it claimed that one; then a group of its own.
  const claimed = new Set<string>();
  const home = new Map<string, string>();
  for (const id of order) {
    const g = L.groupOf(l, id)!.id;
    if (!claimed.has(g)) (claimed.add(g), home.set(id, g));
    else home.set(id, fresh());
  }
  // Every thread taken out of where it was and put first in its own group.
  for (const g of Object.values(n.groups)) g.tabs = g.tabs.filter((t) => !isPane(t));
  for (const id of order) {
    const tab = L.findTab(l, id)!;
    const g = n.groups[home.get(id)!]!;
    g.tabs.unshift({ ...tab });
  }
  const sides = L.groupOrder(l.root).filter((g) => n.groups[g]!.tabs.length && !claimed.has(g));
  // The side views pinned: one group of them, as the grid's last pane.
  let side: string[] = sides;
  if (sides.length > 1 && o.pinned) {
    const first = n.groups[sides[0]!]!;
    for (const s of sides.slice(1)) first.tabs.push(...n.groups[s]!.tabs.splice(0));
    side = [sides[0]!];
  }
  const slots = Math.max(1, Math.min(slotsOf(p), order.length + (o.pinned && side.length ? 1 : 0)));
  const paneSlots = o.pinned && side.length ? Math.max(1, slots - 1) : slots;
  const ids = order.map((id) => home.get(id)!);
  // Threads past the preset's panes go in as tabs of the last one, the one with the keyboard in front where it is among them.
  const shown = ids.slice(0, paneSlots);
  const last = n.groups[shown[shown.length - 1]!]!;
  const extra = ids.slice(paneSlots);
  for (const gid of extra) last.tabs.push(...n.groups[gid]!.tabs.splice(0));
  if (extra.length) {
    const want = focusPane && last.tabs.some((t) => t.id === focusPane) ? focusPane : (last.tabs.find(isPane)?.id ?? last.tabs[0]!.id);
    last.active = want;
  }
  const grid = o.pinned && side.length ? [...shown, side[0]!] : shown;
  const threads = shape(p, grid);
  let root: L.Node = threads;
  const docked = o.pinned ? [] : side;
  if (docked.length) {
    const col: L.Node = docked.length === 1 ? { g: docked[0]! } : { dir: "col", kids: docked.map((g) => ({ g })), sizes: docked.map(() => 100 / docked.length) };
    // As wide as it was put, where it was docked already and that still leaves the panes their room.
    const was = dockedWidth(l);
    const w = Math.max(L.CARD_MIN, Math.round(Math.min(was || Infinity, o.sideW ?? L.CARD_OPEN)));
    root = { dir: "row", kids: [threads, col], sizes: [70, 30], px: [0, w] };
  }
  // Groups left empty go, every group's own list of tabs used and its tab in front made whole again.
  const used = new Set(L.groupOrder(root));
  for (const id of Object.keys(n.groups)) if (!used.has(id) || !n.groups[id]!.tabs.length) delete n.groups[id];
  for (const g of Object.values(n.groups)) {
    const ids2 = g.tabs.map((t) => t.id);
    g.mru = g.mru.filter((x) => ids2.includes(x));
    if (!g.active || !ids2.includes(g.active)) g.active = g.mru[0] ?? ids2[0]!;
    if (!g.mru.includes(g.active)) g.mru.unshift(g.active);
  }
  n.root = root;
  n.seq = seq;
  const focus = focusPane ? L.groupOf(n, focusPane)?.id : n.groups[l.focus] ? l.focus : undefined;
  n.focus = focus && n.groups[focus] ? focus : L.groupOrder(root)[0]!;
  if (n.focus === L.hiddenGroup(n)) n.focus = L.threadGroup(n)?.id ?? L.groupOrder(root)[0]!;
  return n;
}

/** The docked side views' width, in pixels, where the layout has them docked (a row whose last part shows no thread); else 0. */
export function dockedWidth(l: L.Layout): number {
  const r = l.root;
  if ("g" in r || r.dir !== "row" || !r.px) return 0;
  const last = r.kids[r.kids.length - 1]!;
  return L.groupOrder(last).every((g) => !l.groups[g]?.tabs.some(isPane)) ? (r.px[r.kids.length - 1] ?? 0) : 0;
}

/** Two layouts with the same groups in the same places holding the same tabs, sizes aside. */
export function samePlacement(a: L.Layout, b: L.Layout): boolean {
  if (!sameShape(a.root, b.root)) return false;
  return L.groupOrder(a.root).every((g) => JSON.stringify(a.groups[g]?.tabs.map((t) => t.id)) === JSON.stringify(b.groups[g]?.tabs.map((t) => t.id)));
}

/** The preset a layout is in now, when it is one: read from its shape, so a layout dragged by hand reads as none (custom). */
export function presetOf(l: L.Layout, pinned = false): Preset | null {
  const ps = paneGroups(l);
  for (const p of PRESETS) {
    const again = applyPreset(l, p, { pinned, sideW: 1 });
    if (sameShape(again.root, l.root) && JSON.stringify(paneGroups(again)) === JSON.stringify(ps)) return p;
  }
  return null;
}

/** Two trees of the same shape over the same groups, sizes aside. */
function sameShape(a: L.Node, b: L.Node): boolean {
  if ("g" in a || "g" in b) return "g" in a && "g" in b && a.g === b.g;
  return a.dir === b.dir && a.kids.length === b.kids.length && a.kids.every((k, i) => sameShape(k, b.kids[i]!));
}

/** Two groups trade places on screen (a pane's header dragged onto another pane). */
export function swapGroups(l: L.Layout, a: string, b: string): L.Layout {
  if (a === b || !l.groups[a] || !l.groups[b]) return l;
  const n = JSON.parse(JSON.stringify(l)) as L.Layout;
  const walk = (node: L.Node): L.Node => ("g" in node ? { g: node.g === a ? b : node.g === b ? a : node.g } : { ...node, kids: node.kids.map(walk) });
  // The pixels a docked column kept stay with the place, not the group: a pane swapped into the column takes its width.
  n.root = walk(n.root);
  return n;
}

/** The thread at a place (1 to 4) brought forward, its group given the keyboard: ⌘1 to ⌘4. */
export function focusPane(l: L.Layout, index: number): L.Layout {
  const id = panes(l)[index - 1];
  return id ? L.activate(l, id) : l;
}

/** The thread with the keyboard, as a place (1 to 4), or 0 when the keyboard is in the side views. */
export function focusedIndex(l: L.Layout): number {
  const t = paneOf(l, l.focus);
  return t ? panes(l).indexOf(t.id) + 1 : 0;
}

// ── kept: the preset chosen, per thread, per window ──────────────────────────────────────────

export interface SplitPrefs {
  /** The preset chosen; "custom" once panes were placed by hand. */
  preset: Preset | "custom";
  /** The side views as a pane of the grid. */
  pinned: boolean;
}

export const DEFAULT_PREFS: SplitPrefs = { preset: "custom", pinned: false };
export const prefsKey = (sid: string): string => `friday.split.${sid}`;
/** The last preset chosen anywhere: what a thread with none of its own starts from when a second thread joins it. */
export const LAST_KEY = "friday.split.last";

export function parsePrefs(raw: string | null | undefined): SplitPrefs | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<SplitPrefs>;
    const preset = v.preset === "custom" || PRESETS.includes(v.preset as Preset) ? (v.preset as SplitPrefs["preset"]) : null;
    return preset ? { preset, pinned: v.pinned === true } : null;
  } catch {
    return null;
  }
}

/** A store to read and write: this window's first (sessionStorage), then any window's (localStorage). */
export interface Stores {
  win: { get: (k: string) => string | null; set: (k: string, v: string | null) => void };
  all: { get: (k: string) => string | null; set: (k: string, v: string | null) => void };
}

/** What a thread keeps: this window's choice for it, else the last one for it in any window, else nothing chosen. */
export function loadPrefs(sid: string, s: Stores): SplitPrefs {
  const safe = (f: () => string | null) => {
    try {
      return f();
    } catch {
      return null;
    }
  };
  return parsePrefs(safe(() => s.win.get(prefsKey(sid)))) ?? parsePrefs(safe(() => s.all.get(prefsKey(sid)))) ?? DEFAULT_PREFS;
}

export function savePrefs(sid: string, p: SplitPrefs, s: Stores): void {
  const v = p.preset === "custom" && !p.pinned ? null : JSON.stringify(p);
  for (const st of [s.win, s.all])
    try {
      st.set(prefsKey(sid), v);
    } catch {
      // A preference: the layout itself is kept with the tabs.
    }
  if (p.preset !== "custom")
    try {
      s.all.set(LAST_KEY, p.preset);
    } catch {
      // As above.
    }
}

/** The preset last chosen anywhere, or null. */
export function lastPreset(s: Stores): Preset | null {
  try {
    const v = s.all.get(LAST_KEY);
    return PRESETS.includes(v as Preset) ? (v as Preset) : null;
  } catch {
    return null;
  }
}
