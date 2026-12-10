import { useContext, useEffect, useLayoutEffect, useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ENGINE_NAMES, ENGINE_TOOLS, type EngineTool } from "../types.js";
import { NEW_THREAD, NEW_THREAD_ON_OPEN, ThreadsCtx, type ThreadsData } from "./threads-data.js";
import { useUnread } from "./unread.js";
import { hostApi, useMachine } from "./local.js";
import { issueBranch, parseIssueUrl, parsePrLink, withIssue, withPr, type Issue, type Pr } from "../github-issue.js";
import { startSession } from "./start-session.js";
import { isBareTicket } from "../tickets.js";
import { Icon } from "./icons.js";
import { EngineMark } from "./BrandMarks.js";
import { MenuButton, placeCard, relTime, useDismiss } from "./ui.js";
import { isTeamSid } from "./Teammates.js";
import { folderName } from "./Workspace.js";
import { LiveClock, useNow } from "./presence.js";
import { Shine } from "./shine.js";
import { workingStep } from "../step-words.js";
import type { Identity, RecentSession, RepoUse } from "./storage.js";
import "./threads.css";

/**
 * Threads: several sessions in one project folder, side by side (Arun, 2026-11-15: "i kinda like s1 and A but we need to refine
 * this design more and also make it easy to use and understand with the ring working states"; "Yes, build it"). A thread is a
 * coding session like any other; the project is the folder they share. Its tabs sit in the session's header, each with the ring
 * the sidebar gives it, a card of where it stands on hover, and + for the next one, in the folder itself or in a worktree of its
 * own. Closing a tab only takes it out of the strip: the session goes on, and stays in the sidebar.
 */

/** The project a session works in: its main lane's folder (reposOf). */
export type ThreadProject = RepoUse & { path: string };

const CLOSED_KEY = "mpa.threadsClosed";
function loadClosed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-400) : [];
  } catch {
    return [];
  }
}
function saveClosed(v: string[]): void {
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify(v.slice(-400)));
  } catch {
    /* a preference */
  }
}

const openSession = (sid: string, invite?: string) => dispatchEvent(new CustomEvent("friday:open-session", { detail: { sid, ...(invite ? { invite } : {}) } }));
const labelOf = (r: RecentSession) => r.alias || r.title || "Untitled";

/** Where a thread stands, as the sidebar's row has it (Sidebar.tsx ChatRow): the same ring, so a tab and its row never disagree. */
function standing(d: ThreadsData, sid: string) {
  const a = d.attention;
  const needs = a.items.find((i) => i.sid === sid) ?? null;
  const working = a.working.get(sid) ?? null;
  const crew = a.crews.get(sid) ?? null;
  const waiting = a.needSids.has(sid);
  const state: "needs" | "working" | "idle" = needs || (waiting && !working) ? "needs" : working ? "working" : "idle";
  return { needs, working, crew, state };
}

/** Its ring, the sidebar row's own (Sidebar.tsx ThreadRing, handed down by App so this chunk doesn't pull the sidebar in). */
function Ring({ d, sid, active }: { d: ThreadsData; sid: string; active: boolean }) {
  return <>{d.ring(sid, active)}</>;
}

/**
 * The strip as the start of a tab group's bar (TabGroups.tsx; Arun, 2026-12-05, Orca's tab groups): the group's own + and ··· take
 * the place of this strip's +, so New thread opens under the group's +; this thread's tab is in front only while its chat is, and
 * pressed when it isn't, brings the chat back; each tab carries its agent's mark; this thread's tab can be dragged to another group
 * and has the group's menu on a right-click.
 */
export interface ThreadBar {
  /** The + that New thread opens under. */
  anchor: () => HTMLElement | null;
  /** This thread's chat is the tab in front of its group. */
  front: boolean;
  onFront: () => void;
  /** A thread's agent, by its mark. */
  mark: (sid: string) => ReactNode;
  /** This thread's tab picked up, to move or split. */
  onDrag: (e: ReactDragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  /** This thread's tab right-clicked. */
  onMenu: (e: ReactMouseEvent<HTMLElement>) => void;
  /** Another thread's tab picked up, to drop on a group and open its chat beside this one (mock o3). */
  onDragThread: (e: ReactDragEvent<HTMLElement>, r: RecentSession) => void;
  /** Another thread's tab pressed: its chat brought to the front when it is open beside this one (true), else left to open it. */
  onOther: (sid: string) => boolean;
  /** Another thread's chat is in front of this group: its tab here is the one pressed (split-layout.tsx, Single). */
  shown?: (sid: string) => boolean;
  /** Its × pressed while its chat is open in this group: that chat closed (true), the thread left in the strip. */
  closeShown?: (sid: string) => boolean;
  /** The threads the strip lists, told back as they change. */
  listed?: (sids: string[]) => void;
  /** Another thread in a pane of its own beside this one: its pane's header names it, so the strip leaves it out. */
  away?: (sid: string) => boolean;
}

/**
 * The project's threads in the header, in the order they were started: the open one is the session's title (pressed, it is
 * renamed, as the title was), the others open with a press, + starts another.
 */
export function ThreadTabs({ sid, title, project, identity, tool, running, onRename, bar }: { sid: string; title: string; project: ThreadProject; identity: Identity; /** The coding tool this session runs, the new thread's to start with. */ tool?: EngineTool | undefined; /** This session's agents are at work now, in the folder unless it is in a worktree. */ running: boolean; /** Pressing the open tab's name: rename it, when you may. */ onRename?: (() => void) | undefined; /** Drawn as the start of a tab group's bar. */ bar?: ThreadBar }) {
  const d = useContext(ThreadsCtx);
  const [closed, setClosed] = useState(loadClosed);
  const [adding, setAdding] = useState(false);
  const plus = useRef<HTMLButtonElement>(null);
  const unread = useUnread();
  const now = Date.now();
  // Opened again from the sidebar or a link: back in the strip.
  useEffect(() => {
    if (!closed.includes(sid)) return;
    const next = closed.filter((x) => x !== sid);
    setClosed(next);
    saveClosed(next);
  }, [sid]); // eslint-disable-line react-hooks/exhaustive-deps
  // Opened from a folder's + in the sidebar (Sidebar.tsx): with New thread up.
  useEffect(() => {
    try {
      if (sessionStorage.getItem(NEW_THREAD_ON_OPEN) !== sid) return;
      sessionStorage.removeItem(NEW_THREAD_ON_OPEN);
    } catch {
      return;
    }
    // Once the header has drawn, so the box is placed under its +.
    requestAnimationFrame(() => setAdding(true));
  }, [sid]);
  // ⌘N (App.tsx): this project's New thread.
  useEffect(() => {
    const on = (e: Event) => {
      (e as CustomEvent<{ handled: boolean }>).detail.handled = true;
      setAdding(true);
    };
    addEventListener(NEW_THREAD, on);
    return () => removeEventListener(NEW_THREAD, on);
  }, []);
  const [listing, setListing] = useState(false);
  const allBtn = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const over = useOverflow(strip, sid);
  // The threads listed, told to the tab group's bar as they change (split-layout.tsx): read after the draw, set further down.
  const listedNow = useRef("");
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (told.current === listedNow.current) return;
    told.current = listedNow.current;
    bar?.listed?.(listedNow.current ? listedNow.current.split(",") : []);
  });
  if (!d) return null;
  const here: RecentSession = d.recents.find((r) => r.sid === sid) ?? { sid, title, invite: "", role: "owner", openedAt: now };
  // The project's sessions you have: the one open here always, the others unless closed from the strip.
  const threads = d.recents
    .filter((r) => r.sid !== sid && r.repos?.[0]?.name === project.name && !isTeamSid(r.sid) && !closed.includes(r.sid) && !bar?.away?.(r.sid))
    .concat(here)
    .sort((a, b) => a.openedAt - b.openedAt);
  const close = (r: RecentSession) => {
    const next = [...closed.filter((x) => x !== r.sid), r.sid];
    setClosed(next);
    saveClosed(next);
    if (r.sid !== sid) return;
    // The open one closed: its neighbour opens, the one after it, else the one before.
    const at = threads.findIndex((t) => t.sid === sid);
    const to = threads[at + 1] ?? threads[at - 1];
    if (to) openSession(to.sid, to.invite);
  };
  // Another of the project's threads at work in the folder itself, not a worktree of its own: a new one goes in a worktree.
  const inFolder = [...(running && !project.worktree ? [here] : []), ...threads.filter((r) => r.sid !== sid && !r.repos?.[0]?.worktree && d.attention.working.has(r.sid))];
  const name = folderName({ name: project.name, path: project.path });
  const labelFor = (r: RecentSession) => (r.sid === sid ? title : labelOf(r));
  // A thread scrolled out of sight that waits on you: the All threads button says so, since its tab can't.
  const hiddenNeeds = over.hidden.some((x) => standing(d, x).state === "needs");
  listedNow.current = threads.map((r) => r.sid).join(",");
  return (
    <div className="thr-tabs">
      <div ref={strip} className="thr-strip" role="tablist" aria-label={`Threads in ${name}`} data-l={over.left || undefined} data-r={over.right || undefined}>
        {threads.map((r) => {
          const here = r.sid === sid;
          const front = here ? !bar || bar.front : !!bar?.shown?.(r.sid);
          return (
            <ThreadTab
              key={r.sid}
              d={d}
              r={r}
              label={labelFor(r)}
              active={front}
              here={here}
              unread={unread.has(r.sid)}
              closable={threads.length > 1}
              onOpen={() => (!here ? bar?.onOther(r.sid) || openSession(r.sid, r.invite) : front ? onRename?.() : bar?.onFront())}
              onClose={() => (!here && bar?.closeShown?.(r.sid)) || close(r)}
              renamable={here && front && !!onRename}
              quiet={listing}
              {...(bar ? { mark: bar.mark(r.sid), card: true } : {})}
              {...(bar && here ? { onDrag: bar.onDrag, onDragEnd: bar.onDragEnd, onMenu: bar.onMenu } : bar ? { onDrag: (e: ReactDragEvent<HTMLElement>) => bar.onDragThread(e, r), onDragEnd: bar.onDragEnd } : {})}
            />
          );
        })}
      </div>
      {/* More threads than the strip can show: every one of them, in a list to pick from (Arun, 2026-11-18: "we need to add design
          support for large amount of threads too"). */}
      {(over.any || listing) && (
        <button
          ref={allBtn}
          type="button"
          className={`thr-all${listing ? " on" : ""}`}
          aria-label={`All ${threads.length} threads in ${name}${hiddenNeeds ? ", one out of sight needs you" : ""}`}
          title={`All ${threads.length} threads in ${name}`}
          aria-haspopup="dialog"
          aria-expanded={listing}
          onClick={() => setListing((v) => !v)}
        >
          <span className="thr-all-n">{threads.length}</span>
          <Icon name="chevronDown" size={12} />
          {hiddenNeeds && <span className="thr-all-dot" aria-hidden="true" />}
        </button>
      )}
      {listing && <AllThreads trigger={allBtn.current} d={d} threads={threads} sid={sid} labelFor={labelFor} unread={unread} name={name} onPick={(r) => (setListing(false), r.sid !== sid && openSession(r.sid, r.invite))} onClose={() => setListing(false)} />}
      {!bar && <button ref={plus} type="button" className={`thr-new${adding ? " on" : ""}`} aria-label={`New thread in ${name}`} title={`New thread in ${name} (${/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘N" : "Ctrl+N"})`} aria-haspopup="dialog" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
        <Icon name="plus" size={14} />
      </button>}
      {adding && <NewThread trigger={bar ? bar.anchor() : plus.current} d={d} project={project} name={name} identity={identity} tool={tool} busy={inFolder.map(labelOf)} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** How far the strip runs past its edges: whether it does at all, on which side, and which tabs are out of sight (by sid). */
type Overflow = { any: boolean; left: boolean; right: boolean; hidden: string[] };
const FITS: Overflow = { any: false, left: false, right: false, hidden: [] };
/** A tab counts as out of sight once less than this much of it shows, under the edge's fade. */
const PEEK = 24;

/**
 * The strip of a project with many threads (Arun, 2026-11-18: "we need to add design support for large amount of threads too"): its
 * tabs keep a readable width and scroll sideways, a fade on the side that has more, a mouse's wheel scrolling it too, and the open
 * tab always in sight. Measured after every render (cheap: a few rectangles), and on scroll and resize.
 */
function useOverflow(ref: RefObject<HTMLDivElement | null>, sid: string): Overflow {
  const [over, setOver] = useState<Overflow>(FITS);
  const measure = useRef(() => {});
  measure.current = () => {
    const el = ref.current;
    if (!el) return;
    const any = el.scrollWidth > el.clientWidth + 1;
    const box = el.getBoundingClientRect();
    const hidden = any
      ? [...el.querySelectorAll<HTMLElement>(".thr-tab")].filter((t) => ((r) => r.right < box.left + PEEK || r.left > box.right - PEEK)(t.getBoundingClientRect())).map((t) => t.dataset.sid ?? "")
      : [];
    const next = { any, left: any && el.scrollLeft > 1, right: any && el.scrollLeft + el.clientWidth < el.scrollWidth - 1, hidden };
    setOver((o) => (o.any === next.any && o.left === next.left && o.right === next.right && o.hidden.join() === next.hidden.join() ? o : next));
  };
  // Measured when something it measures can have changed: the strip's size or a tab's (a ResizeObserver on each), a tab come or
  // gone, a scroll. Not after every render: the strip renders on every live event, and reading its widths there laid out the whole
  // page, mid-commit, each time; in a busy session that was a third of all the page's work (soak profile, 2026-11-30). At most once
  // a frame, where the frame's own layout is.
  useLayoutEffect(() => measure.current(), [sid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const on = () => void (frame ||= requestAnimationFrame(() => ((frame = 0), measure.current())));
    const ro = new ResizeObserver(on);
    ro.observe(el);
    const watchTabs = () => el.querySelectorAll<HTMLElement>(".thr-tab").forEach((t) => ro.observe(t));
    watchTabs();
    const mo = new MutationObserver(() => (watchTabs(), on()));
    mo.observe(el, { childList: true });
    el.addEventListener("scroll", on, { passive: true });
    // A mouse's wheel goes up and down: over the strip it scrolls along it. A trackpad's sideways swipe is left as it is.
    const wheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => (cancelAnimationFrame(frame), ro.disconnect(), mo.disconnect(), el.removeEventListener("scroll", on), el.removeEventListener("wheel", wheel));
  }, [ref]);
  // The open tab in sight, clear of the fades: on opening a thread, and when the strip's width changes under it.
  useLayoutEffect(() => {
    const el = ref.current;
    const tab = el?.querySelector<HTMLElement>(".thr-tab.on");
    if (!el || !tab || el.scrollWidth <= el.clientWidth) return;
    const box = el.getBoundingClientRect();
    const r = tab.getBoundingClientRect();
    if (r.left < box.left + PEEK) el.scrollLeft -= box.left + PEEK - r.left;
    else if (r.right > box.right - PEEK) el.scrollLeft += r.right - (box.right - PEEK);
  }, [ref, sid, over.any]);
  return over;
}

/**
 * Every thread of the project, from the All threads button: its ring, its name, and where it stands, in the strip's order. A box
 * to narrow them by name once there are more than a glance takes in; the arrow keys and Enter pick one.
 */
function AllThreads({ trigger, d, threads, sid, labelFor, unread, name, onPick, onClose }: { trigger: HTMLElement | null; d: ThreadsData; threads: RecentSession[]; sid: string; labelFor: (r: RecentSession) => string; unread: ReadonlySet<string>; name: string; onPick: (r: RecentSession) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose, trigger);
  const [q, setQ] = useState("");
  const filtering = threads.length > 8;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = threads.filter((r) => words.every((w) => labelFor(r).toLowerCase().includes(w)));
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>(".thr-row") ?? [])];
  // Opened on the one you are in, in sight; without the box, the keyboard starts on it.
  useLayoutEffect(() => {
    const on = list.current?.querySelector<HTMLElement>(".thr-row.on");
    on?.scrollIntoView({ block: "nearest" });
    if (!filtering) (on ?? rows()[0])?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const move = (e: ReactKeyboardEvent, from: number) => {
    const all = rows();
    const to = e.key === "ArrowDown" ? from + 1 : e.key === "ArrowUp" ? from - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, to))]?.focus();
  };
  const place = placeCard(trigger?.getBoundingClientRect(), 320, { want: 440, min: 180, prefer: "below", end: true });
  return createPortal(
    <div ref={ref} className="thr-list surface" role="dialog" aria-label={`All threads in ${name}`} style={{ ...place, position: "fixed" }}>
      <div className="thr-list-head">
        <span className="thr-pop-title">Threads</span>
        <span className="thr-list-count">{threads.length}</span>
      </div>
      {filtering && (
        <label className="thr-find">
          <Icon name="search" size={13} />
          <input
            autoFocus
            value={q}
            placeholder="Find a thread"
            aria-label="Find a thread by name"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") (e.preventDefault(), rows()[0]?.focus());
              if (e.key === "Enter" && shown[0]) (e.preventDefault(), onPick(shown[0]));
            }}
          />
        </label>
      )}
      <div ref={list} className="thr-rows" role="listbox" aria-label="Threads">
        {shown.map((r, i) => {
          const { state, needs, working, crew } = standing(d, r.sid);
          const since = d.attention.since.get(r.sid) ?? r.openedAt;
          const active = r.sid === sid;
          // At work: its step, shining, and how long it has been at it, counting (spec 13), where it said "Working".
          const step = working && state !== "needs" ? (workingStep(crew?.agents) ?? "Working") : null;
          return (
            <button
              key={r.sid}
              type="button"
              role="option"
              aria-selected={active}
              className={`thr-row${active ? " on" : ""}${unread.has(r.sid) && !active ? " new" : ""}`}
              onClick={() => onPick(r)}
              onKeyDown={(e) => (e.key === "ArrowUp" && i === 0 && filtering ? (e.preventDefault(), ref.current?.querySelector("input")?.focus()) : move(e, i))}
            >
              {/* A slot of its own, ring or not, so every name starts in one place. */}
              <span className="thr-row-ring">
                <Ring d={d} sid={r.sid} active={active} />
              </span>
              <span className="thr-row-name">{labelFor(r)}</span>
              {step && working ? (
                <span className="thr-row-meta live" title={step}>
                  <Shine className="thr-row-step">{step}</Shine>
                  <LiveClock className="thr-row-clock" since={working.startedAt ?? since} />
                </span>
              ) : (
                <span className={`thr-row-meta${state === "needs" ? " needs" : ""}`}>{state === "needs" ? (needs?.kind === "stopped" ? "Stopped" : "Needs you") : relTime(since)}</span>
              )}
            </button>
          );
        })}
        {!shown.length && <p className="thr-rows-none">No thread called “{q.trim()}”</p>}
      </div>
    </div>,
    document.body,
  );
}

function ThreadTab({ d, r, label, active, here = active, unread, closable, renamable, quiet, onOpen, onClose, mark, card: always = false, onDrag, onDragEnd, onMenu }: { d: ThreadsData; r: RecentSession; label: string; active: boolean; /** This session's own tab, in front or not (a tab group's bar). */ here?: boolean; unread: boolean; closable: boolean; renamable: boolean; /** The All threads list is open: no card from a tab under it. */ quiet: boolean; onOpen: () => void; onClose: () => void; /** Its agent's mark, after its ring (a tab group's bar). */ mark?: ReactNode; /** Its card on hover even while it is open: in a tab group's bar the page beside it may be another tab. */ card?: boolean; onDrag?: (e: ReactDragEvent<HTMLElement>) => void; onDragEnd?: () => void; onMenu?: (e: ReactMouseEvent<HTMLElement>) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [card, setCard] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hover = (on: boolean) => {
    clearTimeout(timer.current);
    // The open one's card would say what the page already shows; with the All threads list open, a card would lie under it.
    if ((active && !always) || (on && quiet)) return;
    timer.current = setTimeout(() => setCard(on), on ? 450 : 160);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (quiet) (clearTimeout(timer.current), setCard(false));
  }, [quiet]);
  return (
    <div
      ref={ref}
      role="tab"
      aria-selected={active}
      data-sid={r.sid}
      tabIndex={0}
      className={`thr-tab${active ? " on" : ""}${here ? " here" : ""}${unread && !here ? " new" : ""}`}
      title={active && renamable && !always ? `${label}: rename` : undefined}
      onClick={onOpen}
      {...(onDrag ? { draggable: true, onDragStart: (e: ReactDragEvent<HTMLElement>) => (clearTimeout(timer.current), setCard(false), onDrag(e)), onDragEnd } : {})}
      {...(onMenu ? { onContextMenu: (e: ReactMouseEvent<HTMLElement>) => (clearTimeout(timer.current), setCard(false), onMenu(e)) } : {})}
      onAuxClick={(e) => e.button === 1 && closable && (e.preventDefault(), onClose())}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") (e.preventDefault(), onOpen());
        // Left and right along the strip, as tabs move.
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          const tabs = [...(ref.current?.parentElement?.querySelectorAll<HTMLElement>(".thr-tab") ?? [])];
          const to = tabs[tabs.indexOf(ref.current!) + (e.key === "ArrowRight" ? 1 : -1)];
          if (to) (e.preventDefault(), to.focus());
        }
      }}
      onPointerEnter={() => hover(true)}
      onPointerLeave={() => hover(false)}
    >
      <Ring d={d} sid={r.sid} active={active} />
      {mark}
      {/* The open one's name renames it, as the title did: a button by that name, for the keyboard and a screen reader. */}
      {active && renamable ? (
        <span className="thr-name" role="button" aria-label={`${label}: rename`}>
          {label}
        </span>
      ) : (
        <span className="thr-name">{label}</span>
      )}
      {closable && (
        <button
          type="button"
          className="thr-x"
          aria-label={`Close the tab ${label} (it keeps going)`}
          title="Close the tab: the thread keeps going, and stays in the sidebar"
          onClick={(e) => (e.stopPropagation(), onClose())}
        >
          <Icon name="x" size={12} />
        </button>
      )}
      {card && <ThreadCard anchor={ref.current} d={d} r={r} label={label} onEnter={() => hover(true)} onLeave={() => hover(false)} />}
    </div>
  );
}

/** Another thread's card, for its chat's tab in a tab group (TabGroups.tsx): the strip's own card, from what the sidebar knows. */
export function ThreadTabCard({ anchor, sid, onEnter, onLeave }: { anchor: HTMLElement | null; sid: string; onEnter: () => void; onLeave: () => void }) {
  const d = useContext(ThreadsCtx);
  const r = d?.recents.find((x) => x.sid === sid);
  return d && r ? <ThreadCard anchor={anchor} d={d} r={r} label={labelOf(r)} onEnter={onEnter} onLeave={onLeave} /> : null;
}

/** A thread's card, from its tab: where it stands, what waits on you, its branch and folder, its agents, the last thing asked. */
function ThreadCard({ anchor, d, r, label, onEnter, onLeave }: { anchor: HTMLElement | null; d: ThreadsData; r: RecentSession; label: string; onEnter: () => void; onLeave: () => void }) {
  const { needs, crew, working } = standing(d, r.sid);
  const since = d.attention.since.get(r.sid);
  // Its time moves while the card is up: counting the seconds while it works, else "4m" on the minute.
  useNow(30_000);
  const step = working && !needs ? workingStep(crew?.agents) : null;
  const preview = d.attention.previews.get(r.sid);
  const pr = d.attention.prs.get(r.sid);
  const repo = r.repos?.[0];
  const agents = crew?.agents ?? [];
  const place = placeCard(anchor?.getBoundingClientRect(), 300, { want: 320, min: 160, prefer: "below" });
  // What was asked, only when it says more than the name: a thread is often named from it word for word.
  const plain = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const asked = preview && !plain(preview.text).startsWith(plain(label)) ? preview.text : "";
  return createPortal(
    <div className="thr-card surface" role="dialog" aria-label={label} style={{ ...place, position: "fixed" }} onPointerEnter={onEnter} onPointerLeave={onLeave} onClick={(e) => e.stopPropagation()}>
      <div className="thr-card-head">
        <Ring d={d} sid={r.sid} active={false} />
        <b>{label}</b>
        {working && !needs ? <LiveClock className="thr-card-when" since={working.startedAt ?? since ?? r.openedAt} title="How long it has been at it" /> : since ? <span className="thr-card-when">{relTime(since)}</span> : null}
      </div>
      {needs && <p className={`thr-card-needs${needs.kind === "stopped" ? " stopped" : ""}`}>{needs.kind === "stopped" ? needs.text : `Needs you: ${needs.text}`}</p>}
      {!needs && working && (
        <p className="thr-card-now">
          <Shine className="thr-card-step">{step ?? (working.lanes > 1 ? `${working.lanes} agents working` : "Working")}</Shine>
        </p>
      )}
      <dl className="thr-kv">
        {repo?.branch && (
          <>
            <dt>Branch</dt>
            <dd>
              <code className="thr-branch" title={repo.branch}>{repo.branch}</code>
            </dd>
          </>
        )}
        <dt>Works in</dt>
        <dd className="thr-in">
          <Icon name={repo?.worktree ? "gitBranch" : "folder"} size={12} />
          {repo?.worktree ? "Its own worktree" : "This folder"}
        </dd>
        {agents.length > 0 && (
          <>
            <dt>{agents.length === 1 ? "Agent" : "Agents"}</dt>
            <dd className="thr-agents">
              {agents.slice(0, 4).map((a) => (
                <span key={a.lane}>
                  {a.tool && <EngineMark tool={a.tool} size={12} />}
                  <span className="thr-agent-name">{a.name.replace(/^[^']+'s /, "")}</span>
                  <span className="thr-word">{a.word}</span>
                </span>
              ))}
            </dd>
          </>
        )}
        {asked && (
          <>
            <dt>Asked</dt>
            <dd className="thr-asked">{asked}</dd>
          </>
        )}
        {pr && (
          <>
            <dt>Pull request</dt>
            <dd>
              #{pr.url.split("/").pop()} <span className="thr-word">{pr.merged ? "merged" : "open"}</span>
            </dd>
          </>
        )}
      </dl>
    </div>,
    document.body,
  );
}


/**
 * A new thread in the project: what to do, where (the folder itself, or a worktree of its own on a new branch, chosen for you when
 * another thread is at work in the folder), which coding tool, Start. The steps are the new-session page's (Code.tsx submit): the
 * session, its tool in the folder, then the task. ⌘Enter starts it and leaves the box open for the next one.
 */
function NewThread({ trigger, d, project, name, identity, tool: first, busy, onClose }: { trigger: HTMLElement | null; d: ThreadsData; project: ThreadProject; name: string; identity: Identity; tool?: EngineTool | undefined; /** The threads at work in the folder itself now. */ busy: string[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose, trigger);
  const { state: machine } = useMachine(identity);
  const tools = ENGINE_TOOLS.filter((t) => machine.tools.some((x) => x.tool === t && x.path));
  const [tool, setTool] = useState<EngineTool | "">(first ?? "");
  useEffect(() => {
    if (!tool || (tools.length && !tools.includes(tool))) setTool(tools.find((t) => machine.tools.some((x) => x.tool === t && x.loggedIn === true)) ?? tools[0] ?? "claude");
  }, [tools.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const [where, setWhere] = useState<"folder" | "worktree">(busy.length ? "worktree" : "folder");
  const [task, setTask] = useState("");
  // What it starts from besides words (Arun, 2026-11-16, Orca's Create worktree): one of the repo's issues, pull requests or branches.
  const [from, setFrom] = useState<From | null>(null);
  const [picking, setPicking] = useState<"issue" | "pr" | "branch" | null>(null);
  const [busyNow, setBusyNow] = useState(false);
  const [err, setErr] = useState("");
  const [said, setSaid] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => box.current?.focus(), []);

  const start = async (again: boolean) => {
    // The task is optional, as a new thread is in other tools: without one it opens empty, to be asked in its own composer.
    let text = task.trim();
    if (busyNow || !tool) return;
    setBusyNow(true);
    setErr("");
    setSaid("");
    try {
      // A ticket alone in the box (a GitHub issue link, or owner/name#12) is Ticket → PR: planned, worked on its own branch, checked,
      // reviewed and opened as a pull request for you to merge (Tickets.tsx). With words of your own, it's a thread on the issue as before.
      if (!from && isBareTicket(text)) {
        const { api } = await import("./api.js");
        const r = await api<{ ticket: { sid?: string; invite?: string; title: string } }>(identity, "/api/tickets", { method: "POST", body: JSON.stringify({ ref: text, folder: project.path, tool, start: true, origin: "box" }) });
        setBusyNow(false);
        if (r.ticket.sid) {
          d.remember({ sid: r.ticket.sid, title: r.ticket.title, invite: r.ticket.invite ?? "", role: "owner", openedAt: Date.now(), repos: [{ name: project.name, path: project.path, live: true, worktree: true }] });
          if (!again) return (onClose(), openSession(r.ticket.sid, r.ticket.invite ?? ""));
        }
        setTask("");
        setSaid(`Ticket “${r.ticket.title}” is in Captains › Tickets`);
        return;
      }
      // An issue or pull request link pasted in the box is that issue or pull request, as on the new-session page.
      const pasted = !from ? (parsePrLink(text) ? { kind: "pr" as const, url: parsePrLink(text)!.url } : parseIssueUrl(text) ? { kind: "issue" as const, url: parseIssueUrl(text)!.url } : null) : null;
      const pick = from ?? pasted;
      let aside: { branch: string; base?: string; fetch?: boolean } | undefined;
      let named: string | undefined;
      let inFolder = where === "folder";
      if (pick?.kind === "issue") {
        const { issue } = await hostApi<{ issue: Issue }>(identity, `/api/runner/github.item?url=${encodeURIComponent(pick.url)}`);
        text = withIssue(pasted ? text.replace(pick.url, "").trim() : text, issue);
        named = `#${issue.number} ${issue.title}`;
        aside = { branch: issueBranch(issue), base: project.branch || "HEAD" };
        inFolder = false;
      } else if (pick?.kind === "pr") {
        const { pr } = await hostApi<{ pr: Pr }>(identity, `/api/runner/github.item?url=${encodeURIComponent(pick.url)}`);
        if (pr.fork) throw new Error(`#${pr.number} is from a fork, so its branch isn't on origin. Open its link on the new-session page instead.`);
        text = withPr(pasted ? text.replace(pick.url, "").trim() : text, pr);
        named = `PR #${pr.number} ${pr.title}`;
        // Its own branch, fetched first; in the folder itself when that is the branch checked out there.
        if (pr.head && pr.head === project.branch) inFolder = true;
        else ((aside = { branch: pr.head, fetch: true }), (inFolder = false));
      } else if (pick?.kind === "branch") {
        if (pick.name === project.branch) inFolder = true;
        else ((aside = { branch: pick.name, fetch: true }), (inFolder = false));
      }
      const { sid, invite, title } = await startSession(identity, { path: project.path, tool, text, worktree: !inFolder, ...(aside ? { aside } : {}), ...(named ? { title: named } : {}) });
      // On the list now, so it is a tab and a sidebar row before it is opened.
      d.remember({ sid, title, invite, role: "owner", openedAt: Date.now(), repos: [{ name: project.name, path: project.path, live: true, ...(!inFolder ? { worktree: true, ...(aside ? { branch: aside.branch } : {}) } : project.branch ? { branch: project.branch } : {}) }] });
      setBusyNow(false);
      if (!again) return (onClose(), openSession(sid, invite));
      // The next one: the box empties, in a worktree now that this one works in the folder.
      setTask("");
      setFrom(null);
      if (box.current) box.current.style.height = "";
      setSaid(`Started “${title}”`);
      if (where === "folder") setWhere("worktree");
      box.current?.focus();
    } catch (e) {
      setErr((e as Error).message || "That didn't start.");
      setBusyNow(false);
    }
  };

  const place = placeCard(trigger?.getBoundingClientRect(), 400, { want: 380, min: 240, prefer: "below" });
  const who = busy.length ? `${busy[0]}${busy.length > 1 ? ` and ${busy.length - 1} more` : ""}` : "";
  const ready = !busyNow && !!tool;
  return createPortal(
    <div ref={ref} className="thr-pop surface" role="dialog" aria-label={`New thread in ${name}`} style={{ ...place, position: "fixed" }}>
      <div className="thr-pop-head">
        <span className="thr-pop-title">New thread</span>
        <span className="thr-pop-in">
          <Icon name="folder" size={12} />
          <span>{name}</span>
        </span>
        <kbd className="thr-kbd">⌘N</kbd>
      </div>
      {/* The task and how it runs in one box, as the composer has them: the coding tool at its foot, Start beside it. */}
      <div className="thr-box">
        {from && (
          <div className="thr-from-chip">
            <Icon name={from.kind === "branch" ? "gitBranch" : from.kind === "pr" ? "gitPullRequest" : "flag"} size={12} />
            <span className="thr-from-text">{from.kind === "branch" ? from.name : `#${from.number} ${from.title}`}</span>
            <button type="button" className="thr-from-x" aria-label="Start from nothing" onClick={() => setFrom(null)}>
              <Icon name="x" size={11} />
            </button>
          </div>
        )}
        <textarea
          ref={box}
          className="thr-task"
          rows={2}
          value={task}
          placeholder={from ? "Anything to add? (optional)" : "What should it work on? Or paste an issue or PR link"}
          aria-label="What the new thread should work on"
          onChange={(e) => {
            setTask(e.target.value);
            // Grows with what is typed, as the composer does, rather than a grip to drag.
            const el = e.target;
            el.style.height = "auto";
            el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void start(e.metaKey || e.ctrlKey);
          }}
        />
        <div className="thr-box-foot">
          <MenuButton
            text={tool ? ENGINE_NAMES[tool] : "Coding tool"}
            mark={tool ? <EngineMark tool={tool} size={13} /> : undefined}
            label="Which coding tool"
            className="thr-tool"
            compact
            items={() => (tools.length ? tools : ENGINE_TOOLS.slice(0, 1)).map((t) => ({ label: ENGINE_NAMES[t], mark: <EngineMark tool={t} size={14} />, checked: t === tool, onSelect: () => setTool(t) }))}
          />
          <span className="thr-grow" />
          <button type="button" className="thr-start" disabled={!ready} onClick={() => void start(false)}>
            {busyNow ? <span className="spinner" /> : null}
            <span>{busyNow ? "Starting" : task.trim() || from ? "Start" : "Open empty"}</span>
            {!busyNow && <kbd aria-hidden="true">↵</kbd>}
          </button>
        </div>
      </div>
      <div className="thr-from-row" role="group" aria-label="Start from">
        <span className="thr-label">From</span>
        {(["issue", "pr", "branch"] as const).map((k) => (
          <button key={k} type="button" className={`thr-from-btn${picking === k ? " on" : ""}${from?.kind === k ? " picked" : ""}`} aria-expanded={picking === k} onClick={() => setPicking(picking === k ? null : k)}>
            <Icon name={k === "branch" ? "gitBranch" : k === "pr" ? "gitPullRequest" : "flag"} size={12} />
            {k === "issue" ? "Issue" : k === "pr" ? "Pull request" : "Branch"}
          </button>
        ))}
      </div>
      {picking && <FromList kind={picking} identity={identity} project={project} onPick={(f) => (setFrom(f), setPicking(null), box.current?.focus())} />}
      {from ? (
        <p className="thr-where-note thr-from-where">
          <Icon name="gitBranch" size={12} />
          {from.kind === "issue" ? (
            <>
              <span>New worktree on</span> <code>{issueBranch({ number: from.number, title: from.title })}</code>
            </>
          ) : (from.kind === "branch" ? from.name : from.head) === project.branch ? (
            <>
              <span>In this folder, on</span> <code>{project.branch}</code>
            </>
          ) : (
            <>
              <span>New worktree on</span> <code>{from.kind === "branch" ? from.name : from.head}</code>
            </>
          )}
        </p>
      ) : picking ? null : (
      <div className="thr-where-block">
        <div className="thr-label" id="thr-where">Where it works</div>
        {/* A track with the choice lifted off it, as Friday's segmented controls are. */}
        <div className="thr-where" role="radiogroup" aria-labelledby="thr-where">
          <button type="button" role="radio" aria-checked={where === "folder"} className="thr-opt" onClick={() => setWhere("folder")}>
            <span className="thr-opt-name">
              <Icon name="folder" size={13} /> This folder
            </span>
            <small>Your checkout, as it is</small>
          </button>
          <button type="button" role="radio" aria-checked={where === "worktree"} className="thr-opt" onClick={() => setWhere("worktree")}>
            <span className="thr-opt-name">
              <Icon name="gitBranch" size={13} /> New worktree
            </span>
            <small>Its own copy and branch</small>
          </button>
        </div>
        <p className="thr-where-note">
          {where === "folder" && who ? (
            <span className="thr-warn">
              <span className="thr-warn-dot" aria-hidden="true" />
              {who} {busy.length > 1 ? "are" : "is"} working in this folder now
            </span>
          ) : (
            <>
              <Icon name="gitBranch" size={12} />
              <span>{where === "folder" ? "On" : "From"}</span>
              <code title={project.branch}>{project.branch ?? "the current branch"}</code>
            </>
          )}
        </p>
      </div>
      )}
      {err ? (
        <p className="thr-note error" role="alert">{err}</p>
      ) : (
        <p className="thr-note" role="status">
          {said ? (
            <span className="thr-said">
              <Icon name="check" size={12} /> {said}
            </span>
          ) : (
            <>
              <kbd className="thr-kbd">↵</kbd> starts and opens it <span className="thr-dot">·</span> <kbd className="thr-kbd">⌘↵</kbd> starts it, then the next
            </>
          )}
        </p>
      )}
    </div>,
    document.body,
  );
}

type From = { kind: "issue"; number: number; title: string; url: string } | { kind: "pr"; number: number; title: string; url: string; head: string } | { kind: "branch"; name: string };
type Item = { number: number; title: string; url: string; head?: string; fork?: boolean; labels?: string[]; author?: string; updatedAt?: string };
const lists = new Map<string, Promise<{ issues: Item[]; prs: Item[] } | { error: string }>>();

/** The repo's open issues, pull requests or branches, with a box to narrow them: one press starts the thread from it. */
function FromList({ kind, identity, project, onPick }: { kind: "issue" | "pr" | "branch"; identity: Identity; project: ThreadProject; onPick: (f: From) => void }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<{ key: string; title: string; sub: string; from: From; dim?: boolean }[] | null>(null);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), [kind]);
  useEffect(() => {
    let gone = false;
    setRows(null);
    setError("");
    if (kind === "branch") {
      void hostApi<{ folder: { branches?: { name: string; remote?: true }[] } }>(identity, `/api/runner/describe?path=${encodeURIComponent(project.path)}&branches=1`).then(
        (r) => {
          if (gone) return;
          const seen = new Set<string>();
          const all = (r.folder.branches ?? []).filter((b) => !seen.has(b.name) && seen.add(b.name));
          setRows(all.map((b) => ({ key: b.name, title: b.name, sub: b.name === project.branch ? "checked out here" : b.remote ? "on origin" : "", from: { kind: "branch", name: b.name } })));
        },
        (e: Error) => !gone && setError(e.message),
      );
    } else {
      const key = project.path;
      if (!lists.has(key)) lists.set(key, hostApi<{ issues: Item[]; prs: Item[] } | { error: string }>(identity, `/api/runner/repo.items?path=${encodeURIComponent(project.path)}`));
      void lists.get(key)!.then(
        (r) => {
          if (gone) return;
          if ("error" in r) return (lists.delete(key), setError(r.error));
          const items = kind === "issue" ? r.issues : r.prs;
          setRows(
            items.map((x) => ({
              key: x.url,
              title: `#${x.number} ${x.title}`,
              sub: [kind === "pr" ? x.head : "", x.author ? `by ${x.author}` : "", x.updatedAt ? relTime(Date.parse(x.updatedAt)) : "", ...(x.labels ?? []).slice(0, 2)].filter(Boolean).join(" · "),
              dim: !!x.fork,
              from: kind === "issue" ? { kind: "issue", number: x.number, title: x.title, url: x.url } : { kind: "pr", number: x.number, title: x.title, url: x.url, head: x.head ?? "" },
            })),
          );
        },
        (e: Error) => (lists.delete(key), !gone && setError(e.message)),
      );
    }
    return () => void (gone = true);
  }, [kind, project.path]); // eslint-disable-line react-hooks/exhaustive-deps
  const words = q.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => !words || `${r.title} ${r.sub}`.toLowerCase().includes(words)).slice(0, 40);
  const noun = kind === "issue" ? "issues" : kind === "pr" ? "pull requests" : "branches";
  return (
    <div className="thr-from-list">
      <input
        ref={input}
        className="thr-from-find"
        value={q}
        placeholder={`Find ${kind === "branch" ? "a branch" : kind === "pr" ? "a pull request" : "an issue"}`}
        aria-label={`Find one of the ${noun}`}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && shown[0]) (e.preventDefault(), onPick(shown[0].from));
        }}
      />
      <ul className="thr-from-rows" role="listbox" aria-label={`Open ${noun}`}>
        {error ? (
          <li className="thr-from-empty">{error}</li>
        ) : rows === null ? (
          <li className="thr-from-empty">
            <span className="spinner" /> Loading {noun}…
          </li>
        ) : !shown.length ? (
          <li className="thr-from-empty">{rows.length ? `No ${noun} match “${q.trim()}”` : `No open ${noun}`}</li>
        ) : (
          shown.map((r) => (
            <li key={r.key}>
              <button type="button" role="option" aria-selected={false} className={`thr-from-item${r.dim ? " dim" : ""}`} onClick={() => onPick(r.from)} title={r.dim ? "From a fork: its branch isn't on origin" : r.title}>
                <span className="thr-from-item-title">{r.title}</span>
                {r.sub && <span className="thr-from-item-sub">{r.sub}</span>}
              </button>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
