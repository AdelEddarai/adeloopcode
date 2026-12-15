import { Activity as Paused, lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { SessionState } from "../session/projection.js";
import { ENGINE_NAMES, MAIN_LANE, type EngineTool, type Member, type SessionEvent } from "../types.js";
import type { Send } from "./useSession.js";
import type { Identity } from "./storage.js";
import * as L from "./tab-layout.js";
import { KIND_ICON, KIND_NAME, VIEW_MENU } from "./tab-layout.js";
import { OPEN_TAB, takeWaiting, TERM_SPLIT, THREAD_DRAG, threadDrag, type OpenTabAsk } from "./tab-open.js";
import { Badge } from "./components/affect/badge.js";
import { Button } from "@/components/ui/button";
import { useAgents } from "./agentFocus.js";
import { taskCount } from "./task-count.js";
import { closeCanvas } from "./canvas-open.js";
import { NEW_THREAD, ThreadsCtx } from "./threads-data.js";
import type { ThreadBar } from "./threads.js";
import { EngineMark } from "./BrandMarks.js";
import { Icon, type IconName } from "./icons.js";
import { ContextMenu, InlineEdit, MenuButton, placeCard, relTime, type MenuItem } from "./ui.js";
import type { TabKit } from "./Workbench.js";
import { shortcut } from "./Shortcuts.js";
import { useJupyter } from "./jupyter-state.js";
import { useMarimo } from "./marimo-state.js";
import { isLocal } from "./edition.js";
import { setNotebookEnv } from "./notebook-env.js";
import { askNotebookEnv } from "./notebook-ask.js";
import { useSurfaceTools } from "./surfaces.js";
import { isPcbPath, isSchematicPath, isSheetPath } from "../engtools.js";
import { dragEnds } from "./drag-end.js";
import { getMode } from "./ide/mode.js";
import { pickVerify, useVerify } from "./verify-open.js";
import { LiveClock, TabRing, type Presence } from "./presence.js";
import { isLocalUrl, takePendingPreview } from "./previewBus.js";
import { PaneHead, usePaneCtx, useSplit } from "./split-layout.js";
import { isPane, paneGroups } from "./layout-state.js";
import "./tab-groups.css";

// What a tab other than the chat shows loads with the first such tab (tab-bodies.tsx), and the file picker with ⌘P (Editor.tsx).
const TabBody = lazy(() => import("./tab-bodies.js"));
const QuickOpen = lazy(() => import("./Editor.js").then((m) => ({ default: m.QuickOpen })));
// Another thread's card on its chat's tab: the strip's own (threads.tsx), from the chunk the strip already loaded.
const ThreadTabCard = lazy(() => import("./threads.js").then((m) => ({ default: m.ThreadTabCard })));

/**
 * Tab groups in a coding session's work area, as Orca has them (Arun, 2026-12-05: approved mocks orca-o1 to o4, "Build it and be
 * very thorough with your work every properly lined up, layed out, etc please do this right the first time"). Between the sidebar
 * and the side panel, one group or several, side by side or stacked; each with its own bar of tabs, + and ···. The chat is a tab
 * (the project's threads lead the bar it is in, threads.tsx); a file, a change, the browser, a terminal, Changes, the pull request
 * and the check are tabs too, each the side panel's own piece. A file pressed in the chat opens as a tab beside it, in italics until
 * it is kept. Tabs drag along a bar, to another bar, or to a group's edge to split; an empty group closes. Each thread keeps its
 * own tabs and splits (tab-layout.ts). The side panel stays as it was, to the right of all this.
 */

/**
 * The group the Thread tab is in, beside the chat, collapsed or open (Arun, 2026-12-05: "ok i think it should be opened by default but
 * also collapsable as well..."): asked of a thread's groups by the band's side panel button (ViewsMenu, below), and told back by them
 * so the button shows it. Here, in the groups' chunk, which the button comes in too.
 */
const SIDE_PANEL = "acode:side-panel";
const setSidePanel = (sid: string, open: boolean): void => void dispatchEvent(new CustomEvent(SIDE_PANEL, { detail: { sid, open } }));
/** Each thread's: whether its groups have a side group to collapse, and whether it is open. */
const sides = new Map<string, { has: boolean; open: boolean }>();
const sideSubs = new Set<() => void>();
const NO_SIDE = { has: false, open: false };
function tellSide(sid: string, v: { has: boolean; open: boolean } | null): void {
  const was = sides.get(sid);
  if (v ? was?.has === v.has && was.open === v.open : !was) return;
  if (v) sides.set(sid, v);
  else sides.delete(sid);
  for (const f of sideSubs) f();
}
const useSide = (sid: string) => useSyncExternalStore((f) => (sideSubs.add(f), () => void sideSubs.delete(f)), () => sides.get(sid) ?? NO_SIDE);

/** Below this much room, one group shows at a time and every group's tabs share one bar: the chat's group CHAT_MIN, the others
 *  GROUP_MIN each, across (tab-layout.ts need). */
const roomOf = (l: L.Layout) => L.need(l, l.root, "row");
/** Dragged tabs carry this, so nothing else's drop takes them and they take nothing else's. */
const TAB_DRAG = "application/x-acode-tab";

/** The side panel's views, the kinds of tab a band menu opens (the rest are files, diffs and threads). */
const VIEW_KINDS: ReadonlySet<L.TabKind> = new Set<L.TabKind>(["browser", "terminal", "whiteboard", "changes", "pr", "check", "tree", "tasks", "canvas"]);
/** The side views that follow the thread with the keyboard (split-layout.tsx): the browser's pages and the Thread tab stay this thread's. */
const FOLLOWS: ReadonlySet<L.TabKind> = new Set<L.TabKind>(["changes", "check", "tasks", "tree", "pr", "terminal"]);
/** The width the side panel had, for a view opened in a group of its own beside the chat: as wide as the panel it replaces. */
const panelWidth = (sid: string): number => {
  try {
    const w = Number(localStorage.getItem(`mpa.benchWidth.${sid}`) ?? localStorage.getItem("mpa.benchWidth"));
    return w >= 320 && w <= 980 ? w : 560;
  } catch {
    return 560;
  }
};
const baseName = (path: string) => path.split("/").filter(Boolean).pop() ?? path;
/** The last address from the conversation each thread's groups took (previewBus), so coming back to a thread doesn't open it again. */
const tookPage = new Map<string, number>();

export interface TabGroupsProps {
  /** The side panel's pieces, from the session screen (Workbench.tsx TAB_KIT). */
  kit: TabKit;
  sid: string;
  invite: string;
  identity: Identity;
  state: SessionState;
  events: SessionEvent[];
  me: Member;
  send: Send;
  /** This thread's name. */
  title: string;
  /** This thread's coding tool, for its mark. */
  tool?: EngineTool | undefined;
  /** The chat, as the session screen draws it: Activity and the message box, the card under replies, all of it. */
  chat: ReactNode;
  /** The project's threads (threads.tsx ThreadTabs) at the start of the chat's bar; null in a session with no project folder. */
  strip: ((bar: ThreadBar, onRename: (() => void) | undefined) => ReactNode) | null;
  /** Where the header's buttons go when there is no window band to hold them (a browser): the end of the top right bar. */
  onEnd?: (el: HTMLElement | null) => void;
  /** The side panel on a panel (the pull request's "see the files"). */
  onPanel: (t: "files") => void;
  /** Another thread's chat, live, as the session screen draws it beside this one (mock o3); its name told back as it loads. */
  thread?: (sid: string, invite: string, onTitle: (title: string) => void) => ReactNode;
  /**
   * The side panel's views are tabs here, and there is no side panel (Arun, 2026-12-05: "Side panel as tabs"): every ask for one is
   * taken, whatever room is left beside the chat, and a thread that had the panel open comes back with its views as tabs.
   */
  views?: boolean;
  /** The thread's own tasks over the Tasks tab (TaskBoard.tsx). */
  tasksTop?: ReactNode;
  /** A person closed one of the side panel's views: from then on nothing opens one by itself here (SessionView's chosen). */
  onChosen?: () => void;
  /**
   * The thread card (ThreadCard.tsx) as it is, the Thread tab's body, where the views are tabs (Arun, 2026-12-05: "I like B i need
   * this to be the main focus", "MAINTAIN THE SAME COMPONENTS WE HAVE ON THE THREAD CARD RIGHT NOW!"). Without it there is no
   * Thread tab, and the card stays over the chat (the Classic layout).
   */
  card?: ReactNode;
}

export function TabGroups(p: TabGroupsProps) {
  const { sid } = p;
  // Jupyter's and Marimo's menu entries show only once connected in Plugins (jupyter-state.ts, marimo-state.ts): beside
  // Board, where views live. The environment picked (notebook-env.ts) is each one's starter file.
  const jupyter = useJupyter(p.identity);
  const marimo = useMarimo(p.identity);
  const surfaces = useSurfaceTools(p.identity);
  const cardOn = !!p.views && p.card !== undefined;
  const [layout, setLayout] = useState<L.Layout>(() => {
    const read = (k: string) => localStorage.getItem(k);
    const l = L.load(sid, read);
    // The Thread tab is the Focus layout's alone: the Classic one keeps the card over the chat. It is opened, where it is
    // wanted, once the groups have a width to give it (below).
    if (!p.views) return L.withoutCard(l);
    // The side panel this thread had open, the first time it opens with its views as tabs: the same views, in a group as wide as
    // the panel was, to the right of the chat. Asked once: the panel's open flag goes with it.
    // (Its flag is let go once this has drawn, below: a first draw that waits on a chunk is thrown away and done again.)
    const was = L.panelWas(sid, read);
    // And the one Browser tab of before, made a tab for each of its pages (tab-layout.ts adoptPages).
    return L.adoptPages(was ? L.adoptPanel(l, was) : l, L.pagesWere(sid, read));
  });
  useEffect(() => {
    if (!p.views) return;
    try {
      localStorage.removeItem(`mpa.benchOpen.${sid}`);
    } catch {
      // Asked again next time: the views are already tabs then, and open where they are.
    }
  }, [sid, p.views]);
  // Kept as it changes, per thread.
  useEffect(() => L.save(sid, layout, (k, v) => (v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v))), [sid, layout]);
  const live = useRef(layout);
  live.current = layout;
  const root = useRef<HTMLDivElement>(null);
  /**
   * The Thread tab kept, after every change (tab-layout.ts withCard): first in its group, and back beside the chat if its group
   * ever went; a group made for it is as wide as the side panel was, as a view's is (openSpec). Taken out where there is none.
   */
  const cardNow = useRef(cardOn);
  cardNow.current = cardOn;
  const fix = useCallback(
    // At least CARD_OPEN, or the side panel's width where that is wider, the chat keeping its least; a window too narrow for both
    // folds the groups into one bar as it does for any (need).
    (l: L.Layout) => (cardNow.current ? L.withCard(l, Math.min(Math.max(L.CARD_OPEN, panelWidth(sid)), Math.max(L.CARD_MIN, (root.current?.clientWidth || innerWidth) - L.CHAT_MIN - 1))) : L.withoutCard(l)),
    [sid],
  );
  const change = useCallback((f: (l: L.Layout) => L.Layout) => setLayout((l) => fix(f(l))), [fix]);
  useLayoutEffect(() => change((l) => l), [cardOn, change]);
  // The groups' width, read as it changes, and drawn again only when that makes them too narrow or not (narrow below): drawn on
  // every change, the sidebar folding or opening drew every pane's chat again (Arun, 2026-12-06: "the whole app is laggy when i
  // close and open the side bar when im working in a thread or have multiple open").
  const widthNow = useRef(0);
  const layoutNow = useRef(layout);
  layoutNow.current = layout;
  /* Tab bodies that have been shown at least once in this mount: a restored layout mounts a body only on its
     first activation (a file read, a terminal, a browser or notebook frame is seconds of boot for a tab nobody
     is looking at), and keeps it after — switching back stays instant, as before. */
  const seenBodies = useRef(new Set<string>());
  const [, setShort] = useState(false);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const read = () => {
      widthNow.current = el.clientWidth;
      setShort(widthNow.current > 0 && widthNow.current < roomOf(layoutNow.current));
    };
    const ro = new ResizeObserver(read);
    ro.observe(el);
    read();
    return () => ro.disconnect();
  }, []);
  const width = widthNow.current;
  // While these show, the page says so (data-tabs): on a Mac the bars run up into the window's top row and the band's threads go
  // (tab-groups.css), and the bars at the row's ends keep clear of the window's buttons there, measured as the band is (WindowNav).
  useLayoutEffect(() => {
    const el = root.current;
    const html = document.documentElement;
    if (!el) return;
    html.dataset.tabs = "";
    const fit = () => {
      const r = el.getBoundingClientRect();
      const band = html.matches('.desktop-mac[data-band="session"]');
      const row = (b: DOMRect) => b.width > 0 && b.top < 39 && b.bottom > 0;
      const nav = document.querySelector(".win-nav")?.getBoundingClientRect();
      const slot = document.getElementById("band-slot")?.getBoundingClientRect();
      // The window's lights stand in its top left corner, 78px of it, whether or not the nav is there.
      const left = Math.max(r.left < 78 ? 78 : 0, nav && row(nav) ? nav.right + 8 : 0);
      const lead = band ? Math.max(0, Math.ceil(left - r.left)) : 0;
      const trail = band && slot && row(slot) && slot.left < r.right ? Math.max(0, Math.ceil(r.right - slot.left + 8)) : 0;
      el.style.setProperty("--tg-lead", `${lead}px`);
      el.style.setProperty("--tg-trail", `${trail}px`);
      // Up there only with room left for tabs between the window's buttons; a narrow window keeps its bars under the band.
      el.toggleAttribute("data-up", band && r.width - lead - trail >= 320);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    const slot = document.getElementById("band-slot");
    if (slot) ro.observe(slot);
    const nav = document.querySelector(".win-nav");
    if (nav) ro.observe(nav);
    addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      removeEventListener("resize", fit);
      delete html.dataset.tabs;
    };
  }, []);
  const order = L.groupOrder(layout.root);
  const hiddenNow = cardOn ? L.hiddenGroup(layout) : null;
  const narrow = order.filter((g) => g !== hiddenNow).length > 1 && width > 0 && width < roomOf(layout);
  const [titles, setTitles] = useState<Record<string, { title: string; url: string }>>({});
  const titlesNow = useRef(titles);
  titlesNow.current = titles;
  const [renaming, setRenaming] = useState(false);
  const [quick, setQuick] = useState<{ where: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const plusEls = useRef(new Map<string, HTMLElement>());
  const anchor = useCallback(() => plusEls.current.get(live.current.focus) ?? plusEls.current.values().next().value ?? null, []);
  const verify = useVerify(sid);
  const threads = useContext(ThreadsCtx);
  // Up to four threads in view, by a preset (split-layout.tsx; Arun, 2026-12-06: "split to be able to handle like 4 threads in view").
  const split = useSplit({ sid, layout, live, change, root, status: p.state.run.status, narrow, sideWant: () => (L.allTabs(live.current).some(({ tab }) => tab.kind === "chat") ? L.CARD_OPEN : Math.max(L.CARD_OPEN, panelWidth(sid))) });
  // The project's threads the strip lists (threads.tsx), told back by it: another thread's chat among them is its tab there.
  const [listed, setListed] = useState<readonly string[]>([]);
  // The side views show the thread with the keyboard last (Arun, 2026-12-06): another thread's, from its own screen beside this one.
  const attachedCtx = usePaneCtx(split.attached !== sid ? split.attached : null);

  // ── opening ──
  // A side panel view in a group of its own beside the chat is as wide as the panel was; the chat takes the rest.
  const viewPx = () => Math.min(panelWidth(sid), Math.max(L.GROUP_MIN, (root.current?.clientWidth ?? 0) - L.CHAT_MIN - 1));
  const openSpec = useCallback(
    (spec: L.TabSpec, opts: { where?: "focus" | "beside" | string; preview?: boolean; quiet?: boolean; behind?: boolean }) =>
      change((l) => L.open(l, spec, { ...opts, ...(p.views && VIEW_KINDS.has(spec.kind) && opts.where === "beside" ? { px: viewPx() } : {}) })),
    [change, sid, p.views], // eslint-disable-line react-hooks/exhaustive-deps
  );
  /**
   * An address in the browser: the tab showing it brought forward, else an empty one or a new tab beside the chat (tab-layout.ts
   * openPage). Each tab's page as it last said where it is, so a tab that followed a link is found by where it is now.
   */
  const openUrl = useCallback(
    (url: string, stamp: number, opts: { quiet?: boolean; behind?: boolean } = {}) =>
      change((l) => L.openPage(l, url, { stamp, shows: (t) => titlesNow.current[t.id]?.url || undefined, ...opts, ...(p.views ? { px: viewPx() } : {}) })),
    [change, sid, p.views], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const verifyNow = useRef<unknown>(null);
  verifyNow.current = verify;
  const eventsNow = useRef(p.events);
  eventsNow.current = p.events;
  const take = useCallback(
    (d: OpenTabAsk) => {
      // The Check from the band's menu: on the newest check here when none is picked yet, as from +.
      if (d.spec.kind === "check" && !verifyNow.current) {
        const ended = eventsNow.current.findLast((e) => e.body.type === "run.ended" && (e.lane ?? MAIN_LANE) === MAIN_LANE);
        if (ended) pickVerify(sid, { lane: MAIN_LANE, run: ended.seq });
      }
      // Asked by a person (a card's Details, Open): the side panel comes back if it was closed, or the tab opened out of sight.
      if (d.spec.kind === "browser" && d.spec.url) return void openUrl(d.spec.url, Date.now(), { ...(d.quiet ? { quiet: true } : {}), ...(d.behind ? { behind: true } : {}) });
      openSpec(d.spec, { where: d.where ?? "beside", ...(d.preview ? { preview: true } : {}), ...(d.quiet ? { quiet: true } : {}), ...(d.behind ? { behind: true } : {}) });
    },
    [openSpec, openUrl, sid],
  );
  // Asked from anywhere in this session (tab-open.ts): a file in the chat, a change in the reply's card, the browser on a page, and
  // with the side panel gone, every one of its views.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<OpenTabAsk>).detail;
      if (!d || d.sid !== sid) return;
      if (!p.views) {
        if (!root.current?.getClientRects().length) return;
        // No room beside the chat for a second group (the side panel open in a smaller window): left to the caller, which opens it
        // in the side panel as before, so a press in the chat never puts the chat away.
        if ((d.where ?? "beside") === "beside" && L.groupOrder(live.current.root).length < 2 && root.current.clientWidth < L.CHAT_MIN + L.GROUP_MIN) return;
      }
      e.preventDefault();
      take(d);
    };
    addEventListener(OPEN_TAB, on);
    // What was asked before these drew (the session screen asks as the page opens; this chunk loads after it).
    for (const d of takeWaiting(sid)) take(d);
    return () => removeEventListener(OPEN_TAB, on);
  }, [sid, take, p.views]);
  /**
   * An address for this thread's browser (previewBus openInPreview: a link to localhost pressed in the chat, a server an agent started,
   * the agents' own browser): a tab of its own, or the one already on it. Taken as it is asked and as these draw (it may be asked
   * before). Opened as by itself, in behind the Thread tab: a press (the link's own onOpen, the band's Browser) brings it forward
   * after, as it is the browser tab used last. In the Classic layout only where a browser tab is open: the side panel takes it there.
   */
  useEffect(() => {
    const show = () => {
      const ask = takePendingPreview(sid, tookPage.get(sid) ?? 0);
      if (!ask) return;
      tookPage.set(sid, ask.at);
      change((l) => (p.views || L.pages(l).length ? L.openPage(l, ask.url, { stamp: ask.at, shows: (t) => titlesNow.current[t.id]?.url || undefined, quiet: true, behind: true, ...(p.views ? { px: viewPx() } : {}) }) : l));
    };
    show();
    addEventListener("acode:preview-open", show);
    return () => removeEventListener("acode:preview-open", show);
  }, [sid, p.views, change]); // eslint-disable-line react-hooks/exhaustive-deps
  // The band's side panel button: the Thread tab's group collapsed, or opened again; and how it stands, told back for the button.
  const side = cardOn ? L.sideGroup(layout) : null;
  const hidden = hiddenNow;
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ sid: string; open: boolean }>).detail;
      if (d?.sid === sid) change((l) => L.collapse(l, !d.open));
    };
    addEventListener(SIDE_PANEL, on);
    return () => removeEventListener(SIDE_PANEL, on);
  }, [sid, change]);
  useEffect(() => tellSide(sid, cardOn ? { has: !!side, open: !hidden } : null), [sid, cardOn, side, hidden]);
  // A check's Details (verify-open.ts showVerify): the side panel shown again if it was closed, so the Check tab is in sight (Arun,
  // 2026-12-06: "whenever i click on ... Details for the running tests card in the chat... the checks side panel should be able to open up").
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<{ sid?: string }>).detail?.sid === sid && change((l) => L.collapse(l, false));
    addEventListener("acode:open-verify", on);
    return () => removeEventListener("acode:open-verify", on);
  }, [sid, change]);
  useEffect(() => () => tellSide(sid, null), [sid]);
  const agents = useAgents();
  // A tab's link (Copy tab link), opened: that tab, once.
  useEffect(() => {
    const u = new URL(location.href);
    const want = u.searchParams.get("tab");
    if (!want) return;
    u.searchParams.delete("tab");
    history.replaceState(history.state, "", u.toString());
    const at = want.indexOf(":");
    const kind = want.slice(0, at) as L.TabKind;
    if (at > 0 && L.TAB_KINDS.includes(kind) && kind !== "thread" && kind !== "chat") openSpec({ kind, key: want.slice(at + 1) }, { where: "beside" });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const newThread = useCallback(() => {
    const ask = new CustomEvent(NEW_THREAD, { detail: { handled: false } });
    dispatchEvent(ask);
    if (!(ask.detail as { handled: boolean }).handled) dispatchEvent(new CustomEvent("acode:notice", { detail: "This session has no project folder to start a thread in." }));
  }, []);
  /** The Check tab on the newest check here when none is picked yet. */
  const openCheck = (where: string) => {
    if (!verify) {
      const ended = p.events.findLast((e) => e.body.type === "run.ended" && (e.lane ?? MAIN_LANE) === MAIN_LANE);
      if (ended) pickVerify(sid, { lane: MAIN_LANE, run: ended.seq });
    }
    openSpec({ kind: "check" }, { where });
  };
  /** Whether a group's tab in front is a browser page: ⌘T there opens another page, not a thread. */
  const pageFront = (gid: string) => !!live.current.groups[gid]?.active?.startsWith("browser:");
  /**
   * Where a view opened from a group's + goes: in that group, as its heading "New tab here" says (Arun, 2026-12-07: Pull request from
   * the chat's + opened in the side panel instead). This reverses the 2026-12-06 audit's B5, which sent views from the chat's +
   * beside it; the chat stays one tab away, and dragging a tab out still puts it beside.
   */
  const viewAt = (gid: string, _kind: L.TabKind) => gid;
  const plusItems = (gid: string) => (): MenuItem[] => [
    { heading: "New tab here" },
    { label: "New thread", icon: "compose", ...(pageFront(gid) ? {} : { hint: shortcut("⌘T") }), onSelect: newThread },
    { label: "Open file…", icon: "file", hint: shortcut("⌘P"), onSelect: () => setQuick({ where: gid }) },
    // A new page each time, as a browser's new tab (⌘T where a page is in front).
    { label: "Browser", icon: "globe", ...(pageFront(gid) ? { hint: shortcut("⌘T") } : {}), onSelect: () => openSpec({ kind: "browser", fresh: true }, { where: viewAt(gid, "browser") }) },
    { label: "Terminal", icon: "terminal", onSelect: () => openSpec({ kind: "terminal" }, { where: viewAt(gid, "terminal") }) },
    { label: "Board", icon: "pencil", onSelect: () => openSpec({ kind: "whiteboard" }, { where: viewAt(gid, "whiteboard") }) },
    ...(jupyter.connected ? [{ label: "Jupyter", icon: "notebook" as const, onSelect: () => openSpec({ kind: "notebook", key: "notebook.ipynb" }, { where: viewAt(gid, "notebook") }) }] : []),
    ...(marimo.connected ? [{ label: "Marimo", icon: "marimo" as const, onSelect: () => openSpec({ kind: "notebook", key: "notebook.py" }, { where: viewAt(gid, "notebook") }) }] : []),
    ...(surfaces.excel ? [{ label: "Spreadsheet", icon: "sheet" as const, onSelect: () => openSpec({ kind: "sheet", key: "spreadsheet.xlsx" }, { where: viewAt(gid, "sheet") }) }] : []),
    ...(surfaces.kicad ? [{ label: "Schematic", icon: "schematic" as const, onSelect: () => openSpec({ kind: "schematic", key: "board.kicad_sch" }, { where: viewAt(gid, "schematic") }) }] : []),
    { heading: "" },
    { label: "Tasks", icon: KIND_ICON.tasks, onSelect: () => openSpec({ kind: "tasks" }, { where: viewAt(gid, "tasks") }) },
    { label: "Changes", icon: "list", onSelect: () => openSpec({ kind: "changes" }, { where: viewAt(gid, "changes") }) },
    { label: "Pull request", icon: "gitPullRequest", onSelect: () => openSpec({ kind: "pr" }, { where: viewAt(gid, "pr") }) },
    { label: "Files", icon: KIND_ICON.tree, onSelect: () => openSpec({ kind: "tree" }, { where: viewAt(gid, "tree") }) },
    { label: "Check", icon: "check", onSelect: () => openCheck(viewAt(gid, "check")) },
  ];

  /** A tab closed by a person: one of the side panel's views closed is their choice about the panel, as closing it was. */
  const closeTab = (id: string) => {
    const t = L.findTab(live.current, id);
    // One page of several closed is a page, not the browser: only the last one says the person doesn't want it opening by itself.
    if (t && VIEW_KINDS.has(t.kind) && (t.kind !== "browser" || L.pages(live.current).length === 1)) p.onChosen?.();
    if (t?.kind === "canvas") closeCanvas(sid);
    change((l) => L.close(l, id));
  };

  // ── names ──
  const nameOf = (t: L.Tab): string => {
    if (t.kind === "thread") return p.title;
    if (t.kind === "chat") {
      const r = threads?.recents.find((x) => x.sid === t.key);
      return r?.alias || titles[t.id]?.title || r?.title || "Thread";
    }
    if (t.kind === "file") return baseName(t.key);
    if (t.kind === "notebook") return baseName(t.key);
    if (t.kind === "sheet") return baseName(t.key);
    if (t.kind === "schematic") return isPcbPath(t.key) ? `${baseName(t.key)} (board)` : baseName(t.key);
    if (t.kind === "diff") return `${baseName(t.key)} (diff)`;
    if (t.kind === "browser") return titles[t.id]?.title || hostLabel(titles[t.id]?.url || t.url) || "New tab";
    return KIND_NAME[t.kind];
  };
  // What the side panel's header and its card said of a view, on its tab now: how many files changed, how far the tasks are.
  const changed = Object.values(p.state.diffs).reduce((n, d) => n + d.files.length, 0);
  const tasks = taskCount(p.state);
  const badgeOf = (t: L.Tab): ReactNode =>
    t.kind === "card" ? <Badge count={agents.length} max={99} className="tg-badge" aria-label={`${agents.length} ${agents.length === 1 ? "agent" : "agents"}`} /> : t.kind === "changes" && changed > 0 ? <Badge count={changed} max={999} className="tg-badge" aria-label={`${changed} changed`} /> : t.kind === "tasks" && tasks ? <Badge className="tg-badge" aria-label={`Tasks ${tasks.replace("/", " of ")} done`}>{tasks}</Badge> : null;
  const linkOf = (t: L.Tab): string => {
    if (t.kind === "browser" && (titles[t.id]?.url || t.url)) return titles[t.id]?.url || t.url!;
    const u = new URL(location.href);
    u.searchParams.delete("tab");
    if (t.kind !== "thread") u.searchParams.set("tab", t.id);
    return u.toString();
  };
  const copy = (text: string, said: string) =>
    void navigator.clipboard.writeText(text).then(
      () => dispatchEvent(new CustomEvent("acode:notice", { detail: said })),
      () => dispatchEvent(new CustomEvent("acode:notice", { detail: "Couldn't copy that." })),
    );

  // ── menus ──
  const groupItems = (gid: string) => (): MenuItem[] => {
    const g = live.current.groups[gid];
    const active = g?.tabs.find((t) => t.id === g.active);
    const others = !!g && g.tabs.some((t) => t.id !== g.active && L.closable(t));
    const files = L.allTabs(live.current).some(({ tab }) => tab.kind === "file" || tab.kind === "diff");
    // Only what can be done here now: a group of one tab has nothing to split off or close (Arun, 2026-12-05: "these buttons dont
    // work", on Split right, Split down, Close others and Close all files shown for a group of one tab).
    const two = L.canSplit(live.current, gid);
    const items: (MenuItem | false)[] = [
      { heading: "This group" },
      two && { label: "Split right", hint: shortcut("⌘\\"), onSelect: () => change((l) => L.split(l, gid, "right")) },
      two && { label: "Split down", onSelect: () => change((l) => L.split(l, gid, "down")) },
      others && { label: "Close others", onSelect: () => g?.active && change((l) => L.closeOthers(l, g.active!)) },
      files && { label: "Close all files", hint: shortcut("⌥⌘W"), onSelect: () => change(L.closeFiles) },
      (two || others || files) && !!active && { heading: "" },
      !!active && { label: "Copy tab link", onSelect: () => copy(linkOf(active), "Link copied") },
      // Maximize and move, for a group that shows a thread (split-layout.tsx).
      ...(g?.tabs.some(isPane) ? ((x) => (x.length ? [{ heading: "Pane" }, ...x] : []))(split.paneItems(gid)) : []),
      // The layouts, in the chat's own group (the band's Layout button went, 2026-12-07).
      ...(g?.tabs.some((t) => t.kind === "thread") ? split.layoutItems() : []),
    ];
    return items.filter((x): x is MenuItem => !!x);
  };
  const tabItems = (id: string) => (): MenuItem[] => {
    const t = L.findTab(live.current, id);
    const g = L.groupOf(live.current, id);
    if (!t || !g) return [];
    const others = g.tabs.some((x) => x.id !== id && L.closable(x));
    const two = g.tabs.length >= 2;
    // A terminal splits inside its tab too, each part a shell of its own (Orca's terminal tab menu).
    const termSplit = (dir: "row" | "col") => {
      change((l) => L.activate(l, id));
      dispatchEvent(new CustomEvent(TERM_SPLIT, { detail: { place: sid, dir } }));
    };
    return [
      L.closable(t) && { label: "Close", hint: shortcut("⌘W"), onSelect: () => closeTab(id) },
      others && { label: "Close others", onSelect: () => change((l) => L.closeOthers(l, id)) },
      two && { heading: "" },
      two && { label: "Split right", onSelect: () => change((l) => L.split(l, g.id, "right", id)) },
      two && { label: "Split down", onSelect: () => change((l) => L.split(l, g.id, "down", id)) },
      ...(t.kind === "terminal"
        ? [{ heading: "" }, { label: "Split terminal right", icon: "columns" as const, onSelect: () => termSplit("row") }, { label: "Split terminal down", icon: "panel" as const, onSelect: () => termSplit("col") }]
        : []),
      (L.closable(t) || two) && { heading: "" },
      t.kind === "file" || t.kind === "diff"
        ? { label: "Copy path", icon: "copy", onSelect: () => copy(t.key, "Path copied") }
        : t.kind === "chat"
          ? { label: "Open the thread", onSelect: () => dispatchEvent(new CustomEvent("acode:open-session", { detail: { sid: t.key, ...(t.invite ? { invite: t.invite } : {}) } })) }
          : { label: "Copy link", icon: "link", onSelect: () => copy(linkOf(t), "Link copied") },
    ];
  };

  // ── drag ──
  const [drag, setDrag] = useState<string | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const [drop, setDrop] = useState<{ group: string; zone: "bar" | "right" | "down" | "here"; index: number; x?: number; bar?: string } | null>(null);
  const blank = useMemo(() => {
    if (typeof document === "undefined") return null;
    const img = new Image();
    img.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    return img;
  }, []);
  const startDrag = (e: ReactDragEvent<HTMLElement>, id: string) => {
    e.dataTransfer.setData(TAB_DRAG, id);
    e.dataTransfer.effectAllowed = "move";
    // The tab follows the pointer as a card of its own, tilted, as the mock has it: the browser's own picture of it is put away.
    if (blank) e.dataTransfer.setDragImage(blank, 0, 0);
    setDrag(id);
    setGhost({ x: e.clientX, y: e.clientY });
  };
  const endDrag = () => (setDrag(null), setGhost(null), setDrop(null), (paneDrag.current = false));
  /** A pane's header picked up (split-layout.tsx): dropped on another pane, the two trade places. */
  const paneDrag = useRef(false);
  // Another thread on its way here, from the sidebar or the thread strip (THREAD_DRAG): its chat opens where it is let go.
  const [ext, setExt] = useState<{ sid: string; invite: string } | null>(null);
  useEffect(() => {
    const start = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes(THREAD_DRAG)) return;
      try {
        const v = JSON.parse(e.dataTransfer.getData(THREAD_DRAG)) as { sid?: unknown; invite?: unknown };
        if (typeof v.sid === "string" && typeof v.invite === "string") setExt({ sid: v.sid, invite: v.invite });
      } catch {
        // Not one of ours.
      }
    };
    const end = () => (setExt(null), setDrop(null));
    // Out of the groups: no zone lit (as for a tab, not by dragleave).
    const over = (e: DragEvent) => e.dataTransfer?.types.includes(THREAD_DRAG) && !root.current?.contains(e.target as Node) && setDrop((d) => (d ? null : d));
    addEventListener("dragstart", start);
    addEventListener("dragend", end);
    addEventListener("drop", end);
    addEventListener("dragover", over);
    return () => (removeEventListener("dragstart", start), removeEventListener("dragend", end), removeEventListener("drop", end), removeEventListener("dragover", over));
  }, []);
  /** What is dragged, as a tab here: a tab, this thread dragged from the sidebar, or another thread's chat already open. */
  const draggedId = (): string | null => drag ?? (ext ? (ext.sid === sid ? L.tabId("thread", sid) : L.tabId("chat", ext.sid)) : null);
  const ours = (e: ReactDragEvent<HTMLElement>) => e.dataTransfer.types.includes(TAB_DRAG) || e.dataTransfer.types.includes(THREAD_DRAG);
  useEffect(() => {
    if (!drag) return;
    let frame = 0;
    let at = { x: 0, y: 0 };
    const over = (e: DragEvent) => {
      at = { x: e.clientX, y: e.clientY };
      frame ||= requestAnimationFrame(() => ((frame = 0), setGhost(at)));
      // Out of the groups (the sidebar, the side panel): no zone lit. Not by dragleave, whose relatedTarget Chrome leaves empty.
      if (!root.current?.contains(e.target as Node)) setDrop(null);
    };
    addEventListener("dragover", over);
    return () => (removeEventListener("dragover", over), cancelAnimationFrame(frame));
  }, [drag]);
  const dropped = (e: ReactDragEvent<HTMLElement>) => {
    const whole = paneDrag.current;
    const id = e.dataTransfer.getData(TAB_DRAG) || drag;
    const d = drop;
    const thread = !id && e.dataTransfer.types.includes(THREAD_DRAG) ? ext : null;
    endDrag();
    setExt(null);
    if (thread && d) {
      e.preventDefault();
      split.custom();
      const at = d.zone === "bar" ? { index: d.index } : d.zone === "here" ? { index: live.current.groups[d.group]?.tabs.length ?? 0 } : { side: d.zone };
      return void change((l) => L.openAt(l, thread, d.group, at));
    }
    if (!id || !d) return;
    e.preventDefault();
    // A thread's pane dropped on another thread's: the two trade places, the layout as it was (split-layout.tsx).
    const fromG = L.groupOf(live.current, id);
    if (d.zone === "here" && whole && fromG && live.current.groups[d.group]?.tabs.some(isPane) && paneGroups(live.current).length > 1) return void split.swap(fromG.id, d.group);
    split.custom();
    if (d.zone === "bar") change((l) => L.move(l, id, d.group, d.index));
    else if (d.zone === "here") change((l) => L.move(l, id, d.group, l.groups[d.group]?.tabs.length ?? 0));
    else change((l) => L.moveToEdge(l, id, d.group, d.zone as "right" | "down"));
  };
  /** Where along a bar a dragged tab would go: before the first tab whose middle is past the pointer, else after the last; in the
   *  group that tab is in (one bar holds every group's tabs in a narrow window). The whole bar takes it, past its tabs too. */
  const barOver = (e: ReactDragEvent<HTMLElement>, bar: string) => {
    if (!ours(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    const els = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-tab]")];
    const i = els.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return e.clientX < r.left + r.width / 2;
    });
    const before = i >= 0 ? els[i]! : null;
    const last = els[els.length - 1];
    const group = (before ?? last)?.dataset.group ?? bar;
    const g = live.current.groups[group];
    if (!g) return;
    const index = before ? Math.max(0, g.tabs.findIndex((t) => t.id === before.dataset.tab)) : g.tabs.length;
    const box = e.currentTarget.getBoundingClientRect();
    const x = before ? before.getBoundingClientRect().left - box.left : last ? last.getBoundingClientRect().right - box.left : 0;
    if (!drop || drop.group !== group || drop.zone !== "bar" || drop.index !== index || drop.bar !== bar) setDrop({ group, zone: "bar", index, x, bar });
  };
  const bodyOver = (e: ReactDragEvent<HTMLElement>, gid: string) => {
    if (!ours(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    const moving = draggedId();
    const from = moving ? L.groupOf(live.current, moving) : null;
    // Its own group, with nothing else in it: nowhere to go.
    const alone = from?.id === gid && from.tabs.length < 2;
    const zone: "right" | "down" | "here" | null = narrow ? (from?.id === gid ? null : "here") : alone ? null : x > 0.62 && x - 0.62 >= y - 0.62 ? "right" : y > 0.62 ? "down" : from?.id === gid ? null : "here";
    if (!zone) return void (drop && setDrop(null));
    if (!drop || drop.group !== gid || drop.zone !== zone) setDrop({ group: gid, zone, index: 0 });
  };

  // ── keys ──
  useEffect(() => {
    const here = () => getMode() === "agents" && !!root.current?.getClientRects().length && !document.querySelector("[role=dialog][aria-modal=true]");
    const key = (e: KeyboardEvent) => {
      if (!here()) return;
      const mod = e.metaKey || e.ctrlKey;
      const l = live.current;
      const g = l.groups[l.focus];
      const stop = () => (e.preventDefault(), e.stopImmediatePropagation());
      // ⌘⇧] and ⌘⇧[: along the focused group, round from the end. By the key, not the character: ⇧ makes them } and {.
      if (mod && e.shiftKey && !e.altKey && (e.code === "BracketRight" || e.code === "BracketLeft")) return void (stop(), change((x) => L.step(x, e.code === "BracketRight" ? 1 : -1)));
      // ⌃Tab: the tab used before, in the focused group. With none, it is left to the app: the session before (App.tsx).
      if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key === "Tab") {
        const back = L.lastUsed(l);
        if (back) return void (stop(), change((x) => L.activate(x, back)));
        return;
      }
      // ⌘W closes the tab, never the window; ⌥⌘W every file. The chat's tab isn't closed by a key: a thread closes from its tab's ×.
      if (mod && !e.shiftKey && e.code === "KeyW") {
        stop();
        if (e.altKey) return void change(L.closeFiles);
        const t = g?.tabs.find((x) => x.id === g.active);
        if (t && L.closable(t)) closeTab(t.id);
        return;
      }
      // ⌘I: the Thread tab, in front and with the keyboard, its group opened again if it was collapsed (it opened and closed the
      // card over the chat before the card was a tab).
      if (cardNow.current && mod && !e.shiftKey && !e.altKey && e.code === "KeyI") {
        stop();
        change((x) => L.activate(x, L.CARD_ID));
        requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-tab="${L.CARD_ID}"]`)?.focus());
        return;
      }
      // ⌘\: split right.
      if (mod && !e.shiftKey && !e.altKey && e.code === "Backslash") {
        stop();
        if (L.canSplit(l, l.focus) && !l.groups[l.focus]?.tabs.every(isPane)) change((x) => L.split(x, x.focus, "right"));
        // A group of threads, or of one tab: the next thread of the project beside them (split-layout.tsx).
        else split.addPane();
        return;
      }
      // ⌘T: a new thread in the project (⌘N still does too); where a browser page is in front of the focused group, a new page beside
      // it, as a browser's ⌘T.
      if (mod && !e.shiftKey && !e.altKey && e.code === "KeyT") {
        stop();
        if (g?.active?.startsWith("browser:")) return void change((x) => L.open(x, { kind: "browser", fresh: true }, { where: x.focus }));
        return void newThread();
      }
      // ⌘P: a file of the folder, as a tab beside the chat; not from inside the side panel, whose Files tab has its own.
      if (mod && !e.shiftKey && !e.altKey && e.code === "KeyP") {
        if (document.activeElement?.closest("aside.bench-panel")) return;
        stop();
        setQuick((q) => (q ? null : { where: "beside" }));
      }
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [change, newThread]);

  // ── drawing ──
  const strip = p.strip;
  const threadAt = L.threadGroup(layout)?.id ?? null;
  const SizedBody = p.kit.SizedBody;
  const ctxBase = {
    kit: p.kit,
    sid,
    invite: p.invite,
    identity: p.identity,
    state: p.state,
    events: p.events,
    me: p.me,
    send: p.send,
    openFile: (path: string, line?: number) => {
      // A notebook clicked anywhere asks where it opens (NotebookChoice.tsx) instead of assuming the last
      // environment: Jupyter, Marimo, or the raw text — the person's choice, per file, per click.
      if (/\.ipynb$/i.test(path) && isLocal()) {
        void askNotebookEnv(path).then((choice) => {
          if (!choice) return;
          if (choice === "text") openSpec({ kind: "file", key: path, ...(line ? { line } : {}) }, { where: "beside" });
          else {
            setNotebookEnv(choice);
            openSpec({ kind: "notebook", key: path }, { where: "beside" });
          }
        });
        return;
      }
      return /\.ipynb$/i.test(path)
        ? openSpec({ kind: "notebook", key: path }, { where: "beside" })
        : isSheetPath(path)
          ? openSpec({ kind: "sheet", key: path }, { where: "beside" })
          : isSchematicPath(path) || isPcbPath(path)
            ? openSpec({ kind: "schematic", key: path }, { where: "beside" })
            : openSpec({ kind: "file", key: path, ...(line ? { line } : {}) }, { where: "beside" });
    },
    onPanel: p.onPanel,
    openView: (k: L.TabKind) => openSpec({ kind: k }, { where: "beside" }),
    ...(p.tasksTop ? { tasksTop: p.tasksTop } : {}),
  };
  /** The top right group, whose bar ends with the header's buttons when there is no band for them. */
  // A collapsed group is out of sight: the bars at the ends are the ones that show.
  // And while a pane is maximized, every other part of the layout (split-layout.tsx).
  const out = (k: L.Node) => ("g" in k && k.g === hidden) || split.hidden(k);
  const topRight = (node: L.Node): string => ("g" in node ? node.g : topRight((node.dir === "row" ? [...node.kids].reverse() : node.kids).find((k) => !out(k)) ?? node.kids[0]!));
  const topLeft = (node: L.Node): string => ("g" in node ? node.g : topLeft(node.kids.find((k) => !out(k)) ?? node.kids[0]!));
  const endGroup = narrow ? null : topRight(layout.root);
  const leadGroup = narrow ? null : topLeft(layout.root);
  const endRef = useCallback((el: HTMLElement | null) => p.onEnd?.(el), [p.onEnd]); // eslint-disable-line react-hooks/exhaustive-deps

  const threadBar = (front: boolean): ThreadBar => ({
    anchor,
    front,
    onFront: () => change((l) => L.activate(l, L.tabId("thread", sid))),
    mark: (s) => <ThreadMark sid={s} here={s === sid} tool={p.tool} />,
    onDrag: (e) => startDrag(e, L.tabId("thread", sid)),
    onDragEnd: endDrag,
    onMenu: (e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY, id: L.tabId("thread", sid) })),
    onDragThread: (e, r) => {
      threadDrag(e.dataTransfer, r.sid, r.invite);
      e.dataTransfer.effectAllowed = "move";
    },
    onOther: (other) => {
      const id = L.tabId("chat", other);
      if (!L.findTab(live.current, id)) return false;
      change((l) => L.activate(l, id));
      return true;
    },
    // Another thread's chat in this bar's group, in front: its tab in the strip is the one pressed (one tab for it, not two).
    shown: (other) => {
      const g = L.threadGroup(live.current);
      return !!g && g.active === L.tabId("chat", other);
    },
    closeShown: (other) => {
      const g = L.threadGroup(live.current);
      if (!g?.tabs.some((t) => t.id === L.tabId("chat", other))) return false;
      closeTab(L.tabId("chat", other));
      return true;
    },
    listed: setListed,
    away: (other) => {
      const g = L.groupOf(live.current, L.tabId("chat", other));
      return !!g && g.id !== L.threadGroup(live.current)?.id;
    },
  });
  const threadLead = (gid: string, front: boolean) => {
    if (renaming)
      return (
        <InlineEdit
          className="title-edit tg-rename"
          value={p.state.title}
          maxLength={120}
          onSave={(t) => (void p.send({ type: "settings.update", title: t }), setRenaming(false))}
          onCancel={() => setRenaming(false)}
        />
      );
    const own = (
      <TabView
        key="thread"
        tab={layout.groups[gid]!.tabs.find((t) => t.kind === "thread")!}
        name={p.title}
        on={front}
        mark={
          <>
            <TabRing state={RUN_RING[p.state.run.status]} />
            <ThreadMark sid={sid} here tool={p.tool} />
          </>
        }
        tip={
          <>
            <b className="tg-tip-name">{p.title}</b>
            <ThreadTipLine state={p.state} tool={p.tool} />
          </>
        }
        onPick={() => change((l) => L.activate(l, L.tabId("thread", sid)))}
        onDrag={(e) => startDrag(e, L.tabId("thread", sid))}
        onDragEnd={endDrag}
        onMenu={(e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY, id: L.tabId("thread", sid) }))}
      />
    );
    if (!strip) return own;
    const onRename = p.me.role === "owner" ? () => setRenaming(true) : undefined;
    // Until the threads load (their own chunk), this thread's name stands in their place, as a tab.
    return <Suspense fallback={<span className={`tg-tab${front ? " on" : ""}`}><span className="tg-name">{p.title}</span></span>}>{strip(threadBar(front), onRename)}</Suspense>;
  };

  const tabView = (t: L.Tab, gid: string, on: boolean) => (
    <TabView
      key={t.id}
      tab={t}
      name={nameOf(t)}
      on={on}
      // Another thread's chat: its ring and its agent's mark, and the strip's card on hover, as its tab in the strip has.
      {...(t.kind === "chat"
        ? {
            mark: (
              <>
                {threads?.ring(t.key, false)}
                <ThreadMark sid={t.key} here={false} />
              </>
            ),
            card: (anchor: HTMLElement | null, enter: () => void, leave: () => void) => (
              <Suspense fallback={null}>
                <ThreadTabCard anchor={anchor} sid={t.key} onEnter={enter} onLeave={leave} />
              </Suspense>
            ),
          }
        : t.kind === "browser"
          ? // A page on this computer is a server, as in the browser's own address bar; the web is a globe.
            { mark: <Icon name={isLocalUrl(titles[t.id]?.url || t.url || "") ? "server" : "globe"} size={13} className="tg-ic" /> }
          : {})}
      tip={<TabTip tab={t} name={nameOf(t)} url={titles[t.id]?.url || t.url} cwd={p.state.engines[MAIN_LANE]?.cwd} />}
      badge={badgeOf(t)}
      onPick={() => change((l) => L.activate(l, t.id))}
      onKeep={() => change((l) => L.pin(L.activate(l, t.id), t.id))}
      // No × on the Thread tab: it is never closed, its group collapses instead.
      {...(L.closable(t) ? { onClose: () => closeTab(t.id) } : {})}
      onDrag={(e) => startDrag(e, t.id)}
      onDragEnd={endDrag}
      onMenu={(e) => (e.preventDefault(), change((l) => L.activate(l, t.id)), setMenu({ x: e.clientX, y: e.clientY, id: t.id }))}
      group={gid}
    />
  );

  /** A bar: the threads first where the chat is, then the group's tabs, + and ···, and the header's buttons at the top right. */
  const bar = (gid: string, tabs: { tab: L.Tab; group: string }[], focused: boolean, withEnd: boolean, lead: ReactNode, first = withEnd) => (
    <div className={`tg-bar${focused ? " focus" : ""}`} data-group={gid} data-lead={first ? "" : undefined} data-trail={withEnd ? "" : undefined} onDragOver={(e) => barOver(e, gid)} onDrop={dropped}>
      <div
        className="tg-tabs"
        role="tablist"
        aria-label={narrow ? "Tabs" : order.length > 1 ? `Tabs, group ${order.indexOf(gid) + 1} of ${order.length}` : "Tabs"}
        onKeyDown={barKeys}
        onWheel={(e) => {
          const el = e.currentTarget;
          // By, not to: the bar snaps to tabs' starts, and a step by is a step to the next one, where a step to would snap back.
          if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollBy({ left: e.deltaY });
        }}
      >
        {lead}
        {tabs.filter(({ tab, group }) => tab.kind !== "thread" && !(lead && tab.kind === "chat" && group === threadAt && listed.includes(tab.key))).map(({ tab, group }) => tabView(tab, group, layout.groups[group]?.active === tab.id && (!narrow || group === layout.focus)))}
      </div>
      <div className="tg-acts">
        <span className="tg-plus-wrap" ref={(el) => void (el ? plusEls.current.set(gid, el.querySelector("button") ?? el) : plusEls.current.delete(gid))}>
          <MenuButton icon="plus" label="New tab here" className="tg-act tg-plus" items={plusItems(gid)} width={248} />
        </span>
        <MenuButton icon="more" label="This group" className="tg-act tg-more" items={groupItems(gid)} width={248} />
        {/* The Thread tab's group collapses, as the side panel did, and the chat takes its room (Arun, 2026-12-05: "ok i think it
            should be opened by default but also collapsable as well..."). */}
        {/* Not on the top right bar, where the band's side panel button sits and its menu collapses it: one such button a bar. */}
        {gid === side && !narrow && gid !== endGroup && (
          <Button type="button" variant="ghost" size="icon-sm" className="tg-act tg-hide" aria-label="Collapse the side panel" title="Collapse the side panel" onClick={() => change((l) => L.collapse(l, true))}>
            <Icon name="sidePanel" size={15} />
          </Button>
        )}
      </div>
      {/* The bar's empty room, the only part of it that moves the window on a Mac: the bar itself never drags, so nothing in it, or
          over it (the window's nav, the band's buttons), can lose a press to the window (Arun, 2026-12-05: "everything other than the
          tab button thing in the header ... is not clickable if you close the side bar"). */}
      <span className="tg-fill" aria-hidden />
      {withEnd && <div className="tg-end" ref={endRef} />}
      {/* The room kept for the band's buttons over this bar's end: a part of the bar that never drags, so a press there reaches
          them, not the window (Arun, 2026-12-05: "i cannot click on these buttons !!"). */}
      {withEnd && <span className="tg-trail" aria-hidden />}
      {drop?.zone === "bar" && drop.bar === gid && <span className="tg-insert" style={{ left: drop.x ?? 0 }} aria-hidden />}
    </div>
  );

  const groupView = (gid: string) => {
    const g = layout.groups[gid]!;
    const focused = layout.focus === gid;
    const hasThread = g.tabs.some((t) => t.kind === "thread");
    const front = hasThread && g.active === L.tabId("thread", sid);
    // Shown on screen now: not behind a maximized pane, not folded away in a narrow window.
    const inSight = !split.hidden({ g: gid }) && (!narrow || focused);
    // This thread waits on you while another pane has the keyboard: its bar in amber (split-layout.css).
    const needsHere = split.panes > 1 && !focused && hasThread && p.state.run.status === "waiting_for_human";
    // A side view of the thread with the keyboard last, where that is another thread drawn beside this one (split-layout.tsx).
    const follow = attachedCtx && !g.tabs.some(isPane) ? attachedCtx : null;
    return (
      <section
        key={gid}
        className={`tg-group${focused ? " focus" : ""}${needsHere ? " sl-needs" : ""}`}
        data-group={gid}
        data-off={narrow && !focused ? "" : undefined}
        aria-label={hasThread ? "Chat" : nameOf(g.tabs.find((t) => t.id === g.active) ?? g.tabs[0]!)}
        // Not by the header's buttons at a bar's end (a browser's, .tg-end): they are the window's, and the band's side panel menu
        // giving the keyboard to the Thread tab's group had it taken back by the bar its button sits in.
        onPointerDownCapture={(e) => live.current.focus !== gid && !(e.target as HTMLElement).closest?.(".tg-end") && change((l) => L.focusGroup(l, gid))}
        onFocusCapture={(e) => live.current.focus !== gid && !(e.target as HTMLElement).closest?.(".tg-end") && change((l) => L.focusGroup(l, gid))}
      >
        {!narrow &&
          (split.headed(gid) ? (
            <PaneHead
              gid={gid}
              tab={g.tabs[0]!}
              name={nameOf(g.tabs[0]!)}
              focused={focused && split.panes > 1}
              ring={threads?.ring(g.tabs[0]!.key, false)}
              onDrag={(e) => (startDrag(e, g.tabs[0]!.id), (paneDrag.current = true))}
              onDragEnd={endDrag}
              onClose={() => closeTab(g.tabs[0]!.id)}
              onOpen={() => dispatchEvent(new CustomEvent("acode:open-session", { detail: { sid: g.tabs[0]!.key, ...(g.tabs[0]!.invite ? { invite: g.tabs[0]!.invite } : {}) } }))}
              items={() => split.paneItems(gid)}
              needsAt={split.needsAt}
              lead={leadGroup === gid}
              trail={endGroup === gid}
              end={endGroup === gid ? <div className="tg-end" ref={endRef} /> : undefined}
            />
          ) : (
            bar(gid, g.tabs.map((tab) => ({ tab, group: gid })), focused, endGroup === gid, hasThread ? threadLead(gid, front) : null, leadGroup === gid)
          ))}
        {follow && split.panes > 1 && (
          <p className="sl-follow" role="status">
            Showing <b>{nameOf(L.findTab(layout, L.tabId("chat", follow.sid)) ?? { id: "", kind: "chat", key: follow.sid })}</b>
          </p>
        )}
        <div className="tg-bodies" onDragOver={(e) => bodyOver(e, gid)} onDrop={dropped}>
          {g.tabs.map((t) => {
            const on = g.active === t.id;
            if (on) seenBodies.current.add(t.id);
            if (t.kind === "thread")
              return (
                <div key={t.id} className="tg-pane tg-chat" data-on={on ? "" : undefined}>
                  {p.chat}
                </div>
              );
            if (t.kind === "card")
              return (
                <div key={t.id} className="tg-pane tg-card" data-kind="card" data-on={on ? "" : undefined}>
                  {p.card}
                </div>
              );
            if (t.kind === "chat")
              return (
                <div key={t.id} className="tg-pane tg-chat" data-kind="chat" data-on={on ? "" : undefined}>
                  {/* Out of sight (a tab behind, a pane behind a maximized one): kept, its rendering paused until it shows again. */}
                  <Paused mode={on && inSight ? "visible" : "hidden"}>
                    {t.invite && p.thread?.(t.key, t.invite, (title) => setTitles((all) => (all[t.id]?.title === title ? all : { ...all, [t.id]: { title, url: "" } })))}
                  </Paused>
                </div>
              );
            return (
              <div key={t.id} className="tg-pane" data-on={on ? "" : undefined} data-kind={t.kind} {...(t.kind === "notebook" && !on ? { inert: true } : {})}>
                <SizedBody className="tg-pane-body">
                  <Suspense fallback={null}>
                    {(on || seenBodies.current.has(t.id)) && (
                    <TabBody
                      tab={t}
                      ctx={{
                        ...ctxBase,
                        // Its views of another thread where it follows that one: its changes, check, tasks, files, terminal.
                        ...(follow && FOLLOWS.has(t.kind) ? { sid: follow.sid, invite: follow.invite, state: follow.state, events: follow.events, me: follow.me, send: follow.send } : {}),
                        shown: on && (!narrow || focused) && !split.hidden({ g: gid }),
                        close: () => closeTab(t.id),
                        onPage: (pg) => {
                          setTitles((all) => (all[t.id]?.title === pg.title && all[t.id]?.url === pg.url ? all : { ...all, [t.id]: { title: pg.title, url: pg.url } }));
                          // Where the page has gone, kept with the tab, so it comes back there.
                          if (pg.raw) change((l) => L.setPage(l, t.id, pg.raw!));
                        },
                      }}
                    />
                    )}
                  </Suspense>
                </SizedBody>
              </div>
            );
          })}
          {/* While a tab is dragged, a sheet over the group takes the drag: a page in the browser (an iframe) would swallow it. */}
          {(drag || ext) && <div className="tg-catch" aria-hidden />}
          {drop && drop.group === gid && drop.zone !== "bar" && (
            <div className={`tg-drop ${drop.zone}`} aria-hidden>
              <span>{drop.zone === "right" ? "Drop to open on the right" : drop.zone === "down" ? "Drop to open below" : paneDrag.current && layout.groups[gid]?.tabs.some(isPane) ? "Drop to swap the panes" : "Drop to open here"}</span>
            </div>
          )}
        </div>
      </section>
    );
  };

  /**
   * A row or column of groups. Where the chat is in it and a seam has been put somewhere (`px`), the others are drawn at their pixels
   * and the chat's takes the rest, down to its least, after which the others give way too (Orca's pinned boundaries: a window made
   * smaller or larger leaves them where they were); elsewhere each kid has its share.
   */
  const nodeView = (node: L.Node, path: number[]): ReactNode => {
    if ("g" in node) return groupView(node.g);
    const across = node.dir === "row" ? "minWidth" : "minHeight";
    const least = node.kids.map((k) => L.need(layout, k, node.dir));
    const before = (i: number) => node.sizes.slice(0, i).reduce((a, b) => a + b, 0);
    return (
      <div key={`s${path.join(".")}`} className={`tg-split ${node.dir}`}>
        {node.kids.flatMap((k, i) => {
          const fixed = node.px?.[i] ?? 0;
          const flex = node.px ? (fixed > 0 ? `0 1 ${fixed}px` : "1 1 0px") : `${node.sizes[i]} 1 0px`;
          // A collapsed group and the seam that leads to it are out of sight; the others share its room.
          const gone = out(k);
          // No render-time minimum (least is the seam drag's floor, in Seam above): a window smaller than the
          // panes' leasts shrinks the cells instead — their bars go tiny and fold their extras — rather than
          // pushing the right pane's buttons past the window's edge where nothing can reach them.
          return [
            ...(i > 0 && !gone && node.kids.slice(0, i).some((x) => !out(x))
              ? [
                  <Seam
                    key={`d${i}`}
                    dir={node.dir}
                    at={i}
                    least={least}
                    value={Math.round(before(i))}
                    onSizes={(px) => change((l) => L.resizeTo(l, path, px))}
                    onEven={() => change((l) => L.even(l, path))}
                  />,
                ]
              : []),
            <div key={"g" in k ? k.g : `n${i}`} className="tg-cell" data-hidden={gone ? "" : undefined} style={{ flex, [across]: 0 }}>
              {nodeView(k, [...path, i])}
            </div>,
          ];
        })}
      </div>
    );
  };

  // Each bar's tab in front, whole and in sight along it (opened past the bar's end, or picked by a key), and the bar starting at a
  // whole tab: never one cut at the left (2026-12-05 review, "E.md (diff)"). Its end is padded so the last place it can scroll to is
  // a tab's start too, which the bar's snapping keeps to as it is scrolled by hand.
  useLayoutEffect(() => {
    const rows = [...(root.current?.querySelectorAll<HTMLElement>(".tg-bar .tg-tabs") ?? [])];
    rows.forEach(fitBar);
    // And again as a bar's room changes (a group's divider dragged, the header's buttons coming in at its end): the bar itself
    // watched too, as a bar of short tabs grows without its row of tabs changing.
    const ro = new ResizeObserver((all) => all.forEach((x) => { const el = x.target as HTMLElement; const row = el.classList.contains("tg-tabs") ? el : el.querySelector<HTMLElement>(":scope > .tg-tabs"); if (row) fitBar(row); }));
    rows.forEach((r) => (ro.observe(r), r.parentElement && ro.observe(r.parentElement)));
    return () => ro.disconnect();
  }, [layout, narrow, titles, p.title, renaming]);
  const all = L.allTabs(layout).filter(({ group }) => group !== hidden);
  const dragged = drag ? L.findTab(layout, drag) : null;
  return (
    <div ref={root} className={`tg-root${narrow ? " narrow" : ""}${drag || ext ? " dragging" : ""}`} data-groups={order.length} data-panes={split.panes} data-max={split.max ? "" : undefined}>
      {narrow && bar(layout.focus, all, true, true, threadAt ? threadLead(threadAt, layout.groups[threadAt]?.active === L.tabId("thread", sid) && layout.focus === threadAt) : null)}
      <div className="tg-area">{nodeView(layout.root, [])}</div>
      {dragged && ghost && createPortal(
        <div className="tg-ghost" style={{ left: ghost.x + 10, top: ghost.y + 6 }} aria-hidden>
          {dragged.kind === "thread" || dragged.kind === "chat" ? <ThreadMark sid={dragged.key} here={dragged.kind === "thread"} tool={p.tool} /> : <Icon name={KIND_ICON[dragged.kind]} size={13} className="tg-ic" />}
          <span>{nameOf(dragged)}</span>
        </div>,
        document.body,
      )}
      {menu && <ContextMenu at={{ x: menu.x, y: menu.y }} items={tabItems(menu.id)} onClose={() => setMenu(null)} compact />}
      {quick && (
        <Suspense fallback={null}>
          <FilePicker list={p.kit.listPaths} sid={sid} invite={p.invite} onPick={(path) => (setQuick(null), openSpec({ kind: "file", key: path }, { where: quick.where }))} onClose={() => setQuick(null)} />
        </Suspense>
      )}
    </div>
  );
}

/**
 * The band's side panel button where the panel's views are tabs (SessionView.tsx; Arun, 2026-12-05: "Side panel as tabs"): the same
 * button, a menu of the views, each with what its panel said on it (the files changed, a dot while the agents work). The one picked
 * opens, or comes forward, as a tab in the group beside the chat. Here, in the groups' chunk, so the session screen doesn't carry it.
 */
export function ViewsMenu({ sid, files, working, onView, identity }: { sid: string; files: number; working: boolean; onView: (k: L.TabKind, key?: string) => void; /** For Jupyter's and Marimo's connected state (jupyter-state.ts, marimo-state.ts); absent, those items stay hidden. */ identity?: Identity | null }) {
  // The Thread tab's group, collapsed or open (Arun, 2026-12-05: "ok i think it should be opened by default but also collapsable as
  // well..."). One press closes it and one opens it again, as the side panel button always did (Arun, 2026-12-05: "make it easier
  // for closing the side panels", where closing took its menu and the last item in it). The views are a right click away here, and
  // in every group's +; Thread leads them ("we need to make this very easy to navigate and find!!!!").
  const side = useSide(sid);
  const agents = useAgents();
  const jupyter = useJupyter(identity);
  const marimo = useMarimo(identity);
  const surfaces = useSurfaceTools(identity);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const open = side.has && side.open;
  const items = (): MenuItem[] => {
    const list: MenuItem[] = VIEW_MENU.map((k) => ({
      label: KIND_NAME[k as keyof typeof KIND_NAME],
      icon: KIND_ICON[k as keyof typeof KIND_ICON],
      ...(k === "card" && agents.length ? { after: <Badge count={agents.length} max={99} className="tb-views-n" aria-label={`${agents.length} ${agents.length === 1 ? "agent" : "agents"}`} /> } : {}),
      ...(k === "changes" && files ? { after: <Badge count={files} max={999} className="tb-views-n" aria-label={`${files} changed`} /> } : {}),
      ...(k === "tasks" && working ? { live: true } : {}),
      onSelect: () => onView(k),
    }));
    // Connected surfaces beside Board, in this order, only once their connector in Plugins answers (jupyter-state,
    // surfaces.ts): an unconnected item would open a surface that cannot run.
    {
      let at = list.findIndex((i) => i.label === "Board");
      const put = (label: string, icon: MenuItem["icon"], kind: L.TabKind, key?: string) => {
        if (at < 0) return;
        list.splice(++at, 0, { label, icon, onSelect: () => onView(kind, key) });
      };
      if (jupyter.connected) put("Jupyter", "notebook", "notebook", "notebook.ipynb");
      if (marimo.connected) put("Marimo", "marimo", "notebook", "notebook.py");
      if (surfaces.excel) put("Spreadsheet", "sheet", "sheet");
      if (surfaces.kicad) put("Schematic", "schematic", "schematic");
    }
    return list;
  };
  const dot = (working || (side.has && !open && files > 0)) && <i className="panel-tab-dot" />;
  // No Thread tab's group to close (a thread laid out without it): the views' menu, as before.
  if (!side.has)
    return (
      <MenuButton className="panel-tab icon side-panel-btn tb-views" label={`Open a view as a tab${files ? `, ${files} changed` : ""}${working ? ", running" : ""}`} width={220} end items={items}>
        <Icon name="sidePanel" size={18} />
        {dot}
      </MenuButton>
    );
  return (
    <>
      <button
        type="button"
        className={`panel-tab icon side-panel-btn tb-views${open ? " on" : ""}`}
        aria-pressed={open}
        aria-label={`${open ? "Close the side panel" : "Open the side panel"}${files ? `, ${files} changed` : ""}${working ? ", running" : ""}`}
        title={open ? "Close the side panel" : "Open the side panel"}
        onClick={() => setSidePanel(sid, !open)}
        onContextMenu={(e) => {
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: Math.max(8, r.right - 220), y: r.bottom + 4 });
        }}
      >
        <Icon name="sidePanel" size={18} />
        {/* Collapsed, what came in meanwhile is a dot here, never the group opening by itself. */}
        {dot}
      </button>
      {menu && <ContextMenu at={menu} items={items} onClose={() => setMenu(null)} compact />}
    </>
  );
}

/** The side views' tabs that go to their icon and count in a narrow group, the name on hover, rather than cut to "Chan…". */
// Not the Thread tab: its name always shows, so it is easy to find (2026-12-05 review).
const SHORT = new Set<L.TabKind>(["changes", "tasks", "terminal", "whiteboard", "tree", "pr", "check"]);

/**
 * Whether a bar's side views go short: when its tabs at their whole names don't fit beside its buttons. Each tab's whole width is
 * read the same either way (its name's own width, cut or not), so going short never undoes itself.
 */
function shortBar(row: HTMLElement) {
  const bar = row.parentElement;
  if (!bar) return;
  const cs = getComputedStyle(bar);
  let room = bar.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  for (const k of bar.children as HTMLCollectionOf<HTMLElement>) if (k !== row && !k.classList.contains("tg-fill")) room -= k.offsetWidth;
  /* Too narrow for the lead and one tab beside the bar's buttons (a split pane squeezed, a small window): the
     bar goes tiny — the thread strip folds to its marks and the header cluster sheds its passive items (who is
     watching) before its actions, so the + ··· and header buttons themselves never clip out of the bar
     (tab-groups.css). Room here is what's left for the tabs after every other child took its width. */
  bar.toggleAttribute("data-tiny", room < 144);
  if (!row.querySelector(".tg-tab[data-view]")) return void bar.removeAttribute("data-short");
  let need = 0;
  for (const k of row.children as HTMLCollectionOf<HTMLElement>) {
    const name = k.classList.contains("tg-tab") ? k.querySelector<HTMLElement>(".tg-name") : null;
    if (!name) {
      need += k.offsetWidth;
      continue;
    }
    // Tabs share the bar's width and give way together (tab-groups.css), so the views go short only when every tab at a readable
    // named width (96px, the one in front 104px) still can't fit; before that each keeps its name, cut if need be (Arun, 2026-12-06:
    // "fix the tab card things too it is bugged!!!!", a bar of four tabs gone to bare icons beside the Thread tab).
    // A tab's whole width from what it holds (its mark, its whole name, count and ×), not its box, which is 200px whether it needs it or not.
    const cs = getComputedStyle(k);
    const kids = [...k.children] as HTMLElement[];
    let whole = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderRightWidth) + (parseFloat(cs.columnGap) || 0) * Math.max(0, kids.length - 1);
    // getBoundingClientRect, not offsetWidth: a tab's mark is an <svg>, which has no offsetWidth, and its NaN left every bar long,
    // a narrow group's front tab running under its + so its × could not be clicked (local-thread-tab, 2026-12-06).
    for (const c of kids) whole += c === name ? name.scrollWidth : c.getBoundingClientRect().width;
    need += Math.max(k.classList.contains("on") ? 104 : 96, Math.ceil(whole));
  }
  bar.toggleAttribute("data-short", need > room + 1);
}

/** A bar scrolled to a whole tab at its start, with its tab in front whole and in sight; padded at its end so that can be done. */
function fitBar(row: HTMLElement) {
  row.style.setProperty("--tg-pad", "0px");
  shortBar(row);
  // The Thread tab stays at the bar's start while the others scroll under it (tab-groups.css): the stops and the tab in front are
  // read against the room after it (Arun, 2026-12-07, its group dragged narrow and the Thread tab scrolled out of sight).
  // Only with room for a tab beside it: in a group squeezed under its bar's buttons, pinned, it hid every other tab for good.
  const cw = row.clientWidth;
  const first = row.firstElementChild?.matches('.tg-tab[data-tab="card:card"]') ? (row.firstElementChild as HTMLElement) : null;
  const front = row.querySelector<HTMLElement>(":scope > .tg-tab.on");
  const beside = front && front !== first ? front.offsetWidth : Math.min(...([...row.children] as HTMLElement[]).filter((k) => k !== first).map((k) => k.offsetWidth));
  const pinned = first && row.children.length > 1 && first.offsetWidth + beside <= cw + 0.5 ? first : null;
  const pin = pinned?.offsetWidth ?? 0;
  row.toggleAttribute("data-pin", !!pinned);
  row.style.setProperty("--tg-pin", `${pin}px`);
  const end = row.scrollWidth;
  // More tabs than room: its end fades (tab-groups.css), so the one cut there reads as more to scroll to, not a stray sliver.
  row.toggleAttribute("data-over", end > cw + 1);
  if (end <= cw + 1) return void (row.scrollLeft = 0);
  const starts = ([...row.children] as HTMLElement[])
    .filter((k) => k !== pinned)
    .map((k) => k.offsetLeft - pin)
    .filter((x) => x >= -0.5)
    .sort((a, b) => a - b);
  if (!starts.length) return void (row.scrollLeft = 0);
  // The last stop: the first tab from which the rest fit; the room after the last tab makes up the difference.
  const last = starts.find((x) => end - x <= cw) ?? starts[starts.length - 1]!;
  const pad = Math.max(0, Math.ceil(last - (end - cw)));
  if (pad) row.style.setProperty("--tg-pad", `${pad}px`);
  const on = row.querySelector<HTMLElement>(".tg-tab.on, .thr-tab.here.on");
  const kid = on ? ([...row.children] as HTMLElement[]).find((k) => k.contains(on)) : null;
  let lo = 0;
  let hi = last;
  if (kid && kid !== pinned) {
    lo = kid.offsetLeft + kid.offsetWidth - cw;
    hi = Math.min(last, kid.offsetLeft - pin);
  }
  const want = Math.min(Math.max(row.scrollLeft, lo), hi);
  const to = starts.find((x) => x >= want - 0.5 && x <= hi + 0.5) ?? hi;
  if (Math.abs(row.scrollLeft - to) > 0.5) row.scrollLeft = to;
}

/** Left and right along a bar, threads and tabs alike, as tabs move; Home and End to its ends. */
function barKeys(e: ReactKeyboardEvent<HTMLElement>) {
  if (e.defaultPrevented || !(e.target instanceof HTMLElement) || e.target.getAttribute("role") !== "tab") return;
  const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")];
  const i = tabs.indexOf(e.target);
  const to = e.key === "ArrowRight" ? tabs[i + 1] : e.key === "ArrowLeft" ? tabs[i - 1] : e.key === "Home" ? tabs[0] : e.key === "End" ? tabs[tabs.length - 1] : undefined;
  if (to) (e.preventDefault(), to.focus());
}

/** A thread's ring on its own tab, from how its run stands: the sidebar's rings (presence.tsx), nothing at rest. */
const RUN_RING: Record<SessionState["run"]["status"], Presence | null> = { idle: null, running: "working", paused: null, waiting_for_human: "needs", error: "error" };

const hostLabel = (url?: string) => (url ? url.replace(/^https?:\/\//, "").replace(/\/$/, "") : "");

/** A thread's agent, by its mark: this thread's own tool, another's from what the sidebar knows of it. */
function ThreadMark({ sid, here, tool }: { sid: string; here: boolean; tool?: EngineTool | undefined }) {
  const d = useContext(ThreadsCtx);
  const t = here ? tool : d?.attention.crews.get(sid)?.agents.find((a) => a.tool)?.tool;
  return t ? <EngineMark tool={t} size={13} className="tg-mark" /> : null;
}

function TabView({ tab, name, on, mark, tip, badge, card: cardOf, group, onPick, onKeep, onClose, onDrag, onDragEnd, onMenu }: { tab: L.Tab; name: string; on: boolean; mark?: ReactNode; tip: ReactNode; /** A count of what it holds (Changes' files, Tasks' done of all), after its name. */ badge?: ReactNode; /** A card of its own on hover, in place of the tip (another thread's, threads.tsx). */ card?: (anchor: HTMLElement | null, enter: () => void, leave: () => void) => ReactNode; group?: string; onPick: () => void; onKeep?: () => void; onClose?: () => void; onDrag: (e: ReactDragEvent<HTMLElement>) => void; onDragEnd: () => void; onMenu: (e: ReactMouseEvent<HTMLElement>) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [card, setCard] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hover = (v: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCard(v), v ? 450 : 120);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const off = () => (clearTimeout(timer.current), setCard(false));
  return (
    <div
      ref={ref}
      role="tab"
      aria-selected={on}
      tabIndex={on ? 0 : -1}
      data-tab={tab.id}
      data-group={group}
      data-view={SHORT.has(tab.kind) ? "" : undefined}
      className={`tg-tab${on ? " on" : ""}${tab.preview ? " preview" : ""}`}
      draggable
      onDragStart={(e) => (off(), onDrag(e))}
      onDragEnd={onDragEnd}
      onClick={onPick}
      onDoubleClick={onKeep}
      onAuxClick={(e) => e.button === 1 && onClose && (e.preventDefault(), onClose())}
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      onContextMenu={(e) => (off(), onMenu(e))}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") (e.preventDefault(), onPick());
        if ((e.key === "Delete" || e.key === "Backspace") && onClose) (e.preventDefault(), onClose());
      }}
      onPointerEnter={() => tip && hover(true)}
      onPointerLeave={() => hover(false)}
      onPointerDown={off}
    >
      {tab.kind === "thread" || mark ? mark : <Icon name={KIND_ICON[tab.kind]} size={13} className="tg-ic" />}
      <span className="tg-name">{name}</span>
      {badge}
      {onClose && (
        <button type="button" className="tg-x" tabIndex={-1} aria-label={`Close ${name}`} title={`Close (${shortcut("⌘W")})`} onClick={(e) => (e.stopPropagation(), onClose())}>
          <Icon name="x" size={11} />
        </button>
      )}
      {card && (cardOf ? cardOf(ref.current, () => hover(true), () => hover(false)) : tip && <TipCard anchor={ref.current}>{tip}</TipCard>)}
    </div>
  );
}

function TipCard({ anchor, children }: { anchor: HTMLElement | null; children: ReactNode }) {
  const place = placeCard(anchor?.getBoundingClientRect(), 300, { want: 120, min: 60, prefer: "below" });
  return createPortal(
    <div className="tg-tip surface" role="tooltip" style={{ ...place, maxHeight: undefined, position: "fixed" }}>
      {children}
    </div>,
    document.body,
  );
}

/** A tab's card on hover: its full name, and under it where it is (the file's path, the page's address, the terminal's folder). */
function TabTip({ tab, name, url, cwd }: { tab: L.Tab; name: string; url?: string | undefined; cwd?: string | undefined }) {
  const line = tab.kind === "file" || tab.kind === "diff" ? tab.key : tab.kind === "browser" ? (url ?? "") : tab.kind === "terminal" ? (cwd ?? "") : "";
  return (
    <>
      <b className="tg-tip-name">{name}</b>
      {line && <span className="tg-tip-line">{line}</span>}
    </>
  );
}

/** A thread's card line, for a thread with no project strip (one tab of its own): its agent, what it's doing, its branch. */
export function ThreadTipLine({ state, tool }: { state: SessionState; tool?: EngineTool | undefined }) {
  const st = state.run.status;
  const since = state.run.sinceAt;
  const branch = state.engines[MAIN_LANE]?.branch;
  return (
    <span className="tg-tip-line row">
      {tool && <EngineMark tool={tool} size={12} />}
      <span>
        {tool ? ENGINE_NAMES[tool] : "Agent"}
        {" · "}
        {st === "running" ? <>working{since ? <> <LiveClock since={since} /></> : null}</> : st === "waiting_for_human" ? "needs you" : since ? `done ${relTime(since)}` : "idle"}
        {branch ? ` · ${branch}` : ""}
      </span>
    </span>
  );
}

/**
 * A tab's least width: its padding, its parts and the gaps between them, its name whole; or, `named` false, without its name, as a
 * side view goes short (its icon and count, shortBar).
 */
function partsWidth(tab: HTMLElement, named = true): number {
  const c = getComputedStyle(tab);
  const name = tab.querySelector<HTMLElement>(":scope > .tg-name");
  // Short, a side view is its mark and count, 10px either side (tab-groups.css .tg-bar[data-short]): no name, no ×.
  const shown = [...tab.children].filter((k) => (k === name ? named : named || !k.classList.contains("tg-x")) && (k === name || k.getBoundingClientRect().width > 0));
  // Measured by their boxes: its mark is an <svg>, which has no offsetWidth.
  const parts = shown.reduce((a, k) => a + (k === name ? k.scrollWidth : k.getBoundingClientRect().width), 0);
  const gap = (parseFloat(c.columnGap) || 0) * Math.max(0, shown.length - 1);
  const pad = named ? (parseFloat(c.paddingLeft) || 0) + (parseFloat(c.paddingRight) || 0) : 20;
  return Math.ceil(parts + gap + pad + 2);
}

/**
 * The seam between two groups (Orca's pane resize, drawn as the side panel's own seam): a hairline that lights on hover, dragged to
 * move the room between the two either side of it, neither under its least. It reads the kids' sizes as they are on screen and
 * hands back every one of them in pixels, so what is put somewhere stays there (tab-layout.ts resizeTo). Focusable: the arrows nudge
 * it (Shift for more), and a double-click or Enter shares the row out equally again. It holds the pointer, so a release over a
 * page still ends a drag.
 */
function Seam({ dir, at, least, value, onSizes, onEven }: { dir: "row" | "col"; at: number; least: number[]; value: number; onSizes: (px: number[]) => void; onEven: () => void }) {
  const row = dir === "row";
  /** The row's kids as drawn, and the two either side of this seam moved by `by` pixels, each kept to its least. */
  const sized = (el: HTMLElement, by: number, from?: number[]): number[] | null => {
    const cells = [...(el.parentElement?.children ?? [])].filter((c) => c.classList.contains("tg-cell")) as HTMLElement[];
    const now = from ?? cells.map((c) => (row ? c.getBoundingClientRect().width : c.getBoundingClientRect().height));
    if (now.length !== least.length || at < 1 || at >= now.length) return null;
    const pair = now[at - 1]! + now[at]!;
    // A group keeps the room its bar can't give up: its first tab whole (the Thread tab's name never cut), the tab in front or else
    // the next at its least (a side view its icon and count, short; anything else 72px) so both show, its + and ···, the window's buttons at its
    // end (.tg-end) and, on a Mac, the band's buttons over it (.tg-trail); more tabs than that scroll in the bar. Within its least
    // where that is room enough (Arun, 2026-12-05: "also allow for this to be dragged to be smaller in widht too"; 2026-12-07: "i
    // said this needs to be able to be shorter in width"), and never more than it has: a drag only narrows it to there, never
    // throws it wider.
    const floor = (c: HTMLElement | undefined, min: number, has: number) => {
      const bar = row && c ? c.querySelector<HTMLElement>(".tg-bar") : null;
      if (!bar) return min;
      const w = (sel: string) => bar.querySelector<HTMLElement>(`:scope > ${sel}`)?.offsetWidth ?? 0;
      // The room their own parts need, not their drawn width: tabs are one width each (200px, giving way together), and that width
      // held the Thread tab's group near 400px.
      const [first, ...rest] = [...bar.querySelectorAll<HTMLElement>(":scope > .tg-tabs > *")];
      const gap = parseFloat(getComputedStyle(bar.querySelector(".tg-tabs") ?? bar).columnGap) || 0;
      // Beside it, the tab in front as it stands (a side view in front keeps its name, up to 168px), or the next at its least.
      const front = rest.find((t) => t.classList.contains("on"));
      const next = rest[0];
      const beside = front ? Math.min(168, partsWidth(front)) : next ? (next.matches(".tg-tab[data-view]") ? partsWidth(next, false) : 72) : 0;
      const tabs = (first ? partsWidth(first) : 0) + (beside ? gap + beside : 0);
      return Math.max(min, Math.min(has, w(".tg-trail") + w(".tg-end") + w(".tg-acts") + tabs + 12));
    };
    const lo = Math.min(floor(cells[at - 1], least[at - 1]!, now[at - 1]!), pair / 2);
    const hi = pair - Math.min(floor(cells[at], least[at]!, now[at]!), pair / 2);
    const left = Math.max(lo, Math.min(hi, now[at - 1]! + by));
    const next = [...now];
    next[at - 1] = left;
    next[at] = pair - left;
    return next;
  };
  return (
    <div
      className={`tg-div ${dir}`}
      role="separator"
      tabIndex={0}
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-label="Resize the groups"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      onDoubleClick={onEven}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 64 : 16;
        const by = row ? (e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0) : e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        if (e.key === "Enter") return void (e.preventDefault(), onEven());
        if (!by) return;
        e.preventDefault();
        const px = sized(e.currentTarget, by);
        if (px) onSizes(px);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = e.currentTarget;
        const start = row ? e.clientX : e.clientY;
        const base = sized(el, 0);
        if (!base) return;
        let at = start;
        let frame = 0;
        document.body.classList.add("resizing", row ? "resizing-x" : "resizing-y");
        el.dataset.drag = "";
        const held = dragEnds(e, () => up());
        const move = (ev: PointerEvent) => {
          if (!held.live(ev)) return;
          at = row ? ev.clientX : ev.clientY;
          frame ||= requestAnimationFrame(() => {
            frame = 0;
            const px = sized(el, at - start, base);
            if (px) onSizes(px);
          });
        };
        const up = () => {
          if (frame) cancelAnimationFrame(frame);
          delete el.dataset.drag;
          document.body.classList.remove("resizing", "resizing-x", "resizing-y");
          removeEventListener("pointermove", move);
          removeEventListener("pointerup", held.stop);
          removeEventListener("pointercancel", held.stop);
        };
        addEventListener("pointermove", move);
        addEventListener("pointerup", held.stop);
        addEventListener("pointercancel", held.stop);
      }}
    />
  );
}

/** Open file…: the folder's files, in the picker ⌘P opens in the Files panel (Editor.tsx QuickOpen). */
function FilePicker({ list, sid, invite, onPick, onClose }: { list: TabKit["listPaths"]; sid: string; invite: string; onPick: (path: string) => void; onClose: () => void }) {
  const [paths, setPaths] = useState<string[] | null>(null);
  useEffect(() => {
    let on = true;
    list(sid, invite)
      .then(
        (ps) => on && setPaths(ps),
        (e: Error) => on && (dispatchEvent(new CustomEvent("acode:notice", { detail: e.message || "Couldn't list the folder's files." })), onClose()),
      );
    return () => void (on = false);
  }, [sid, invite]); // eslint-disable-line react-hooks/exhaustive-deps
  return paths ? <QuickOpen paths={paths} onPick={onPick} onClose={onClose} /> : null;
}
