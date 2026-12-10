import { HostSwitcher } from "./HostSwitcher.js";
// Park and Resume (park.ts) load when used: the first screen stays inside its budget (test/client-bundle.test.ts).
const parkActions = () => import("./park-actions.js");
import { openSessionWindow } from "./session-window.js";
import { ChevronRightIcon, FolderGit2Icon, ListFilterIcon, PinIcon, PlusIcon, SearchIcon, SettingsIcon, LogOutIcon, MoonIcon, SunIcon, XIcon } from "lucide-react";
import "./working-dot.css";
import "./sidebar-row-width.css";
import "./live-session.css";
import "./sidebar-cards.css";
import "./sidebar-polish.css";
import { openKeepGoing } from "./crew-carry-open.js";
import { plainLine } from "./team-room.js";
import { mateItems, roomItems } from "./mate-menu.js";
import { askNewFolder, DRAG_TYPE as CREW_DRAG, folderItems, moveItems, useCrewFolders, useShutFolders } from "./crew-folders.js";
import { colorOf, TeamMark } from "./crew-teams.js";
import "./crew-teams.css";
import { dragEnds } from "./drag-end.js";
import { leftFor, markDragging, springCancel, springHover } from "./sidebar-drag.js";
import { SessionPrBadge } from "./SessionPrs.js";
import { lazy, memo, Suspense, useEffect, useId, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from "react";
import { Collapsible, CollapsibleTrigger } from "@/components/ui/collapsible";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { SidebarGroup, SidebarGroupAction, SidebarGroupContent, SidebarGroupLabel, SidebarProvider } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { shortPaths } from "./shortPaths.js";
import { UpdateRailButton } from "./AppUpdate.js";
import { forkSession } from "./github-menu.js";
import { CodingToolLimits, RailRing, useRailLimits } from "./gauge.js";
import { AccountGlance } from "./account-glance.js";
import type { McpPublic } from "../mcp-types.js";
import { Avatar, Icon, type IconName } from "./icons.js";
import { isDefaultRail, moveInRail, readRail, saveRail, setShown, shownOf, useRailLayout, type RailPlace } from "./rail-layout.js";
import type { AgentView, PersonListing } from "../agents.js";
import { useNeedsCount, withCode, type AttentionState } from "./Attention.js";
import { CaptainStrip, ManagerPopover, ManagerSetup, managerFor, useManagers, type ManagedProject, type ManagerView } from "./Managers.js";
import { RepoTile, baseWord, capFolder, isCopyFolder, keyName, normFolder, repoKeyer, sameNameWord } from "./project-captain.js";
import type { Attention } from "../attention.js";
import { recordLine, useAgentRecords } from "./useAgentRecords.js";
import type { Crew, CrewState, Preview, RowFacts, SessionPr, Working } from "../attention.js";
import { usePrs } from "./prWatch.js";
import { hostApi } from "./local.js";
import { openOutside } from "./openOutside.js";
import { chooseTheme } from "./prefs.js";
import { applyTheme, readTheme } from "./theme.js";
import { currentLook, loadRecentFolders, loadSectionOrder, saveSectionOrder } from "./storage.js";
import { flipGroup, Fold, useGroupOpen } from "./sidebar-fold.js";
import type { Identity, Project, RecentSession } from "./storage.js";
import { ContextMenu, InlineEdit, MenuButton, relTime, useConfirm, type Confirmation, type MenuItem } from "./ui.js";
import type { WorkspaceUsage } from "./workspace-types.js";
import { isLocal, planLimits, planNow } from "./edition.js";
import { TeamTip } from "./TeamTip.js";
import type { SessionSummary } from "../board.js";
import { EngineMark, FridayMark } from "./BrandMarks.js";
import { backAt, isRawError } from "../activity-line.js";
import { agentLine, lowerWord } from "../agent-line.js";
import { agentWord, CrewMark, CrewTools } from "./crew-marks.js";
import { namedBranch } from "./branch-names.js";
import { ENGINE_NAMES, type EngineTool } from "../types.js";
import { liveWords, QUIET_AFTER_MS, quietFor } from "../step-words.js";
import { useSettledOrder } from "./sidebar-order.js";
import { shortcut } from "./Shortcuts.js";
import { choosePlace, CodeCrewToggle, isWorkSid, useWorkSessions } from "./WorkMode.js";
import { BlobFace } from "./teammate-face.js";
import { ScreenDot } from "./screen-store.js";
import { Face, isTeamSid, MateRing, mateOn, mateStatus, newTeammate, openRoom, openTeammate, ownOf, refreshTeam, RoomDialog, roomNow, roomsOf, RoomFaces, SidebarTeammates, useTeam, useTeamTab, type RoomView } from "./Teammates.js";
import { roleWord, rowState } from "./team-status.js";
import { ALL as ALL_AGENTS, useFocusedAgent } from "./agentFocus.js";
import { byState, DoneRing, LiveClock, reducedMotion, StateRing, useFlip, useNow, type Presence } from "./presence.js";
import { Shine } from "./shine.js";
import { api } from "./api.js";
import { continueOnItems, hasOtherComputers } from "./continue-on.js";
import { markUnread, useUnread } from "./unread.js";
import { noticeDue, UsageNotice, useUsageSharing } from "./UsageSharing.js";
import { folderName } from "./Workspace.js";
import { NEW_THREAD, NEW_THREAD_ON_OPEN } from "./threads-data.js";
import { threadDrag } from "./tab-open.js";
import { askFolderMove, carriedThread, lightTarget, litTarget as lit, movePatch, pinnedAtFor, startThreadDrag } from "./thread-drag.js";
import { isCodeChat } from "./ide/code-chats.js";

/** A count of lines as a row says it: exact under ten thousand, then "16k", "1.2M". */
const lines = (n: number) => (n < 10_000 ? String(n) : n < 1_000_000 ? `${Math.round(n / 1000)}k` : `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`);

/** `fresh`: a project just made, whose name box was never confirmed: Escape takes it away again. */
type Renaming = { kind: "session" | "project"; id: string; fresh?: boolean } | null;
const DRAG_TYPE = "application/x-mpa-session";
/** A title that starts with a web address, as people read one: no scheme or www. ("https://paper.design/x" is "paper.design/x"). */
const linkTitle = (t: string) => t.replace(/^\s*https?:\/\/(www\.)?(?=\S)/i, "");
/** What is carried when a whole section of the list is dragged, as opposed to one chat. */
const SECTION_TYPE = "application/x-mpa-section";

export interface SidebarProps {
  identity: Identity;
  /** Which workspace and plan this is, for the account menu. */
  workspace: WorkspaceUsage | null;
  /** The account's email, shown under the name in the account menu. */
  email?: string;
  recents: RecentSession[];
  projects: Project[];
  connections: McpPublic[];
  /** Everyone who has joined a session on this server, most recently seen first. */
  people: PersonListing[];
  /** Requests in both directions, and who is left to ask. */
  /** Invite links for the session currently open, when this person may see them. */
  sessionInvites: Record<string, string> | null;
  /** Invites addressed to this person, waiting to be accepted or declined. */
  /** Sessions waiting on this person, across all of them. */
  attention: AttentionState;
  identityForApi: Identity;
  reloadPeople: () => Promise<void>;
  reloadInbox: () => Promise<void>;
  activeSid: string | null;
  /** On the new-session page opened from a project's "New session here": the project it will go in, shown in the list. */
  draftProject?: string | undefined;
  view:
    | "home" | "session" | "connections" | "agents" | "automations" | "people" | "library" | "crew" | "board" | "deepdive" | "mcp" | "skills" | "review" | "needs" | "settings" | "usage";
  /** Whether the chat list is showing beside the rail. */
  panelOpen: boolean;
  /** Whether the session list shows beside the rail: false when the sidebar's button folded it and the rail stayed. */
  listOpen?: boolean;
  /** The Chat button: opens Chat, or folds its list away when already there. */
  onChat: () => void;
  /** Whether the Chat button also folds the chat list while you are in chats. Off in the Mac app, where the window's toolbar does that. */
  chatToggles?: boolean;
  agentsCount: number;
  agents: AgentView[];
  agentSel: string | null;
  onSelectAgent: (id: string) => void;
  onNewAgent: () => void;
  /** Bring agents in from the person's own Claude Code, Cursor and Codex. */
  onImportAgents?: () => void;
  agentMenu: (a: AgentView) => MenuItem[];
  onOpenAgents: () => void;
  onOpenAutomations: () => void;
  onOpenPeople: () => void;
  /** The team's library of past sessions (TeamLibrary.tsx). */
  onOpenLibrary: () => void;
  /** The hosted service's Crew (Teammates.tsx): given, the sidebar has its Code and Crew switch. */
  /** Settings is a page: the gear goes there, where it was last left. */
  onOpenSettings: () => void;
  /** Every agent's tokens, and what hand-offs saved (UsagePage). */
  onOpenUsage: () => void;
  /** A rail button the pointer or focus has reached: its page's code can be fetched ahead of the click. */
  onWarm?: (view: SidebarProps["view"]) => void;
  onOpenBoard: () => void;
  /** Deep Dive: the repos explained (DeepDive.tsx). */
  onOpenDeepDive?: () => void;
  /** MCP servers for every coding tool on this computer (McpServers.tsx). */
  onOpenMcp?: () => void;
  onOpenSkills?: () => void;
  /** MCP servers and Skills as one page of two tabs, from the open-source rail (Customize). */
  onOpenCustomize?: () => void;
  onOpenReview: () => void;
  /** The Needs you queue (NeedsYou.tsx). */
  onOpenNeeds?: () => void;
  /** Pull requests waiting on this person's review, for a mark on Code Review's button. */
  reviewsWaiting?: number;
  peopleCount: number;
  /** People asking to connect with you, waiting for your answer: the People row says so, and More does while it is folded. */
  peopleRequests?: number;
  onNew: (projectId?: string) => void;
  onOpen: (r: RecentSession) => void;
  onRename: (name: string) => void;
  updateRecent: (sid: string, patch: Partial<RecentSession>) => void;
  removeRecent: (sid: string) => void;
  /** Delete a session you own, for everyone in it, freeing everything it kept. Resolves to why it couldn't, or nothing. */
  deleteSession: (sid: string) => Promise<string | void>;
  createProject: (name: string) => string;
  updateProject: (id: string, patch: Partial<Project>) => void;
  deleteProject: (id: string) => void;
}

/**
 * The sidebar, in the Dass design language (docs/dass-design-language.md): one column, no rail (Arun, 2026-10-19: "get rid of
 * this"). Where you are at the top, with New session; then the places, the few used most in sight and the rest under More;
 * then what you work in, with what waits on you pulled to the top; and you, the theme and Settings at the foot. Built from
 * shadcn's sidebar pieces, inside the app's own frame (the grid and the Mac window's bar hold it where it was).
 */
/**
 * A row acting as a button opens on Enter and on Space, as a button does (Testing F-21, A11Y-2: Space did nothing). Only
 * for the row itself: a key typed into its rename box or pressed on its actions button is theirs.
 */
/**
 * Whether a session can be forked, as far as the list knows: in the open-source edition a fork carries its coding tools on, so a
 * session with none (Friday's own agent alone) can't be (app.ts forkTools). Unknown sessions keep the item; the server says why.
 */
export function canFork(crew: Crew | null | undefined, local: boolean): boolean {
  return !local || !crew || crew.agents.some((a) => !!a.tool);
}


/** A line said in the app's own notice, not the browser's alert (App.tsx "friday:notice"). */
export const sayNotice = (text: string) => void window.dispatchEvent(new CustomEvent("friday:notice", { detail: text }));

export function activates(e: { key: string; target: unknown; currentTarget: unknown; preventDefault(): void }): boolean {
  if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return false;
  if (e.key === " ") e.preventDefault();
  return true;
}

/**
 * The sidebar's width, the person's own: dragged at its edge, between enough for a session's name and half a laptop's screen,
 * double-clicked back to where it starts (Arun, 2026-10-30: "redesign this so we can have a lot space for the side bar").
 * Everything laid out beside it follows --panel-w (drawPanelWidth).
 */
const PANEL_KEY = "friday.panelWidth";
/** The open-source build's rail (OssRail), part of the sidebar's width: its list keeps the room it had before the rail came. */
const RAIL_W = isLocal() ? 52 : 0;
const PANEL_MIN = 240 + RAIL_W;
const PANEL_MAX = 480 + RAIL_W;
const PANEL_START = 300 + RAIL_W;
const clampPanel = (w: number) => Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, w)));
/**
 * The width is drawn in a rule of its own, on the few elements laid out by it (style.css --panel-w, not inherited), not on the page:
 * set on the page, each frame of a drag restyled every element in the window, a long session's thousands (Arun, 2026-12-06: "the
 * whole app is laggy when i close and open the side bar"). A rule, not each element's own style, so an element drawn again later
 * has it too.
 */
const PANEL_DRAWN = ".shell, .shell::after, #band-left, .sb-panel, .sb-panel-inner";
let panelRule: CSSStyleRule | null = null;
let panelNow = PANEL_START;
function drawPanelWidth(px: number): void {
  panelNow = px;
  if (!panelRule) {
    const el = document.createElement("style");
    el.id = "panel-width";
    document.head.append(el);
    el.sheet!.insertRule(`${PANEL_DRAWN} { --panel-w: ${px}px; }`);
    panelRule = el.sheet!.cssRules[0] as CSSStyleRule;
  } else panelRule.style.setProperty("--panel-w", `${px}px`);
}
function setPanelWidth(w: number, keep = true): void {
  drawPanelWidth(clampPanel(w));
  if (!keep) return;
  try {
    localStorage.setItem(PANEL_KEY, String(clampPanel(w)));
  } catch {
    // Private browsing: this window keeps it.
  }
}
if (typeof document !== "undefined") {
  let kept = PANEL_START;
  try {
    kept = Number(localStorage.getItem(PANEL_KEY)) || PANEL_START;
    // A width kept before the rail came (the list's alone): the rail's is added once, so the list is as wide as it was.
    if (RAIL_W && localStorage.getItem(PANEL_KEY) && localStorage.getItem(`${PANEL_KEY}.rail`) !== "1") {
      kept += RAIL_W;
      localStorage.setItem(PANEL_KEY, String(clampPanel(kept)));
    }
    if (RAIL_W) localStorage.setItem(`${PANEL_KEY}.rail`, "1");
  } catch {
    // As it starts.
  }
  setPanelWidth(kept, false);
}

function PanelResize({ hidden }: { hidden: boolean }) {
  return (
    <div
      className="sb-resize"
      hidden={hidden}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the sidebar"
      aria-valuemin={PANEL_MIN}
      aria-valuemax={PANEL_MAX}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onDoubleClick={() => setPanelWidth(PANEL_START)}
      // A press doesn't focus it (Arun, 2026-11-18): focused by the mouse, the next key pressed anywhere made it focus-visible,
      // and its line stayed lit by the list's edge until something else was clicked. Tab still reaches it for the arrow keys.
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        setPanelWidth(panelNow + (e.key === "ArrowRight" ? 16 : -16));
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        const left = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect().left;
        const from = e.clientX;
        let x = from;
        let frame = 0;
        // A drag once it has moved 3px: a click, or each half of a double-click, leaves the width as it is, so the double-click lands
        // on the handle and resets it (audit REST-4, Arun 2026-11-04: each click took 4px off and the double-click missed).
        let dragging = false;
        // Ends however the pointer goes, released over the preview's page or outside the window too (drag-end.ts).
        const held = dragEnds(e, () => up());
        const move = (ev: PointerEvent) => {
          if (!held.live(ev)) return;
          x = ev.clientX;
          if (!dragging && Math.abs(x - from) < 3) return;
          // Not the seams' "resizing": its messages skipping layout (style.css body.resizing .feed-item) restyled a long session's
          // every message, and all inside them, as the drag began and again as it ended, more than all its frames between.
          if (!dragging) document.body.classList.add("resizing-x", "resizing-panel");
          dragging = true;
          frame ||= requestAnimationFrame(() => {
            frame = 0;
            setPanelWidth(x - left, false);
          });
        };
        const up = () => {
          if (frame) cancelAnimationFrame(frame);
          if (dragging) setPanelWidth(x - left);
          document.body.classList.remove("resizing-x", "resizing-panel");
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


/**
 * How a group stands, said on its own line even folded: how many are working. What waits on you is said once, in Needs you at
 * the top, never again as an amber badge on the group it left (audit CODE-1 B, Arun 2026-11-04).
 */
function GroupState({ working, needs = 0, words }: { working: number; /** On a project's card: "2 working", its chip when folded. */ words?: boolean; /** Its sessions waiting on you (they show under Needs you): said on the folder too, as a project's threads (threads.tsx). */ needs?: number }) {
  const live = working ? <span className="sb-gstate live" title={`${working} working`}><span className="sb-gspin" aria-hidden />{words ? `${working} working` : working > 1 ? working : ""}</span> : null;
  if (!needs) return live;
  return (
    <>
      <span className="sb-gstate needs" title={`${needs} waiting on you, under Needs you`}>{needs} needs you</span>
      {live}
    </>
  );
}


// The same on every draw: a fresh function here made shadcn's sidebar context new each time, and every piece reading it (each row's
// menu button) was drawn again with the sidebar, on each fold and open of the list too.
const heldOpen = () => {};
const noStyle = {};
export function Sidebar(p: SidebarProps) {
  // On a place's own page (Needs you, the Board, Automations, Code review, Usage, Settings) the open-source build shows the rail
  // alone, and the page takes the list's room (Arun, 2026-11-11: "make sure the side bar isnt there when you click on like the
  // other pages"). style.css html.rail-only narrows the panel to the rail.
  // The list folded with the sidebar's button leaves the rail too, the same way (App.tsx keepRail).
  const railOnly = isLocal() && (RAIL_PAGES.includes(p.view ?? "") || p.listOpen === false);
  // The rail is drawn again only when what it shows changes, not on every session opened (it was some 600 components a switch;
  // Arun, 2026-12-06: "Yes make switching sessions faster"): it reads the sidebar's props of now through one object that never
  // changes, so its clicks act on today's session and handlers.
  const liveP = useRef(p);
  liveP.current = p;
  const [railP] = useState(() => {
    const calls = new Map<PropertyKey, (...a: unknown[]) => unknown>();
    return new Proxy({} as SidebarProps, {
      get: (_, k) => {
        const v = liveP.current[k as keyof SidebarProps];
        if (typeof v !== "function") return v;
        // A handler taken while drawing (`go: p.onOpenUsage`) calls the one of the moment it is used.
        let call = calls.get(k);
        if (!call) calls.set(k, (call = (...a: unknown[]) => (liveP.current[k as keyof SidebarProps] as ((...a: unknown[]) => unknown) | undefined)?.(...a)));
        return call;
      },
    });
  });
  useEffect(() => {
    document.documentElement.classList.toggle("rail-only", railOnly);
    return () => document.documentElement.classList.remove("rail-only");
  }, [railOnly]);
  // The new-thread page is a panel under the window's row with the list open too, as it is beside the rail alone (Arun,
  // 2026-11-16: "make the new session page has this same layout thing when the side bar is open too"). style.css html.page-panel.
  // The Crew's Agents page too, as it is with the list folded (Arun, 2026-11-16: "i want this layout when the side bar is also open
  // for this page"); a room or a crew mate is already one, under its header in the window's row.
  const pagePanel = isLocal() && !railOnly && p.view === "home";
  useEffect(() => {
    document.documentElement.classList.toggle("page-panel", pagePanel);
    return () => document.documentElement.classList.remove("page-panel");
  }, [pagePanel]);
  return (
    <aside className={`sb-panel ${p.panelOpen ? "open" : ""}`} aria-label="Sidebar" aria-hidden={!p.panelOpen} inert={!p.panelOpen}>
      {/* Hidden while the list is folded, not taken out: an element leaving the panel restyled all of it (its `* + *` rules). */}
      {p.panelOpen && <PanelResize hidden={railOnly} />}
      {/* shadcn's menu pieces read their sidebar's state; held open here, since the app decides when the column shows. */}
      <SidebarProvider open onOpenChange={heldOpen} className="contents" style={noStyle}>
        {isLocal() ? (
          // The open-source build: the places as a rail down the left, then the list (Arun, 2026-11-11: the production build's
          // sidebar), with your agents above your sessions.
          // The list stays drawn while folded to the rail, only hidden: drawing every row again on each open was the hitch the
          // whole window felt when the sidebar opened (Arun, 2026-12-06: "the whole app is laggyg when i close and open the side bar").
          <div className="sb-panel-inner dass-panel sb-rail-on flex" data-folded={railOnly || undefined}>
            <OssRail
              p={railP}
              view={p.view}
              waits={railWaits(p.attention)}
              identity={p.identityForApi}
              reviewsWaiting={p.reviewsWaiting}
              offers={`${!!p.onOpenDeepDive}${!!p.onOpenCustomize}`}
            />
            <OssList p={p} folded={railOnly} />
          </div>
        ) : (
          <div className="sb-panel-inner dass-panel flex flex-col gap-2">
            <Head p={p} />
            {p.view === "agents" ? <AgentsList p={p} /> : <SessionsList p={p} />}
            <Foot p={p} />
          </div>
        )}
      </SidebarProvider>
    </aside>
  );
}

/**
 * A session's agents in its row, in place of the last thing said (Arun, 2026-10-24: "instead of the secondary text like the most
 * recent message maybe we add the agent status and stuff with their icons"): each agent's mark in a small disc ringed in its
 * state's colour (working blue, waiting amber, done green, stopped red, offline dashed), a little overlapped, then the one that
 * matters most in words. Each mark names its agent and state on hover.
 */
// "stopped" is a turn somebody stopped (it read "done" after Stop: 2026-10-28 QA); "failed" is one that ended on an error.
/** A crew state as the shared presence ring draws it (presence.tsx). */
// Stopped part way through its plan ("stopped at 3 of 5", Carry on waiting on you) reads as needs you, as the Work rail and bar
// say it: the amber ring and "?", and the row rises with Needs you (coordinator, 2026-10-29).
// Waiting on somebody else is the quiet dashed ring, never amber: amber is for the one it waits on (audit B-14).
const CREW_PRESENCE: Record<CrewState, Presence> = { needs: "needs", waiting: "queued", working: "working", failed: "error", limited: "limited", offline: "asleep", done: "idle", short: "needs", stopped: "idle", idle: "idle" };
/** A session whose agent stopped short of its plan, waiting on the person to carry it on, with nothing of it still running. */
const stoppedShort = (crew: Crew | null | undefined, working: unknown): boolean => !working && !!crew?.agents.some((x) => x.state === "short");


/** Every agent that stopped did so on its usage limit: waiting on the clock, never the red of an error. */
const onlyLimited = (a: Crew["agents"]) => a.some((x) => x.state === "limited") && !a.some((x) => x.state === "failed");

/**
 * A session's state as a small ring just after its name (Arun, 2026-11-03: "get rid of the agent icon to the left … add the
 * spinning circle ring thing to the right of the tab session title name"): the turning ring while its agents work, amber while
 * it waits on you, red when a run failed. A quiet session has none, so the ones at work stand out.
 */
function SessionRing({ state, crew, working, title, unread = false, stopped = false, quiet, idleRing = false }: { state: "needs" | "working" | "idle"; crew: Crew | null; working: Working | null; title?: string | undefined; /** A sidebar row: an idle thread shows a grey ring in the ring's place rather than nothing. */ idleRing?: boolean; /** Its agents finished while you were elsewhere (unread.ts). */ unread?: boolean; /** What waits on you is a run that stopped on an error: the red ring, as everywhere a stop shows. */ stopped?: boolean; /** Its agents are working but haven't been heard from in a while: how long, for the dashed ring's tip. */ quiet?: string | undefined }) {
  const a = crew?.agents ?? [];
  // Working, but nothing heard for a while: a still, dashed ring in place of the turning one, so it doesn't pass for busy (Orca's
  // "unconfirmed", Arun 2026-11-03). Never a check: silence isn't done.
  if (state === "working" && quiet)
    return (
      <span className="state-ring sb-quiet" role="img" aria-label={`No update in ${quiet}`} title={`Working, but no update in ${quiet}`}>
        <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <circle cx="6" cy="6" r="4.6" strokeDasharray="2.2 1.9" />
        </svg>
      </span>
    );
  const pr: Presence | null = state === "needs" ? (stopped && !working ? "error" : "needs") : state === "working" ? "working" : a.some((x) => x.state === "failed") ? "error" : onlyLimited(a) ? "limited" : a.some((x) => x.state === "waiting") ? "queued" : null;
  // Finished: a green ring where the ring turned (Arun, 2026-11-03: "add something to show that it was finished"; 2026-11-04:
  // "also can they make this just a green ring instead"), the size and place of the other rings, lit while you haven't opened it
  // since, quieter once you have.
  if (!pr && (unread || a.some((x) => x.state === "done")))
    return (
      <DoneRing fresh={unread} />
    );
  // Idle, in the sidebar: a quiet grey ring, the finished ring's size and place, so every thread hangs off the tree by a ring (Arun,
  // 2026-11-24: "also add a grey circle or something for the idle chats too").
  if (!pr && idleRing)
    return (
      <span className="state-ring sb-idle" role="img" aria-label="Idle" title={title ?? "Idle"}>
        <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <circle cx="6" cy="6" r="4.375" />
        </svg>
      </span>
    );
  return <StateRing state={pr} title={title} />;
}

/** A thread tab's ring (threads.tsx), worked out as its sidebar row's is (ChatRow), so a tab and its row never disagree. */
export function ThreadRing({ attention: a, sid, active }: { attention: AttentionState; sid: string; active: boolean }) {
  const now = useNow(30_000);
  const unread = useUnread().has(sid);
  const needs = a.items.find((i) => i.sid === sid) ?? null;
  const working = a.working.get(sid) ?? null;
  const crew = a.crews.get(sid) ?? null;
  const state = needs || (a.needSids.has(sid) && !working) ? "needs" : working ? "working" : "idle";
  const quiet = working && !needs && crewQuiet(crew, now) && working.heardAt ? quietFor(working.heardAt, now) : undefined;
  return <SessionRing state={state} crew={crew} working={working} unread={unread && !active && state === "idle"} stopped={needs?.kind === "stopped"} quiet={quiet} title={needs ? `${needs.kind === "stopped" ? "" : "Needs you: "}${shortPaths(needs.detail ?? needs.text)}` : working ? `Working now: ${working.what}` : undefined} />;
}

/** A working agent unheard for QUIET_AFTER_MS: said as quiet, never as working or done (step-words.ts). */
const isQuiet = (x: { state: CrewState; heardAt?: number }, now: number) => x.state === "working" && !!x.heardAt && now - x.heardAt > QUIET_AFTER_MS;
/** A session whose every working agent has gone quiet: its ring is the dashed one, and it sorts after those at work. */
export const crewQuiet = (crew: Crew | null | undefined, now: number): boolean => {
  const w = crew?.agents.filter((x) => x.state === "working") ?? [];
  return w.length > 0 && w.every((x) => isQuiet(x, now));
};

/**
 * The line under a session's name, the most telling thing first (Arun, 2026-11-03, after Orca's row line): who stopped and why,
 * who has gone quiet and for how long, what the one at work is doing this minute ("Codex · Editing Sidebar.tsx"), then how the
 * agents stand. Said agent first, so a line cut short keeps who and loses the detail. What needs you is the row's own line (ChatRow).
 */
export function CrewLine({ crew, now, lead }: { crew: Crew; now: number; /** What fills the line's left when the agents are all done or ready and their marks alone are on the right: what was last asked. */ lead?: ReactNode }) {
  const a = crew.agents;
  const short = (n: string, tool?: EngineTool) => agentWord(n.replace(/^[^']+'s /, ""), tool);
  const of = (st: CrewState) => a.filter((x) => x.state === st);
  const working = of("working").filter((x) => !isQuiet(x, now));
  const quiet = of("working").filter((x) => isQuiet(x, now));
  const failed = of("failed");
  // Stopped short of its plan, among several agents too: the row sits under Needs you, so its line says why, never "ready"
  // (Arun, 2026-10-29: "Yes, fix them"; "2 agents · ready" under Needs you).
  const early = of("short");
  const held = a.filter((x) => x.state === "needs" || x.state === "waiting");
  // Each agent's words are the one selector's (agent-state.ts), the same its tab, the feed and the status bar say: "Rio hit an
  // error · too many requests", "Rio · waiting on Ada" (audit B-19, B-35).
  const line = (x: Crew["agents"][number]) => agentLine(short(x.name, x.tool), { phase: x.state === "failed" ? "failed" : "ready", word: x.until ? `${x.word} until ${backAt(x.until)}` : x.word, needsYou: false, held: null, ...(x.plain ? { error: { plain: x.plain, raw: x.why ?? "" } } : {}) });
  const about = failed[0] ?? held[0] ?? working[0] ?? quiet[0] ?? (a.length === 1 ? a[0] : (early[0] ?? of("limited")[0])) ?? null;
  const words =
    failed.length ? line(failed[0]!)
    : held.length ? line(held[0]!)
    // Handed on to a crew mate: said in the row's own line while it works (Code and Crew, connected, 2026-11-13).
    : crew.handed && working.every((x) => crew.handedLanes?.includes(x.lane)) ? crew.handed
    : working.length > 1 ? "working"
    // Its step under way, else where it is between steps, in the words the reply and the side panel say (step-words.ts liveWords).
    : working.length ? `${short(working[0]!.name, working[0]!.tool)} · ${liveWords(working[0]!)}`
    : quiet.length ? `${short(quiet[0]!.name, quiet[0]!.tool)} · no update in ${quietFor(quiet[0]!.heardAt!, now)}`
    : a.every((x) => x.state === "offline") ? "Offline"
    : a.length === 1 || early.length || of("limited").length ? line(early[0] ?? of("limited")[0] ?? a[0]!)
    : null;
  // Several finished or ready, nothing more telling to say: no words, each one's coding tool at the line's right, under the time
  // (Arun, 2026-11-10: "instead of 3 agents done text can we have the coding tool icons on the right side and get rid of the
  // text"). What the words said is the marks' label.
  if (words === null) {
    const said = `${a.length} agents, ${a.some((x) => x.state === "done") ? "done" : "ready"}`;
    return (
      <span className="sb-crew sb-crew-end">
        {/* Not an empty left half (Arun, 2026-11-16: "need more details and info here there is empty space on the left"): what was
            last asked, else how they stand in words. */}
        <span className="sb-crew-lead truncate">{lead ?? `${a.length} agents · ${a.some((x) => x.state === "done") ? "done" : "ready"}`}</span>
        <CrewTools agents={a.map((x) => ({ key: x.lane, tool: x.tool, face: x.face }))} names={a.map((x) => short(x.name, x.tool))} label={`${said}: ${a.map((x) => short(x.name, x.tool)).join(", ")}`} />
      </span>
    );
  }
  // Several at work and nothing more telling than that: the word on the left and their marks at the line's right, under the time,
  // where the same row's marks sit once they finish and a teammate's row has them (TeamSessions.tsx), not at its left.
  const split = working.length > 1 && words === "working";
  return (
    <span className={`sb-crew${split ? " sb-crew-split" : ""}`}>
      {/* Several at work: each one's coding tool, small, in place of a count (Arun, 2026-11-03: "add the icons off the agents
          working instead of 3 working, make the icons small but visible"). */}
      {working.length > 1 && <CrewTools agents={working.map((x) => ({ key: x.lane, tool: x.tool, face: x.face }))} names={working.map((x) => short(x.name, x.tool))} label={`${working.length} working: ${working.map((x) => short(x.name, x.tool)).join(", ")}`} />}
      {/* The agent the line is about, in the face it wears everywhere (agent-face.ts): two of Friday's agents are told apart here too. */}
      {about && working.length <= 1 && <span className="sb-crew-mark" aria-hidden="true"><CrewMark x={about} /></span>}
      {/* The step under way shines as a reply's live line does (shine.tsx): working, said as working (spec 13). */}
      <Shine on={!failed.length && !held.length && working.length > 0} className={`truncate sb-crew-words${failed.length ? " failed" : held.some((x) => x.you) ? " needs" : held.length ? "" : working.length ? " working" : quiet.length ? " quiet" : early.some((x) => x.you) ? " needs" : ""}`}>{words}</Shine>
    </span>
  );
}

// ── head: where you are, search, and the one thing to start ─────────────────────────────────

function Head({ p }: { p: SidebarProps }) {
  const agents = p.view === "agents";
  let onNew: () => void = agents ? p.onNewAgent : () => p.onNew();
  let label = agents ? "New agent" : isLocal() ? "New thread" : "New session";
  let kbd = !agents;
  // On the Team tab (Teammates.tsx) the button adds a teammate.
  // With the rail (the open-source build), New session stays itself in the Crew too: New agent is the Agents section's +.
  const crewTab = useTeamTab()[0] && !isLocal();
  if (crewTab) [onNew, label, kbd] = [newTeammate, "New teammate", false];
  return (
    <div className="flex shrink-0 flex-col gap-2 px-1">
      {/* In the local edition this row is only the search button, which the desktop app moves into its header: there it goes. */}
      <div className={`flex items-center gap-1${isLocal() ? " sb-head-local" : ""}`}>
        {/* The workspace's name where the logo was (Arun, 2026-10-24: "get rid of logo and make the workspace/team name replace
            its place"): which team you're in is what this corner should say. */}
        <div className="panel-title brand flex min-w-0 flex-1 items-center gap-2">
        </div>
        {/* No Search button (Arun, 2026-10-30: "get rid of the search icon in the side bar too"): ⌘⇧F and ⌘K find everything. */}
        {/* In a browser there is no window bar with the sidebar's button: one here folds it, as ⌘B does (2026-10-27 audit: the
            keyboard was the only way). The desktop app's window bar has its own. */}
        {!window.fridayDesktop && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="dass-rail-btn sidebar-fold size-8" aria-label="Hide the sidebar" onClick={() => window.dispatchEvent(new Event("friday:fold-sidebar"))}>
                <Icon name="sidebar" size={16} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              Hide the sidebar <span className="dass-kbd ml-2">{shortcut("⌘B")}</span>
            </TooltipContent>
          </Tooltip>
        )}
      </div>
      {/* Code or Crew, in both editions the same switch (Arun, 2026-11-04: "add this for production btw"): in the desktop app it
          is in the window's bar (WindowNav), in a browser here. */}
      {!agents && !window.fridayDesktop && !isLocal() && <CodeCrewToggle className="in-sidebar" working={p.attention.working.keys()} needs={p.attention.needSids} />}
      {/* Which Friday this window is, this computer's or a host's, and a press to another (HostSwitcher.tsx, spec 15). */}
      {isLocal() && <HostSwitcher />}
      {/* Not in the Crew: its faces end with their own Add (Teammates.tsx, Sidebar B). */}
      {!crewTab && (
        <div className="sb-new-row">
          <button
            type="button"
            onClick={onNew}
            className="sb-new group flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-sidebar-border bg-[var(--card)] px-3 text-[13px] font-medium text-sidebar-accent-foreground shadow-xs outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <PlusIcon className="size-4 text-[var(--text-muted)] group-hover:text-sidebar-accent-foreground" />
            {label}
            {kbd && <span className="dass-kbd">{shortcut("⌘K")}</span>}
          </button>
          {/* What the list shows, beside it (Arun, 2026-11-19: "make the new thread button above it more cleaner and simpler with a
              filter button and have these as the dropdown choices"): All, Needs you, Working, Unread, each with how many. */}
          {!agents && <ListFilter p={p} />}
        </div>
      )}
    </div>
  );
}


/** The Code list's filter button (Head): its menu the four choices with their counts; lit, with the choice's count, while it narrows. */
function ListFilter({ p }: { p: SidebarProps }) {
  const filter = useSbFilter();
  const unread = useUnread();
  const sids = p.recents.filter((r) => !isTeamSid(r.sid)).map((r) => r.sid);
  const n = { all: sids.length, needs: sids.filter((x) => p.attention.needSids.has(x)).length, working: sids.filter((x) => p.attention.working.has(x)).length, unread: sids.filter((x) => unread.has(x)).length };
  const word: Record<SbFilter, string> = { all: "All", needs: "Needs you", working: "Working", unread: "Unread" };
  const on = filter !== "all";
  return (
    <MenuButton
      label={on ? `Showing ${word[filter]}. Change what the list shows` : "Filter the list"}
      className={`sb-filter-btn${on ? " on" : ""}`}
      width={200}
      end
      items={() => [
        { heading: "Show" },
        ...(["all", "needs", "working", "unread"] as const).map((k): MenuItem => ({ label: word[k], icon: ({ all: "list", needs: "hand", working: "zap", unread: "mail" } as const)[k], checked: filter === k, hint: String(n[k]), onSelect: () => setSbFilter(k) })),
      ]}
    >
      <ListFilterIcon aria-hidden="true" />
      {/* Its count while it narrows, never a 0: the button lit already says a filter is on (Arun, 2026-11-19). */}
      {on && n[filter] > 0 && <span className="sb-filter-n" data-kind={filter}>{n[filter]}</span>}
    </MenuButton>
  );
}

const NEEDS_CLOSED_KEY = "friday.sidebar.needsClosed";

// ── the foot: you, the theme, Settings ──────────────────────────────────────────────────────

/**
 * The places as a row of icons at the sidebar's foot, in place of their list under New session (Arun, 2026-10-24: "remove these
 * tab buttons and just a group of SVG icon buttons ... placed at the bottom of the side bar"): the sessions get the room. Each
 * says its name as a tip, the one you are on is raised, and what waits on you stays on it as a count.
 */
function PlaceIcons({ p }: { p: SidebarProps }) {
  const team = !!p.workspace && planLimits(planNow(p.workspace)).team;
  const requests = team ? (p.peopleRequests ?? 0) : 0;
  const [usageCard, setUsageCard] = useState(false);
  // What the Needs you page lists, put off ones left out, as it counts them (Attention.tsx useNeedsCount).
  const waiting = useNeedsCount(p.attention);
  const places: { icon: IconName; label: string; on: boolean; go: () => void; warm?: SidebarProps["view"]; count?: number; needs?: boolean }[] = [
    ...(p.onOpenNeeds ? [{ icon: "hand" as const, label: "Needs you", on: p.view === "needs", go: p.onOpenNeeds, warm: "needs" as const, count: waiting || undefined, needs: true }] : []),
    { icon: "board", label: "Agent Board", on: p.view === "board", go: p.onOpenBoard, warm: "board" },
    { icon: "gitPullRequest", label: "Code Review", on: p.view === "review", go: p.onOpenReview, warm: "review", count: p.reviewsWaiting, needs: true },
    ...(team ? [{ icon: "book" as const, label: "Team library", on: p.view === "library", go: p.onOpenLibrary, warm: "library" as const }] : []),
    { icon: "zap", label: "Automations", on: p.view === "automations" || p.view === "agents", go: p.onOpenAutomations, warm: "automations" },
    { icon: "usage", label: "Usage", on: p.view === "usage", go: p.onOpenUsage, warm: "usage" },
    ...(team ? [{ icon: "users" as const, label: "People", on: p.view === "people", go: p.onOpenPeople, warm: "people" as const, count: requests || undefined, needs: requests > 0 }] : []),
  ];
  return (
    <nav className="sb-places" aria-label="Places">
      {places.map((x) => {
        const button = (
          <button type="button" className="sb-place" data-active={x.on || undefined} aria-current={x.on ? "page" : undefined} aria-label={x.count ? `${x.label}, ${x.count} waiting` : x.label} data-tour={x.label} onClick={x.go} onPointerEnter={() => x.warm && p.onWarm?.(x.warm)} onFocus={() => x.warm && p.onWarm?.(x.warm)}>
            <Icon name={x.icon} size={20} />
            {!!x.count && <span className={`sb-place-n${x.needs ? " needs" : ""}`}>{x.count > 99 ? "99+" : x.count}</span>}
          </button>
        );
        // Usage, with your coding tools' limits a short rest away: "how much have I got left?" needs no page. Not over the Usage page
        // itself, which says it all, and gone when the pointer leaves or the button is pressed (audit REST-10, Arun 2026-11-04).
        if (x.icon === "usage" && !x.on)
          return (
            <HoverCard key={x.label} openDelay={500} closeDelay={150} open={usageCard} onOpenChange={setUsageCard}>
              <HoverCardTrigger asChild onClick={() => setUsageCard(false)}>
                {button}
              </HoverCardTrigger>
              {/* Five tools of two bars each ran past the top of the window: the card stays short and scrolls (Arun, 2026-10-25). */}
              <HoverCardContent side="top" align="center" className="usage-card w-80 p-3">
                <div className="mb-2 text-xs font-medium text-[var(--text-muted)]">Usage · your coding tools' limits</div>
                <CodingToolLimits identity={p.identityForApi} />
              </HoverCardContent>
            </HoverCard>
          );
        return (
          <Tooltip key={x.label}>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent side="top">{x.label}</TooltipContent>
          </Tooltip>
        );
      })}
    </nav>
  );
}

/**
 * The open-source build's places as a rail down the sidebar's left edge, as the production build has them (Arun, 2026-11-11: "use
 * the side bar design i have in the production build for the open source build"): Sessions and Agents, the two lists you work in,
 * then Needs you, the Board, Automations and Code review, with Usage and Settings at its foot. One icon each, named on its tip
 * and to a screen reader, what waits on you as a count, the place you're on lit. It takes the Code and Crew switch's place and
 * the dock's at the foot.
 */
const sessionsWaiting = (a: SidebarProps["attention"]) => [...a.needSids].filter((sid) => !isTeamSid(sid) && !isCodeChat(sid)).length;
const boardWaitsOf = (a: SidebarProps["attention"]) => a.needs.filter((n) => !n.sid || isTeamSid(n.sid) || isCodeChat(n.sid)).length;
/** The counts the rail shows of what waits on you: a new `attention` with the same counts doesn't draw it again. */
const railWaits = (a: SidebarProps["attention"]) => `${sessionsWaiting(a)}/${boardWaitsOf(a)}`;
/** What the rail shows, besides `p` (which reads the sidebar's props of now): it is drawn again when one of these changes. */
type RailShows = { view: SidebarProps["view"]; waits: string; identity: SidebarProps["identityForApi"]; reviewsWaiting: SidebarProps["reviewsWaiting"]; offers: string };
const OssRail = memo(OssRailView);
function OssRailView({ p }: { p: SidebarProps } & RailShows) {
  const [crew] = useTeamTab();
  const [usageCard, setUsageCard] = useState(false);
  const t = useTeam(p.identityForApi);
  const mates = t ? ownOf(t) : [];
  const mateNeeds = mates.filter((m) => m.status === "waiting").length;
  const agentsDot = useAgentsDot(mates, crew);
  const onPage = RAIL_PAGES.includes(p.view ?? "");
  // A place's page is lit; else the list you are in, Sessions or Agents.
  // Agents always opens the Agents page; Sessions leaves a page, or a crew chat, for a new session.
  const go = (place: "code" | "team") => {
    if (place === "team" || onPage || crew || (p.activeSid && isTeamSid(p.activeSid))) p.onNew();
    choosePlace(place);
  };
  const item = (o: { id: string; icon: IconName; label: string; on: boolean; go: () => void; n?: number | undefined; needs?: boolean; warm?: SidebarProps["view"]; tour?: string; /** A quiet dot where there is no count: something new since you looked. */ dot?: boolean }) => {
    const button = (
      <button
        type="button"
        className="oss-rail-btn"
        data-active={o.on || undefined}
        aria-current={o.on ? "page" : undefined}
        aria-label={o.n ? `${o.label}, ${o.n} ${o.needs ? "waiting on you" : "new"}` : o.dot ? `${o.label}, new` : o.label}
        data-tour={o.tour ?? o.label}
        onClick={o.go}
        onPointerEnter={() => o.warm && p.onWarm?.(o.warm)}
        onFocus={() => o.warm && p.onWarm?.(o.warm)}
      >
        {o.id === "agents" ? <CrewIcon seeds={mates.map((m) => m.look ?? m.name)} /> : <Icon name={o.icon} size={20} />}
        {!!o.n && <span className={`oss-rail-n${o.needs ? " needs" : ""}`} aria-hidden="true">{o.n > 9 ? "9+" : o.n}</span>}
        {/* Someone at work: a small dot that breathes in its corner (Arun, 2026-11-17: "add a little dot on the top right corner when
            an agent or room or whatever is working"; only here since "get rid of the working dot for the mascots", the list's faces
            showing it already); what waits on you, or just finished, comes first. */}
        {!o.n && (o.id === "agents" && mates.some((m) => m.status === "working") ? <span className="oss-rail-dot wk" aria-hidden="true" /> : o.dot && <span className="oss-rail-dot" aria-hidden="true" />)}
      </button>
    );
    // Usage, with your coding tools' limits a short rest away (audit REST-10): not over the Usage page itself.
    if (o.id === "usage" && !o.on)
      return (
        <HoverCard key={o.id} openDelay={500} closeDelay={150} open={usageCard} onOpenChange={setUsageCard}>
          <HoverCardTrigger asChild onClick={() => setUsageCard(false)}>
            {button}
          </HoverCardTrigger>
          <HoverCardContent side="right" align="end" className="usage-card w-80 p-3">
            <div className="mb-2 text-xs font-medium text-[var(--text-muted)]">Usage · your coding tools' limits</div>
            <CodingToolLimits identity={p.identityForApi} />
          </HoverCardContent>
        </HoverCard>
      );
    return (
      <Tooltip key={o.id}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="right">
          {o.label}
          {o.n ? <span className="ml-1 opacity-70">· {o.n}</span> : null}
        </TooltipContent>
      </Tooltip>
    );
  };
  // Your coding tools' limits, a twin ring each, in the Usage icon's place once any has a reading (gauge.tsx RailRing); pressed, the
  // Usage page, and the same card over them as over the Usage icon.
  const rings = useRailLimits(p.identityForApi);
  const onUsage = p.view === "usage";
  // Each ring hovered shows that tool's own limits; pressed, the Usage page. Not over the Usage page itself.
  const [ringCard, setRingCard] = useState<string | null>(null);
  // Many tools, three rings at most (Arun, 2026-11-18: "add a design or something to handle alot of coding tool usage limits",
  // picking "Top 3 + more"): the ones nearest their limit first, red then yellow, the rest in the order they always come; the others
  // fold into one "+N" whose card lists every tool's limits. Four or more read as a column taller than the rail's own places.
  const top = (r: (typeof rings)[number]) => Math.max(r.outer, r.inner ?? 0);
  const ordered = rings
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (top(a.r) >= 90 ? 0 : top(a.r) >= 70 ? 1 : 2) - (top(b.r) >= 90 ? 0 : top(b.r) >= 70 ? 1 : 2) || Math.round(top(b.r) / 10) - Math.round(top(a.r) / 10) || a.i - b.i)
    .map((x) => x.r);
  const RAIL_RINGS = 3;
  const shownRings = ordered.length > RAIL_RINGS ? ordered.slice(0, RAIL_RINGS) : ordered;
  const foldedRings = ordered.slice(shownRings.length);
  const foldedHot = foldedRings.some((r) => top(r) >= 90) ? "hot" : foldedRings.some((r) => top(r) >= 70) ? "warm" : "";
  const moreRings =
    foldedRings.length > 0
      ? (() => {
          const label = `${foldedRings.length} more coding tool${foldedRings.length === 1 ? "" : "s"}: ${foldedRings.map((r) => r.label).join("; ")}`;
          const button = (
            <button type="button" className="oss-rail-btn oss-rail-more" data-active={onUsage || undefined} aria-label={label} onClick={() => (setRingCard(null), p.onOpenUsage())} onPointerEnter={() => p.onWarm?.("usage")} onFocus={() => p.onWarm?.("usage")}>
              <span className="oss-rail-more-n">+{foldedRings.length}</span>
              {foldedHot && <i className={`oss-rail-more-dot ${foldedHot}`} aria-hidden="true" />}
            </button>
          );
          return onUsage ? (
            <span key="more">{button}</span>
          ) : (
            <HoverCard key="more" openDelay={300} closeDelay={120} open={ringCard === "*more"} onOpenChange={(o) => setRingCard(o ? "*more" : (c) => (c === "*more" ? null : c))}>
              <HoverCardTrigger asChild>{button}</HoverCardTrigger>
              <HoverCardContent side="right" align="end" className="usage-card rlc-card w-72 p-0">
                {/* The tools not on the rail, a row each (Arun, 2026-11-18: "this should just show the other tools not on the rails"):
                    its mark, the bar of its fullest limit, how much and which. */}
                <div className="rlc-head">
                  <b>More limits</b>
                  <span>
                    {foldedRings.length} tool{foldedRings.length === 1 ? "" : "s"}
                  </span>
                </div>
                <ul className="rlc-list">
                  {foldedRings.map((r) => {
                    // Its 5 hours and its week, each a bar of its own (Arun, 2026-11-18: "make sure it shws like the hourly and wkeely").
                    const wins = r.windows.length ? r.windows : [{ short: r.outerShort, used: top(r), resets: "" }];
                    return (
                      <li key={r.tool}>
                        <button type="button" className="rlc-row" onClick={() => (setRingCard(null), p.onOpenUsage())} title={r.label}>
                          <span className="rlc-tool">
                            <EngineMark tool={r.tool} size={14} />
                            <span className="rlc-name">{ENGINE_NAMES[r.tool]}</span>
                          </span>
                          {/* Stacked, one under the other (Arun, 2026-11-18: "stack it vertically not horinxtonally"). */}
                          {wins.map((w) => {
                            const tone = w.used >= 90 ? "hot" : w.used >= 70 ? "warm" : "";
                            return (
                              <span key={w.short} className="rlc-win" title={w.resets ? `${w.short === "5h" ? "5-hour" : w.short === "wk" ? "Weekly" : w.short}: ${Math.round(w.used)}% used · ${w.resets}` : undefined}>
                                <span className="rlc-win-name">{w.short}</span>
                                <span className="rlc-bar" aria-hidden="true">
                                  <i className={tone} style={{ width: `${Math.max(2, Math.min(100, w.used))}%` }} />
                                </span>
                                <span className={`rlc-n${tone ? ` ${tone}` : ""}`}>{Math.round(w.used)}%</span>
                              </span>
                            );
                          })}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <button type="button" className="rlc-foot" onClick={() => (setRingCard(null), p.onOpenUsage())}>
                  Open Usage
                </button>
              </HoverCardContent>
            </HoverCard>
          );
        })()
      : null;
  const railRings = (
    <div className="oss-rail-rings">
      {shownRings.map((r) => {
        const button = (
          <button type="button" className="oss-rail-btn oss-rail-ring" data-active={onUsage || undefined} aria-current={onUsage ? "page" : undefined} aria-label={r.label} data-tour={r.tool === shownRings[0]!.tool ? "Usage" : undefined} onClick={() => (setRingCard(null), p.onOpenUsage())} onPointerEnter={() => p.onWarm?.("usage")} onFocus={() => p.onWarm?.("usage")}>
            <RailRing tool={r.tool} outer={r.outer} inner={r.inner} />
            {/* More than one account: how many, small at the ring's foot; the ring is the one new sessions use. */}
            {r.accounts > 1 && <span className="oss-rail-accts" aria-hidden="true">{r.accounts}</span>}
          </button>
        );
        return onUsage ? (
          <span key={r.tool}>{button}</span>
        ) : (
          <HoverCard key={r.tool} openDelay={300} closeDelay={120} open={ringCard === r.tool} onOpenChange={(o) => setRingCard(o ? r.tool : (c) => (c === r.tool ? null : c))}>
            <HoverCardTrigger asChild>{button}</HoverCardTrigger>
            <HoverCardContent side="right" align="end" className="usage-card w-72 p-3">
              {r.accounts > 1 ? <AccountGlance tool={r.tool} identity={p.identityForApi} /> : <CodingToolLimits identity={p.identityForApi} only={r.tool} />}
            </HoverCardContent>
          </HoverCard>
        );
      })}
      {moreRings}
    </div>
  );
  // Up and down move along the rail, as along any toolbar.
  const onKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
    all[to]?.focus();
  };
  // Each place the rail can hold: what it shows, and whether this window offers it (Deep Dive, MCP servers and Skills are the
  // open-source edition's).
  type Place = { id: RailPlace; icon: IconName; label: string; go: () => void; on: boolean; render: () => React.ReactNode };
  const all: Place[] = [];
  const add = (o: Omit<Place, "render" | "on"> & { on?: boolean; render?: () => React.ReactNode }) => all.push({ on: p.view === o.id, render: () => item({ id: o.id, icon: o.icon, label: o.label, on: p.view === o.id, go: o.go, warm: o.id as SidebarProps["view"] }), ...o } as Place);
  add({ id: "sessions", icon: "chat", label: "Sessions", go: () => go("code"), on: !crew && !onPage, render: () => item({ id: "sessions", icon: "chat", label: "Sessions", on: !crew && !onPage, go: () => go("code"), n: sessionsWaiting(p.attention) || undefined, needs: true }) });
  add({ id: "agents", icon: "agent", label: "Agents", go: () => go("team"), on: crew && !onPage, render: () => item({ id: "agents", icon: "agent", label: "Agents", tour: "Crew", on: crew && !onPage, go: () => go("team"), n: mateNeeds || undefined, needs: true, dot: agentsDot }) });
  add({ id: "automations", icon: "zap", label: "Automations", go: p.onOpenAutomations, on: p.view === "automations" || p.view === "agents", render: () => item({ id: "automations", icon: "zap", label: "Automations", on: p.view === "automations" || p.view === "agents", go: p.onOpenAutomations, warm: "automations" }) });
  add({ id: "review", icon: "gitPullRequest", label: "Code Review", go: p.onOpenReview, render: () => item({ id: "review", icon: "gitPullRequest", label: "Code Review", on: p.view === "review", go: p.onOpenReview, warm: "review", n: p.reviewsWaiting || undefined, needs: true }) });
  // What waits on you that no session row counts (a workflow at its Your OK, a crew mate's ask): on the Agent Board, where it is
  // answered, now there is no Needs you button to count it (Arun, 2026-11-20). Not a coding session's ask: Sessions counts those.
  const boardWaits = boardWaitsOf(p.attention);
  // Captains: goals, Captains and the board in one page (Arun, 2026-12-04; CaptainsPage.tsx), in the board's slot on the rail.
  add({ id: "board", icon: "rocket", label: "Captains", go: p.onOpenBoard, render: () => item({ id: "board", icon: "rocket", label: "Captains", on: p.view === "board", go: p.onOpenBoard, warm: "board", n: boardWaits || undefined, needs: true }) });
  if (p.onOpenDeepDive) add({ id: "deepdive", icon: "puzzle", label: "Deep Dive", go: p.onOpenDeepDive });
  // MCP servers and Skills, one place with a tab each (Arun, 2026-11-20): lit on either.
  if (p.onOpenCustomize) {
    const open = p.onOpenCustomize;
    const here = p.view === "mcp" || p.view === "skills";
    add({ id: "customize", icon: "sliders", label: "Customize", go: open, on: here, render: () => item({ id: "customize", icon: "sliders", label: "Customize", on: here, go: open, warm: "mcp" }) });
  }
  const placeOf = (id: RailPlace) => all.find((x) => x.id === id);
  // Which sit on the rail and in what order: yours to choose (rail-layout.ts), in Customize rail from a right-click anywhere on the
  // rail; the ⋯ that held the rest is gone (Arun, 2026-11-21).
  const layout = useRailLayout();
  const offered = (id: RailPlace) => !!placeOf(id);
  const onRail = shownOf(layout, offered);
  const [customize, setCustomize] = useState<DOMRect | null>(null);
  const [railCtx, setRailCtx] = useState<{ x: number; y: number; id?: RailPlace } | null>(null);
  const navRef = useRef<HTMLElement>(null);
  /** Beside the rail, level with where it was asked for. */
  const openCustomize = (y: number) => {
    const r = navRef.current?.getBoundingClientRect();
    if (r) setCustomize(new DOMRect(r.left, Math.max(y - 20, 8), r.width - 10, 1));
  };
  const railMenu = (id?: RailPlace): MenuItem[] => {
    const place = id && placeOf(id);
    const at = id ? onRail.indexOf(id) : -1;
    return [
      ...(place
        ? ([
            { label: "Move up", icon: "arrowUp", disabled: at <= 0, onSelect: () => saveRail(moveInRail(readRail(), place.id, -1, offered)) },
            { label: "Move down", icon: "arrowDown", disabled: at < 0 || at >= onRail.length - 1, onSelect: () => saveRail(moveInRail(readRail(), place.id, 1, offered)) },
            place.id !== "sessions" && { label: "Hide from rail", icon: "eye", onSelect: () => saveRail(setShown(readRail(), place.id, false)) },
            { node: <i className="rail-menu-sep" />, height: 9 },
          ] as MenuItem[])
        : []),
      { label: "Customize rail", icon: "sidebar", onSelect: () => openCustomize(railCtx?.y ?? 120) },
      !isDefaultRail(layout) && { label: "Reset rail", icon: "refresh", onSelect: () => saveRail(null) },
    ];
  };
  return (
    <nav
      ref={navRef}
      className="oss-rail"
      aria-label="Places"
      onKeyDown={onKey}
      onContextMenu={(e) => {
        e.preventDefault();
        const id = (e.target as HTMLElement).closest<HTMLElement>("[data-place]")?.dataset.place as RailPlace | undefined;
        setRailCtx({ x: e.clientX, y: e.clientY, ...(id ? { id } : {}) });
      }}
    >
      <div className="oss-rail-group">
        {/* One line after the first two places, as the rail always had it (Sessions and Agents, then the pages). */}
        {onRail.map((s, i) => (
          <span key={s} className="oss-rail-place" data-place={s}>
            {i === 2 && <span className="oss-rail-sep" aria-hidden="true" />}
            {placeOf(s)!.render()}
          </span>
        ))}
      </div>
      <div className="oss-rail-foot">
        <UpdateRailButton />
        {rings.length ? railRings : item({ id: "usage", icon: "usage", label: "Usage", on: p.view === "usage", go: p.onOpenUsage, warm: "usage" })}
        {item({ id: "settings", icon: "settings", label: "Settings", on: p.view === "settings", go: p.onOpenSettings })}
      </div>
      {railCtx && <ContextMenu at={railCtx} items={() => railMenu(railCtx.id)} onClose={() => setRailCtx(null)} />}
      {customize && (
        <Suspense fallback={null}>
          <RailCustomize places={all.map(({ id, icon, label }) => ({ id, icon, label }))} anchor={customize} onClose={() => setCustomize(null)} />
        </Suspense>
      )}
    </nav>
  );
}

const RailCustomize = lazy(() => import("./rail-customize.js").then((m) => ({ default: m.RailCustomize })));

/**
 * Three faces when the crew has fewer than three of its own, so the icon is always a group: violet in front, blue and sunflower
 * behind, pinned (teammate-look.ts "~c<n>"), the same shapes as before (Arun, 2026-12-05: "make this default like when there are
 * no agents like change the colors for the mascot here like purple blue yellow").
 */
const CREW_ICON_SEEDS = ["v2:rail-a~c1", "v2:rail-b~c3", "v2:rail-c~c8"];
/**
 * The Agents place's icon: three of the crew's faces in a small group, the first three of your own crew, made up from Friday's
 * when it has fewer (Arun, 2026-11-17: "use like the mascots like three of them grouped together as the button icon thing for the
 * agents button on the rail"). Two behind, one in front.
 */
function CrewIcon({ seeds }: { seeds: string[] }) {
  const three = [...seeds, ...CREW_ICON_SEEDS.filter((s) => !seeds.includes(s))].slice(0, 3);
  return (
    <span className="oss-rail-crew" aria-hidden="true">
      <span className="oss-rail-crew-l"><BlobFace seed={three[1]!} size={15} /></span>
      <span className="oss-rail-crew-r"><BlobFace seed={three[2]!} size={15} /></span>
      <span className="oss-rail-crew-f"><BlobFace seed={three[0]!} size={18} /></span>
    </span>
  );
}

/** Pages of their own, on the rail: none of them is the Sessions or the Agents list. */
const RAIL_PAGES = ["needs", "board", "deepdive", "mcp", "skills", "review", "automations", "agents", "usage", "settings"];

/**
 * The list beside the rail: the crew's own on the Agents side (CrewList), New session and your sessions on the other, with no
 * agents in it (Arun, 2026-11-11: "also no agents in the coding session side bar too").
 */
// Not drawn again while folded to the rail, where it is hidden: folding the sidebar drew the whole list again to put it away, and a
// place's own page (Settings, the Board) drew it on every change there. Opened, it is drawn once with everything as it is then.
const OssList = memo(function OssList({ p }: { p: SidebarProps; folded: boolean }) {
  const [crew] = useTeamTab();
  if (crew && !RAIL_PAGES.includes(p.view ?? "")) return <CrewList p={p} />;
  return (
    <div className="sb-list flex min-w-0 flex-1 flex-col gap-2">
      <Head p={p} />
      {p.view === "agents" ? <AgentsList p={p} /> : <SessionsList p={p} />}
      <ListNotices p={p} />
    </div>
  );
}, (_, now) => now.folded);

/**
 * The Agents side's list, as OpenBot and Oh My Hermes keep theirs (Arun, 2026-11-11: "for the crew side bar.... there should be no
 * new session button", "follow like the same similar design as like OMH and openbot"): Agents and a + for a new one, a search,
 * the rooms with their faces and last words, then every agent with its role in a word, when it last spoke and its latest line,
 * who needs you first. No sessions: they are the Sessions side's.
 */
/**
 * A crew mate or room at work, in the Agents list: the thinking dot grid the chat shows (Response.tsx Working), blue and turning,
 * in the row's bottom-right corner in place of the ring by its name (Arun, 2026-11-19: "make that the working state thing but blue
 * for the agents side bar and place it like in the bottom right of the tab session thing").
 */
// Loaded once something is at work, not with the first screen (test/client-bundle.test.ts).
const Orb = lazy(() => import("@/components/aicss/Orb").then((m) => ({ default: m.Orb })));
// The New team sheet, loaded when it opens (test/client-bundle.test.ts).
const NewTeamDialog = lazy(() => import("./crew-team-dialog.js").then((m) => ({ default: m.NewTeamDialog })));
function WorkingOrb({ who }: { who: string }) {
  return (
    <span className="crew-working-orb" title={`${who} is working`}>
      <Suspense fallback={null}>
        <Orb variant="S3" size={22} label={`${who} is working`} />
      </Suspense>
    </span>
  );
}

function CrewList({ p }: { p: SidebarProps }) {
  const t = useTeam(p.identityForApi);
  const focused = useFocusedAgent(t?.sid ?? "");
  const [q, setQ] = useState("");
  const [rooming, setRooming] = useState(false);
  const [editingRoom, setEditingRoom] = useState<RoomView | null>(null);
  const [ask, confirmUI] = useConfirm();
  const [menuAt, setMenuAt] = useState<{ id: string; x: number; y: number } | null>(null);
  const [folders, saveFolders] = useCrewFolders(p.identityForApi);
  const [shut, flipShut] = useShutFolders();
  const [folderAt, setFolderAt] = useState<{ id: string; x: number; y: number } | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  // A crew mate or room being dragged: while it is, a New group target shows at the foot, so it can go into a group not made yet.
  const [dragKey, setDragKey] = useState<string | null>(null);
  // The New team sheet: closed, open, or open with a crew mate already in it ("New team with Juno").
  const [teaming, setTeaming] = useState<false | { first?: string }>(false);
  useEffect(() => {
    const end = () => (setDragKey(null), setDropOn(null));
    addEventListener("dragend", end);
    addEventListener("drop", end);
    return () => (removeEventListener("dragend", end), removeEventListener("drop", end));
  }, []);
  // Pinned agents and how the list looks, kept in this browser (Arun, 2026-11-18: the clean Agents sidebar, "modern, easy to use").
  const [pins, setPins] = useCrewPins();
  const [view, setView] = useCrewView();
  if (!t) return <div className="sb-list oss-crew flex min-w-0 flex-1 flex-col" />;
  const has = (...words: (string | null | undefined)[]) => !q.trim() || words.some((w) => w?.toLowerCase().includes(q.trim().toLowerCase()));
  const rank = (s: string) => (s === "waiting" ? 0 : s === "stopped" ? 1 : s === "working" ? 2 : 3);
  const sorted = [...ownOf(t)].sort((a, b) => (view.sort === "name" ? a.name.localeCompare(b.name) : rank(a.status) - rank(b.status) || (b.lastAt ?? 0) - (a.lastAt ?? 0)));
  // Pinned ones sit as faces at the top, out of the list below; a search looks through all of them.
  const pinned = q.trim() ? [] : sorted.filter((m) => pins.has(m.id));
  // A pinned lead stays in its team too, crowned at its head (the org tree mockup); in one list it is only up top.
  const teamsShown = folders.folders.length > 0 && !view.flat;
  const mates = sorted.filter((m) => has(m.name, m.role) && (teamsShown || !pinned.includes(m)));
  const pin = (id: string, on: boolean) => {
    const next = new Set(pins);
    if (on) next.add(id);
    else next.delete(id);
    setPins(next);
  };
  type RoomRow = ReturnType<typeof roomNow> & { key: string; name: string; here: boolean; open: () => void };
  const roomRowOf = (r: RoomView): RoomRow => ({ ...roomNow(r, ownOf(t)), key: r.id, name: r.name, here: p.activeSid === r.sid, open: () => openRoom(r, p.onOpen) });
  const rooms: RoomRow[] = [
    // No default Crew room in the list (Arun, 2026-11-15: "get rid of this default crew room thing"): its session stays, as the
    // home of each crew mate's main chat, and is reached from a crew mate's crew work line.
    ...roomsOf(t).map(roomRowOf),
  ].filter((r) => has(r.name));
  /** What can be done to an agent, a room or the list, as its right-click and its ⋯ both offer it. */
  const itemsFor = (id: string): MenuItem[] => {
    if (id === "blank")
      return [
        { label: "New agent", icon: "agent", onSelect: newTeammate },
        { label: "New room for a project", icon: "users", onSelect: () => setRooming(true) },
        { label: "New team", icon: "users", onSelect: () => setTeaming({}) },
        { label: "All agents", icon: "user", onSelect: () => (p.onNew(), choosePlace("team")) },
      ];
    const move = moveItems(id, folders, saveFolders, ask);
    const m = id.startsWith("mate:") ? t.teammates.find((x) => `mate:${x.id}` === id) : null;
    const pinItem = m ? { label: pins.has(m.id) ? "Unpin" : "Pin as a lead", icon: "pin" as const, onSelect: () => pin(m.id, !pins.has(m.id)) } : null;
    if (m) {
      // Its team's lead, and a new team with it (Arun, 2026-11-28, the crew's teams).
      const team = folders.folders.find((f) => f.id === folders.place[id]);
      const teamItems: MenuItem[] = [
        team && team.lead !== id ? { label: `Make ${team.name}'s lead`, icon: "crown", onSelect: () => void saveFolders({ ...folders, folders: folders.folders.map((f) => (f.id === team.id ? { ...f, lead: id } : f)) }) } : null,
        { label: `New team with ${m.name}`, icon: "users", onSelect: () => setTeaming({ first: id }) },
      ];
      const own = mateItems({ identity: p.identityForApi, team: t, mate: m, ask });
      return [pinItem!, ...teamItems, ...own.slice(0, -1), ...move, own.at(-1)];
    }
    // A room's own (the Crew room has no other): open, edit, remove, with the folders between.
    const r = (t.rooms ?? []).find((x) => `room:${x.id}` === id);
    if (!r) return [{ label: "Open", icon: "users", onSelect: () => openTeammate(t, null, p.onOpen) }, ...move];
    const own = roomItems({ identity: p.identityForApi, room: r, ask, onOpen: () => openRoom(r, p.onOpen), onEdit: () => setEditingRoom(r), onRemoved: () => p.activeSid === r.sid && openTeammate(t, null, p.onOpen) });
    return [...own.slice(0, -1), ...move, own.at(-1)];
  };
  const onPage = !p.activeSid;
  return (
    <div
      className="sb-list oss-crew flex min-w-0 flex-1 flex-col"
      role="group"
      aria-label="Your crew"
      // A right-click anywhere on it, its empty space too, opens what can be made here (Arun, 2026-11-15: "ALLOW FOR RIGHT CLICK ON
      // THIS SIDE BAR!!!!! LIKE ANYWHERE ON IT LIKE THE EMPTY SPACE"). A row's or a group's own menu comes first; the search keeps
      // the system's, for paste.
      onContextMenu={(e) => {
        if (e.defaultPrevented || (e.target as HTMLElement).closest("input, textarea")) return;
        e.preventDefault();
        setMenuAt({ id: "blank", x: e.clientX, y: e.clientY });
      }}
    >
      <div className="oss-crew-head">
        <button type="button" className="oss-crew-title mr-auto" data-active={onPage || undefined} onClick={() => (p.onNew(), choosePlace("team"))} title="All your agents, what needs you and what finished today">
          Agents
        </button>
        {/* Teams or everyone in one list, in the head beside the ⋯ (Arun, 2026-11-28: "move this toggle thing to the header part
            next to the three dot button"), once there is a team. */}
        {folders.folders.length > 0 && (
          <div className="crew-seg in-head" role="radiogroup" aria-label="Show">
            <button type="button" role="radio" aria-checked={!view.flat} onClick={() => setView({ ...view, flat: false })}>
              Teams
            </button>
            <button type="button" role="radio" aria-checked={!!view.flat} onClick={() => setView({ ...view, flat: true })}>
              All
            </button>
          </div>
        )}
        {/* How the list looks: density, order, and unpinning every agent at once. */}
        {/* The app's own menu, as every other ⋯ in it (Arun, 2026-11-18: "follow my app design language and consistency"). */}
        <MenuButton
          className="oss-agents-add"
          label="View options"
          items={() => [
            { heading: "Density" },
            { label: "Cozy", icon: "list", sub: "Face, name and what it's on", checked: view.density === "cozy", onSelect: () => setView({ ...view, density: "cozy" }) },
            { label: "Compact", icon: "collapseAll", sub: "One line each, more in view", checked: view.density === "compact", onSelect: () => setView({ ...view, density: "compact" }) },
            { heading: "Sort" },
            { label: "Needs you first", icon: "hand", checked: view.sort === "attention", onSelect: () => setView({ ...view, sort: "attention" }) },
            { label: "By name", icon: "user", checked: view.sort === "name", onSelect: () => setView({ ...view, sort: "name" }) },
            pins.size > 0 && { heading: "Pinned" },
            pins.size > 0 && { label: "Unpin all", icon: "pin", onSelect: () => setPins(new Set()) },
          ]}
        />
        {/* One + for both, a new agent or a new room (Arun, 2026-11-14: "link up the rooms plus button like remove it and add its
            function to the agents plus button at the top"). */}
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <button type="button" className="oss-agents-add" aria-label="New agent, room or team">
                  <PlusIcon aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent side="right">New agent, room or team</TooltipContent>
          </Tooltip>
          <DropdownMenuContent side="bottom" align="end" className="w-52">
            <DropdownMenuItem onSelect={newTeammate}>
              <Icon name="agent" size={14} /> New agent
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setRooming(true)}>
              <Icon name="users" size={14} /> New room for a project
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setTeaming({})}>
              <Icon name="users" size={14} /> New team
            </DropdownMenuItem>
            {/* No sharing of crews (Arun, 2026-11-28: "get rid of all of the sharing stuff like agents, crews sessions etc"). */}
          </DropdownMenuContent>
        </DropdownMenu>
        {/* In a browser, the sidebar's own fold, as the Sessions side has it; the desktop app's window bar has its own. */}
        {!window.fridayDesktop && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="dass-rail-btn sidebar-fold size-8" aria-label="Hide the sidebar" onClick={() => window.dispatchEvent(new Event("friday:fold-sidebar"))}>
                <Icon name="sidebar" size={16} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              Hide the sidebar <span className="dass-kbd ml-2">{shortcut("⌘B")}</span>
            </TooltipContent>
          </Tooltip>
        )}
      </div>
      <label className="oss-crew-search">
        <SearchIcon aria-hidden="true" />
        <input type="search" placeholder="Search" aria-label="Search agents and rooms" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")} />
      </label>
      {/* Pinned agents as leads: a tile each, three across, that glows from its foot with what it is doing, blue at work and amber
          when it needs you (the kit's Gradient Floor; Arun, 2026-11-28, the crew sidebar's org tree). No ring round a face. */}
      {pinned.length > 0 && (
        <div className="crew-leads" role="list" aria-label="Leads">
          {pinned.map((m) => {
            const st = rowState(m, mateStatus(m));
            const on = p.activeSid === t.sid && focused === m.lane;
            return (
              <div key={m.id} role="listitem" className="crew-lead" data-s={m.status} data-active={on || undefined}>
                <button
                  type="button"
                  className="crew-lead-btn"
                  title={st.line ? `${m.name}: ${st.line}` : m.name}
                  aria-label={`${m.name}, ${st.word}`}
                  onClick={() => openTeammate(t, m.lane, p.onOpen)}
                  onContextMenu={(e) => (e.preventDefault(), e.stopPropagation(), setMenuAt({ id: `mate:${m.id}`, x: e.clientX, y: e.clientY }))}
                >
                  <Face seed={m.look ?? m.name} size={32} status={m.status} lead />
                  <span className="crew-lead-name">{m.name}</span>
                </button>
                {m.status === "waiting" && <span className="crew-lead-ask" aria-hidden="true" />}
                {m.status === "working" && <WorkingOrb who={m.name} />}
                <button type="button" className="crew-lead-unpin" aria-label={`Unpin ${m.name}`} onClick={() => pin(m.id, false)}>
                  <Icon name="pin" size={11} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      <div className={`oss-crew-scroll${view.density === "compact" ? " compact" : ""}`}>
        {(() => {
          // Each crew mate and room as its row, carried by a drag onto a folder and opened from a right-click.
          // Its own row dims while it is carried (sidebar-drag.ts); the New group target comes a moment after, never mid-dragstart.
          const dragOf = (key: string) => ({
            draggable: true,
            onDragStart: (e: DragEvent<HTMLElement>) => {
              e.dataTransfer.setData(CREW_DRAG, key);
              e.dataTransfer.effectAllowed = "move";
              markDragging(e.currentTarget);
              setTimeout(() => setDragKey(key), 0);
            },
          });
          const roomRow = (r: (typeof rooms)[number]) => (
            <div key={r.key} className="oss-crew-item" {...dragOf(`room:${r.key}`)} onContextMenu={(e) => (e.preventDefault(), setMenuAt({ id: `room:${r.key}`, x: e.clientX, y: e.clientY }))}>
              <button type="button" className="oss-crew-row" data-active={r.here || undefined} onClick={r.open}>
                <RoomFaces seeds={r.seeds} size={view.density === "compact" ? 26 : 34} states={r.states} />
                <span className="oss-crew-text">
                  <span className="oss-crew-top">
                    <b>{r.name}</b>
                    {r.ring && r.ring !== "working" && <MateRing status={r.ring} title={r.state?.word} />}
                    {/* No time on the crew's rows (the org tree mockup, Arun 2026-11-28). */}
                    {r.state ? (
                      <span className="oss-crew-state" data-tone={r.state.tone}>
                        {r.state.word}
                      </span>
                    ) : null}
                  </span>
                  {/* A room's last words as plain text: the lead's Markdown ("**Notes**", `code`, its lists) as words on one line. */}
                  <span className={`oss-crew-line${r.state ? ` s-${r.state.tone}` : ""}`}>{plainLine(r.line)}</span>
                </span>
              </button>
              {r.ring === "working" && <WorkingOrb who={r.name} />}
            </div>
          );
          const mateRow = (m: (typeof mates)[number], teamLead = false) => {
            // One line (Arun, 2026-11-28, the org tree): its face with its coding tool on its corner, its name, and only what matters
            // after it: the question when it needs you (amber), the step under way (shining), a failure (red). At rest, its name alone.
            const st = rowState(m, mateStatus(m));
            const tone = m.status === "waiting" ? "amber" : m.status === "working" ? "live" : m.status === "stopped" ? "red" : null;
            const on = pins.has(m.id);
            return (
              <div key={m.id} className="oss-crew-item crew-mate crew-tree-row" data-lead={teamLead || undefined} {...dragOf(`mate:${m.id}`)} onContextMenu={(e) => (e.preventDefault(), setMenuAt({ id: `mate:${m.id}`, x: e.clientX, y: e.clientY }))}>
                <button type="button" className="oss-crew-row" data-active={(p.activeSid === t.sid && focused === m.lane) || undefined} onClick={() => openTeammate(t, m.lane, p.onOpen)} aria-label={`${m.name}: ${st.word}${st.line ? `, ${st.line}` : ""}`}>
                  <span className="crew-face">
                    <Face seed={m.look ?? m.name} size={view.density === "compact" ? 22 : 26} status={m.status} lead={teamLead || t.lead === m.lane} />
                    <span className="crew-face-tool" aria-hidden="true">
                      {m.tool === "friday" ? <FridayMark size={9} /> : <EngineMark tool={m.tool} size={9} />}
                    </span>
                  </span>
                  <span className="crew-one">
                    <b>{m.name}</b>
                    {/* What it is, always beside its name (Arun, 2026-11-30: "i need to show the roles or these crew mates like assistant, engineer etc"). */}
                    {roleWord(m.role ?? "") && <span className="crew-one-role">{roleWord(m.role ?? "")}</span>}
                    {/* Browsing now, on its screen (MateScreen.tsx): a quiet dot, no pop-up. */}
                    <ScreenDot mine={(l) => mateOn(l)?.id === m.id} />
                    {tone && st.line && view.density !== "compact" && (
                      <span className={`crew-one-line s-${tone}`} title={st.line}>
                        {tone === "live" ? <Shine on>{st.line}</Shine> : st.line}
                      </span>
                    )}
                  </span>
                </button>
                {m.status === "working" && <WorkingOrb who={m.name} />}
                <span className="crew-acts">
                  <button type="button" className="icon-btn tiny sb-row-pin" aria-label={on ? `Unpin ${m.name}` : `Pin ${m.name} as a lead`} title={on ? "Unpin" : "Pin as a lead"} onClick={() => pin(m.id, !on)}>
                    <Icon name="pin" size={13} />
                  </button>
                  <MenuButton label={`Actions for ${m.name}`} items={() => itemsFor(`mate:${m.id}`)} />
                </span>
              </div>
            );
          };
          // While one is carried, a target at the foot that makes a new group with it in (askNewFolder), so dragging is the way to
          // make groups too, not only to fill them.
          const newGroup = dragKey && (
            <div
              className="oss-drop-new"
              data-drop={dropOn === "__new" || undefined}
              onDragOver={(e) => e.dataTransfer.types.includes(CREW_DRAG) && (e.preventDefault(), (e.dataTransfer.dropEffect = "move"), dropOn !== "__new" && setDropOn("__new"))}
              onDragLeave={(e) => leftFor(e) && setDropOn((d) => (d === "__new" ? null : d))}
              onDrop={(e) => {
                e.preventDefault();
                const item = e.dataTransfer.getData(CREW_DRAG);
                setDropOn(null);
                setDragKey(null);
                if (item) askNewFolder(ask, folders, saveFolders, item);
              }}
            >
              <Icon name="plus" size={13} />
              <span>New team</span>
            </div>
          );
          // No folders yet: rooms, then the crew, as before.
          if (!folders.folders.length || (view.flat && !q.trim()))
            return (
              <>
                {rooms.length > 0 && (
                  <div className="oss-crew-label">
                    <span>Rooms</span>
                  </div>
                )}
                {rooms.map(roomRow)}
                <div className="oss-crew-label">
                  <span>Your crew</span>
                  <MovingCount className="oss-crew-count" n={ownOf(t).length} />
                </div>
                {mates.map((m) => mateRow(m))}
                {newGroup}
              </>
            );
          // Project folders (Arun, 2026-11-15: "placing agents and like crew rooms into prodject folders too... like categories"):
          // each folds, takes what is dropped on it and opens its own menu from a right-click; what is in none comes last.
          const where = (key: string) => (folders.folders.some((f) => f.id === folders.place[key]) ? folders.place[key]! : null);
          const group = (id: string | null, name: string) => {
            const rs = rooms.filter((r) => where(`room:${r.key}`) === id);
            const team = id ? folders.folders.find((f) => f.id === id) : undefined;
            // Its lead first, crowned; the rest as the list sorts them.
            const ms = mates.filter((m) => where(`mate:${m.id}`) === id).sort((a, b) => Number(team?.lead === `mate:${b.id}`) - Number(team?.lead === `mate:${a.id}`));
            if (q.trim() && !rs.length && !ms.length) return null;
            const key = id ?? "none";
            const open = !shut.has(key);
            // The whole group takes a drop, its rows as much as its name, and a folded one opens once the drag rests on it
            // (sidebar-drag.ts): only the name line took one, a thin strip to hit (Arun, 2026-11-19: "much more smoother and easier").
            return (
              <div
                key={key}
                className="oss-folder"
                data-drop={dropOn === key || undefined}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(CREW_DRAG)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dropOn !== key) setDropOn(key);
                  springHover(`crew:${key}`, !open, () => flipShut(key));
                }}
                onDragLeave={(e) => leftFor(e) && (setDropOn((d) => (d === key ? null : d)), springCancel(`crew:${key}`))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropOn(null);
                  springCancel();
                  const item = e.dataTransfer.getData(CREW_DRAG);
                  if (!item) return;
                  const place = { ...folders.place };
                  if (id) place[item] = id;
                  else delete place[item];
                  void saveFolders({ ...folders, place });
                }}
              >
                {id ? (
                  // A team's head (Arun, 2026-11-28): its mark in its colour, its name, and how it stands at the right: Needs you when
                  // one in it asks, the blue dots and how many work, else, folded, its faces.
                  <button
                    type="button"
                    className="oss-folder-head crew-team-head"
                    aria-expanded={open}
                    onClick={() => flipShut(key)}
                    onContextMenu={(e) => (e.preventDefault(), setFolderAt({ id, x: e.clientX, y: e.clientY }))}
                  >
                    <Icon name="chevronRight" size={12} className={`oss-folder-chev sb-fold-chev${open ? " rotate-90" : ""}`} />
                    <TeamMark name={name} color={colorOf(folders, id)} />
                    <span className="oss-folder-name">{name}</span>
                    <span className="oss-folder-gap" />
                    {(() => {
                      const asks = ms.filter((m) => m.status === "waiting").length;
                      const busy = ms.filter((m) => m.status === "working").length;
                      if (asks) return <span className="crew-team-chip s-amber">Needs you</span>;
                      if (busy)
                        return (
                          <span className="crew-team-busy">
                            <WorkingOrb who={`${busy} in ${name}`} />
                            <MovingCount className="oss-crew-count" n={busy} />
                          </span>
                        );
                      if (!open && ms.length) return <RoomFaces seeds={ms.slice(0, 3).map((m) => m.look ?? m.name)} size={20} />;
                      return <MovingCount className="oss-crew-count" n={rs.length + ms.length} />;
                    })()}
                  </button>
                ) : (
                  <button type="button" className="oss-folder-head" aria-expanded={open} onClick={() => flipShut(key)}>
                    <span className="oss-folder-name">{name}</span>
                    <Icon name="chevronRight" size={12} className={`oss-folder-chev sb-fold-chev${open ? " rotate-90" : ""}`} />
                    <span className="oss-folder-gap" />
                    <MovingCount className="oss-crew-count" n={rs.length + ms.length} />
                  </button>
                )}
                {/* Folds as a project's card does (sidebar-fold.tsx); a team's rows hang off a line in its colour. */}
                <Fold open={open}>
                  <div className={`oss-folder-body${id ? " crew-tree" : ""}`} {...(id ? { "data-color": colorOf(folders, id) } : {})}>
                    {ms.map((m) => mateRow(m, !!team && team.lead === `mate:${m.id}`))}
                    {rs.map(roomRow)}
                  </div>
                </Fold>
              </div>
            );
          };
          return (
            <>
              {folders.folders.map((f) => group(f.id, f.name))}
              {group(null, "No team")}
              {newGroup}
            </>
          );
        })()}
        {q.trim() && !mates.length && !rooms.length && <p className="oss-crew-none">Nothing called “{q.trim()}”.</p>}
        {!q.trim() && !mates.length && (
          <button type="button" className="oss-agent oss-agent-first" onClick={() => (choosePlace("team"), p.onNew())}>
            <span className="oss-agent-plus" aria-hidden="true">
              <PlusIcon />
            </span>
            <span className="oss-agent-text">
              <span className="oss-agent-name">Make your first agent</span>
              <span className="oss-agent-line">A coworker with its own memory</span>
            </span>
          </button>
        )}
      </div>
      {rooming && p.identityForApi && <RoomDialog identity={p.identityForApi} team={t} editing={null} onClose={() => setRooming(false)} onMade={(r) => openRoom(r, p.onOpen)} />}
      {editingRoom && <RoomDialog identity={p.identityForApi} team={t} editing={editingRoom} onClose={() => setEditingRoom(null)} onMade={() => setEditingRoom(null)} />}
      {menuAt && (
        <ContextMenu
          at={menuAt}
          items={() => itemsFor(menuAt.id)}
          onClose={() => setMenuAt(null)}
        />
      )}
      {folderAt && <ContextMenu at={folderAt} items={() => folderItems(folderAt.id, folders, saveFolders, ask)} onClose={() => setFolderAt(null)} />}
      {teaming && (
        <Suspense fallback={null}>
          <NewTeamDialog folders={folders} mates={ownOf(t)} {...(teaming.first ? { first: teaming.first } : {})} onSave={saveFolders} onClose={() => setTeaming(false)} />
        </Suspense>
      )}
      {confirmUI}
    </div>
  );
}

/**
 * The Agents icon's dot (Arun, 2026-11-13: "add a notification dot or whatever for the agent tab too"): one that needs you is the
 * count beside it already; this is the quiet dot while one finished something since you last looked at the Agents side.
 */
/** The agents pinned to the top of the Agents side, by id, kept in this browser. */
const CREW_PINS = "friday.crew.pins";
function useCrewPins(): [Set<string>, (s: Set<string>) => void] {
  const [pins, set] = useState<Set<string>>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(CREW_PINS) ?? "[]") as unknown;
      return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    } catch {
      return new Set();
    }
  });
  const save = (s: Set<string>) => {
    set(s);
    try {
      localStorage.setItem(CREW_PINS, JSON.stringify([...s]));
    } catch {
      // Private mode: pinned for now only.
    }
  };
  return [pins, save];
}
/** How the Agents side's list looks: Cozy or Compact, who needs you first or by name. */
type CrewView = { density: "cozy" | "compact"; sort: "attention" | "name"; /** Everyone in one list, teams aside. */ flat?: boolean };
const CREW_VIEW = "friday.crew.view";
function useCrewView(): [CrewView, (v: CrewView) => void] {
  const [v, set] = useState<CrewView>(() => {
    try {
      const got = JSON.parse(localStorage.getItem(CREW_VIEW) ?? "{}") as Partial<CrewView>;
      return { density: got.density === "compact" ? "compact" : "cozy", sort: got.sort === "name" ? "name" : "attention", flat: got.flat === true };
    } catch {
      return { density: "cozy", sort: "attention" };
    }
  });
  const save = (n: CrewView) => {
    set(n);
    try {
      localStorage.setItem(CREW_VIEW, JSON.stringify(n));
    } catch {
      // Private mode: for now only.
    }
  };
  return [v, save];
}

const AGENTS_SEEN = "friday.agents.seen";
function useAgentsDot(mates: { status: string; halted?: true; line?: string | null; lastAt?: number }[], looking: boolean): boolean {
  const seen = (() => {
    try {
      return Number(localStorage.getItem(AGENTS_SEEN)) || 0;
    } catch {
      return 0;
    }
  })();
  // Seen again as each new finish comes in while you look.
  const latest = Math.max(0, ...mates.map((m) => m.lastAt ?? 0));
  useEffect(() => {
    if (!looking) return;
    try {
      localStorage.setItem(AGENTS_SEEN, String(Date.now()));
    } catch {
      // A mark only: the dot comes back once, nothing more.
    }
  }, [looking, latest]);
  if (looking) return false;
  return mates.some((m) => m.status === "idle" && !m.halted && !!m.line && (m.lastAt ?? 0) > seen);
}

/** With the rail, the foot's notices sit at the list's foot: the usage question once, then the word about Friday Team. */
function ListNotices({ p }: { p: SidebarProps }) {
  const usageNoticeUp = noticeDue(useUsageSharing());
  if (usageNoticeUp) return <div className="sb-list-foot"><UsageNotice /></div>;
  return p.recents.filter((r) => !isTeamSid(r.sid)).length >= 3 ? <div className="sb-list-foot"><TeamTip className="in-foot" /></div> : null;
}

function Foot({ p }: { p: SidebarProps }) {
  const [look, setLook] = useState(currentLook);
  // Whatever changes the look (Settings, the system going dark at night, another window) changes this button too: it read the
  // look once, and offered "Switch to dark" over a dark page after Settings changed it (2026-10-27 audit).
  useEffect(() => {
    const mo = new MutationObserver(() => setLook(currentLook()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  const nextLook = look === "light" ? "dark" : "light";
  // Light or dark here is Friday's own, as in Settings: a colour theme on (Dracula, one of yours) comes off, or the button only
  // flipped the class under it and left a mix nobody could read (2026-10-27 audit).
  const switchLook = () => {
    if (readTheme()) applyTheme(null);
    chooseTheme(nextLook);
    setLook(currentLook());
  };
  const usageNoticeUp = noticeDue(useUsageSharing());
  const w = p.workspace;
  // The local edition has no plan: it is yours, on this computer.
  const plan = w?.limits?.name ?? (isLocal() ? "Local" : "Free");
  return (
    // Its line runs the sidebar's full width, edge to edge, level with the page's footer line beside it.
    <div className="dass-foot -mx-[10px] mt-auto flex shrink-0 flex-col justify-center gap-1 border-t border-sidebar-border px-[14px]">
      {/* The usage notice, once, takes the tip's place in the foot until it is answered. */}
      {/* The word about Friday Team once someone has used Friday a while, not in their first minutes (2026-11-01, the first run). */}
      {isLocal() && (usageNoticeUp ? <UsageNotice /> : p.recents.filter((r) => !isTeamSid(r.sid)).length >= 3 ? <TeamTip className="in-foot" /> : null)}
      {/* One card at the foot (Arun, 2026-10-26: "integrate the profile thing, light and dark mode and settings button into the
          card where the agent board, code review and usage buttons are"): the places on top, who you are and the app's own
          controls under them. */}
      {/* One row (Arun, 2026-10-26: "in a row together, the profile thing can just be the circle"): you, as your avatar, then
          the places, then the theme and settings. Your name and plan are in the menu the avatar opens. */}
      <div className="sb-dock sb-tray">
        {/* No account on your own computer, so no avatar and its menu (Arun, 2026-10-26: "get rid of the profile button"). */}
        <PlaceIcons p={p} />
        <UpdateRailButton />
        {/* In the open-source edition, with no profile menu, Settings stays in the dock, alone at its right end, apart from the
            places. No light and dark button beside it (Arun, 2026-11-03: "rework the bottom of the side bar with all of the
            buttons... we need to work with space too"): Settings and ⌘K have it. The hosted service has both in the menu. */}
        {isLocal() && <span className="sb-tray-sep" aria-hidden="true" />}
        {/* Send feedback lives in Settings › About, not here (Arun, 2026-11-01: "add the send feed back button out of the side bar
            and into the settings page... for open source"). */}
        {isLocal() && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="dass-rail-btn sb-dock-settings size-8" data-active={p.view === "settings"} aria-label="Settings" onClick={p.onOpenSettings}>
                <Icon name="settings" size={19} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">Settings</TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

/** What deleting a session does, truly, in the session's own terms (w3 P2-6). */
let deleteBody = (_r: RecentSession): string => "It's deleted for everyone in it, with its history and files. This can't be undone.";
deleteBody = (r) =>
  isWorkSid(r.sid)
    ? `Its chat and history go, for everyone in it. ${r.repos?.[0]?.name ? `Its folder, ${r.repos[0].name},` : "Its folder"} stays on your computer with everything the agents saved in it. This can't be undone.`
    : "It's deleted for everyone in it, with its history and files. This can't be undone.";

// ── a group of the list: a label that folds it, an action, and its rows ─────────────────────

function Group({ fold, label, open: held = true, onToggle, count, status, action, drag, children, className = "", facts, strip }: { /** The list's group it is (sidebar-fold.tsx): it folds on its own, drawing nothing else. */ fold?: string; label: ReactNode; open?: boolean; onToggle?: () => void; count?: number; /** How it stands, at the row's end, folded or not. */ status?: ReactNode; action?: ReactNode; drag?: Partial<React.HTMLAttributes<HTMLDivElement>>; children: ReactNode; className?: string; /** A project's card: its facts under its name, folded or not, and its threads on a tree (sidebar-cards.css). */ facts?: ReactNode; /** Its Captain's band, across the card's top, folded or not (Managers.tsx). */ strip?: ReactNode }) {
  const body = useId();
  const listOpen = useGroupOpen(fold ?? "");
  const open = fold ? listOpen : held;
  return (
    <SidebarGroup className={`sb-tray p-0 ${facts ? "sb-card " : ""}${className}`} data-folded={!open || undefined}>
      {/* Its Captain's line across the card's top (Managers.tsx; Arun, 2026-11-25: H), folding away with its threads (Arun,
          2026-11-27, the approved mock: "Folded, a card is its 38px head"). */}
      {strip && <Fold open={open}>{strip}</Fold>}
      <Collapsible open={open} onOpenChange={fold ? () => flipGroup(fold) : onToggle}>
        <div className="group/label relative flex items-center" {...drag}>
          <SidebarGroupLabel asChild className="h-7 flex-1 cursor-pointer gap-1 px-2 text-[12px] font-medium normal-case tracking-normal text-[var(--text-muted)] hover:text-sidebar-accent-foreground">
            <CollapsibleTrigger aria-controls={body}>
              <span className="flex min-w-0 items-center gap-1.5 truncate">{label}</span>
              {/* The fold's chevron just after the name (Arun, 2026-11-18: "move the chevron to the right of the text"), and the count
                  at the row's right end, after how it stands (Arun, 2026-11-19: "move the numbers ... on the right of section too"). */}
              <ChevronRightIcon className={`sb-fold-chev ml-1 size-3 shrink-0 ${open ? "rotate-90" : ""}`} />
              {(status || !!count) && (
                <span className={`ml-auto flex items-center gap-2 pl-2${action ? " sb-group-end" : ""}`}>
                  {status}
                  {!!count && <span className="sb-group-count font-normal tabular-nums">{count}</span>}
                </span>
              )}
            </CollapsibleTrigger>
          </SidebarGroupLabel>
          {action}
        </div>
        <Fold open={open} id={body}>
          {facts && <div className="sb-card-facts">{facts}</div>}
          <SidebarGroupContent className={`flex flex-col gap-px${facts ? " sb-tree" : " pt-0.5"}`}>{children}</SidebarGroupContent>
        </Fold>
      </Collapsible>
    </SidebarGroup>
  );
}

/**
 * A project's facts, under its name on its card (Arun, 2026-11-24: "making the project things into cards with info and threads nested
 * in them"): how many threads, the change they carry between them (each row's own +/−, attention.ts rowFactsOf), and its pull
 * requests still open. Never a branch: each thread works on its own.
 */
function ProjectFacts({ chats, linked = 0, facts, prs }: { chats: readonly RecentSession[]; /** Threads from other repos also working here (linked rows). */ linked?: number; facts: ReadonlyMap<string, RowFacts>; prs: ReadonlyMap<string, SessionPr> }) {
  let added = 0;
  let removed = 0;
  let files = 0;
  let open = 0;
  for (const c of chats) {
    const f = facts.get(c.sid);
    if (f) (added += f.added, removed += f.removed, files += f.files);
    const pr = prs.get(c.sid);
    if (pr && !pr.merged) open++;
  }
  const n = chats.length;
  return (
    <>
      {/* The count is at the row's end already (kit experiment, "less secondary text"); an empty project still says so. */}
      {!n && !linked && <span>No threads yet</span>}
      {/* No lines added and removed under a project (Arun, 2026-11-28: "get rid of the diff thing under the project"). */}
      {open > 0 && (
        <span className="sb-card-fact" title={`${open} pull request${open === 1 ? "" : "s"} open from its threads`}>
          <Icon name="gitPullRequest" size={12} />
          {open} open
        </span>
      )}
    </>
  );
}

/**
 * A card's threads: five, then "Show N more", which opens the rest in place (Arun, 2026-11-27, the approved mock). The open thread is
 * never hidden behind it.
 */
function CardRows({ rows, row, active }: { rows: readonly RecentSession[]; row: (r: RecentSession) => ReactNode; active: string | null }) {
  const [more, setMore] = useState<boolean | null>(null);
  const cut = rows.length > 6 ? 5 : rows.length;
  const rest = rows.slice(cut);
  const open = more ?? rest.some((r) => r.sid === active);
  return (
    <>
      {rows.slice(0, cut).map(row)}
      {rest.length > 0 && (
        <>
          <Fold open={open}>
            <div className="sb-more-rows">{rest.map(row)}</div>
          </Fold>
          <button type="button" className="sb-more" aria-expanded={open} onClick={() => setMore(!open)}>
            <ChevronRightIcon className={`sb-fold-chev ${open ? "-rotate-90" : "rotate-90"}`} />
            {open ? "Show fewer" : `Show ${rest.length} more`}
          </button>
        </>
      )}
    </>
  );
}

// ── the agents (on the Agents page) ─────────────────────────────────────────────────────────

function AgentsList({ p }: { p: SidebarProps }) {
  const agentRecords = useAgentRecords(p.identityForApi, p.agents.map((a) => `${a.id}:${a.updatedAt}`).join(","));
  const [open, setOpen] = useState(true);
  const [ctx, setCtx] = useState<{ id: string; x: number; y: number } | null>(null);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-1">
      <Group
        label="Your agents"
        open={open}
        onToggle={() => setOpen((v) => !v)}
        count={p.agents.length || undefined}
        action={
          p.onImportAgents && (
            <SidebarGroupAction title="Import agents from Claude Code, Cursor or Codex" onClick={p.onImportAgents} className="top-1">
              <Icon name="download" size={14} />
            </SidebarGroupAction>
          )
        }
      >
        {p.agentSel === null && (
          <div className="dass-row" data-active="true">
            <div className="flex items-center gap-2">
              <span className="dass-dot" data-state="idle" />
              <span className="dass-row-title">Untitled agent</span>
              <span className="chip-mini">Draft</span>
            </div>
          </div>
        )}
        {p.agents.map((a) => {
          const rec = recordLine(agentRecords[a.id]);
          return (
            <div
              key={a.id}
              role="button"
              tabIndex={0}
              className="dass-row"
              data-active={p.agentSel === a.id}
              onClick={() => p.onSelectAgent(a.id)}
              onKeyDown={(e) => activates(e) && p.onSelectAgent(a.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                setCtx({ id: a.id, x: e.clientX, y: e.clientY });
              }}
            >
              <div className="flex items-center gap-2">
                <Icon name="agent" size={14} />
                <span className="dass-row-title" title={a.name}>
                  {a.name || "Untitled agent"}
                </span>
                {a.access === "shared" && <span className="text-[12px] text-[var(--text-muted)]">shared</span>}
                <span className="dass-row-act">
                  <MenuButton label={`${a.name} actions`} items={() => p.agentMenu(a)} />
                </span>
              </div>
              {rec && <div className="dass-row-sub">This week: {rec}</div>}
            </div>
          );
        })}
        {p.agents.length === 0 && <p className="px-2 py-1 text-xs text-[var(--text-muted)]">No agents yet. New agent starts one.</p>}
      </Group>
      {ctx && p.agents.find((a) => a.id === ctx.id) && <ContextMenu at={ctx} items={() => p.agentMenu(p.agents.find((a) => a.id === ctx.id)!)} onClose={() => setCtx(null)} />}
    </div>
  );
}

// ── the sessions ────────────────────────────────────────────────────────────────────────────

function SessionsList({ p }: { p: SidebarProps }) {
  const [renaming, setRenaming] = useState<Renaming>(null);
  // The project Managers (Managers.tsx, spec 14): their bar at the top, each one on its project's tile, its panel, its setup sheet.
  const mgr = useManagers(p.identityForApi, isLocal());
  const [mgrOpen, setMgrOpen] = useState<string | null>(null);
  const [mgrSetup, setMgrSetup] = useState<{ project?: string; folder?: string } | null>(null);
  // A Captain for a project in one click from its card (Arun, 2026-12-04: "adding the captain should be for projects in the coding
  // session side panel"; the New Captain sheet's folder list was the hard part). Asks before bringing work in; its page opens on
  // "What should it get done?".
  const [capAdding, setCapAdding] = useState<string | null>(null);
  // A project's own folder for its Captain is capFolder (project-captain.ts): never Friday's worktree copy of it or a crew mate's
  // home; a folder Friday made counts now (Arun, 2026-12-05: "Build it", projects + Captains mock). `key` is the card's, so only
  // its rocket waits; `projectId` a project you made, so the Captain is that card's and no other's.
  const addCaptain = async (name: string, folder: string, key: string, projectId?: string) => {
    if (capAdding) return;
    setCapAdding(key);
    const faces = ["cap:ada", "cap:bo", "cap:cy", "cap:dee", "cap:eli", "cap:fay", "cap:gus", "cap:hal", "cap:ivy", "cap:jo"];
    const look = faces[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % faces.length]!;
    const ok = await mgr.create({ folder, name, look, level: "run", autonomy: "merge", mind: false, startThreads: true, startQueued: true, checkWork: true, splitWork: true, tidyIdle: true, dailyWakes: 40, quiet: null, tool: "claude", model: "haiku", stepUp: "sonnet", ...(projectId ? { projectId } : {}) });
    if (!ok) sayNotice(mgr.lastError() || `Couldn't add a Captain to ${name}.`);
    const got = ok ? await api<{ managers?: ManagerView[] }>(p.identityForApi, "/api/managers").catch(() => null) : null;
    setCapAdding(null);
    const made = got?.managers?.find((x) => (projectId ? x.project.projectId === projectId : !x.project.projectId) && normFolder(x.project.folder) === normFolder(folder));
    if (made) dispatchEvent(new CustomEvent("friday:captain", { detail: made.id }));
  };
  // A project you made has no folder yet: its rocket asks where it lives first (the mock's "Where does Launch plan live?"), then
  // the folder is kept on the project and its Captain added there.
  const [where, setWhere] = useState<{ id: string; x: number; y: number } | null>(null);
  const liveIds = new Set(p.projects.map((x) => x.id));
  // Deleting a project is the one thing in this list that is not undoable, so it asks first.
  const [ask, confirmUI] = useConfirm();
  // Show only what needs you, what works or what finished unseen (Arun, 2026-11-19: "Filter and keys"), set from the filter button
  // beside New thread (Head).
  const filter = useSbFilter();
  const setFilter = setSbFilter;
  // Several picked at once, to act on together (Arun, 2026-11-19: "Select several at once"): ⌘ or Ctrl-click adds one, Shift-click
  // the run of rows from the last one picked; a plain click lets them go and opens the row, as Finder does. Escape lets them go.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  useEffect(() => {
    if (!picked.size) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && setPicked(new Set());
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [picked.size]);
  const pickWith = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }, sid: string): boolean => {
    if (e.metaKey || e.ctrlKey) {
      const next = new Set(picked);
      if (next.has(sid)) next.delete(sid);
      else next.add(sid);
      anchor.current = sid;
      setPicked(next);
      return true;
    }
    if (e.shiftKey) {
      // The rows as they show, top to bottom, from the last one picked to this one.
      const order = [...new Set([...document.querySelectorAll<HTMLElement>(".sb-scroll .dass-row[data-sid]")].filter((el) => el.offsetParent !== null).map((el) => el.dataset.sid!))];
      const from = anchor.current ? order.indexOf(anchor.current) : -1;
      const to = order.indexOf(sid);
      const run = from < 0 || to < 0 ? [sid] : order.slice(Math.min(from, to), Math.max(from, to) + 1);
      setPicked(new Set([...picked, ...run]));
      if (!anchor.current) anchor.current = sid;
      return true;
    }
    if (picked.size) setPicked(new Set());
    anchor.current = sid;
    return false;
  };
  // Holding ⌘⌥ (Ctrl+Alt elsewhere) numbers the first nine rows, the ones ⌘⌥1–9 open (App.tsx): the keys said where they work.
  const [showKeys, setShowKeys] = useState(false);
  useEffect(() => {
    const on = (e: KeyboardEvent) => setShowKeys((e.metaKey || e.ctrlKey) && e.altKey && !e.getModifierState("AltGraph"));
    const off = () => setShowKeys(false);
    addEventListener("keydown", on);
    addEventListener("keyup", on);
    addEventListener("blur", off);
    return () => (removeEventListener("keydown", on), removeEventListener("keyup", on), removeEventListener("blur", off));
  }, []);
  useEffect(() => {
    const rows = [...document.querySelectorAll<HTMLElement>(".sb-scroll .dass-row[data-sid]")];
    for (const el of rows) el.removeAttribute("data-jump");
    if (!showKeys) return;
    const seen = new Set<string>();
    for (const el of rows) {
      if (el.offsetParent === null || seen.has(el.dataset.sid!)) continue;
      seen.add(el.dataset.sid!);
      el.setAttribute("data-jump", String(seen.size));
      if (seen.size === 9) break;
    }
  }, [showKeys]);
  // A session being dragged, from anywhere in the list: Recent stays out while that drag lasts, so a session can be dragged out
  // of a project onto it (Arun, 2026-10-28: "TEST EVERYTHING… EVERY INTERACTION, EVERY VISUAL"). Shown by the stylesheet from the
  // page's data-thread-drag (thread-drag.ts), so picking a thread up redraws nothing here.
  /** The order the sections were dragged into, the one being dragged, and where it would land. */
  const [order, setOrder] = useState<string[]>(loadSectionOrder);
  const [dragSec, setDragSec] = useState<string | null>(null);
  const [secOver, setSecOver] = useState<{ id: string; after: boolean } | null>(null);
  const [projectCtx, setProjectCtx] = useState<{ id: string; x: number; y: number } | null>(null);
  const [panelCtx, setPanelCtx] = useState<{ x: number; y: number } | null>(null);
  /** The sessions "Needs you" was closed for: hidden from it until they stop waiting and wait again. */
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(NEEDS_CLOSED_KEY) ?? "[]") as string[];
    } catch {
      return [];
    }
  });

  /** A section's label can be dragged to move the whole section. */
  const dragSection = (id: string) => ({
    draggable: true,
    title: "Drag to move this section",
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(SECTION_TYPE, id);
      e.dataTransfer.effectAllowed = "move";
      setDragSec(id);
    },
    onDragEnd: () => (setDragSec(null), setSecOver(null)),
  });

  // A link as its title shows as the address people read, "paper.design/recreate", not "https://paper.desi…" (Arun, 2026-11-17:
  // "also fix formatting problems too"): its scheme and www. take the row's room and say nothing.
  const label = (r: RecentSession) => r.alias || linkTitle(r.title);
  // The clock the snoozes and settling read, moved on once a minute so a snooze ends while the sidebar is up.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  // Snoozed and settled sessions sit in folded groups at the foot (sidebar-buckets.ts); only one that needs you or has an
  // agent working comes back by itself.
  // The pull requests your computer reads for Code Review, for a row's pull request marks.
  const { prs: github } = usePrs();
  // The sessions this list shows.
  let listed = p.recents;
  let teamTab = false;
  teamTab = useTeamTab()[0];
  // Kept fresh on every tab, so the team's session stays out of Code's list and its robots show wherever it is open.
  useTeam(p.identityForApi);
  // Which sessions are Work ones, still told apart for what deleting one does (deleteBody).
  useWorkSessions(p.identityForApi);
  // The hosted service's Crew: its sessions (your own Crew room and the rooms) kept out of Code's list.
  // Every session but a Crew room, Work ones made before Work was taken out included (Arun, 2026-11-03).
  if (isLocal()) listed = p.recents.filter((r) => !isTeamSid(r.sid));
  // Every session in the list, none put to bed (Arun, 2026-11-19: "get rid of the settled BS and stuff", "and snooze"): Snoozed and
  // Settled, folded at the foot, hid sessions that were still yours.
  const beds = { active: [...listed].sort((a, b) => b.openedAt - a.openedAt) };
  // Held in the order it stands while the pointer or the keyboard is in the list, so the row under them doesn't move as the list
  // re-sorts; a new session still goes on top, and the rest settle once they leave (Arun, 2026-10-28: "iron everything and
  // ensure we are good… any logic errors and fixes").
  const [pointerIn, setPointerIn] = useState(false);
  const flip = useFlip<HTMLDivElement>();
  const [focusIn, setFocusIn] = useState(false);
  // Needs you, then working, then the rest, within each group (owner call D); a row that moves slides there (useFlip).
  // What waits on you is what the Needs you page lists, a plan stopped short included, and not what was put off there: the group
  // left out STORM and QUESTIONS while the page listed them, and kept one put off (2026-11-04 retest).
  const needSet = p.attention.needSids;
  const unreadNow = useUnread();
  // A finished one you open keeps its place until you leave it, so it doesn't drop away under you as it stops being new (Herdr,
  // 2026-11-01). Read as it was the moment it was opened: App lets go of its unread mark just after.
  const doneHeld = useRef<{ sid: string | null; done: boolean }>({ sid: null, done: false });
  if (doneHeld.current.sid !== p.activeSid) doneHeld.current = { sid: p.activeSid, done: !!p.activeSid && unreadNow.has(p.activeSid) };
  const isDone = (sid: string) => unreadNow.has(sid) || (doneHeld.current.done && sid === doneHeld.current.sid);
  // Needs you, finished and unread, working, gone quiet (working, nothing heard in a while: crewQuiet), then the rest. Within each,
  // the one that came to stand so most recently first (Orca's smart sort, Arun 2026-11-03): a turn that just started over one
  // that has run an hour, the latest to finish over the earlier. The rest, by when you last opened them.
  const stateOf = (r: RecentSession) => (needSet.has(r.sid) ? "needs" : p.attention.working.has(r.sid) ? (crewQuiet(p.attention.crews.get(r.sid), now) ? "quiet" : "working") : isDone(r.sid) ? "done" : null);
  const keyOf = (r: RecentSession) => (stateOf(r) ? (p.attention.since.get(r.sid) ?? r.openedAt) : r.openedAt);
  const activeIds = byState([...beds.active].sort((a, b) => keyOf(b) - keyOf(a)), stateOf).map((r) => r.sid);
  // Held while the pointer or keyboard is in the list, so the row under them doesn't move; a burst of changes moves the rows once,
  // a moment after (sidebar-order.ts). New and gone rows come and go at once.
  const orderIds = useSettledOrder(activeIds, pointerIn || focusIn);
  const byId = new Map(beds.active.map((r) => [r.sid, r]));
  const sorted = orderIds.map((id) => byId.get(id)!);
  const projectIds = new Set(p.projects.map((x) => x.id));
  // Pinned ones sit in Pinned, in the order pinned, and only there (Herdr's pins, 2026-11-01).
  const pinned = sorted.filter((r) => r.pinnedAt).sort((a, b) => a.pinnedAt! - b.pinnedAt!);
  const loose = sorted.filter((r) => !r.pinnedAt && !(r.projectId && projectIds.has(r.projectId)));
  const pin = (r: RecentSession) => p.updateRecent(r.sid, r.pinnedAt ? { pinnedAt: undefined } : { pinnedAt: Date.now(), snoozedUntil: undefined, settledAt: undefined });

  const newProject = () => {
    const id = p.createProject("New project");
    setRenaming({ kind: "project", id, fresh: true });
  };

  // Drag a session onto a project (or onto Recent to unfile it). A session row's own drag (DRAG_TYPE), not the crew list's
  // (CREW_DRAG): with the crew's, no session could be dropped in a project (Arun, 2026-11-17: "i cant drag and drop the tabs into
  // say a folder"). A folded project opens once the drag rests on it (sidebar-drag.ts; Arun, 2026-11-19: "much more smoother and
  // easier"). The target is lit on the element itself (thread-drag.ts), never through state, so the list isn't redrawn as the
  // pointer moves; one the thread is already in isn't lit and takes nothing.
  const moveThread = (sid: string, to: string | undefined) => {
    const r = p.recents.find((x) => x.sid === sid);
    const patch = r && movePatch(r, to, projectIds);
    if (!patch) return false;
    p.updateRecent(sid, patch);
    if (to && p.projects.find((x) => x.id === to)?.collapsed) p.updateProject(to, { collapsed: false });
    return true;
  };
  const takes = (target: string | null) => {
    const c = carriedThread();
    const r = c && p.recents.find((x) => x.sid === c.sid);
    return !!r && !!movePatch(r, target ?? undefined, projectIds);
  };
  const dropZone = (target: string | null, folded = false) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE) || !takes(target)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      lightTarget(e.currentTarget);
      if (target) springHover(`project:${target}`, folded, () => p.updateProject(target, { collapsed: false }));
    },
    onDragLeave: (e: DragEvent) => {
      if (leftFor(e)) (lit() === e.currentTarget && lightTarget(null), target && springCancel(`project:${target}`));
    },
    onDrop: (e: DragEvent) => {
      const sid = e.dataTransfer.getData(DRAG_TYPE);
      lightTarget(null);
      springCancel();
      if (!sid) return;
      e.preventDefault();
      moveThread(sid, target ?? undefined);
    },
  });
  // Dropped on New project: a project made with the session in it, its name ready to type (newProject).
  const newProjectZone = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      lightTarget(e.currentTarget);
    },
    onDragLeave: (e: DragEvent) => leftFor(e) && lit() === e.currentTarget && lightTarget(null),
    onDrop: (e: DragEvent) => {
      const sid = e.dataTransfer.getData(DRAG_TYPE);
      lightTarget(null);
      if (!sid) return;
      e.preventDefault();
      const id = p.createProject("New project");
      p.updateRecent(sid, { projectId: id, pinnedAt: undefined });
      setRenaming({ kind: "project", id, fresh: true });
    },
  };
  // Pinned is the one group with an order of its own: a pinned row dropped on another lands above or below it, as the line drawn
  // there says.
  const pinRowAt = (e: DragEvent) => {
    const row = (e.target as Element).closest<HTMLElement>(".dass-row[data-sid]");
    const c = carriedThread();
    if (!row || !c?.pinned || row.dataset.sid === c.sid) return null;
    const b = row.getBoundingClientRect();
    return { row, onto: row.dataset.sid!, after: e.clientY > b.top + b.height / 2 };
  };
  // A folder's card takes a thread too, asked first: the thread's agent starts again in that folder (thread-drag.ts askFolderMove,
  // folder-move.ts), and it is filed there, out of a project or Pinned as a move into a project is. Not a thread already there,
  // nor one at work now (its card isn't lit for it, its menu's folders greyed); on this computer only.
  const moveToFolder = (r: RecentSession, to: string) =>
    void askFolderMove({ get: (u, init) => api(p.identityForApi, u, init), sid: r.sid, invite: r.invite, title: label(r), to, ask, say: sayNotice, done: (repos) => repos?.length && p.updateRecent(r.sid, { repos, projectId: undefined, pinnedAt: undefined }) });
  const folderTakes = (key: string, to: string | undefined, r: RecentSession | undefined) => !!to && !!r && isLocal() && r.role === "owner" && homeKey(r) !== key && !p.attention.working.has(r.sid);
  const folderZone = (key: string, to: string | undefined) => ({
    onDragOver: (e: DragEvent) => {
      const c = carriedThread();
      if (!e.dataTransfer.types.includes(DRAG_TYPE) || !folderTakes(key, to, c ? p.recents.find((x) => x.sid === c.sid) : undefined)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      lightTarget(e.currentTarget);
    },
    onDragLeave: (e: DragEvent) => leftFor(e) && lit() === e.currentTarget && lightTarget(null),
    onDrop: (e: DragEvent) => {
      const r = p.recents.find((x) => x.sid === e.dataTransfer.getData(DRAG_TYPE));
      lightTarget(null);
      if (!folderTakes(key, to, r)) return;
      e.preventDefault();
      moveToFolder(r!, to!);
    },
  });
  const pinZone = {
    onDragOver: (e: DragEvent) => {
      const at = e.dataTransfer.types.includes(DRAG_TYPE) ? pinRowAt(e) : null;
      if (!at || pinnedAtFor(pinned, carriedThread()!.sid, at.onto, at.after) === null) return void (lit()?.closest(".sb-pin-zone") && lightTarget(null));
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      lightTarget(at.row, at.after ? "after" : "before");
    },
    onDragLeave: (e: DragEvent) => leftFor(e) && lit()?.closest(".sb-pin-zone") && lightTarget(null),
    onDrop: (e: DragEvent) => {
      const at = pinRowAt(e);
      const sid = carriedThread()?.sid;
      lightTarget(null);
      if (!at || !sid) return;
      const t = pinnedAtFor(pinned, sid, at.onto, at.after);
      if (t === null) return;
      e.preventDefault();
      p.updateRecent(sid, { pinnedAt: t });
    },
  };

  /**
   * Renamed here: its owner renames the session itself, for everyone and everywhere it shows (the header, the tab, ⌘K, Search,
   * the server), as the header's rename does; anyone else, who may not, gives it a name of their own in this list (2026-10-27
   * QA: the sidebar's rename was only ever that name of one's own). Refused, the name stays as one's own.
   */
  const renameSession = async (r: RecentSession, name: string) => {
    const title = name.trim();
    if (!title || title === (r.alias || r.title)) return;
    if (r.role !== "owner") return p.updateRecent(r.sid, { alias: title });
    p.updateRecent(r.sid, { title, alias: undefined });
    try {
      const done = await api<{ title: string }>(p.identity, `/api/sessions/${encodeURIComponent(r.sid)}/title?invite=${encodeURIComponent(r.invite)}`, { method: "POST", body: JSON.stringify({ title }) });
      if (done.title && done.title !== title) p.updateRecent(r.sid, { title: done.title });
    } catch {
      p.updateRecent(r.sid, { title: r.title, alias: title });
    }
  };

  /**
   * The pull requests a session opened, in its menu and on right-click (Arun, 2026-11-02: "be able to open the PR or merge etc
   * too with right click or the dropdown"): each opens on GitHub, and one ready to merge has Merge at its end, asked first, done
   * as Code Review does it (squash, through this computer's GitHub login). Newest first, four at most; the badge has them all.
   */
  const prItems = (sid: string): MenuItem[] => {
    const urls = [...(p.attention.prs.get(sid)?.urls ?? [])].reverse();
    if (!urls.length) return [];
    const known = new Map([...(github?.merged ?? []), ...(github?.review ?? []), ...(github?.mine ?? [])].map((x) => [x.url, x]));
    const merge = (pr: NonNullable<ReturnType<typeof known.get>>) =>
      ask({
        title: `Squash and merge #${pr.number}?`,
        body: `${pr.title} goes into ${pr.base || "its base branch"} in ${pr.repo}. This can't be undone from here.`,
        action: "Squash and merge",
        danger: false,
        onConfirm: () =>
          void hostApi<{ note?: string }>(p.identityForApi, "/api/runner/pr.act", { method: "POST", body: JSON.stringify({ url: pr.url, action: "merge", method: "squash", head: pr.head, id: pr.id }) }).then(
            (r) => sayNotice(r.note ?? `Merged #${pr.number}.`),
            (e: Error) => sayNotice(`Couldn't merge #${pr.number}: ${e.message}`),
          ),
      });
    return [
      { heading: urls.length === 1 ? "Pull request" : "Pull requests" },
      ...urls.slice(0, 4).map((url): MenuItem => {
        const pr = known.get(url);
        const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
        const where = m ? `${m[1]} #${m[2]}` : url;
        const isMerged = !!pr && (!!pr.mergedAt || (github?.merged ?? []).some((x) => x.url === url));
        const ready = !!pr && !isMerged && !pr.draft && pr.mergeable !== false;
        // A pull request as GitHub draws it (Arun, 2026-12-06: "design this better please"): its mark in its state's colour, the
        // title on one line, then number, repo and state; one ready to merge says Merge in words at its end.
        const state = isMerged ? "merged" : pr?.draft ? "draft" : "open";
        const repo = m ? m[1]!.split("/")[1] : "";
        return {
          label: pr?.title ?? where,
          title: pr?.title ?? url,
          mark: <Icon name={isMerged ? "gitMerge" : "gitPullRequest"} size={16} className={`menu-pr-mark ${state}`} />,
          sub: [m ? `#${m[2]}` : "", repo, isMerged ? "Merged" : pr?.draft ? "Draft" : "Open"].filter(Boolean).join(" · "),
          onSelect: () => openOutside(url),
          ...(ready ? { action: { icon: "gitMerge" as const, text: "Merge", label: `Squash and merge #${pr!.number}`, onSelect: () => merge(pr!) } } : {}),
        };
      }),
      { heading: "Session" },
    ];
  };
  const chatMenu = (r: RecentSession): MenuItem[] => [
    ...prItems(r.sid),
    // In a window of its own (session-window.ts), ⌘⇧N on the open one: the desktop app refused the tab this used to open.
    { label: "Open in new window", icon: "external", ...(r.sid === p.activeSid ? { hint: "⌘⇧N" } : {}), onSelect: () => openSessionWindow(r.sid, r.invite) },
    // Said in the app's notice, not an alert that froze the page; and not offered where it can't be done (Arun, 2026-10-28: "TEST EVERYTHING… EVERY INTERACTION, EVERY VISUAL").
    canFork(p.attention.crews.get(r.sid), isLocal()) ? { label: "Fork session", icon: "gitFork", onSelect: () => void forkSession(r.sid, r.invite).then((e) => e && sayNotice(e)) } : null,
    // The rest handed on, to your crew or a crew room (Code and Crew, connected, 2026-11-13).
    isLocal() && r.role !== "viewer" ? { label: "Keep this going", icon: "handoff" as const, onSelect: () => openKeepGoing({ sid: r.sid, invite: r.invite }) } : null,
    // Its coding agent moved to another of your computers, its work carried (continue-on.ts, spec 21).
    isLocal() && r.role !== "viewer" && hasOtherComputers() ? { label: "Continue on…", icon: "monitor" as const, onSelect: () => {}, submenu: () => continueOnItems(r.sid) } : null,
    // Park it (park.ts, spec 26 item 9): it waits on Home with its branch, folder and draft; a new chat for the urgent thing opens.
    isLocal() && r.role !== "viewer"
      ? r.park
        ? { label: "Resume", icon: "play" as const, sub: "Parked", onSelect: () => void parkActions().then((m) => m.resumeChat(r)) }
        : { label: "Park", icon: "pause" as const, sub: "Come back to it from Home", onSelect: () => void parkActions().then((m) => (m.parkChat(r), p.onNew(r.projectId))) }
      : null,
    { label: "Rename session", icon: "pencil", onSelect: () => setRenaming({ kind: "session", id: r.sid }) },
    // New again on every device, as a mail list's "Mark as unread" (Herdr's most-asked-for, 2026-11-01): its last finished turn unread.
    r.sid !== p.activeSid && !unreadNow.has(r.sid) ? { label: "Mark as unread", icon: "mail", onSelect: () => (markUnread([r.sid]), void api(p.identityForApi, `/api/sessions/${encodeURIComponent(r.sid)}/unread`, { method: "POST" }).catch(() => {})) } : null,
    { label: r.pinnedAt ? "Unpin" : "Pin to top", icon: "pin", onSelect: () => pin(r) },
    r.alias ? { label: "Use the original title", icon: "refresh", onSelect: () => p.updateRecent(r.sid, { alias: undefined }) } : null,
    // Its projects one level in, the keyboard's way to what a drag does (thread-drag.ts): → or Enter opens them, ← comes back.
    {
      label: "Move to project",
      icon: "folder",
      onSelect: () => {},
      submenu: () => [
        ...p.projects.map((proj): MenuItem => ({ label: proj.name, icon: "folder", checked: r.projectId === proj.id, onSelect: () => void moveThread(r.sid, proj.id) })),
        {
          label: "New project",
          icon: "plus",
          onSelect: () => {
            const id = p.createProject("New project");
            p.updateRecent(r.sid, { projectId: id, pinnedAt: undefined });
            setRenaming({ kind: "project", id, fresh: true });
          },
        },
        r.projectId && projectIds.has(r.projectId) ? { label: "Remove from project", icon: "x", onSelect: () => void moveThread(r.sid, undefined) } : null,
      ],
    },
    // The folders' cards, the keyboard's way to a drop on one: asked first, the same as a drop (folder-move.ts).
    isLocal() && r.role === "owner"
      ? {
          label: "Move to folder",
          icon: "folderOpen" as const,
          onSelect: () => {},
          submenu: () => {
            const cards = repoGroups.map((g) => ({ g, to: capFolder(g.chats) })).filter((x) => x.to && x.g.key !== homeKey(r));
            const busy = p.attention.working.has(r.sid);
            return cards.length
              ? cards.map(({ g, to }): MenuItem => ({ label: folderName({ name: g.name, path: "" }), icon: "folder", ...(busy ? { disabled: true, sub: "Working now: move it once it finishes" } : { sub: to }), onSelect: () => moveToFolder(r, to!) }))
              : [{ label: "No other folders yet", icon: "folder", disabled: true, onSelect: () => {} }];
          },
        }
      : null,
    // Up with the session's own actions, in sight without scrolling (Arun, 2026-11-11: "make it easy to delete the session like it
    // needs to be visible and not have to scroll"); it still asks before it deletes.
    { heading: "" },
    // Yours to delete: gone for everyone in it, with its history and files. Anyone else's only leaves your list.
    r.role === "owner"
      ? {
          label: "Delete session",
          icon: "trash",
          danger: true,
          onSelect: () =>
            ask({
              title: `Delete ${r.alias || r.title || "this session"}?`,
              body: deleteBody(r),
              action: "Delete session",
              onConfirm: () => void p.deleteSession(r.sid).then((e) => e && sayNotice(e)),
            }),
        }
      : { label: "Remove from recents", icon: "x", onSelect: () => p.removeRecent(r.sid) },
  ];

  const projectMenu = (proj: Project, count: number): MenuItem[] => [
    { label: isLocal() ? "New thread here" : "New session here", icon: "plus", onSelect: () => p.onNew(proj.id) },
    { label: "Rename", icon: "pencil", onSelect: () => setRenaming({ kind: "project", id: proj.id }) },
    // Every project you made can have a Captain, folder or not (Arun, 2026-12-05: "Build it", projects + Captains mock).
    ...((): MenuItem[] => {
      if (!isLocal()) return [];
      const m = captainOf(proj);
      return m
        ? [{ label: "Open its Captain", icon: "rocket", onSelect: () => dispatchEvent(new CustomEvent("friday:captain", { detail: m.id })) }]
        : [{ label: "Add a Captain", icon: "rocket", onSelect: () => startCaptain(proj) }];
    })(),
    { heading: "" },
    {
      label: "Delete project",
      icon: "trash",
      danger: true,
      hint: count ? "keeps sessions" : undefined,
      onSelect: () => ask({ title: `Delete ${proj.name}?`, body: count ? "Its sessions go back to Recent." : undefined, action: "Delete project", onConfirm: () => p.deleteProject(proj.id) }),
    },
  ];

  // A project you made and its Captain (Arun, 2026-12-05: "Build it", projects + Captains mock): its folder is the one picked for it,
  // else its threads' own; its Captain the one added from it, else the one in that folder.
  const projFolder = (proj: Project) => proj.folder ?? capFolder(sorted.filter((r) => r.projectId === proj.id));
  const captainOf = (proj: Project) => managerFor(mgr.managers, { projectId: proj.id, folder: projFolder(proj) }, liveIds);
  /** Its Captain added in its folder, kept on it; with none yet, asked where it lives first, under its card's head. */
  const startCaptain = (proj: Project, from?: Element | null) => {
    const folder = projFolder(proj);
    if (folder) {
      if (!proj.folder) p.updateProject(proj.id, { folder });
      return void addCaptain(proj.name, folder, proj.id, proj.id);
    }
    // Under its head, a little in from the tile, as the mock has it; opened from its ⋯ or a right-click as from its rocket.
    const head = (from?.closest("[data-proj-head]") ?? document.querySelector(`[data-proj-head="${CSS.escape(proj.id)}"]`))?.getBoundingClientRect();
    if (head) setWhere({ id: proj.id, x: head.left + 88, y: head.bottom + 6 });
  };
  /** The folder picked for it, kept, then its Captain there. */
  const liveIn = (proj: Project, folder: string) => {
    p.updateProject(proj.id, { folder });
    void addCaptain(proj.name, folder, proj.id, proj.id);
  };
  /** "Where does it live?": a folder of yours, a new one in ~/Friday/Projects, or one of the folders you worked in lately. */
  const whereMenu = (proj: Project): MenuItem[] => {
    const seen = new Set<string>();
    const recent: { name: string; folder: string }[] = [];
    const offer = (name: string, folder: string) => {
      const k = normFolder(folder);
      if (seen.has(k) || isCopyFolder(folder) || managerFor(mgr.managers, { folder }, liveIds)) return;
      seen.add(k);
      recent.push({ name, folder });
    };
    for (const r of sorted) for (const u of r.repos ?? []) if (u.path) offer(u.name, u.path);
    for (const f of loadRecentFolders()) offer(baseWord(f), f);
    const pick = window.fridayDesktop?.pickFolder;
    return [
      { heading: `Where does ${proj.name} live?` },
      pick && {
        label: "Choose a folder…",
        icon: "folder",
        onSelect: () => void pick().then((f) => f && liveIn(proj, f), () => sayNotice("The folder picker didn't open. Try again.")),
      },
      {
        label: "Make a new one",
        icon: "folderPlus",
        after: <span className="sb-where-at">~/Friday/Projects</span>,
        onSelect: () =>
          void hostApi<{ folder: string }>(p.identityForApi, "/api/runner/folder.new", { method: "POST", body: JSON.stringify({ name: proj.name }) }).then(
            (r) => liveIn(proj, r.folder),
            (e: Error) => sayNotice(`Couldn't make a folder for ${proj.name}: ${e.message}`),
          ),
      },
      ...(recent.length ? [{ heading: "" }, { heading: "Recent" }, ...recent.slice(0, 5).map((x): MenuItem => ({ label: folderName({ name: x.name, path: "" }), title: x.folder, mark: <RepoTile name={folderName({ name: x.name, path: "" })} />, onSelect: () => liveIn(proj, x.folder) }))] : []),
    ];
  };

  // What a row's clicks do, now: a row drawn again only when what it shows changes (ChatRow's memo) still acts on today's list.
  const act = useRef({ open: p.onOpen, rename: renameSession, pickWith, pin, chatMenu });
  act.current = { open: p.onOpen, rename: renameSession, pickWith, pin, chatMenu };
  const row = (r: RecentSession, compact = false, quiet?: string, group?: string, linkedFrom?: string) => (
    <ChatRow
      key={linkedFrom ? `linked:${r.sid}` : r.sid}
      {...(linkedFrom ? { linkedFrom } : {})}
      r={r}
      {...(quiet ? { quiet } : {})}
      me={p.identity.name}
      active={r.sid === p.activeSid}
      renaming={renaming?.kind === "session" && renaming.id === r.sid}
      label={label(r)}
      compact={compact}
      onOpen={() => act.current.open(r)}
      onRename={(name) => {
        setRenaming(null);
        void act.current.rename(r, name);
      }}
      onCancelRename={() => setRenaming(null)}
      working={p.attention.working.get(r.sid) ?? null}
      needs={p.attention.items.find((i) => i.sid === r.sid) ?? null}
      waiting={p.attention.needSids.has(r.sid)}
      preview={p.attention.previews.get(r.sid) ?? null}
      summary={p.attention.summaries.get(r.sid) ?? null}
      crew={p.attention.crews.get(r.sid) ?? null}
      since={p.attention.since.get(r.sid)}
      prs={p.attention.prs.get(r.sid)?.urls ?? NO_PRS}
      pr={p.attention.prs.get(r.sid) ?? null}
      facts={p.attention.facts.get(r.sid) ?? null}
      picked={picked.has(r.sid)}
      onPick={(e) => act.current.pickWith(e, r.sid)}
      onPin={() => act.current.pin(r)}
      menu={() => act.current.chatMenu(r)}
      inCard={!!group}
    />
  );

  // Sessions waiting on you, pulled to the top: what needs you first (Dass: "what needs you rises"). Closed with its ×, it
  // stays closed for the ones waiting then, and comes back with any session that starts waiting after (Arun, 2026-10-20).
  const needsIds = [...needSet];
  const needing = needsIds.flatMap((sid) => sorted.filter((r) => r.sid === sid)).filter((r) => !dismissed.includes(r.sid));
  // Said once: a session in Needs you leaves its own group (pinned, project, folder or Recent) while it waits, and goes back
  // when it stops waiting or Needs you is closed (audit CODE-1 B, Arun 2026-11-04).
  const inNeeds = new Set(needing.map((r) => r.sid));
  const pinnedShown = pinned.filter((r) => !inNeeds.has(r.sid));
  // A closed session that has stopped waiting is forgotten, so the next time it waits it shows again.
  const waitingKey = needsIds.join(",");
  // Not before the first look has answered: until then nothing reads as waiting, and every closed one was forgotten on a reload (Arun, 2026-10-28: "TEST EVERYTHING… EVERY INTERACTION, EVERY VISUAL").
  useEffect(() => {
    if (!p.attention.loaded || !dismissed.some((sid) => !needsIds.includes(sid))) return;
    const kept = dismissed.filter((sid) => needsIds.includes(sid));
    setDismissed(kept);
    try {
      localStorage.setItem(NEEDS_CLOSED_KEY, JSON.stringify(kept));
    } catch {
      /* a preference */
    }
  }, [waitingKey, p.attention.loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const dismissNeeds = () => {
    const next = [...new Set([...dismissed.filter((sid) => needsIds.includes(sid)), ...needsIds])];
    setDismissed(next);
    try {
      localStorage.setItem(NEEDS_CLOSED_KEY, JSON.stringify(next));
    } catch {
      /* a preference */
    }
  };

  // A thread that works in more than one repo (a multi-repo session, or lanes in different folders) is filed under its first, its
  // home, and listed under each of the others too, as a linked row at the end of that repo's card (Arun, 2026-11-30, mock B). Not
  // while it waits in Needs you, where it shows once.
  // Cards are keyed by repo and folder, not by name alone: two repos called "web" in different folders are two cards, each with its
  // own Captain (Arun, 2026-12-05: "Build it", projects + Captains mock). One folder by a name keeps the name as its key.
  const cardOf = repoKeyer(sorted);
  const homeKey = (r: RecentSession) => (r.repos?.[0] ? cardOf(r.repos[0]) : "");
  const linkedBy = new Map<string, RecentSession[]>();
  for (const r of sorted) {
    const home = r.repos?.[0];
    // A thread an agent opened is its opener's project's: its own folders are its detail, not rows on other cards.
    if (!home || inNeeds.has(r.sid) || r.openedFrom) continue;
    for (const u of r.repos!.slice(1)) {
      if (u.made || cardOf(u) === cardOf(home)) continue;
      const l = linkedBy.get(cardOf(u)) ?? [];
      if (!l.includes(r)) l.push(r);
      linkedBy.set(cardOf(u), l);
    }
  }
  // Sessions that work in a repo are filed under its card, not under Recent. Projects win.
  const repoGroups = (() => {
    const by = new Map<string, { key: string; name: string; chats: RecentSession[] }>();
    for (const r of loose) {
      if (inNeeds.has(r.sid)) continue;
      const u = r.repos?.[0];
      if (!u) continue;
      const g = by.get(cardOf(u)) ?? { key: cardOf(u), name: u.name, chats: [] };
      g.chats.push(r);
      by.set(cardOf(u), g);
    }
    // A folder Friday made for one session ("ask-clean-out-folder-2") is no group of its own: its session stays in Recent until a
    // second one works there (audit CODE-20 A, Arun 2026-11-04: one-session groups with letter tiles fragmented the list).
    // A repo whose only threads started elsewhere still has its card, holding their linked rows.
    for (const key of linkedBy.keys()) if (!by.has(key)) by.set(key, { key, name: keyName(key), chats: [] });
    return [...by.values()].filter((g) => (g.chats.length === 0 ? linkedBy.has(g.key) : g.chats.length > 1 || !g.chats[0]!.repos?.[0]?.made));
  })();
  const filed = new Set(repoGroups.flatMap((g) => g.chats.map((c) => c.sid)));
  // Each folder's project as its Manager reads it: where it is, how many threads run there, how many wait on you.
  // Every project with a thread, those whose threads all wait in Needs you included: they leave the project's card for Needs you,
  // and the Captains bar said "Pick a project folder first" with none left (2026-11-28). A folder Friday made is a project too.
  const mgrGroups = (() => {
    const by = new Map<string, { key: string; name: string; chats: RecentSession[] }>(repoGroups.map((g) => [g.key, { key: g.key, name: g.name, chats: [...g.chats] }]));
    for (const r of loose) {
      const u = r.repos?.[0];
      if (!u || !inNeeds.has(r.sid)) continue;
      const g = by.get(cardOf(u)) ?? { key: cardOf(u), name: u.name, chats: [] };
      g.chats.push(r);
      by.set(cardOf(u), g);
    }
    return [...by.values()];
  })();
  const mgrProjects = new Map<string, ManagedProject>(
    mgrGroups
      .map((g) => ({ g, folder: capFolder(g.chats) ?? "" }))
      .filter((x) => x.folder)
      .map(({ g, folder }) => [g.key, { name: g.name, folder, running: g.chats.filter((c) => p.attention.working.has(c.sid)).length, needs: loose.filter((c) => needSet.has(c.sid) && homeKey(c) === g.key).length }]),
  );
  // The faint parent folder after a name two shown projects share ("web  acme"), only then.
  const dupWord = sameNameWord([
    ...repoGroups.map((g) => ({ name: folderName({ name: g.name, path: "" }), folder: mgrProjects.get(g.key)?.folder ?? capFolder(g.chats) })),
    ...p.projects.map((x) => ({ name: x.name, folder: projFolder(x) })),
  ]);
  const unfiled = loose.filter((r) => !filed.has(r.sid) && !inNeeds.has(r.sid));

  const blocks = new Map<string, ReactNode>();
  if (p.projects.length > 0)
    blocks.set(
      "projects",
      // Each project as its own named group, with no "Projects" heading over them (Arun, 2026-11-19: "get rid of this extra
      // projects thing ... since there is already the named project there"). A new one: right-click the list, a session's Move to
      // project, or a session dropped on New project.
      <div className="flex flex-col gap-px">
        {p.projects.map((proj) => {
          const items = sorted.filter((r) => r.projectId === proj.id && !r.pinnedAt && !inNeeds.has(r.sid));
          // The new session about to go in it (its "New session here"): drawn in it, so it's plain where it will go (Arun, 2026-10-28: "TEST EVERYTHING… EVERY INTERACTION, EVERY VISUAL").
          const draft = p.draftProject === proj.id;
          const open = !proj.collapsed || draft;
          const isRenaming = renaming?.kind === "project" && renaming.id === proj.id;
          // Its Captain's band across the card's top, as a repo's card has (Arun, 2026-12-05: "Build it", projects + Captains mock).
          const cap = isLocal() ? captainOf(proj) : null;
          const capProject: ManagedProject | undefined = cap ? { name: proj.name, folder: cap.project.folder, running: items.filter((c) => p.attention.working.has(c.sid)).length, needs: sorted.filter((r) => r.projectId === proj.id && needSet.has(r.sid)).length } : undefined;
          const word = dupWord({ name: proj.name, folder: projFolder(proj) });
          return (
            <div key={proj.id} className="sb-card sb-proj-card" data-folded={!open || undefined} {...dropZone(proj.id, !open)}>
              {cap && (
                <Fold open={open}>
                  <ManagerPopover m={cap} p={capProject} api={mgr} open={mgrOpen === `line:${cap.id}`} onOpenChange={(v) => setMgrOpen(v ? `line:${cap.id}` : null)}>
                    <CaptainStrip m={cap} p={capProject} />
                  </ManagerPopover>
                </Fold>
              )}
              <div
                data-proj-head={proj.id}
                data-menu={where?.id === proj.id || undefined}
                className="dass-row flex-row items-center"
                role="button"
                tabIndex={0}
                aria-expanded={open}
                onClick={() => !isRenaming && p.updateProject(proj.id, { collapsed: !proj.collapsed })}
                onKeyDown={(e) => activates(e) && !isRenaming && p.updateProject(proj.id, { collapsed: !proj.collapsed })}
                onDoubleClick={() => setRenaming({ kind: "project", id: proj.id })}
                onContextMenu={(e) => {
                  if (isRenaming) return;
                  e.preventDefault();
                  setProjectCtx({ id: proj.id, x: e.clientX, y: e.clientY });
                }}
              >
                <span className="sb-proj-mark" aria-hidden>
                  <Icon name={open ? "folderOpen" : "folder"} size={13} />
                </span>
                {isRenaming ? (
                  <InlineEdit
                    value={proj.name}
                    maxLength={40}
                    onSave={(name) => {
                      p.updateProject(proj.id, { name });
                      setRenaming(null);
                    }}
                    onCancel={() => {
                      // Escape on a project just made takes it away again: it had stayed as "New project" (Arun, 2026-10-28: "TEST EVERYTHING… EVERY INTERACTION, EVERY VISUAL").
                      if (renaming?.fresh && !items.length) p.deleteProject(proj.id);
                      setRenaming(null);
                    }}
                  />
                ) : (
                  <span className="dass-row-title flex-none! max-w-[70%]" title={proj.folder ?? proj.name}>
                    {proj.name}
                  </span>
                )}
                {word && !isRenaming && <span className="sb-dup-word">{word}</span>}
                <ChevronRightIcon className={`sb-fold-chev size-3 shrink-0 ${open ? "rotate-90" : ""}`} />
                {/* Its count at the right, as every card's (Arun, 2026-11-19: "move the numbers ... on the right of section too"); folded,
                    the most pressing state as a chip; under the pointer, New thread and ⋯ in their place. */}
                <span className="sb-proj-end">
                  {!open && <GroupState words working={items.filter((c) => p.attention.working.has(c.sid)).length} needs={sorted.filter((r) => r.projectId === proj.id && needSet.has(r.sid)).length} />}
                  {!isRenaming && items.length > 0 && <span className="sb-group-count tabular-nums">{items.length}</span>}
                <span className="dass-row-act">
                  {isLocal() && !cap && (
                    <button
                      type="button"
                      className="dass-rail-btn size-6"
                      title={`Add a Captain to ${proj.name}`}
                      aria-label={`Add a Captain to ${proj.name}`}
                      data-testid="sb-add-captain"
                      disabled={capAdding === proj.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        startCaptain(proj, e.currentTarget);
                      }}
                    >
                      <Icon name="rocket" size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="dass-rail-btn size-6"
                    aria-label={`${isLocal() ? "New thread" : "New session"} in ${proj.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      p.onNew(proj.id);
                    }}
                  >
                    <PlusIcon className="size-3.5" />
                  </button>
                  <MenuButton label={`${proj.name} actions`} items={() => projectMenu(proj, items.length)} />
                </span>
                </span>
              </div>
              <Fold open={open}>
                <>
                {!isRenaming && <div className="sb-card-facts"><ProjectFacts chats={items} facts={p.attention.facts} prs={p.attention.prs} /></div>}
                {/* Nothing in it yet: one dashed slot with New thread, so the card isn't just a name (Arun, 2026-11-27, the mock). */}
                {items.length === 0 && !draft ? (
                  <div className="sb-card-empty">
                    <span>Start the first one here</span>
                    <button type="button" onClick={() => p.onNew(proj.id)}>
                      <PlusIcon aria-hidden />
                      {isLocal() ? "New thread" : "New session"}
                    </button>
                  </div>
                ) : (
                <div className="sb-tree flex flex-col gap-px">
                  {draft && (
                    <div className="dass-row" data-active="true" aria-current="page">
                      <div className="flex items-center gap-2">
                        <span className="dass-dot" data-state="idle" />
                        <span className="dass-row-title">{isLocal() ? "New thread" : "New session"}</span>
                        <span className="chip-mini">Draft</span>
                      </div>
                    </div>
                  )}
                  {/* A project you made can hold threads from several folders, so its rows still say theirs. */}
                  <CardRows rows={items} row={(r) => row(r)} active={p.activeSid} />
                </div>
                )}
                </>
              </Fold>
            </div>
          );
        })}
      </div>,
    );
  for (const g of repoGroups) {
    const id = `repo:${g.key}`;
    const mp = mgrProjects.get(g.key);
    // Its Captain: the one in its folder, never one that belongs to a project you made (Arun, 2026-12-05: "Build it").
    const cap = mp ? managerFor(mgr.managers, { folder: mp.folder }, liveIds) : null;
    const shown = folderName({ name: g.name, path: "" });
    const word = dupWord({ name: shown, folder: mp?.folder ?? capFolder(g.chats) });
    blocks.set(
      id,
      <div className="sb-folder-drop" {...folderZone(g.key, capFolder(g.chats))}>
      <Group
        label={
          <>
            {/* A coding app's scratch folder by a person's name for it, not "scratch-2026-11-03-c0317b" (Arun's e2e pass, 2026-11-04). */}
            <RepoTile name={shown} />
            <span className="truncate normal-case tracking-normal">{shown}</span>
            {word && <span className="sb-dup-word">{word}</span>}
          </>
        }
        fold={id}
        count={g.chats.length || undefined}
        status={<GroupState words working={g.chats.filter((c) => p.attention.working.has(c.sid)).length} needs={loose.filter((c) => needSet.has(c.sid) && homeKey(c) === g.key).length} />}
        drag={dragSection(id)}
        facts={<ProjectFacts chats={g.chats} linked={linkedBy.get(g.key)?.length ?? 0} facts={p.attention.facts} prs={p.attention.prs} />}
        strip={(() => {
          // Its Captain's strip (Arun, 2026-11-24: the B layout, "maybe i want this layout design", then "B strip, keep the bar").
          if (!cap) return undefined;
          return (
            <ManagerPopover m={cap} p={mp} api={mgr} open={mgrOpen === `line:${cap.id}`} onOpenChange={(v) => setMgrOpen(v ? `line:${cap.id}` : null)}>
              <CaptainStrip m={cap} p={mp} />
            </ManagerPopover>
          );
        })()}
        className={isLocal() && g.chats.some((c) => c.repos?.[0]?.path) ? "sb-repo-group" : ""}
        action={
          isLocal() && g.chats.some((c) => c.repos?.[0]?.path) ? (
            <>
            {/* Its rocket while its folder has no Captain at all: one in it that belongs to a project you made is that folder's. */}
            {!!mp && !!capFolder(g.chats) && !mgr.managers.some((m) => normFolder(m.project.folder) === normFolder(mp.folder)) && (
              <SidebarGroupAction
                title={`Add a Captain to ${shown}`}
                aria-label={`Add a Captain to ${shown}`}
                className="sb-thr-add sb-cap-add top-1"
                disabled={capAdding === g.key}
                data-testid="sb-add-captain"
                onClick={() => void addCaptain(g.name, capFolder(g.chats)!, g.key)}
              >
                <Icon name="rocket" size={14} />
              </SidebarGroupAction>
            )}
            <SidebarGroupAction
              title={`New thread in ${shown} (${/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘N" : "Ctrl+N"})`}
              className="sb-thr-add top-1"
              onClick={() => {
                // The newest of its threads, with New thread open in its header.
                const to = [...g.chats].filter((c) => c.repos?.[0]?.path).sort((a, b) => b.openedAt - a.openedAt)[0]!;
                // Open already: its tabs take it now.
                if (to.sid === p.activeSid) return void dispatchEvent(new CustomEvent(NEW_THREAD, { detail: { handled: false } }));
                try {
                  sessionStorage.setItem(NEW_THREAD_ON_OPEN, to.sid);
                } catch {
                  /* it opens without */
                }
                p.onOpen(to);
              }}
            >
              <Icon name="plus" size={14} />
            </SidebarGroupAction>
            </>
          ) : undefined
        }
      >
        <CardRows rows={g.chats} row={(x) => row(x, false, undefined, g.key)} active={p.activeSid} />
        {(linkedBy.get(g.key) ?? []).map((x) => row(x, false, undefined, g.key, folderName({ name: x.repos![0]!.name, path: "" })))}
      </Group>
      </div>,
    );
  }
  // Sessions there are, in a folder's group or waiting in Needs you: an empty Recent is then left out, never "Sessions you start or
  // join appear here" under three of them (audit e2e, Arun 2026-11-04).
  const elsewhere = repoGroups.length > 0 || inNeeds.size > 0;
  blocks.set(
    "recent",
    <div className="sb-recent-drop rounded-lg" data-idle-hidden={(unfiled.length === 0 && elsewhere) || undefined} {...dropZone(null)}>
      <Group label="Recent" fold="recent" count={unfiled.length || undefined} status={<GroupState working={unfiled.filter((c) => p.attention.working.has(c.sid)).length} />} drag={dragSection("recent")}>
        {unfiled.length === 0 && !elsewhere ? <p className="px-2 py-1 text-xs text-[var(--text-muted)]">Sessions you start or join appear here.</p> : unfiled.map((x) => row(x))}
      </Group>
    </div>,
  );
  const newProjectTarget = (
    <div className="sb-drop-new" {...newProjectZone}>
      <PlusIcon aria-hidden="true" />
      <span>New project</span>
    </div>
  );
  const defaults = [...(p.projects.length ? ["projects"] : []), ...repoGroups.map((g) => `repo:${g.key}`), "recent"];
  const ids = order.filter((id) => defaults.includes(id));
  for (const id of defaults) if (!ids.includes(id)) ids.splice(id !== "recent" && ids.includes("recent") ? ids.indexOf("recent") : ids.length, 0, id);
  const move = (id: string, onto: string, after: boolean) => {
    if (id === onto) return;
    const rest = ids.filter((x) => x !== id);
    rest.splice(rest.indexOf(onto) + (after ? 1 : 0), 0, id);
    setOrder(rest);
    saveSectionOrder(rest);
  };

  // The Team tab (Teammates.tsx): the sidebar is the team, not the sessions.
  if (teamTab && !isLocal()) return <div className="sb-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1"><SidebarTeammates identity={p.identityForApi} onOpen={p.onOpen} activeSid={p.activeSid} needs={p.attention.items} marks={p.attention.needs} /></div>;
  return (
    <div
      ref={flip}
      className="sb-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1"
      onPointerEnter={() => setPointerIn(true)}
      // Not as a drag starts: Chromium ends the pointer then (pointercancel, then leave), and the list re-sorted under the thread being
      // carried. Picked up, its button is still down; let go outside the list, the order is let go then.
      onPointerLeave={(e) => !e.buttons && setPointerIn(false)}
      onDragEnd={(e) => !e.currentTarget.contains(document.elementFromPoint(e.clientX, e.clientY)) && setPointerIn(false)}
      onFocus={() => setFocusIn(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFocusIn(false)}
      onContextMenu={(e) => {
        if (e.isDefaultPrevented()) return;
        e.preventDefault();
        setPanelCtx({ x: e.clientX, y: e.clientY });
      }}
    >
      {confirmUI}
      {projectCtx &&
        (() => {
          const proj = p.projects.find((x) => x.id === projectCtx.id);
          if (!proj) return null;
          return <ContextMenu at={projectCtx} items={() => projectMenu(proj, sorted.filter((r) => r.projectId === proj.id).length)} onClose={() => setProjectCtx(null)} />;
        })()}
      {where &&
        (() => {
          const proj = p.projects.find((x) => x.id === where.id);
          if (!proj) return null;
          return <ContextMenu at={where} width={272} items={() => whereMenu(proj)} onClose={() => setWhere(null)} />;
        })()}
      {panelCtx && (
        <ContextMenu
          at={panelCtx}
          items={() => [
            { label: "New project", icon: "folder", onSelect: newProject },
            { label: isLocal() ? "New thread" : "New session", icon: "compose", onSelect: () => p.onNew() },
          ]}
          onClose={() => setPanelCtx(null)}
        />
      )}
      {filter !== "all" ? (
        (() => {
          const shown = sorted.filter((r) => (filter === "needs" ? needSet.has(r.sid) : filter === "working" ? p.attention.working.has(r.sid) : isDone(r.sid)));
          return shown.length ? (
            <div className="flex flex-col gap-px">{shown.map((r) => row(r))}</div>
          ) : (
            <p className="sb-filter-none">
              {filter === "needs" ? "Nothing needs you." : filter === "working" ? "Nothing is working now." : "Nothing new since you looked."}{" "}
              <button type="button" className="tm-link" onClick={() => setFilter("all")}>
                Show all
              </button>
            </p>
          );
        })()
      ) : (
      <>
      {/* The Captains bar is gone from the sessions list (Arun, 2026-12-04: "get rid of this too on the side bar"): Captains live on the Captains page. */}
      {isLocal() && <ManagerSetup api={mgr} projects={mgrSetup?.folder && mgrSetup.project && !mgrProjects.has(mgrSetup.project) ? [...mgrProjects.values(), { name: mgrSetup.project, folder: mgrSetup.folder }] : [...mgrProjects.values()]} {...(mgrSetup?.project ? { initial: mgrSetup.project } : {})} open={!!mgrSetup} onClose={() => setMgrSetup(null)} />}
      {needing.length > 0 && (
        <Group
          label={
            <>
              <span className="sb-needs-icon" aria-hidden>
                <Icon name="clock" size={13} />
              </span>
              Needs you
            </>
          }
          fold="needs"
          count={needing.length}
          action={
            <SidebarGroupAction title="Close until something new waits on you" aria-label="Close Needs you" onClick={dismissNeeds} className="top-1">
              <XIcon />
            </SidebarGroupAction>
          }
          className="sb-group-needs"
        >
          {needing.map((r) => row(r, true))}
        </Group>
      )}
      {pinnedShown.length > 0 && (
        <Group
          label={
            <>
              <Icon name="pin" size={12} />
              Pinned
            </>
          }
          fold="pinned"
          count={pinnedShown.length}
          status={<GroupState working={pinnedShown.filter((c) => p.attention.working.has(c.sid)).length} />}
        >
          <div className="sb-pin-zone flex flex-col gap-px" {...pinZone}>
            {pinnedShown.map((r) => row(r))}
          </div>
        </Group>
      )}
      {/* While a session is carried, a New project target: under Projects, or at the top when there are none yet. */}
      {!ids.includes("projects") && newProjectTarget}
      {ids.map((id) => (
        <div
          key={id}
          className={`${dragSec === id ? "opacity-50" : ""} ${secOver?.id === id && dragSec !== id ? (secOver.after ? "border-b-2 border-sidebar-ring" : "border-t-2 border-sidebar-ring") : ""}`}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes(SECTION_TYPE)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            const r = e.currentTarget.getBoundingClientRect();
            const after = e.clientY > r.top + r.height / 2;
            if (secOver?.id !== id || secOver.after !== after) setSecOver({ id, after });
          }}
          onDrop={(e) => {
            const from = e.dataTransfer.getData(SECTION_TYPE);
            if (!from) return;
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            move(from, id, e.clientY > r.top + r.height / 2);
            setDragSec(null);
            setSecOver(null);
          }}
        >
          {blocks.get(id)}
          {id === "projects" && newProjectTarget}
        </div>
      ))}
      </>
      )}
      {picked.size > 0 && <PickBar picked={[...picked].map((sid) => p.recents.find((r) => r.sid === sid)).filter((r): r is RecentSession => !!r)} projects={p.projects} ask={ask} onDone={() => setPicked(new Set())} update={p.updateRecent} remove={p.removeRecent} del={p.deleteSession} createProject={p.createProject} setRenaming={setRenaming} />}
    </div>
  );
}

/**
 * One session: its state, its name and when you were last in it, and under them in one quiet line what it is doing. Compact
 * (in Needs you) it is the name and what waits on you.
 */
/**
 * Several threads picked at once, and what can be done to all of them (Arun, 2026-11-19: "Select several at once"): pin or unpin,
 * settle, move to a project or a new one, delete. Deleting asks once for all of them: yours go for everyone in them, anyone else's
 * only leave your list. At the list's foot while any are picked; × or Escape lets them go.
 */
function PickBar({ picked, projects, ask, onDone, update, remove, del, createProject, setRenaming }: { picked: RecentSession[]; projects: Project[]; ask: (c: Confirmation) => void; onDone: () => void; update: (sid: string, patch: Partial<RecentSession>) => void; remove: (sid: string) => void; del: (sid: string) => Promise<string | void>; createProject: (name: string) => string; setRenaming: (r: Renaming) => void }) {
  const n = picked.length;
  const allPinned = picked.every((r) => r.pinnedAt);
  const now = Date.now();
  const mine = picked.filter((r) => r.role === "owner");
  const each = (patch: (r: RecentSession, i: number) => Partial<RecentSession>) => (picked.forEach((r, i) => update(r.sid, patch(r, i))), onDone());
  const moveTo = (id: string | undefined) => each(() => ({ projectId: id }));
  return (
    <div className="sb-pickbar" role="toolbar" aria-label={`${n} selected`}>
      <span className="sb-pick-n">{n} selected</span>
      <button type="button" className="icon-btn tiny" title={allPinned ? "Unpin" : "Pin to top"} aria-label={allPinned ? "Unpin them" : "Pin them to the top"} onClick={() => each((_, i) => (allPinned ? { pinnedAt: undefined } : { pinnedAt: now + i, snoozedUntil: undefined, settledAt: undefined }))}>
        <Icon name="pin" size={14} />
      </button>
      <MenuButton
        label="Move them to a project"
        icon="folder"
        items={() => [
          { heading: "Move to project" },
          ...projects.map((proj): MenuItem => ({ label: proj.name, icon: "folder", checked: picked.every((r) => r.projectId === proj.id), onSelect: () => moveTo(proj.id) })),
          {
            label: "New project",
            icon: "plus",
            onSelect: () => {
              const id = createProject("New project");
              moveTo(id);
              setRenaming({ kind: "project", id, fresh: true });
            },
          },
          picked.some((r) => r.projectId) ? { label: "Out of their project", icon: "x", onSelect: () => moveTo(undefined) } : null,
        ]}
      />
      <button
        type="button"
        className="icon-btn tiny sb-pick-del"
        title="Delete"
        aria-label="Delete them"
        onClick={() =>
          ask({
            title: `Delete ${n} thread${n === 1 ? "" : "s"}?`,
            body: mine.length === n ? "They're deleted for everyone in them, with their history and files. This can't be undone." : mine.length ? `The ${mine.length} that are yours are deleted for everyone in them, with their history and files; the others only leave your list. This can't be undone.` : "They only leave your list: they're other people's.",
            action: mine.length ? "Delete" : "Remove",
            // All at once, each off the list as it is asked (App.tsx deleteSession); one refused comes back and says why.
            onConfirm: () => {
              for (const r of picked) {
                if (r.role === "owner") void del(r.sid).then((e) => e && sayNotice(e));
                else remove(r.sid);
              }
              onDone();
            },
          })
        }
      >
        <Icon name="trash" size={14} />
      </button>
      <button type="button" className="icon-btn tiny sb-pick-x" title="Done (Esc)" aria-label="Let them go" onClick={onDone}>
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}

/** What the Code list shows: everything, or only what needs you, works, or finished unseen. */
type SbFilter = "all" | "needs" | "working" | "unread";
const FILTER_KEY = "friday.sidebar.filter";
/** The list's filter, set from the filter button beside New thread (Head) and read by the list, kept in this browser. */
let sbFilterNow: SbFilter = (() => {
  try {
    const v = localStorage.getItem(FILTER_KEY);
    return v === "needs" || v === "working" || v === "unread" ? v : "all";
  } catch {
    return "all";
  }
})();
const sbFilterWatch = new Set<() => void>();
function setSbFilter(f: SbFilter) {
  sbFilterNow = f;
  try {
    localStorage.setItem(FILTER_KEY, f);
  } catch {
    /* this window only */
  }
  for (const w of sbFilterWatch) w();
}
function useSbFilter(): SbFilter {
  return useSyncExternalStore(
    (f) => (sbFilterWatch.add(f), () => void sbFilterWatch.delete(f)),
    () => sbFilterNow,
  );
}

/** A row's time in words, for its tooltip: "Working for 4m", "Waiting on you since just now", "Finished 12m ago". */
/**
 * A count that moves to its new value rather than snapping (spec 13: "Counts, new rows and moving cards snap"): counted through in
 * 450ms, eased out, as the motion library's AnimatedNumber does, without that library on the first load (test/client-bundle.test.ts
 * keeps it out). Drawn first as it is; with less motion asked for, it changes at once.
 */
function MovingCount({ n, className }: { n: number; className: string }) {
  const [shown, setShown] = useState(n);
  const from = useRef(n);
  useEffect(() => {
    const start = from.current;
    from.current = n;
    if (start === n || reducedMotion()) return void setShown(n);
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 450);
      setShown(Math.round(start + (n - start) * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [n]);
  return <span className={`${className} tabular-nums`}>{shown}</span>;
}

/** The sessions the sidebar has drawn a row for since it opened: a row not among them is new, and rises in (ChatRow `fresh`). */
const seenRows = new Set<string>();



/**
 * How a run that isn't working ended, for the row's time: stopped by someone, on an error, or out of usage are not "Finished" (spec 13
 * polish: a stopped row's time read "Finished just now" while its marks and the side panel said "Stopped").
 */
const endWord = (crew: Crew | null | undefined) => {
  const a = crew?.agents ?? [];
  return a.some((x) => x.state === "failed") ? "Stopped on an error" : a.length && onlyLimited(a) ? "Out of usage" : a.some((x) => x.state === "stopped") && !a.some((x) => x.state === "done") ? "Stopped" : "Finished";
};
const stateFor = (st: "needs" | "working" | "done", t: string, ended = "Finished") =>
  // Out of usage still is: "since just now", "for 4m", as a wait is said.
  st === "done" && ended !== "Out of usage" ? `${ended} ${t === "now" ? "just now" : `${t} ago`}` : `${st === "needs" ? "Waiting on you" : st === "working" ? "Working" : ended} ${t === "now" ? "since just now" : `for ${t}`}`;

const NO_PRS: string[] = [];

/**
 * A row drawn again only when what it shows changes, not on every change of the sidebar (opening another session redrew every
 * row, about 1,300 components a switch; Arun, 2026-12-06: "Yes make switching sessions faster"). Its clicks reach the sidebar's
 * handlers of now through `act`, so the ones a row kept from its last draw are as good as new ones.
 */
const ChatRow = memo(ChatRowView, (a, b) => {
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof typeof a>) {
    if (a[k] !== b[k] && !(typeof a[k] === "function" && typeof b[k] === "function")) return false;
  }
  return true;
});

function ChatRowView({
  r,
  me,
  active,
  renaming,
  label,
  preview,
  working,
  onOpen,
  onRename,
  onCancelRename,
  onPin,
  menu,
  compact = false,
  needs = null,
  summary = null,
  crew = null,
  quiet,
  since,
  prs = [],
  pr = null,
  waiting = false,
  facts = null,
  picked = false,
  onPick,
  inCard = false,
  linkedFrom,
}: {
  /** On its project's card, which names the folder: the row says what differs, not the folder again (Arun, 2026-11-27, the mock). */
  inCard?: boolean;
  /**
   * Shown on the card of a repo it also works in, not its own (Arun, 2026-11-30: "list the multi-repo thread under each project in
   * the sidebar too", mock B in Friday Work HQ/product/designs/2026-11-30-sessions-plus/sidebar-repos.html): its home's name. A
   * quieter row at the card's end: its live ring, dimmed, the home named at its end with a link; it opens the same thread, but the
   * row on its home card is the one marked open, carried or scrolled to.
   */
  linkedFrom?: string;
  /** Its latest pull request and whether it merged (attention.ts SessionPr): a finished row with one says where it stands. */
  pr?: SessionPr | null;
  /** Picked with others, to act on together (SessionList's pickWith). */
  picked?: boolean;
  /** A click with ⌘, Ctrl or Shift picks it rather than opening it: true when it did. */
  onPick?: (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => boolean;
  /** Its folder, branch and change size now (attention.ts rowFactsOf): the line under its name. */
  facts?: RowFacts | null;
  /** The Needs you page lists something of it that isn't put off (Attention.tsx needSids): its ring says so, and only then. */
  waiting?: boolean;
  /** The pull requests it opened (projection.ts prs): a mark on its row, each on hover (SessionPrs.tsx). */
  prs?: string[];
  /** Asleep (snoozed or settled): this in place of what is going on, since nothing is. */
  quiet?: string;
  /** Since when it has stood as it does (attention.ts sinceOf): its time is that, not when you last opened it. */
  since?: number | undefined;
  summary?: SessionSummary | null;
  /** Its agents and where each stands (attention.ts crewOf). */
  crew?: Crew | null;
  r: RecentSession;
  me: string;
  active: boolean;
  renaming: boolean;
  label: string;
  preview: Preview | null;
  working: Working | null;
  needs?: Attention | null;
  compact?: boolean;
  onOpen: () => void;
  onRename: (alias: string) => void;
  onCancelRename: () => void;
  /** Pin it to the top, or let it go back: the row's time turns into this on hover (Herdr, 2026-11-01). */
  onPin: () => void;
  menu: () => MenuItem[];
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
  // A linked row is never the one marked open: its home row is.
  if (linkedFrom) active = false;
  // On its home row, the other repos it works in as small tiles (mock B), so a glance says it reaches beyond this card.
  const home = r.repos?.[0]?.name;
  const also = linkedFrom ? [] : [...new Set((r.repos ?? []).slice(1).filter((u) => !u.made && u.name !== home).map((u) => folderName({ name: u.name, path: "" })))];
  // Ticks a minute at a time, for "no update in 14m" and when a quiet agent's ring turns dashed.
  const now = useNow(30_000);
  const quietRing = working && !needs && crewQuiet(crew, now) && working.heardAt ? quietFor(working.heardAt, now) : undefined;
  const short = !needs && waiting && stoppedShort(crew, working);
  const state = needs || short || (waiting && !working) ? "needs" : working ? "working" : "idle";
  // Its agents finished while you were elsewhere, and you haven't opened it since (unread.ts).
  const unread = useUnread().has(r.sid) && !active && state === "idle";
  // The branch chip stays on the row (Arun, 2026-11-03: "keep the branch thing too"), with the room the agents' marks had, so
  // it is no longer cut to "2026-1…".
  // Where it works: the folder and a branch somebody named, from the latest read (attention.ts rowFactsOf), else what this list
  // remembered when the session was last open.
  const repo = r.repos?.find((u) => u.branch) ?? r.repos?.[0];
  const place = { folder: inCard ? "" : facts?.folder || repo?.name || "", branch: [facts?.branch, repo?.branch].find((b) => namedBranch(b)) ?? "" };
  // At work, and not stopped or quiet: the line under its name is its step, the time how long it has been at it, counting.
  const live = !!working && !needs && !quiet && !short;
  // Finished with a pull request: where that stands, from the PR watch's latest read (prWatch.ts), else open or merged.
  // A row new since the list was first drawn rises into place (tm-rise); the rows there at the start just are.
  const [fresh] = useState(() => seenRows.size > 0 && !seenRows.has(r.sid));
  useEffect(() => void seenRows.add(r.sid), [r.sid]);
  const ref = useRef<HTMLDivElement>(null);
  // The open session is scrolled into view when it changes, so the list always shows where you are.
  useEffect(() => {
    if (active && !compact) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active, compact]);
  return (
    <div
      ref={ref}
      className={`dass-row sb-row${linkedFrom ? " sb-linked" : ""}`}
      {...(linkedFrom ? { "data-linked-sid": r.sid } : { "data-sid": r.sid })}
      data-flip={`${linkedFrom ? `k${linkedFrom}` : compact ? "n" : "l"}:${r.sid}`}
      data-active={active}
      data-unread={unread || undefined}
      data-menu={menuOpen || !!ctx}
      data-picked={picked || undefined}
      data-fresh={fresh || undefined}
      data-live={live || undefined}
      data-needs={state === "needs" || undefined}
      role="button"
      tabIndex={0}
      aria-current={active ? "page" : undefined}
      draggable={!renaming && !linkedFrom}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, r.sid);
        // A small image of its name, not the whole row; remembered while it is carried (thread-drag.ts).
        startThreadDrag(e.dataTransfer, r, label);
        // And as a thread, for a coding thread's tab groups to open beside its own chat (TabGroups.tsx, mock o3).
        threadDrag(e.dataTransfer, r.sid, r.invite);
        e.dataTransfer.effectAllowed = "move";
        markDragging(e.currentTarget);
      }}
      onClick={(e) => !renaming && !onPick?.(e) && onOpen()}
      onKeyDown={(e) => {
        if (renaming || e.target !== e.currentTarget) return;
        // Up and down move through the sessions, Home and End to either end, as a list does (2026-10-27 audit: Tab was the
        // only way through a hundred of them).
        const move = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key];
        if (move !== undefined) {
          const rows = [...document.querySelectorAll<HTMLElement>(".dass-row")].filter((x) => x.getClientRects().length > 0);
          const at = rows.indexOf(e.currentTarget);
          const next = rows[Math.max(0, Math.min(rows.length - 1, Number.isFinite(move) ? at + move : move < 0 ? 0 : rows.length - 1))];
          if (next) (e.preventDefault(), next.focus());
          return;
        }
        if (activates(e)) onOpen();
      }}
      onContextMenu={(e) => {
        if (renaming) return;
        e.preventDefault();
        setCtx({ x: e.clientX, y: e.clientY });
      }}
      title={linkedFrom ? `${label}: started in ${linkedFrom}, works here too` : r.alias ? `${label} (${r.title})` : label}
    >
      {ctx && <ContextMenu at={ctx} items={menu} onClose={() => setCtx(null)} />}
      <div className="flex min-w-0 items-center gap-2">
        {/* New since you looked, or marked unread: an accent dot in the row's margin and its name in semibold, as a mail list does
            (audit CODE-8, Arun 2026-11-04: "Mark as unread" had changed nothing to see). */}
        {unread && !renaming && <span className="sb-unread-dot" aria-hidden="true" />}
        {/* How it stands, first and a size up, in a slot of its own so every name starts in one column (Arun, 2026-11-19: "the
            ring status too the placement of it ... make it slightly bigger"). */}
        <span className="sb-lead" aria-hidden={renaming || undefined}>
          {/* With one line a row, what it is on is said on hover of its ring: the step, not the lane's name. */}
          {!renaming && <SessionRing idleRing state={state} crew={crew} working={working} unread={unread} stopped={needs?.kind === "stopped"} quiet={quietRing} title={needs ? `${needs.kind === "stopped" ? "" : "Needs you: "}${shortPaths(needs.detail ?? needs.text)}` : working ? `Working now: ${((w) => (w ? shortPaths(liveWords(w)) : working.what))(crew?.agents.find((x) => x.state === "working"))}` : undefined} />}
        </span>
        {/* The whole title line up to the time, opened at the name's start with the caret at its end (audit CODE-25, Arun 2026-11-04:
            a 135px field in a 260px row, scrolled to "tor the pricing table"). */}
        {renaming && !linkedFrom ? <InlineEdit className="sb-rename" value={label} onSave={onRename} onCancel={onCancelRename} caretAtEnd /> : <span className="dass-row-title">{label}{linkedFrom && <span className="sr-only">, from {linkedFrom}</span>}{unread && <span className="sr-only">, new since you looked</span>}{picked && <span className="sr-only">, selected</span>}</span>}
        {/* No count beside the ring (Arun, 2026-11-03: "get rid of the 3 next to the ring"): the line under the name says "3 working". */}
        {!renaming && <span className="sb-row-gap" aria-hidden="true" />}
        {!compact && <SessionPrBadge urls={prs} />}
        {/* Its agent works in a Docker sandbox (Arun, 2026-12-01: "what coding sessions are running on a docker sandbox"). */}
        {!renaming && r.sandbox && (
          <span className="sb-sandbox" title="Runs in a Docker sandbox">
            <Icon name="box" size={12} />
            <span className="sr-only">, in a sandbox</span>
          </span>
        )}
        {!renaming && also.length > 0 && (
          <span className="sb-also" title={`Also works in ${also.join(", ")}`}>
            {also.slice(0, 2).map((n) => <RepoTile key={n} name={n} />)}
            {also.length > 2 && <span className="sb-also-more">+{also.length - 2}</span>}
          </span>
        )}
        {/* How long it has stood as it does (Herdr's per-row timer, 2026-11-01): waiting on you, working, or finished; else when
            you last opened it. Said in full on hover. */}
        {/* The time and, on hover, the row's actions share one slot of a fixed width, so the name never changes length as the
            pointer passes (Arun, 2026-11-04: "the tab shouldnt change in size"). */}
        {(
        <span className="sb-row-end">
          {/* At work: how long, counting up every second on the sidebar's one shared clock (presence.tsx LiveClock), where it said
              "now" for a minute and then moved a minute at a time (spec 13, "Where it sits still" 1). */}
          {/* No time on the row (Arun, 2026-11-28: "get rid of the time stamp"): its coding tools in its place, up to four and +N; on
              hover they give way to the pin and ⋯ in the same slot, as the time did (dass-row-time), never pushed aside. */}
          {linkedFrom ? (
            <span className="dass-row-time sb-linked-from" aria-hidden="true">
              <Icon name="link" size={11} />
              <span className="truncate">{linkedFrom}</span>
            </span>
          ) : crew && crew.agents.length > 0 && <CrewTools className="dass-row-time sb-where-tools sb-end-tools" agents={crew.agents.map((x) => ({ key: x.lane, tool: x.tool, face: x.face }))} names={crew.agents.map((x) => agentWord(x.name.replace(/^[^']+'s /, ""), x.tool))} label={crew.agents.map((x) => `${agentWord(x.name.replace(/^[^']+'s /, ""), x.tool)}: ${x.state === "working" ? liveWords(x) : x.word}`).join(", ")} />}
          {!renaming && <span className="dass-row-act shrink-0">
            <button
              type="button"
              className="icon-btn tiny sb-row-pin"
              data-pinned={!!r.pinnedAt || undefined}
              aria-label={r.pinnedAt ? `Unpin ${label}` : `Pin ${label} to the top`}
              aria-pressed={!!r.pinnedAt}
              title={r.pinnedAt ? "Unpin" : "Pin to top"}
              onClick={(e) => (e.stopPropagation(), onPin())}
            >
              <Icon name="pin" size={13} />
            </button>
            <MenuButton label={`Actions for ${label}`} items={menu} onOpenChange={setMenuOpen} />
          </span>}
        </span>
        )}
      </div>
      {/* One line, always (Arun, 2026-11-28: "i dont want a secondary line for like the thread status or anything i just want on
          line"): its ring says how it stands, its tools sit at the end; what it asks or is doing is in its ring's title. */}
    </div>
  );
}

