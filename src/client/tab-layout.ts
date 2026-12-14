/**
 * Tab groups in a coding session's work area, as Orca splits its editor (Arun, 2026-12-05: "Build it and be very thorough with
 * your work every properly lined up, layed out, etc please do this right the first time"). The area between the sidebar and the
 * side panel holds groups side by side or stacked; each has its own tabs, + and ···. This file is the layout alone, pure: what is
 * open where, which tab is in front, which group has the keyboard, and the sizes. TabGroups.tsx draws it; tab-layout.test.ts pins it.
 *
 * Kept per thread (a thread is a session) in localStorage, so each thread comes back with its own tabs and splits.
 */

/**
 * What a tab shows. A thread is the session's chat; a chat is another thread of the project beside it, live, with its own message
 * box (mock o3: two threads side by side); the others reuse the side panel's pieces.
 */
import { VIEW_KIND } from "./tab-open.js";
import type { IconName } from "./icons.js";
export { VIEW_KIND } from "./tab-open.js";

export type TabKind = "thread" | "chat" | "file" | "diff" | "browser" | "terminal" | "whiteboard" | "notebook" | "sheet" | "schematic" | "changes" | "pr" | "check" | "tree" | "tasks" | "canvas" | "card";
export const TAB_KINDS: readonly TabKind[] = ["thread", "chat", "file", "diff", "browser", "terminal", "whiteboard", "notebook", "sheet", "schematic", "changes", "pr", "check", "tree", "tasks", "canvas", "card"];

/**
 * One of a kind per layout: the side panel's pieces keep one of each per session (the shells). Not the browser: each of its pages is
 * a tab of its own (Arun, 2026-12-05: "make it easier for handling multiple yk urls", plan approved with "build em boss"), keyed
 * b1, b2… (newPageKey), named by its page, closed, dragged and split like any other tab.
 */
const SINGLE: ReadonlySet<TabKind> = new Set<TabKind>(["terminal", "whiteboard", "changes", "pr", "check", "tree", "tasks", "canvas", "card"]);

/** The key of the one Browser tab kept before each page was a tab: read back, it becomes its pages (adoptPages). */
export const LEGACY_PAGE = "browser";

/**
 * The thread card as a tab, named "Thread" (Arun, 2026-12-05: "I like B i need this to be the main focus because this how people
 * can add more adgents and stuff too... we need to make this very easy to navigate and find!!!!"). One per thread, pinned first in
 * the group beside the chat, open on every thread; it has no × and is never closed, only moved to another group, and the group it
 * is in can be collapsed ("ok i think it should be opened by default but also collapsable as well..."). Its kind is "card"
 * because "thread" is the chat's.
 */
export const CARD_ID = "card:card";


export interface Tab {
  /** `${kind}:${key}`: the same file opened again is the tab already open. */
  id: string;
  kind: TabKind;
  /** The path for a file or a diff, the session for a thread, the kind itself for the rest. */
  key: string;
  /** Opened by a single click: in italics, and the next file opened that way takes its place. */
  preview?: boolean;
  /** Where to open a file at, once. */
  line?: number;
  /** Another thread's link, for a chat: what it is opened with. */
  invite?: string;
  /** A browser tab's page: where it is (kept, so it comes back there), none while it follows the project's own server. */
  url?: string;
  /** A browser tab sent to `url` (openPage): its page goes there each time this changes. For this visit, never kept. */
  ask?: number;
}

export interface Group {
  id: string;
  tabs: Tab[];
  active: string | null;
  /** Its tabs by when they were last in front, newest first: closing one shows the one used before it, ⌃Tab flips to it. */
  mru: string[];
}

/**
 * The groups' arrangement: a group, or groups side by side (row) or stacked (col) with their shares of the room. Once a seam is
 * dragged in a row or column that holds the chat, the groups beside the chat keep their size in pixels (`px`, 0 for the chat's own
 * kid) and the chat's takes what is left, so a window made smaller or larger leaves the seams where they were put (Orca's pinned
 * boundaries). A row or column without the chat keeps shares: it sits inside a group that is already a size of its own.
 */
export type Node = { g: string } | { dir: "row" | "col"; kids: Node[]; sizes: number[]; px?: number[] };

export interface Layout {
  v: 1;
  groups: Record<string, Group>;
  root: Node;
  /** The group with the keyboard: its active tab has the bar over it, and + opens there. */
  focus: string;
  /** For new group ids. */
  seq: number;
  /** The group the Thread tab is in, beside the chat, collapsed: the chat takes its room until it is opened again (sideGroup). */
  collapsed?: boolean;
  /** The browser tab used last: the one the band's Browser and a server's link bring forward (recentPage). */
  page?: string;
}

export interface TabSpec {
  kind: TabKind;
  /** A browser tab without one: the browser tab used last, else a new one (recentPage). */
  key?: string;
  line?: number;
  invite?: string;
  /** A browser tab: a new page of its own, whatever is open (+ and ⌘T). */
  fresh?: boolean;
  /** A browser tab on this address (openPage): the tab already showing it, else a new one. */
  url?: string;
}

export const tabId = (kind: TabKind, key: string): string => `${kind}:${key}`;
export const keyOf = (spec: TabSpec): string => (SINGLE.has(spec.kind) ? spec.kind : (spec.key ?? spec.kind));
const makeTab = (spec: TabSpec, preview: boolean): Tab => {
  const key = keyOf(spec);
  return { id: tabId(spec.kind, key), kind: spec.kind, key, ...(preview ? { preview: true } : {}), ...(spec.line ? { line: spec.line } : {}), ...(spec.kind === "chat" && spec.invite ? { invite: spec.invite } : {}), ...(spec.kind === "browser" && spec.url ? { url: spec.url } : {}) };
};

// ── the browser's pages ──────────────────────────────────────────────

/** Every browser tab, in the order the groups sit. */
export const pages = (l: Layout): Tab[] => allTabs(l).flatMap(({ tab }) => (tab.kind === "browser" ? [tab] : []));

/** A key for a new page: b1, b2…, one past the highest open. */
export function newPageKey(l: Layout): string {
  const n = pages(l).reduce((m, t) => Math.max(m, /^b(\d+)$/.test(t.key) ? Number(t.key.slice(1)) : 0), 0);
  return `b${n + 1}`;
}

/** The browser tab used last: the one kept as such, else the newest in the focused group's order of use, else any. */
export function recentPage(l: Layout): Tab | null {
  const all = pages(l);
  if (!all.length) return null;
  const kept = l.page ? all.find((t) => t.id === l.page) : undefined;
  if (kept) return kept;
  for (const gid of [l.focus, ...groupOrder(l.root)]) {
    const g = l.groups[gid];
    const id = g?.mru.find((x) => x.startsWith("browser:"));
    if (id) return all.find((t) => t.id === id) ?? null;
  }
  return all[0]!;
}

/** Two addresses for the same page: alike but for a trailing slash, a default port or the case of the host. */
export function samePage(a: string, b: string): boolean {
  const norm = (u: string) => {
    try {
      return new URL(u, "http://localhost/").href.replace(/\/$/, "");
    } catch {
      return u.replace(/\/$/, "");
    }
  };
  return !!a && !!b && norm(a) === norm(b);
}

/** The spec with its browser tab named: a new page's key, or the tab used last. */
function resolve(l: Layout, spec: TabSpec): TabSpec {
  if (spec.kind !== "browser" || spec.key) return spec;
  const r = spec.fresh ? null : recentPage(l);
  return { ...spec, key: r ? r.key : newPageKey(l) };
}

/** The views a thread's band menu offers, in the side panel's order (Workbench.tsx PANEL_ORDER), the check after them. */
export const VIEW_MENU: readonly TabKind[] = ["card", "tasks", "changes", "pr", "terminal", "browser", "whiteboard", "tree", "check"];
/** Each kind of tab's mark and, for the one-of-a-kind ones, its name: on its tab, in + and in the band's menu alike. */
export const KIND_ICON: Record<Exclude<TabKind, "thread">, IconName> = { chat: "compose", file: "file", diff: "file", browser: "globe", terminal: "terminal", whiteboard: "pencil", notebook: "notebook", sheet: "sheet", schematic: "schematic", changes: "list", pr: "gitPullRequest", check: "check", tree: "folderOpen", tasks: "kanban", canvas: "image", card: "threadCard" };
export const KIND_NAME: Record<Exclude<TabKind, "thread" | "chat" | "file" | "diff" | "notebook" | "sheet" | "schematic">, string> = { browser: "Browser", terminal: "Terminal", whiteboard: "Board", changes: "Changes", pr: "Pull request", check: "Check", tree: "Files", tasks: "Tasks", canvas: "Canvas", card: "Thread" };

/** The smallest share a group may be dragged to, in percent of its row or column. */
export const MIN_SHARE = 15;
/** The narrowest a group is drawn (Orca's minimum pane): under this many pixels each, one group shows at a time in one bar. */
export const GROUP_MIN = 240;
/** The chat's group is let get no narrower than this: its message box and replies want the room. */
export const CHAT_MIN = 320;
/**
 * The Thread tab's group opens this wide, its card's rows and agents whole (2026-12-05 review of the Thread tab: at 280 it showed only
 * its icon and the agent's name cut; Arun: "I need this to be the main focus").
 */
export const CARD_OPEN = 380;
/** And can be dragged down to this (Arun, 2026-12-05: "also allow for this to be dragged to be smaller in widht too"). */
export const CARD_MIN = 260;
/** The shortest a stacked group is let get. */
export const GROUP_MIN_H = 160;

/** A thread's layout before anything was opened: its chat, alone. */
export function initial(sid: string): Layout {
  const t = makeTab({ kind: "thread", key: sid }, false);
  return { v: 1, groups: { g1: { id: "g1", tabs: [t], active: t.id, mru: [t.id] } }, root: { g: "g1" }, focus: "g1", seq: 1 };
}

// ── reading ───────────────────────────────────────────────────────

/** Every group, left to right and top to bottom, as they sit on screen. */
export function groupOrder(root: Node): string[] {
  return "g" in root ? [root.g] : root.kids.flatMap(groupOrder);
}

/** The group a tab is in. */
export function groupOf(l: Layout, id: string): Group | null {
  for (const g of Object.values(l.groups)) if (g.tabs.some((t) => t.id === id)) return g;
  return null;
}

export function findTab(l: Layout, id: string): Tab | null {
  return groupOf(l, id)?.tabs.find((t) => t.id === id) ?? null;
}

/** The group holding this session's chat. */
export const threadGroup = (l: Layout): Group | null => Object.values(l.groups).find((g) => g.tabs.some((t) => t.kind === "thread")) ?? null;

/** The group the Thread tab is in, when it isn't the chat's own: the one its collapse hides. */
export function sideGroup(l: Layout): string | null {
  const g = groupOf(l, CARD_ID);
  return g && !g.tabs.some((t) => t.kind === "thread") ? g.id : null;
}

/** The group out of sight, collapsed, or null. */
export const hiddenGroup = (l: Layout): string | null => (l.collapsed ? sideGroup(l) : null);

/** A tab a person may close: never the chat (its thread closes from the strip), never the Thread tab. */
export const closable = (t: Tab): boolean => t.kind !== "thread" && t.kind !== "card";

/** Every tab, in the order the groups sit and each group's own order: the narrow window's one bar. */
export const allTabs = (l: Layout): { tab: Tab; group: string }[] => groupOrder(l.root).flatMap((g) => (l.groups[g]?.tabs ?? []).map((tab) => ({ tab, group: g })));

// ── changing (each returns a new layout; the one passed in is never changed) ──

const clone = (l: Layout): Layout => JSON.parse(JSON.stringify(l)) as Layout;

function touch(g: Group, id: string): void {
  g.active = id;
  g.mru = [id, ...g.mru.filter((x) => x !== id && g.tabs.some((t) => t.id === x))];
}

/** A tab brought to the front of its group, the group given the keyboard. */
export function activate(l: Layout, id: string): Layout {
  const at = groupOf(l, id);
  if (!at) return l;
  // A tab of a collapsed group brought forward opens the group again.
  const shown = hiddenGroup(l) === at.id;
  const page = id.startsWith("browser:");
  if (!shown && at.active === id && l.focus === at.id && at.mru[0] === id && (!page || l.page === id)) return l;
  const n = clone(l);
  touch(n.groups[at.id]!, id);
  n.focus = at.id;
  if (shown) delete n.collapsed;
  if (page) n.page = id;
  return n;
}

/** The keyboard to a group, its tabs as they are. */
export function focusGroup(l: Layout, gid: string): Layout {
  if (!l.groups[gid] || l.focus === gid) return l;
  return { ...l, focus: gid };
}

/** A preview kept: no longer in italics, no longer taken by the next file. */
export function pin(l: Layout, id: string): Layout {
  const t = findTab(l, id);
  if (!t?.preview) return l;
  const n = clone(l);
  delete findTab(n, id)!.preview;
  return n;
}

/** A group showing a thread: this one's chat or another thread's (layout-state.ts panes). */
const showsThread = (g: Group | undefined): boolean => !!g?.tabs.some((t) => t.kind === "thread" || t.kind === "chat");

/**
 * The group to the right of (or under) the chat, where files and the browser open: the first group after the chat's. With other
 * threads in view, the side views' group (the Thread tab's, else the first that shows no thread), never another thread's pane; none
 * when every other group is one (a group is made for it then).
 */
export function besideThread(l: Layout): string | null {
  const order = groupOrder(l.root);
  const home = threadGroup(l)?.id ?? order[0]!;
  const card = groupOf(l, CARD_ID)?.id;
  if (card && card !== home && !l.groups[card]!.tabs.some((t) => t.kind === "chat")) return card;
  const free = order.filter((g) => g !== home && !showsThread(l.groups[g]));
  const i = order.indexOf(home);
  const next = order[i + 1] ?? (i > 0 ? order[i - 1]! : null);
  if (next && !showsThread(l.groups[next])) return next;
  return free[0] ?? null;
}

/**
 * Opens a tab: brought forward where it is already open; else in `where` (a group, the focused one, or beside the chat, which is
 * split off to the right when the chat is alone). A preview takes the place of the group's last preview.
 */
export function open(l: Layout, spec0: TabSpec, opts: { where?: "focus" | "beside" | string; preview?: boolean; /** Shown in its group, the keyboard left where it was: what opens by itself never takes it from the chat. */ quiet?: boolean; /** Opened by itself (with quiet): behind the Thread tab where that is in front of the group it lands in. */ behind?: boolean; /** A group made beside the chat for it is this wide, in pixels (the side panel's width it takes the place of). */ px?: number } = {}): Layout {
  const spec = resolve(l, spec0);
  if (opts.quiet) {
    const n0 = open(l, spec, { ...opts, quiet: false, behind: false });
    // What opens by itself (Changes after a turn, the check, a page an agent serves) never opens a group a person collapsed.
    let n = n0 !== l && l.collapsed && !n0.collapsed ? { ...n0, collapsed: true } : n0;
    // Nor does it take the front from the Thread tab: it goes in behind it, its count on its tab (Arun, 2026-12-05: "I need this to
    // be the main focus"). Where the Thread tab isn't in front of that group, it comes forward as before.
    const g = opts.behind && n !== l ? groupOf(n, tabId(spec.kind, keyOf(spec))) : null;
    if (g && g.active !== CARD_ID && l.groups[g.id]?.active === CARD_ID) {
      n = clone(n);
      const ng = n.groups[g.id]!;
      ng.active = CARD_ID;
      ng.mru = [CARD_ID, ...ng.mru.filter((x) => x !== CARD_ID)];
    }
    return n === l || !n.groups[l.focus] || n.focus === l.focus ? n : { ...n, focus: l.focus };
  }
  const preview = !!opts.preview && (spec.kind === "file" || spec.kind === "diff");
  const tab = makeTab(spec, preview);
  const there = groupOf(l, tab.id);
  if (there) {
    let n = activate(l, tab.id);
    // Opened for good where it was only a preview: kept. A preview asked for again stays as it is.
    if (!preview) n = pin(n, tab.id);
    if (spec.line) {
      n = n === l ? clone(l) : n;
      findTab(n, tab.id)!.line = spec.line;
    }
    return n;
  }
  let n = clone(l);
  let gid: string;
  if (opts.where === "beside") {
    const b = besideThread(n);
    if (b) gid = b;
    else {
      // Beside the chat; with other threads in view, after the last of them, so no thread's pane is split for it.
      const home = allTabs(n).some(({ tab }) => tab.kind === "chat") ? groupOrder(n.root).at(-1)! : (threadGroup(n)?.id ?? groupOrder(n.root)[0]!);
      n = addGroup(n, home, "right");
      gid = groupOrder(n.root)[groupOrder(n.root).indexOf(home) + 1]!;
      // Its width, where it stands beside the chat in a row: the chat takes the rest.
      if (opts.px && opts.px > 0 && "dir" in n.root && n.root.dir === "row") {
        const at = n.root.kids.findIndex((k) => "g" in k && k.g === gid);
        if (at >= 0) n.root.px = n.root.kids.map((k, i) => (i === at ? Math.round(opts.px!) : holds(n, k) ? 0 : (n.root as { px?: number[] }).px?.[i] ?? 0));
        settle(n);
      }
    }
  } else gid = opts.where && opts.where !== "focus" && n.groups[opts.where] ? opts.where : n.groups[n.focus] ? n.focus : groupOrder(n.root)[0]!;
  const g = n.groups[gid]!;
  const old = preview ? g.tabs.findIndex((t) => t.preview) : -1;
  if (old >= 0) {
    // The last preview gives its place to this one.
    const gone = g.tabs[old]!.id;
    g.tabs[old] = tab;
    g.mru = g.mru.filter((x) => x !== gone);
  } else {
    const at = g.active ? g.tabs.findIndex((t) => t.id === g.active) : -1;
    g.tabs.splice(at >= 0 ? at + 1 : g.tabs.length, 0, tab);
  }
  touch(g, tab.id);
  n.focus = gid;
  if (tab.kind === "browser") n.page = tab.id;
  if (hiddenGroup(n) === gid) delete n.collapsed;
  pinCard(n);
  return n;
}

/**
 * An address opened in the browser (an agent's link, a server that came up, a page pressed in the chat): the tab already showing it
 * comes forward; else an empty one (a Browser just opened, still on its start page) goes there; else a new tab, beside the chat.
 * Never the page somebody is reading taken over (Arun, 2026-12-05: "A link from an agent would open as a new tab instead of
 * replacing the page you're looking at"). `shows`: where each tab's page is now, as it last said (its tab's address is where it
 * started). Opened by itself (quiet, behind) as open() has it: a collapsed group stays collapsed, the Thread tab in front.
 */
export function openPage(l: Layout, url: string, opts: { stamp: number; shows?: (t: Tab) => string | undefined; quiet?: boolean; behind?: boolean; px?: number }): Layout {
  const { stamp, shows, ...how } = opts;
  const all = pages(l);
  const hit = all.find((t) => samePage(t.url ?? "", url) || samePage(shows?.(t) ?? "", url));
  if (hit) return open(l, { kind: "browser", key: hit.key }, { where: "beside", ...how });
  const empty = all.find((t) => !t.url && !shows?.(t));
  const key = empty?.key ?? newPageKey(l);
  let n = open(l, { kind: "browser", key }, { where: "beside", ...how });
  n = n === l ? clone(l) : n;
  const t = findTab(n, tabId("browser", key));
  if (!t) return l;
  t.url = url;
  t.ask = stamp;
  n.page = t.id;
  return n;
}

/** Where a browser tab's page has gone, kept so it comes back there; the layout as it was when it is already that. */
export function setPage(l: Layout, id: string, url: string): Layout {
  const t = findTab(l, id);
  if (!t || t.kind !== "browser" || !url || t.url === url) return l;
  const n = clone(l);
  findTab(n, id)!.url = url;
  return n;
}

/** The Thread tab first in its group, wherever it is (mutates `n`). */
function pinCard(n: Layout): void {
  const g = groupOf(n, CARD_ID);
  const at = g ? g.tabs.findIndex((t) => t.id === CARD_ID) : -1;
  if (g && at > 0) g.tabs.unshift(...g.tabs.splice(at, 1));
}

/**
 * The Thread tab made sure of, in the Focus layout: where it is, first in its group; on a thread that has none yet (new, or a
 * layout kept before it was a tab), opened in front of the group beside the chat, a group made for it at `px` wide when the chat is
 * alone, the keyboard left with the chat.
 */
export function withCard(l: Layout, px?: number): Layout {
  const g = groupOf(l, CARD_ID);
  if (g) {
    if (g.tabs[0]?.id === CARD_ID) return l;
    const n = clone(l);
    pinCard(n);
    return n;
  }
  const n = open(l, { kind: "card" }, { where: "beside", quiet: true, ...(px && px > 0 ? { px } : {}) });
  pinCard(n);
  return n;
}

/** The Thread tab taken out, where the card is drawn over the chat instead (the Classic layout). */
export function withoutCard(l: Layout): Layout {
  return groupOf(l, CARD_ID) ? remove(l, CARD_ID) : l;
}

/** A group collapsed (the one the Thread tab is in, beside the chat) or opened again; the keyboard goes to the chat. */
export function collapse(l: Layout, on: boolean): Layout {
  if (!on) {
    if (!l.collapsed) return l;
    const { collapsed: _c, ...rest } = l;
    return rest;
  }
  const g = sideGroup(l);
  if (!g || l.collapsed) return l;
  return { ...l, collapsed: true, focus: l.focus === g ? (threadGroup(l)?.id ?? groupOrder(l.root).find((x) => x !== g)!) : l.focus };
}

/** A new empty group beside `gid`: to its right, or under it. Its id is returned as the layout's focus. */
function addGroup(l: Layout, gid: string, side: "right" | "down"): Layout {
  const n = clone(l);
  const id = `g${n.seq + 1}`;
  n.seq += 1;
  n.groups[id] = { id, tabs: [], active: null, mru: [] };
  const dir = side === "right" ? "row" : "col";
  const put = (node: Node): Node => {
    if ("g" in node) return node.g === gid ? { dir, kids: [node, { g: id }], sizes: [50, 50] } : node;
    const i = node.kids.findIndex((k) => "g" in k && k.g === gid);
    if (i >= 0 && node.dir === dir) {
      // Beside a group in a row of them (or under one in a column): the new one shares the place of the one it was split from.
      const half = node.sizes[i]! / 2;
      const kids = [...node.kids.slice(0, i + 1), { g: id }, ...node.kids.slice(i + 1)];
      const sizes = [...node.sizes.slice(0, i), half, half, ...node.sizes.slice(i + 1)];
      // A group of a fixed width split: each half keeps half of it; the chat's split: the new one's width is worked out (settle).
      const px = node.px ? ((p) => [...node.px!.slice(0, i), p, p, ...node.px!.slice(i + 1)])(node.px[i]! > 0 ? Math.round(node.px[i]! / 2) : 0) : undefined;
      return { ...node, kids, sizes, ...(px ? { px } : {}) };
    }
    return { ...node, kids: node.kids.map(put) };
  };
  n.root = put(n.root);
  n.focus = id;
  settle(n);
  return n;
}

/**
 * Split right or down: the tab (the group's active one by default) moves to a new group on that side. A group of one tab has
 * nothing to leave behind, so it isn't split.
 */
export function split(l: Layout, gid: string, side: "right" | "down", id?: string): Layout {
  const g = l.groups[gid];
  const moving = id ?? g?.active;
  if (!g || !moving || !g.tabs.some((t) => t.id === moving) || g.tabs.length < 2) return l;
  const n = addGroup(l, gid, side);
  return move(n, moving, n.focus, 0);
}

/** Whether a group can be split: it has two tabs or more. */
export const canSplit = (l: Layout, gid: string): boolean => (l.groups[gid]?.tabs.length ?? 0) >= 2;

/**
 * A tab dragged to a place in a group's bar (another group's, or along its own to reorder), or onto a group's edge, where a new
 * group takes it. The group it leaves closes when it is left empty.
 */
export function move(l: Layout, id: string, to: string, index: number): Layout {
  const from = groupOf(l, id);
  if (!from || !l.groups[to]) return l;
  const n = clone(l);
  const src = n.groups[from.id]!;
  const dst = n.groups[to]!;
  const at = src.tabs.findIndex((t) => t.id === id);
  const [tab] = src.tabs.splice(at, 1);
  // Moved by hand: it's wanted, not a passing look.
  delete tab!.preview;
  // The Thread tab moved is in sight: its group, whichever it is now, isn't collapsed.
  if (id === CARD_ID) delete n.collapsed;
  // The index is a gap in the bar as it was before the drag: along its own bar, the tab's own place no longer counts.
  let i = Math.max(0, Math.min(index, dst.tabs.length + (src === dst ? 1 : 0)));
  if (src === dst && at < i) i -= 1;
  dst.tabs.splice(i, 0, tab!);
  if (src !== dst) {
    src.mru = src.mru.filter((x) => x !== id);
    if (src.active === id) src.active = src.mru[0] ?? src.tabs[0]?.id ?? null;
  }
  touch(dst, id);
  n.focus = to;
  if (src.tabs.length) settle(n);
  const out = src.tabs.length ? n : dropGroup(n, src.id);
  pinCard(out);
  return out;
}

/** A drag onto a group's right or bottom edge: a new group there, with the tab in it. */
export function moveToEdge(l: Layout, id: string, gid: string, side: "right" | "down"): Layout {
  const from = groupOf(l, id);
  if (!from || !l.groups[gid]) return l;
  // The only tab of a group, dropped on its own edge: it is already there.
  if (from.id === gid && from.tabs.length < 2) return l;
  const n = addGroup(l, gid, side);
  return move(n, id, n.focus, 0);
}

/**
 * The most other threads open beside this one, each a live chat of its own: four threads in view at once (Arun, 2026-12-06: "split
 * to be able to handle like 4 threads in view"; layout-state.ts arranges them).
 */
export const MAX_CHATS = 3;

/**
 * Another thread dropped on the groups (dragged from the sidebar or the thread strip): its chat opens as a tab where it was let go,
 * on a group's edge (a new group there), in a bar at a place, or at the end of a group. Up to MAX_CHATS other threads: one more
 * takes the place of the one in the group it is dropped on, else of the first one open. This thread itself, dropped, is its own
 * tab, moved as a tab is.
 */
export function openAt(l: Layout, spec: { sid: string; invite: string }, gid: string, at: { side: "right" | "down" } | { index: number }): Layout {
  if (!l.groups[gid]) return l;
  const own = threadGroup(l)?.tabs.find((t) => t.kind === "thread");
  if (own?.key === spec.sid) return "side" in at ? moveToEdge(l, own.id, gid, at.side) : move(l, own.id, gid, at.index);
  const id = tabId("chat", spec.sid);
  if (groupOf(l, id)) return "side" in at ? moveToEdge(l, id, gid, at.side) : move(l, id, gid, at.index);
  let n = l;
  const chats = allTabs(n).filter(({ tab }) => tab.kind === "chat");
  const other = chats.length >= MAX_CHATS ? (chats.find((c) => c.group === gid) ?? chats[0]) : undefined;
  // The chat it replaces leaves its place to this one; its group goes with it when that was all it held, unless it is the target.
  if (other) {
    const g = n.groups[other.group]!;
    if (g.id === gid && g.tabs.length === 1 && !("side" in at)) {
      n = clone(n);
      const ng = n.groups[gid]!;
      ng.tabs = [makeTab({ kind: "chat", key: spec.sid, invite: spec.invite }, false)];
      touch(ng, ng.tabs[0]!.id);
      ng.mru = [ng.tabs[0]!.id];
      n.focus = gid;
      return n;
    }
    n = close(n, other.tab.id);
    if (!n.groups[gid]) gid = threadGroup(n)?.id ?? groupOrder(n.root)[0]!;
  }
  let dst = gid;
  let index = "side" in at ? 0 : at.index;
  if ("side" in at) {
    n = addGroup(n, gid, at.side);
    dst = n.focus;
  } else n = clone(n);
  const g = n.groups[dst]!;
  const tab = makeTab({ kind: "chat", key: spec.sid, invite: spec.invite }, false);
  g.tabs.splice(Math.max(0, Math.min(index, g.tabs.length)), 0, tab);
  touch(g, tab.id);
  n.focus = dst;
  pinCard(n);
  return n;
}

/** A group taken out, its share given to its neighbour, and a row or column of one folded into its parent. */
function dropGroup(l: Layout, gid: string): Layout {
  if (groupOrder(l.root).length < 2) return l;
  const n = clone(l);
  delete n.groups[gid];
  const cut = (node: Node): Node | null => {
    if ("g" in node) return node.g === gid ? null : node;
    const kids: Node[] = [];
    const sizes: number[] = [];
    const px: number[] = [];
    let freed = 0;
    node.kids.forEach((k, i) => {
      const c = cut(k);
      if (c) (kids.push(c), sizes.push(node.sizes[i]!), px.push(node.px?.[i] ?? 0));
      else freed += node.sizes[i]!;
    });
    if (!kids.length) return null;
    if (kids.length === 1) return kids[0]!;
    // Shared out by size, so the groups left keep their proportions to each other.
    const total = sizes.reduce((a, b) => a + b, 0);
    const { px: _px, ...rest } = node;
    return { ...rest, kids, sizes: sizes.map((s) => s + (freed * s) / total), ...(node.px ? { px } : {}) };
  };
  n.root = cut(n.root) ?? { g: groupOrder(l.root).find((x) => x !== gid)! };
  if (!n.groups[n.focus]) n.focus = threadGroup(n)?.id ?? groupOrder(n.root)[0]!;
  settle(n);
  return n;
}

/**
 * A tab closed: the one used before it comes to the front, and a group left empty closes. The chat is never closed from here: its
 * tab is the thread's, and closing a thread is the thread strip's to do (threads.tsx).
 */
export function close(l: Layout, id: string): Layout {
  const t = findTab(l, id);
  // Nor the Thread tab: it has no ×, and its group collapses instead (collapse).
  return t && closable(t) ? remove(l, id) : l;
}

/** A tab taken out, whatever it is. */
function remove(l: Layout, id: string): Layout {
  const g = groupOf(l, id);
  if (!g) return l;
  const n = clone(l);
  const ng = n.groups[g.id]!;
  const at = ng.tabs.findIndex((x) => x.id === id);
  ng.tabs.splice(at, 1);
  ng.mru = ng.mru.filter((x) => x !== id);
  if (ng.active === id) ng.active = ng.mru[0] ?? ng.tabs[Math.min(at, ng.tabs.length - 1)]?.id ?? null;
  return ng.tabs.length ? n : dropGroup(n, g.id);
}

/** Every tab of a group but this one (and the chat, which stays). */
export function closeOthers(l: Layout, id: string): Layout {
  const g = groupOf(l, id);
  if (!g) return l;
  return g.tabs.filter((t) => t.id !== id && closable(t)).reduce((n, t) => close(n, t.id), activate(l, id));
}

/** Every tab of a group (the chat stays). */
export function closeGroup(l: Layout, gid: string): Layout {
  const g = l.groups[gid];
  if (!g) return l;
  return g.tabs.filter(closable).reduce((n, t) => close(n, t.id), l);
}

/** Every file and diff, everywhere (⌥⌘W). */
export function closeFiles(l: Layout): Layout {
  return allTabs(l)
    .filter(({ tab }) => tab.kind === "file" || tab.kind === "diff")
    .reduce((n, { tab }) => close(n, tab.id), l);
}

/** The next or previous tab of the focused group, round from the end (⌘⇧] and ⌘⇧[). */
export function step(l: Layout, by: 1 | -1): Layout {
  const g = l.groups[l.focus];
  if (!g || g.tabs.length < 2) return l;
  const i = g.tabs.findIndex((t) => t.id === g.active);
  return activate(l, g.tabs[(i + by + g.tabs.length) % g.tabs.length]!.id);
}

/** The tab used before this one in the focused group (⌃Tab), or null when there is none. */
export function lastUsed(l: Layout): string | null {
  const g = l.groups[l.focus];
  return g?.mru.find((x) => x !== g.active && g.tabs.some((t) => t.id === x)) ?? null;
}

/** A divider dragged: the two groups either side of it share the same room differently, neither under MIN_SHARE. */
export function resize(l: Layout, path: number[], at: number, share: number): Layout {
  const n = clone(l);
  let node: Node = n.root;
  for (const i of path) {
    if ("g" in node) return l;
    node = node.kids[i]!;
  }
  if ("g" in node || at < 1 || at >= node.kids.length) return l;
  const pair = node.sizes[at - 1]! + node.sizes[at]!;
  const before = node.sizes.slice(0, at - 1).reduce((a, b) => a + b, 0);
  const left = Math.max(MIN_SHARE, Math.min(pair - MIN_SHARE, share - before));
  node.sizes[at - 1] = left;
  node.sizes[at] = pair - left;
  return n;
}

/** The row or column at a path from the root, in a layout that may be changed. */
function nodeAt(root: Node, path: number[]): Extract<Node, { dir: unknown }> | null {
  let node: Node | undefined = root;
  for (const i of path) {
    if (!node || "g" in node) return null;
    node = node.kids[i];
  }
  return !node || "g" in node ? null : node;
}

/**
 * A seam dragged, or nudged by a key: each kid of the row or column at `path` this many pixels, as measured on screen. Where the
 * chat is in it, the others keep these pixels and the chat's kid takes what is left; elsewhere they are shares.
 */
export function resizeTo(l: Layout, path: number[], px: number[]): Layout {
  const node0 = nodeAt(l.root, path);
  const total = px.reduce((a, b) => a + Math.max(0, b), 0);
  if (!node0 || px.length !== node0.kids.length || !(total > 0) || px.some((x) => !Number.isFinite(x))) return l;
  const n = clone(l);
  const node = nodeAt(n.root, path)!;
  // A collapsed group in the row measures nothing on screen: it keeps the share and the pixels it had, for when it opens again.
  const h = hiddenGroup(l);
  const hid = h ? node.kids.findIndex((k) => "g" in k && k.g === h) : -1;
  const keep = hid >= 0 ? node.sizes[hid]! : 0;
  const rest = px.reduce((a, b, i) => (i === hid ? a : a + Math.max(0, b)), 0);
  if (hid >= 0 && !(rest > 0)) return l;
  const wasPx = node.px?.[hid] ?? 0;
  node.sizes = px.map((x, i) => (i === hid ? keep : hid >= 0 ? (Math.max(0, x) / rest) * (100 - keep) : (Math.max(0, x) / total) * 100));
  const a = node.kids.findIndex((k) => holds(n, k));
  if (a >= 0) node.px = px.map((x, i) => (i === a ? 0 : i === hid ? (wasPx > 0 ? wasPx : Math.max(1, Math.round((rest / (100 - keep)) * keep))) : Math.max(1, Math.round(x))));
  else delete node.px;
  return n;
}

/** A seam double-clicked: the row or column it is in back to equal shares, every pixel size let go. */
export function even(l: Layout, path: number[]): Layout {
  const node0 = nodeAt(l.root, path);
  if (!node0) return l;
  const n = clone(l);
  const node = nodeAt(n.root, path)!;
  node.sizes = node.kids.map(() => 100 / node.kids.length);
  delete node.px;
  return n;
}

/** Whether a part of the layout holds this thread's chat. */
export function holds(l: Layout, node: Node): boolean {
  return groupOrder(node).some((g) => l.groups[g]?.tabs.some((t) => t.kind === "thread"));
}

/**
 * Pixel sizes kept true to the layout after a change (mutates `n`): only where the chat is, the chat's own kid at 0 (it takes the
 * rest), a kid of no known size given one from its share of the row as it was last measured, and none at all where nothing is
 * known.
 */
function settle(n: Layout): void {
  const walk = (node: Node): void => {
    if ("g" in node) return;
    node.kids.forEach(walk);
    if (!node.px) return;
    const a = node.kids.findIndex((k) => holds(n, k));
    if (a < 0 || node.px.length !== node.kids.length) return void delete node.px;
    // The row's width as last measured, from the kids whose pixels and shares are both known.
    let known = 0;
    let share = 0;
    node.px.forEach((x, i) => {
      if (i !== a && x > 0) (known += x), (share += node.sizes[i]!);
    });
    if (!(known > 0) || !(share > 0)) return void delete node.px;
    const whole = (known / share) * 100;
    node.px = node.px.map((x, i) => (i === a ? 0 : x > 0 ? x : Math.max(1, Math.round((whole * node.sizes[i]!) / 100))));
  };
  walk(n.root);
}

/**
 * The room a part of the layout needs along a direction, in pixels: a group its least, a row the sum of its kids' across and the
 * most of them down, a column the other way round. Under this, the groups fold into one bar (TabGroups.tsx).
 */
export function need(l: Layout, node: Node, dir: "row" | "col"): number {
  if ("g" in node) {
    if (node.g === hiddenGroup(l)) return 0;
    const tabs = l.groups[node.g]?.tabs ?? [];
    // Another thread's chat wants the room this one's does: its replies and its own message box (layout-state.ts PANE_MIN_W).
    return dir === "row" ? (tabs.some((t) => t.kind === "thread" || t.kind === "chat") ? CHAT_MIN : tabs.some((t) => t.kind === "card") ? CARD_MIN : GROUP_MIN) : GROUP_MIN_H;
  }
  const each = node.kids.map((k) => need(l, k, dir));
  return node.dir === dir ? each.reduce((a, b) => a + b, 0) : Math.max(...each);
}

// ── the side panel, as tabs ─────────────────────────────────────────

/** What the side panel was showing for a thread before its views became tabs: its open views, the one in front and its width. */
export interface PanelWas {
  views: TabKind[];
  active: TabKind | null;
  width: number;
}

/**
 * Read from what Workbench.tsx kept (`mpa.benchOpen.<sid>`, `acode.panel.tabs.<sid>`, `mpa.bench[.<sid>]`, `mpa.benchWidth[.<sid>]`):
 * null unless the panel was open in this thread.
 */
export function panelWas(sid: string, read: (k: string) => string | null): PanelWas | null {
  try {
    if (read(`mpa.benchOpen.${sid}`) !== "1") return null;
    const kind = (t: unknown): TabKind | null => (typeof t === "string" && VIEW_KIND[t]) || null;
    let list: unknown = [];
    try {
      list = JSON.parse(read(`acode.panel.tabs.${sid}`) ?? "[]");
    } catch {
      list = [];
    }
    const active = kind(read(`mpa.bench.${sid}`) ?? read("mpa.bench")) ?? "tasks";
    const views = [...new Set([...(Array.isArray(list) ? list.map(kind) : []), active].filter((k): k is TabKind => !!k))];
    const w = Number(read(`mpa.benchWidth.${sid}`) ?? read("mpa.benchWidth"));
    return { views, active, width: w >= 320 && w <= 980 ? w : 560 };
  } catch {
    return null;
  }
}

/**
 * The side panel a thread had open, as tabs (first open of it since its views became tabs): its views in a group to the right of
 * the chat, the one it was showing in front, that group as wide as the panel was. The keyboard stays with the chat.
 */
export function adoptPanel(l: Layout, was: PanelWas): Layout {
  if (!was.views.length) return l;
  const fresh = !was.views.some((k) => groupOf(l, tabId(k, k)));
  let n = l;
  // The browser as the one tab it was then, made its pages after (adoptPages).
  for (const k of was.views) n = open(n, { kind: k, key: k }, { where: "beside", quiet: true, ...(fresh ? { px: was.width } : {}) });
  if (was.active && groupOf(n, tabId(was.active, was.active))) n = { ...activate(n, tabId(was.active, was.active)), focus: n.focus };
  return n;
}

/** A browser tab's address as it may be kept: the web, or a page through ACode (a ticket's path). */
const pageUrl = (u: unknown): u is string => typeof u === "string" && u.length < 4096 && (/^https?:\/\//i.test(u) || u.startsWith("/api/preview/"));

/** The pages the browser had when it was one tab with its own row of them (Preview.tsx savedPreview, `acode.preview.<sid>`). */
export interface PagesWere {
  /** Each page's address, "" for one following the project. */
  pages: string[];
  /** The one in front. */
  at: number;
}

export function pagesWere(sid: string, read: (k: string) => string | null): PagesWere | null {
  try {
    const v = JSON.parse(read(`acode.preview.${sid}`) ?? "null") as { tabs?: unknown; at?: unknown } | null;
    const list = Array.isArray(v?.tabs) ? v.tabs.filter((u): u is string => u === "" || pageUrl(u)).slice(0, 12) : [];
    return list.length ? { pages: list, at: Math.min(Math.max(0, Number(v?.at) || 0), list.length - 1) } : null;
  } catch {
    return null;
  }
}

/**
 * The one Browser tab of before, made its pages, each a tab of its own (2026-12-05): the page that was in front where that tab was,
 * in front where it was, the others right behind it in their order. Nobody loses a page. Only that tab is changed, so this is done
 * once: a layout without it is given back as it is.
 */
export function adoptPages(l: Layout, was: PagesWere | null): Layout {
  const legacy = tabId("browser", LEGACY_PAGE);
  const g0 = groupOf(l, legacy);
  if (!g0) return l;
  const n = clone(l);
  const g = n.groups[g0.id]!;
  const list = was?.pages.length ? was.pages : [""];
  const at = was ? Math.min(Math.max(0, was.at), list.length - 1) : 0;
  const order = [at, ...list.keys()].filter((i, k, all) => all.indexOf(i) === k);
  // Keys from one past the highest page open, the old tab put out of the count.
  const base = Number(newPageKey({ ...n, groups: { ...n.groups, [g.id]: { ...g, tabs: g.tabs.filter((t) => t.id !== legacy) } } }).slice(1));
  const made: Tab[] = order.map((i, k) => ({ id: tabId("browser", `b${base + k}`), kind: "browser", key: `b${base + k}`, ...(list[i] ? { url: list[i]! } : {}) }));
  const front = made[0]!.id;
  const i = g.tabs.findIndex((t) => t.id === legacy);
  g.tabs.splice(i, 1, ...made);
  g.mru = [...g.mru.map((x) => (x === legacy ? front : x)), ...made.slice(1).map((t) => t.id)];
  if (g.active === legacy) g.active = front;
  n.page = front;
  return n;
}

// ── keeping ───────────────────────────────────────────────────────

export const storeKey = (sid: string): string => `acode.tabs.${sid}`;

/**
 * A stored layout read back, or null when it isn't one: anything unknown dropped, the chat's tab made sure of (exactly once, for
 * this thread), empty groups gone, sizes made whole again. Never trusts what it reads: storage outlives a version of this file.
 */
export function parse(raw: string | null, sid: string): Layout | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const o = v as Partial<Layout>;
  if (o.v !== 1 || !o.groups || typeof o.groups !== "object" || !o.root) return null;
  const groups: Record<string, Group> = {};
  const seen = new Set<string>();
  for (const [gid, g0] of Object.entries(o.groups)) {
    const g = g0 as Partial<Group> | null;
    if (!g || !Array.isArray(g.tabs) || !/^g\d+$/.test(gid)) continue;
    const tabs: Tab[] = [];
    for (const t0 of g.tabs as unknown[]) {
      const t = t0 as Partial<Tab> | null;
      if (!t || typeof t.key !== "string" || !TAB_KINDS.includes(t.kind as TabKind)) continue;
      const kind = t.kind as TabKind;
      // Another thread's chat in this one's layout (a stored layout copied over) would be a second chat: it's this thread's.
      const key = kind === "thread" ? sid : keyOf({ kind, key: t.key });
      const id = tabId(kind, key);
      if (seen.has(id) || (kind !== "thread" && !key)) continue;
      // Another thread's chat needs its link, is never this thread, and there are MAX_CHATS at most.
      if (kind === "chat" && (typeof t.invite !== "string" || !t.invite || key === sid || [...seen].filter((x) => x.startsWith("chat:")).length >= MAX_CHATS)) continue;
      seen.add(id);
      tabs.push({ id, kind, key, ...(t.preview ? { preview: true } : {}), ...(kind === "chat" ? { invite: t.invite! } : {}), ...(kind === "browser" && pageUrl(t.url) ? { url: t.url } : {}) });
    }
    if (!tabs.length) continue;
    const ids = tabs.map((t) => t.id);
    const mru = Array.isArray(g.mru) ? (g.mru as unknown[]).filter((x): x is string => typeof x === "string" && ids.includes(x)) : [];
    const active = typeof g.active === "string" && ids.includes(g.active) ? g.active : (mru[0] ?? ids[0]!);
    groups[gid] = { id: gid, tabs, active, mru: mru.length ? mru : [active] };
  }
  const used = new Set<string>();
  const walk = (node0: unknown, depth: number): Node | null => {
    const node = node0 as Partial<Node> & { g?: unknown; kids?: unknown; sizes?: unknown; dir?: unknown };
    if (!node || typeof node !== "object" || depth > 8) return null;
    if (typeof node.g === "string") return groups[node.g] && !used.has(node.g) ? (used.add(node.g), { g: node.g }) : null;
    if ((node.dir !== "row" && node.dir !== "col") || !Array.isArray(node.kids)) return null;
    const kids: Node[] = [];
    const sizes: number[] = [];
    const px: number[] = [];
    const hasPx = Array.isArray((node as { px?: unknown }).px);
    (node.kids as unknown[]).forEach((k, i) => {
      const c = walk(k, depth + 1);
      const s = Array.isArray(node.sizes) ? Number((node.sizes as unknown[])[i]) : NaN;
      const p = hasPx ? Number(((node as { px: unknown[] }).px)[i]) : NaN;
      if (c) (kids.push(c), sizes.push(Number.isFinite(s) && s > 0 ? s : 50), px.push(Number.isFinite(p) && p > 0 && p < 20000 ? Math.round(p) : 0));
    });
    if (!kids.length) return null;
    if (kids.length === 1) return kids[0]!;
    const total = sizes.reduce((a, b) => a + b, 0);
    return { dir: node.dir, kids, sizes: sizes.map((s) => (s / total) * 100), ...(hasPx ? { px } : {}) };
  };
  const root = walk(o.root, 0);
  if (!root) return null;
  for (const gid of Object.keys(groups)) if (!used.has(gid)) delete groups[gid];
  const l: Layout = { v: 1, groups, root, focus: typeof o.focus === "string" && groups[o.focus] ? o.focus : groupOrder(root)[0]!, seq: Math.max(Number(o.seq) || 0, ...Object.keys(groups).map((g) => Number(g.slice(1)))), ...(o.collapsed === true ? { collapsed: true } : {}) };
  if (typeof o.page === "string" && o.page.startsWith("browser:") && groupOf(l, o.page)) l.page = o.page;
  // The chat is always somewhere: in the first group when nothing kept it.
  if (!threadGroup(l)) l.groups[groupOrder(l.root)[0]!]!.tabs.unshift(makeTab({ kind: "thread", key: sid }, false));
  // The keyboard never in a collapsed group.
  if (l.focus === hiddenGroup(l)) l.focus = threadGroup(l)!.id;
  settle(l);
  return l;
}

/** Read for a thread: what was kept, else its chat alone. */
export function load(sid: string, read: (k: string) => string | null): Layout {
  let raw: string | null = null;
  try {
    raw = read(storeKey(sid));
  } catch {
    // Private mode, or storage turned off: the chat alone.
  }
  return parse(raw, sid) ?? initial(sid);
}

/** Kept for a thread; a layout of the chat alone isn't worth a key. */
export function save(sid: string, l: Layout, write: (k: string, v: string | null) => void): void {
  const plain = groupOrder(l.root).length === 1 && Object.values(l.groups)[0]!.tabs.length === 1;
  try {
    // Where to open a file at is for once, not for every reload; so is a page's ask.
    const kept: Layout = { ...l, groups: Object.fromEntries(Object.entries(l.groups).map(([k, g]) => [k, { ...g, tabs: g.tabs.map(({ line: _line, ask: _ask, ...t }) => t) }])) };
    write(storeKey(sid), plain ? null : JSON.stringify(kept));
  } catch {
    // A preference: losing it costs the tabs, not the work.
  }
}
