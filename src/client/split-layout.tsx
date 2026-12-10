import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type DragEvent as ReactDragEvent, type ReactNode, type RefObject } from "react";
import type { SessionState } from "../session/projection.js";
import { ENGINE_NAMES, type EngineTool } from "../types.js";
import * as L from "./tab-layout.js";
import * as S from "./layout-state.js";
import { ThreadsCtx, type ThreadsData } from "./threads-data.js";
import { paneCtxs, paneSubs, type PaneCtx } from "./pane-link.js";
import { EngineMark } from "./BrandMarks.js";
import { Icon } from "./icons.js";
import { MenuButton, type MenuItem } from "./ui.js";
import { shortcut } from "./Shortcuts.js";
import { getMode } from "./ide/mode.js";
import "./split-layout.css";

// While a press is held, a message box that has the keyboard stays unfolded (split-layout.css): it folds once the button is let go.
// Folding on the press itself moved the chat ~47px under the pointer, so a first click just above the box landed on nothing
// (2026-12-08). Only the box with focus is held; a folded one stays folded.
if (typeof document !== "undefined") {
  let held: Element | null = null;
  const up = () => {
    const el = held;
    held = null;
    // At the release itself: the press and release already have their targets, and what the click opens (a menu sizing itself to
    // the room above the box) sees the box as it will stay.
    el?.removeAttribute("data-keep");
  };
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType === "touch") return;
      up();
      held = document.activeElement?.closest("div.composer") ?? null;
      held?.setAttribute("data-keep", "");
    },
    { capture: true, passive: true },
  );
  document.addEventListener("pointerup", up, { passive: true });
  document.addEventListener("pointercancel", up, { passive: true });
  addEventListener("blur", up);
}

/**
 * The split, reworked (Arun, 2026-12-06: "Also fix the layout stuff like split to be able to handle like 4 threads in view or
 * something be customizable but also clean and visible"). Up to four threads in view in a coding session's tab groups (TabGroups.tsx),
 * arranged by a preset from a small Layout control in the band: Single, 2 columns, 3 columns, 2×2 grid, 1 big + 2 stacked, Rows.
 * Each thread beside this one has a slim header of its own (its agents' marks, its name, how it stands in a word, amber only when it
 * needs you, red when it failed, and a ··· to close, maximize or move it); the pane with the keyboard has a quiet outline. A window
 * too small for the preset drops to the nearest one that fits and says so in the control. ⌘\ puts the next thread beside, ⌘1 to ⌘4
 * give a pane the keyboard, ⌘⇧↵ maximizes it. The preset is kept per thread and per window (layout-state.ts).
 */

// ── reading what each thread's own screen says (pane-link.ts) ──
const subFns = new Map<string, (f: () => void) => () => void>();
/** One subscribe function per thread, so a hook reading it keeps its subscription across renders. */
function subOf(sid: string) {
  let fn = subFns.get(sid);
  if (!fn)
    subFns.set(
      sid,
      (fn = (f: () => void) => {
        const s = paneSubs.get(sid) ?? new Set();
        paneSubs.set(sid, s);
        s.add(f);
        return () => void s.delete(f);
      }),
    );
  return fn;
}
const noSub = () => () => {};
const none = (): undefined => undefined;
/** What a thread drawn beside another hands its side views, while it is drawn; undefined otherwise. */
export const usePaneCtx = (sid: string | null): PaneCtx | undefined => useSyncExternalStore(sid ? subOf(sid) : noSub, sid ? () => paneCtxs.get(sid) : none);

const SPLIT_CMD = "friday:split-cmd";
type Cmd = { preset: S.Preset } | { reset: true } | { pin: boolean } | { max: "toggle" } | { add: true };
const send = (sid: string, cmd: Cmd) => void dispatchEvent(new CustomEvent(SPLIT_CMD, { detail: { sid, cmd } }));

/** What the band's control shows of a thread's split, told by its groups. */
export interface SplitInfo {
  panes: number;
  chosen: S.Preset | "custom";
  shown: S.Preset | null;
  /** The preset chosen didn't fit the window: the one shown instead. */
  fit: boolean;
  pinned: boolean;
  maxed: boolean;
  /** A thread in view, without the keyboard, waits on you. */
  needs: boolean;
  /** The side views can be pinned: there are some. */
  side: boolean;
  /** The groups are folded into one bar: the window holds one pane at a time. */
  narrow: boolean;
}
const infos = new Map<string, SplitInfo>();
const infoSubs = new Set<() => void>();
function tellInfo(sid: string, v: SplitInfo | null): void {
  const was = infos.get(sid);
  if (v ? !!was && JSON.stringify(was) === JSON.stringify(v) : !was) return;
  if (v) infos.set(sid, v);
  else infos.delete(sid);
  for (const f of infoSubs) f();
}
const useInfo = (sid: string) => useSyncExternalStore((f) => (infoSubs.add(f), () => void infoSubs.delete(f)), () => infos.get(sid));

const stores: S.Stores = {
  win: { get: (k) => sessionStorage.getItem(k), set: (k, v) => (v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v)) },
  all: { get: (k) => localStorage.getItem(k), set: (k, v) => (v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v)) },
};

const notice = (detail: string) => dispatchEvent(new CustomEvent("friday:notice", { detail }));
const mac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** A thread's state in a word, and its tone: amber only when it needs you, red when it failed. */
export function stateWord(status: SessionState["run"]["status"] | undefined, needs: boolean): { word: string; tone: "needs" | "failed" | "live" | "" } {
  if (needs || status === "waiting_for_human") return { word: "Needs you", tone: "needs" };
  if (status === "error") return { word: "Failed", tone: "failed" };
  if (status === "running") return { word: "Working", tone: "live" };
  if (status === "paused") return { word: "Paused", tone: "" };
  return { word: "Idle", tone: "" };
}

/** Where a thread stands, from its own screen when it is drawn, else from what the sidebar knows. */
function standingOf(d: ThreadsData | null, sid: string, status: SessionState["run"]["status"] | undefined) {
  const needs = !!d && (d.attention.items.some((i) => i.sid === sid && i.kind !== "stopped") || (d.attention.needSids.has(sid) && !d.attention.working.has(sid)));
  const stopped = !!d && d.attention.items.some((i) => i.sid === sid && i.kind === "stopped");
  const st = status ?? (d?.attention.working.has(sid) ? "running" : stopped ? "error" : undefined);
  return stateWord(st, needs && status !== "running");
}

// ── the groups' side: what TabGroups.tsx asks of the split ───────────────────────────────────────

export interface SplitArgs {
  sid: string;
  layout: L.Layout;
  live: RefObject<L.Layout>;
  change: (f: (l: L.Layout) => L.Layout) => void;
  root: RefObject<HTMLDivElement | null>;
  /** This thread's run, for its own pane's state. */
  status: SessionState["run"]["status"];
  /** The side views' column's width as the session would have it (the side panel's), before the split narrows it. */
  sideWant: () => number;
  /** The groups are folded into one bar (too narrow for them). */
  narrow: boolean;
}

export interface Split {
  /** Threads in view. */
  panes: number;
  /** The group drawn alone, maximized, or null. */
  max: string | null;
  /** A part of the layout out of sight while another is maximized. */
  hidden: (node: L.Node) => boolean;
  /** The thread whose side views show (the pane with the keyboard last); this thread's own when it is. */
  attached: string;
  /** A group that is one other thread alone: drawn with a pane header rather than a bar of tabs. */
  headed: (gid: string) => boolean;
  /** This group's thread waits on you and the group hasn't the keyboard: its header in amber. */
  needsAt: (gid: string, needs: boolean) => void;
  /** ⌘\ with nothing to split: the next thread beside. */
  addPane: () => void;
  /** A pane's ··· and the chat group's: maximize, move. */
  paneItems: (gid: string) => MenuItem[];
  /** The chat group's ···: the presets, split and reset, which the band's Layout button held (gone 2026-12-07). */
  layoutItems: () => MenuItem[];
  /** A pane's header dropped on another pane: the two trade places. */
  swap: (a: string, b: string) => void;
  /** Panes placed by hand (a tab or a thread dropped on an edge): the layout is the person's own now. */
  custom: () => void;
  toggleMax: (gid?: string) => void;
}

export function useSplit(a: SplitArgs): Split {
  const { sid, layout, live, change, root } = a;
  const d = useContext(ThreadsCtx);
  const [prefs, setPrefsState] = useState<S.SplitPrefs>(() => S.loadPrefs(sid, stores));
  const prefsNow = useRef(prefs);
  prefsNow.current = prefs;
  const setPrefs = useCallback((p: S.SplitPrefs) => (setPrefsState(p), S.savePrefs(sid, p, stores)), [sid]);
  const [max, setMax] = useState<string | null>(null);
  // The room, read as it changes, and drawn again only when that changes what is drawn (the preset that fits, too narrow for two):
  // drawn again on every change, the sidebar folding or opening drew every pane's chat again (Arun, 2026-12-06: "the whole app is
  // laggy when i close and open the side bar when im working in a thread or have multiple open").
  const sizeNow = useRef({ w: 0, h: 0 });
  const size = sizeNow.current;
  const drawnBy = useRef((): string => "");
  const [, setDrawnKey] = useState("");
  const [needsSet, setNeedsSet] = useState<ReadonlySet<string>>(new Set());
  const [attachedGroup, setAttachedGroup] = useState<string | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const read = () => {
      sizeNow.current = { w: el.clientWidth, h: el.clientHeight };
      setDrawnKey(drawnBy.current());
    };
    const ro = new ResizeObserver(read);
    ro.observe(el);
    read();
    return () => ro.disconnect();
  }, [root]);

  const paneIds = S.panes(layout);
  const count = paneIds.length;
  const sides = S.sideGroups(layout);
  const hiddenSide = L.hiddenGroup(layout);
  // A maximized group gone (closed, moved away): nothing maximized.
  const maxNow = max && layout.groups[max] && (count > 1 || L.groupOrder(layout.root).length > 1) ? max : null;
  useEffect(() => void (max && !maxNow && setMax(null)), [max, maxNow]);

  /** The side views' width with this preset in this room: as wanted, narrowed (to the card's least) for the panes to fit. */
  const sideFor = useCallback(
    (p: S.Preset, m: number, w: number, h: number) => {
      // With threads side by side, no wider than the Thread tab opens: the panes want the room more than the side panel's old width.
      const want = m > 1 ? Math.min(a.sideWant(), L.CARD_OPEN) : a.sideWant();
      for (let x = want; x >= L.CARD_MIN; x -= 20) if (S.fits(p, m, w - x, h)) return x;
      return L.CARD_MIN;
    },
    [a.sideWant], // eslint-disable-line react-hooks/exhaustive-deps
  );
  /** The preset drawn: the one chosen, or the nearest that fits the room. */
  const plan = (p: S.Preset, l: L.Layout = live.current) => {
    const m = S.panes(l).length + (prefsNow.current.pinned && S.sideGroups(l).length ? 1 : 0);
    const docked = !prefsNow.current.pinned && S.sideGroups(l).some((g) => g !== L.hiddenGroup(l));
    const w = sizeNow.current.w || root.current?.clientWidth || innerWidth;
    const h = sizeNow.current.h || root.current?.clientHeight || innerHeight;
    // Room for the panes: what the side views leave at their least, where they are docked beside.
    const room = docked ? w - L.CARD_MIN : w;
    const shown = S.fitPreset(p, m, room, h);
    const sideW = docked ? sideFor(shown, m, w, h) : a.sideWant();
    return { shown, sideW, fit: shown !== p && m > 1 };
  };
  const apply = useCallback(
    (p: S.Preset, pinned = prefsNow.current.pinned) =>
      change((l) => {
        const { shown, sideW } = plan(p, l);
        return S.applyPreset(l, shown, { pinned, sideW });
      }),
    [change, size.w, size.h], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const chosen = prefs.preset;
  const drawn = chosen === "custom" ? null : plan(chosen);
  // What of the room shows in what is drawn: measured and there, too narrow for two panes, and the preset that fits.
  drawnBy.current = () => {
    const { w } = sizeNow.current;
    const c = prefsNow.current.preset;
    return `${w > 0}|${w < S.PANE_MIN_W * 2}|${c === "custom" ? "" : plan(c).shown}`;
  };
  // Kept to the preset as the window and the threads in view change: dropped to one that fits, back once there is room.
  const shapeKey = `${chosen}|${prefs.pinned}|${drawn?.shown}|${count}|${sides.length}|${hiddenSide}|${L.groupOrder(layout.root).join(",")}`;
  const lastKey = useRef("");
  useLayoutEffect(() => {
    if (chosen === "custom" || !size.w || !drawn) return;
    if (lastKey.current === shapeKey) return;
    lastKey.current = shapeKey;
    change((l) => {
      const n = S.applyPreset(l, drawn.shown, { pinned: prefs.pinned, sideW: drawn.sideW });
      return S.samePlacement(n, l) ? l : n;
    });
  }, [shapeKey, size.w > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // The project's threads not in view, newest first: what a new pane or a preset's empty places are filled from.
  const spare = useCallback((): { sid: string; invite: string }[] => {
    if (!d) return [];
    const here = d.recents.find((r) => r.sid === sid);
    const project = here?.repos?.[0]?.name;
    const inView = new Set(S.panes(live.current).map((id) => L.findTab(live.current, id)!.key));
    return d.recents
      .filter((r) => !inView.has(r.sid) && r.invite && (project ? r.repos?.[0]?.name === project : false))
      .sort((x, y) => y.openedAt - x.openedAt)
      .map((r) => ({ sid: r.sid, invite: r.invite }));
  }, [d, sid, live]);
  /** Other threads opened beside, as many as asked for (up to four in view), each in a group of its own to the right. */
  const fill = (l: L.Layout, want: number): L.Layout => {
    let n = l;
    for (const t of spare()) {
      if (S.panes(n).length >= Math.min(want, S.MAX_PANES)) break;
      const at = S.paneGroups(n).pop() ?? n.focus;
      n = L.openAt(n, t, at, { side: "right" });
    }
    return n;
  };

  const choose = (p: S.Preset) => {
    setMax(null);
    setPrefs({ ...prefsNow.current, preset: p });
    lastKey.current = "";
    change((l) => {
      const n = fill(l, S.slotsOf(p));
      const { shown, sideW } = plan(p, n);
      return S.applyPreset(n, shown, { pinned: prefsNow.current.pinned, sideW });
    });
  };
  const addPane = () => {
    if (count >= S.MAX_PANES) return notice("Four threads are in view: close one to put another beside them.");
    const next = spare()[0];
    if (!next) return notice(`No other thread in this project to put beside it. Start one with ${shortcut("⌘N")}.`);
    const p0 = prefsNow.current.preset;
    const want: S.Preset = p0 !== "custom" && S.slotsOf(p0) > count ? p0 : S.autoPreset(count + 1);
    setPrefs({ ...prefsNow.current, preset: want });
    lastKey.current = "";
    change((l) => {
      const n = L.openAt(l, next, S.paneGroups(l).pop() ?? l.focus, { side: "right" });
      const { shown, sideW } = plan(want, n);
      return S.applyPreset(n, shown, { pinned: prefsNow.current.pinned, sideW });
    });
  };
  const reset = () => {
    setMax(null);
    setPrefs(S.DEFAULT_PREFS);
    change(() => L.initial(sid));
  };
  const pin = (on: boolean) => {
    setPrefs({ ...prefsNow.current, pinned: on, preset: prefsNow.current.preset === "custom" ? S.autoPreset(count + (on ? 1 : 0)) : prefsNow.current.preset });
    lastKey.current = "";
    const p = prefsNow.current.preset === "custom" ? S.autoPreset(count + (on ? 1 : 0)) : prefsNow.current.preset;
    apply(p, on);
  };
  const toggleMax = (gid?: string) => {
    const g = gid ?? live.current.focus;
    if (L.groupOrder(live.current.root).length < 2) return;
    setMax((m) => (m === g ? null : g));
    change((l) => L.focusGroup(l, g));
  };

  // The band's control asks.
  useEffect(() => {
    const on = (e: Event) => {
      const v = (e as CustomEvent<{ sid: string; cmd: Cmd }>).detail;
      if (v?.sid !== sid) return;
      const c = v.cmd;
      if ("preset" in c) choose(c.preset);
      else if ("reset" in c) reset();
      else if ("pin" in c) pin(c.pin);
      else if ("max" in c) toggleMax();
      else if ("add" in c) addPane();
    };
    addEventListener(SPLIT_CMD, on);
    return () => removeEventListener(SPLIT_CMD, on);
  });

  // ⌘1 to ⌘4 give a pane the keyboard (its message box), with two threads or more in view; ⌘⇧↵ maximizes the pane with it, and again
  // brings the others back. Ctrl off a Mac. Before the session's own ⌘1 to ⌘3 (its panels), which a split has no use for.
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e) => {
    if (getMode() !== "agents" || !root.current?.getClientRects().length || document.querySelector("[role=dialog][aria-modal=true]")) return;
    const mod = mac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!mod || e.altKey) return;
    const digit = /^Digit([1-4])$/.exec(e.code)?.[1];
    if (digit && !e.shiftKey && count > 1) {
      const n = Number(digit);
      if (n > count) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (maxNow) setMax(null);
      change((l) => S.focusPane(l, n));
      requestAnimationFrame(() => {
        const id = S.panes(live.current)[n - 1];
        const g = id ? L.groupOf(live.current, id)?.id : null;
        root.current?.querySelector<HTMLElement>(`.tg-group[data-group="${g}"] .tg-pane[data-on] textarea#composer-input`)?.focus();
      });
      return;
    }
    if (e.key === "Enter" && e.shiftKey && L.groupOrder(live.current.root).length > 1) {
      const t = e.target as HTMLElement | null;
      // A box of its own that takes ⌘⇧↵ (a reply's) keeps it; the message box doesn't use it.
      if (t?.matches?.("textarea, input") && t.id !== "composer-input") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      toggleMax();
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyRef.current(e);
    addEventListener("keydown", on, true);
    return () => removeEventListener("keydown", on, true);
  }, []);

  // The thread the side views follow: the pane that last had the keyboard.
  const focusPaneTab = S.paneOf(layout, layout.focus);
  useEffect(() => {
    if (focusPaneTab) setAttachedGroup(layout.focus);
  }, [focusPaneTab?.id, layout.focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const attachedTab = (attachedGroup && S.paneOf(layout, attachedGroup)) || focusPaneTab;
  const attached = attachedTab ? S.sidOf(attachedTab) : sid;

  const headed = (gid: string) => {
    const g = layout.groups[gid];
    return count > 1 && !a.narrow && !!g && g.tabs.length === 1 && g.tabs[0]!.kind === "chat";
  };
  const needsRef = useRef(needsSet);
  needsRef.current = needsSet;
  const needsAt = useCallback((gid: string, on: boolean) => {
    if (needsRef.current.has(gid) === on) return;
    setNeedsSet((s) => {
      const n = new Set(s);
      if (on) n.add(gid);
      else n.delete(gid);
      return n;
    });
  }, []);
  // This thread's own pane waits on you.
  const own = L.threadGroup(layout)?.id;
  useEffect(() => {
    if (own) needsAt(own, a.status === "waiting_for_human");
  }, [own, a.status, needsAt]);
  const needs = [...needsSet].some((g) => g !== layout.focus && layout.groups[g]);

  useEffect(() => {
    const p = prefs.preset;
    tellInfo(sid, { panes: count, chosen: p, shown: p === "custom" ? S.presetOf(layout, prefs.pinned) : (drawn?.shown ?? null), fit: !!drawn?.fit, pinned: prefs.pinned, maxed: !!maxNow, needs, side: sides.length > 0, narrow: a.narrow || size.w < S.PANE_MIN_W * 2 });
  });
  useEffect(() => () => tellInfo(sid, null), [sid]);

  const swap = (x: string, y: string) => change((l) => S.swapGroups(l, x, y));
  const custom = () => prefsNow.current.preset !== "custom" && setPrefs({ ...prefsNow.current, preset: "custom" });
  const paneItems = (gid: string): MenuItem[] => {
    const order = S.paneGroups(live.current);
    const at = order.indexOf(gid);
    const items: MenuItem[] = [];
    if (L.groupOrder(live.current.root).length > 1)
      items.push({ label: maxNow === gid ? "Restore the layout" : "Maximize", icon: maxNow === gid ? "shrink" : "expand", hint: shortcut("⌘⇧↵"), onSelect: () => toggleMax(gid) });
    if (order.length > 1 && at >= 0)
      order.forEach((g, i) => {
        if (i !== at) items.push({ label: `Move to place ${i + 1}`, icon: "columns", onSelect: () => swap(gid, g) });
      });
    return items;
  };
  // The band's Layout button went (Arun, 2026-12-07: "get rid of the layout button please"): its presets live in the chat group's
  // ···, under Layout, with Reset. Split and maximize keep their keys (⌘\, ⌘⇧↵).
  const layoutItems = (): MenuItem[] => {
    if (a.narrow && count <= 1) return [];
    const chosen = prefsNow.current.preset;
    const shown = chosen === "custom" ? S.presetOf(live.current, prefsNow.current.pinned) : (drawn?.shown ?? null);
    return [
      { heading: "Layout" },
      ...(drawn?.fit && chosen !== "custom" ? [{ node: <p className="sl-fit-note">{S.PRESET_NAME[chosen]} needs a larger window: showing {shown ? S.PRESET_NAME[shown] : "less"} until there is room.</p>, height: 44 }] : []),
      ...S.PRESETS.map((p) => ({ label: S.PRESET_NAME[p], title: S.PRESET_TIP[p], mark: <PresetGlyph p={p} />, checked: chosen === "custom" ? shown === p : chosen === p, onSelect: () => send(sid, { preset: p }) })),
      { label: "Reset layout", icon: "refresh", onSelect: () => send(sid, { reset: true }) },
    ];
  };
  const hidden = (node: L.Node) => !!maxNow && !L.groupOrder(node).includes(maxNow);
  return { panes: count, max: maxNow, hidden, attached, headed, needsAt, addPane, paneItems, layoutItems, swap, custom, toggleMax };
}

// ── a pane's header ───────────────────────────────────────────────────────────

/**
 * The slim header of another thread's pane: its ring, its agents' marks, its name, how it stands in a word, and a ··· to close,
 * maximize or move it. Dragged, it moves the pane: onto another pane they trade places, onto an edge it goes there.
 */
export function PaneHead({ gid, tab, name, focused, ring, onDrag, onDragEnd, onClose, onOpen, items, needsAt, lead, trail, end }: { gid: string; tab: L.Tab; name: string; focused: boolean; ring: ReactNode; onDrag: (e: ReactDragEvent<HTMLElement>) => void; onDragEnd: () => void; onClose: () => void; onOpen: () => void; items: () => MenuItem[]; needsAt: (gid: string, on: boolean) => void; /** At the row's left end on a Mac: clear of the window's buttons, as a bar is (tab-groups.css). */ lead?: boolean; /** At its right end: the band's buttons stand over it. */ trail?: boolean; /** The header's buttons, where no band holds them. */ end?: ReactNode }) {
  const d = useContext(ThreadsCtx);
  const sid = tab.key;
  // From its own screen while it is drawn (pane-link.ts), else from what the sidebar knows.
  const own = usePaneCtx(sid)?.state;
  const st = standingOf(d, sid, own?.run.status);
  const mine = own ? Object.values(own.engines).map((e) => e.tool) : [];
  const tools: EngineTool[] = [...new Set(mine.length ? mine : (d?.attention.crews.get(sid)?.agents ?? []).map((x) => x.tool))].filter((t): t is EngineTool => !!t);
  useEffect(() => needsAt(gid, st.tone === "needs"), [gid, st.tone, needsAt]);
  useEffect(() => () => needsAt(gid, false), [gid, needsAt]);
  return (
    // A bar, as a group's tabs are (tab-groups.css: its height, the window's top row on a Mac), drawn as a header.
    <div
      className={`tg-bar sl-head${focused ? " focus" : ""}${st.tone === "needs" && !focused ? " needs" : ""}${st.tone === "failed" ? " failed" : ""}`}
      data-group={gid}
      data-pane={sid}
      data-lead={lead ? "" : undefined}
      data-trail={trail ? "" : undefined}
    >
      <div className="sl-grip" draggable onDragStart={onDrag} onDragEnd={onDragEnd} onDoubleClick={onOpen} title={`${name}: drag to move the pane, double-click to open the thread`}>
      <span className="sl-ring">{ring}</span>
      {tools.length > 0 && (
        <span className="sl-faces" aria-label={tools.map((t) => ENGINE_NAMES[t]).join(", ")}>
          {tools.slice(0, 3).map((t) => (
            <EngineMark key={t} tool={t} size={13} />
          ))}
        </span>
      )}
      <span className="sl-name">{name}</span>
      <span className={`sl-word${st.tone ? ` ${st.tone}` : ""}`}>{st.word}</span>
      </div>
      <MenuButton
        icon="more"
        label={`${name}: pane actions`}
        className="sl-more"
        width={232}
        end
        items={() => [
          ...items(),
          { heading: "" },
          { label: "Open the thread", icon: "arrowUpRight", onSelect: onOpen },
          { label: "Close the pane", icon: "x", sub: "The thread keeps going, in the sidebar", onSelect: onClose },
        ]}
      />
      {/* Close in sight, as a tab's ✕ is (Arun, 2026-12-06: "why isnt the x (close buttons there for the threads when in 4 split view"). */}
      <button type="button" className="sl-x" aria-label={`Close ${name}'s pane`} title="Close the pane: the thread keeps going, in the sidebar" onClick={(e) => (e.stopPropagation(), onClose())}>
        <Icon name="x" size={14} />
      </button>
      <span className="tg-fill" aria-hidden />
      {end}
      {trail && <span className="tg-trail" aria-hidden />}
    </div>
  );
}

/** A preset's picture: its panes as boxes, 18 by 14. */
export function PresetGlyph({ p, size = 18 }: { p: S.Preset; size?: number }) {
  const box = (x: number, y: number, w: number, h: number, k: string) => <rect key={k} x={x} y={y} width={w} height={h} rx={1.6} />;
  const parts =
    p === "single"
      ? [box(1, 1, 16, 12, "a")]
      : p === "cols2"
        ? [box(1, 1, 7.5, 12, "a"), box(9.5, 1, 7.5, 12, "b")]
        : p === "cols3"
          ? [box(1, 1, 4.7, 12, "a"), box(6.65, 1, 4.7, 12, "b"), box(12.3, 1, 4.7, 12, "c")]
          : p === "grid"
            ? [box(1, 1, 7.5, 5.5, "a"), box(9.5, 1, 7.5, 5.5, "b"), box(1, 7.5, 7.5, 5.5, "c"), box(9.5, 7.5, 7.5, 5.5, "d")]
            : p === "main2"
              ? [box(1, 1, 9.5, 12, "a"), box(11.5, 1, 5.5, 5.5, "b"), box(11.5, 7.5, 5.5, 5.5, "c")]
              : [box(1, 1, 16, 3.3, "a"), box(1, 5.35, 16, 3.3, "b"), box(1, 9.7, 16, 3.3, "c")];
  return (
    <svg className="sl-glyph" width={size} height={(size * 14) / 18} viewBox="0 0 18 14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.3}>
      {parts}
    </svg>
  );
}

// ── the band's control ───────────────────────────────────────────────────────────

/**
 * The Layout control in the session's band: the preset shown, as its picture; a dot when a thread in view, without the keyboard,
 * waits on you. Its menu has the presets (each with its picture and what it is for), split, maximize, the side views pinned as a pane,
 * and Reset layout. Only where the thread has tab groups.
 */
export function LayoutMenu({ sid }: { sid: string }) {
  const info = useInfo(sid);
  // Nothing to arrange in a window that holds one pane, with one thread: its room is the tabs' (a narrow window's one bar).
  if (!info || (info.narrow && info.panes <= 1)) return null;
  const shown = info.shown ?? (info.panes > 1 ? null : "single");
  const label = `Layout: ${shown ? S.PRESET_NAME[shown] : "your own"}${info.fit && info.chosen !== "custom" ? `, ${S.PRESET_NAME[info.chosen]} doesn't fit this window` : ""}${info.needs ? ", a thread in view needs you" : ""}`;
  const items = (): MenuItem[] => [
    { heading: "Layout" },
    ...(info.fit && info.chosen !== "custom" ? [{ node: <p className="sl-fit-note">{S.PRESET_NAME[info.chosen]} needs a larger window: showing {shown ? S.PRESET_NAME[shown] : "less"} until there is room.</p>, height: 44 }] : []),
    ...S.PRESETS.map((p) => ({
      label: S.PRESET_NAME[p],
      title: S.PRESET_TIP[p],
      mark: <PresetGlyph p={p} />,
      checked: info.chosen === p,
      onSelect: () => send(sid, { preset: p }),
    })),
    { heading: "" },
    { label: "Split: another thread beside", icon: "columns", hint: shortcut("⌘\\"), disabled: info.panes >= S.MAX_PANES, onSelect: () => send(sid, { add: true }) },
    ...(info.panes > 1 || info.maxed ? [{ label: info.maxed ? "Restore the layout" : "Maximize this pane", icon: (info.maxed ? "shrink" : "expand") as "shrink" | "expand", hint: shortcut("⌘⇧↵"), onSelect: () => send(sid, { max: "toggle" }) }] : []),
    ...(info.side ? [{ label: "Side views as a pane", icon: "sidePanel" as const, sub: "In the grid, rather than beside it", checked: info.pinned, multi: true, onSelect: () => send(sid, { pin: !info.pinned }) }] : []),
    { label: "Reset layout", icon: "refresh", onSelect: () => send(sid, { reset: true }) },
  ];
  return (
    <MenuButton className={`panel-tab icon sl-btn${info.fit ? " fit" : ""}`} label={label} width={276} end items={items}>
      {shown ? <PresetGlyph p={shown} /> : <Icon name="columns" size={17} />}
      {info.needs && <i className="sl-dot" aria-hidden="true" />}
    </MenuButton>
  );
}
