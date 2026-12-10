/**
 * Captains: goals, Captains and the agent board in one page (Arun, 2026-12-04: "I think goal and captains should moved into one
 * page... and someway integrate agent board as well", then "maximum visibility" without the noise; v5 approved: "Ok looks good").
 * Design: Friday Work HQ/product/designs/captains-goals (mock-v5, notes.md v3–v5).
 *
 * The rail's Captains place. On the left, the Captains: All, then each. In the middle, what is picked: All (the numbers line, what
 * needs you in one line with Review, the away line, a row per Captain that opens into its agents as lanes), a Captain (its goals,
 * the sessions it keeps going, today's insights), or a goal (its plan with Start; its agents as lanes with a trail per task while it
 * runs; the result, how it went and the proof once done). On the right, Activity (Timeline in a goal), an agent's monitor, or the
 * chat with the Captain. The sessions board (every coding session as cards, its Timeline and Needs you) is a view of All.
 *
 * Every number is read from the Captains' records, their sessions and the Needs you list (captains-model.ts); loaded when opened.
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Badge, Breadcrumb, Button, Card, ContextMenu, Dialog, DropdownMenu, EmptyState, IconButton, ScrollArea, SegmentedControl, Separator, Switch, Tooltip, type ContextMenuItem, type DropdownMenuItem } from "@/components/affect";
import { DecisionCard, type Decision, type DecisionAnswer } from "@/components/affect-pro/decision-card";
import { AgentPlan, type PlanStep } from "@/components/affect-pro/agent-plan";
import type { ManagerThread, PlanTask } from "../managers.js";
import type { Need } from "../needs-rank.js";
import { api } from "./api.js";
import { hostApi } from "./local.js";
import { EngineMark } from "./BrandMarks.js";
import { NEW_THREAD_ON_OPEN } from "./threads-data.js";
import {
  allEvents,
  asksOf,
  clipText,
  estimator,
  eventsOf,
  goalsOf,
  hhmm,
  landingOf,
  lanesOf,
  looseSids,
  mins,
  modelWord,
  nobodyBlocked,
  planLeft,
  proofCounts,
  proofOfTask,
  realTasks,
  agentOf,
  agentStatus,
  taskTitle,
  taskTool,
  toolName,
  trailOf,
  TASK_RANK,
  TASK_TONE,
  TASK_WORD,
  taskStateOf,
  type TaskState,
  type Ask,
  type Cap,
  type Dot as DotKind,
  type Est,
  type Ev,
  type GoalRef,
  plural,
  type ProofCounts,
  type ProofKind,
  type TrailStep,
} from "./captains-model.js";
import { AgentLanes, type LaneTask } from "./components/agent-viz/AgentLanes.js";
import { AgentTrail } from "./components/agent-viz/AgentTrail.js";
import { useRailLimits } from "./gauge.js";
import { dragEnds } from "./drag-end.js";
import { Icon } from "./icons.js";
import { ENGINE_NAMES, ENGINE_TOOLS, type EngineTool } from "../types.js";
import { useManagers, type ManagerView, type ManagersApi } from "./Managers.js";
import type { Identity, Project, RecentSession } from "./storage.js";
import { RepoTile, capFolder, isCopyFolder, managerFor, normFolder, repoGroupsOf, repoKeyer, sameNameWord } from "./project-captain.js";
import { BlobFace } from "./teammate-face.js";
import { commandRisk } from "../command-class.js";
import { ConfirmDialog, relTime, type Confirmation } from "./ui.js";
import { isTeamSid } from "./Teammates.js";
import { TicketsSection } from "./Tickets.js";
import "./captain-page.css";
import "./captains-page.css";

const CaptainChat = lazy(() => import("./CaptainChat.js").then((x) => ({ default: x.CaptainChat })));
const CaptainSettingsPage = lazy(() => import("./CaptainSettingsPage.js"));
const CaptainRecapPage = lazy(() => import("./components/agent-viz/captain-recap-page.js"));
const CrewPanel = lazy(() => import("./components/agent-viz/captain-places.js").then((x) => ({ default: x.CrewPanel })));
const AgentMonitor = lazy(() => import("./components/agent-viz/AgentMonitor.js").then((x) => ({ default: x.AgentMonitor })));

/** Where the page is: All, a Captain, one of its goals, or the sessions board. */
export interface CaptainsAt {
  captain?: string;
  goal?: string;
  sessions?: boolean;
  /** The Captain's settings page (its gear), under the Captain. */
  settings?: boolean;
}

export interface CaptainsPageProps {
  identity: Identity;
  recents: RecentSession[];
  projects: Project[];
  /** A project you made, its folder picked here for its Captain: kept on it, so its new threads start there. */
  setProjectFolder?: (id: string, folder: string) => void;
  /** Sessions running now, and those waiting on you (Attention.tsx). */
  working: ReadonlySet<string>;
  needSids: ReadonlySet<string>;
  at: CaptainsAt;
  go: (at: CaptainsAt) => void;
  /** A session, opened where sessions open. */
  onOpen: (sid: string) => void;
  /** The sessions board (Board.tsx), drawn when that view is picked. */
  board: () => ReactNode;
}

const SIDE_KEY = "friday.captains.side";
// Open until you hide it (Arun, 2026-12-04: "this should be opened by default too"); hiding it is remembered.
const readSide = () => {
  try {
    // Shut unless it was opened (2026-12-07, the simpler Captain: the box is the page's centre, the side panel on request).
    return localStorage.getItem(SIDE_KEY) === "shown";
  } catch {
    return false;
  }
};
/** The chat with the Captain left open in the side panel, per computer: it opens there again on a Captain. */
const CHAT_KEY = "friday.captains.chat";
const readChat = () => {
  try {
    return localStorage.getItem(CHAT_KEY) === "open";
  } catch {
    return false;
  }
};
const keep = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* kept for this visit */
  }
};

/* ── Small parts ────────────────────────────────────────────────────────────────────────────────────────────────────── */

function Face({ seed, size = 20, cap, off }: { seed: string; size?: number; cap?: boolean; off?: boolean }) {
  return (
    <span className="cps-face" style={{ width: size, height: size }} aria-hidden>
      <BlobFace seed={seed} size={size} hat={!!cap} eyes={off ? "closed" : "open"} />
    </span>
  );
}
const Dot = ({ s }: { s: DotKind }) => (s === "done" ? <Icon name="check" size={12} className="cps-ck" /> : <span className={`pd ${s}`} />);
const PROOF_WORD: Record<ProofKind, string> = { ok: "Proven", ck: "Checking", bad: "Failed", nr: "Not run" };
function ProofMarks({ p }: { p: ProofCounts }) {
  const out: ReactNode[] = [];
  const mk = (k: string, cls: string, n: number, word: string) => (
    <span key={k} className={cls} title={`${n} ${word}`} role="img" aria-label={`${n} ${word}`}>
      <i className={`p ${k}`} aria-hidden />
      <span aria-hidden>{n}</span>
    </span>
  );
  if (p.ok) out.push(mk("ok", "pf", p.ok, "proven"));
  if (p.ck) out.push(mk("ck", "pf", p.ck, "checking"));
  if (p.bad) out.push(mk("bad", "pf bad", p.bad, "failed"));
  if (p.nr) out.push(mk("nr", "pf", p.nr, "not run"));
  return out.length ? <>{out}</> : <span className="dash">—</span>;
}
const ProofWord = ({ k }: { k: ProofKind }) => (
  <span className={`pf${k === "bad" ? " bad" : ""}`}>
    <i className={`p ${k}`} />
    {PROOF_WORD[k]}
  </span>
);
const Sep = () => <i className="cps-dotsep">·</i>;

/** One of the page's one-line rows: a label, its line, and something at the end. */
function Line({ k, icon, children, end }: { k: string; icon?: ReactNode; children: ReactNode; end?: ReactNode }) {
  return (
    <div className="cps-line">
      <span className="k">
        {icon}
        {k}
      </span>
      <span className="v">{children}</span>
      <span className="e">{end}</span>
    </div>
  );
}

/** Set by All's New goal: the Captain's box takes the focus when its page opens. */
let focusNext = false;
const takeFocus = (el: HTMLTextAreaElement | null) => {
  if (focusNext && el) (el.focus(), (focusNext = false));
};

/** The bottom box: words for the Captain, sent as its chat would. */
function Box({ m, a, onSent }: { m: Cap; a: ManagersApi; onSent?: (text: string, at: number) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => takeFocus(box.current), [m.id]);
  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    const at = Date.now();
    if (await a.say(m.id, t)) (setText(""), onSent?.(t, at));
    setBusy(false);
  };
  return (
    <form
      className="cps-box"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <textarea
        ref={box}
        aria-label="Tell the Captain"
        placeholder="Tell the Captain, or a new task…"
        rows={1}
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
        }}
      />
      <IconButton icon={<Icon name="arrowUp" size={14} />} label="Send" variant="secondary" size="sm" disabled={!text.trim() || busy} type="submit" />
    </form>
  );
}

/* ── Data ───────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** What waits on you across every session (needs-you.ts), read with the page so it can be answered here. */
function useNeeds(identity: Identity, recents: RecentSession[]) {
  const [items, setItems] = useState<Need[]>([]);
  const sids = recents.map((r) => r.sid).join(",");
  const load = useCallback(async () => {
    if (document.hidden) return;
    const got = await api<{ items: Need[] }>(identity, "/api/needs-you", { method: "POST", body: JSON.stringify({ sids: sids ? sids.split(",") : [] }) }).catch(() => null);
    if (got?.items) setItems(got.items);
  }, [identity, sids]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 5000);
    const now = () => void load();
    addEventListener("friday:attention", now);
    document.addEventListener("visibilitychange", now);
    return () => (clearInterval(t), removeEventListener("friday:attention", now), document.removeEventListener("visibilitychange", now));
  }, [load]);
  return { items, load };
}

/** The page's clock: a re-read every 15 seconds keeps "now" and "4m ago" honest without ticking clocks. */
function useNow(ms = 15_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Each agent lane's turns and edits (POST /api/edits, as the Captain's changes panel reads them), every 10 seconds while shown. */
type LaneLog = { sid: string; lane?: string; start: number | null; edits: { at: number; file: string; added: number; removed: number }[]; turns: { ask: string; start: number; end: number | null; state: "running" | "done" | "failed"; steps: number }[] };
/** What the Captain's sessions changed; `once` for a finished goal, where nothing new comes. */
function useLaneLogs(identity: Identity, m: Cap | undefined, on: boolean, once = false) {
  const [list, setList] = useState<LaneLog[]>([]);
  const sid = m?.sid;
  const folder = m?.project.folder;
  useEffect(() => {
    if (!on || !sid || !folder) return;
    let off = false;
    const read = () =>
      api<{ threads: LaneLog[] }>(identity, "/api/edits", { method: "POST", body: JSON.stringify({ sids: [sid], folder, split: true }) })
        .then((r) => !off && setList(r.threads ?? []))
        .catch(() => {});
    void read();
    const t = once ? undefined : setInterval(() => document.visibilityState === "visible" && void read(), 10_000);
    return () => ((off = true), clearInterval(t));
  }, [identity, sid, folder, on, once]);
  return list;
}

/** Lines and files the given lanes changed (their edits as /api/edits reads them), "+1,026 −210 · 14 files"; null with none. */
function changedOf(logs: LaneLog[], lanes: ReadonlySet<string>, since = 0): string | null {
  let add = 0;
  let del = 0;
  const files = new Set<string>();
  for (const l of logs) {
    if (!l.lane || !lanes.has(l.lane)) continue;
    for (const e of l.edits) {
      if (since && (l.start ?? 0) + e.at * 1000 < since) continue;
      add += e.added;
      del += e.removed;
      files.add(e.file);
    }
  }
  return files.size ? `+${add.toLocaleString()} −${del.toLocaleString()} · ${files.size} file${files.size === 1 ? "" : "s"}` : null;
}

/** Usage left this week per tool, from the rail's reading of the coding tools' limits: "Claude 62%". */
function useUsageLeft(identity: Identity): { tool: string; left: number }[] {
  const rings = useRailLimits(identity);
  return rings.map((r) => ({ tool: toolName(r.tool).replace(/ Code$/, ""), left: Math.max(0, Math.round(100 - (r.inner ?? r.outer))) }));
}

/* ── The page ───────────────────────────────────────────────────────────────────────────────────────────────────────── */

export default function CaptainsPage(p: CaptainsPageProps) {
  const { identity } = p;
  const a = useManagers(identity);
  // Each Captain's threads as its project's card in the sidebar lists them, live from Attention (Arun, 2026-12-04: "there is no
  // threads for this", "we need multi thread orchestration and management for captains").
  const caps = useMemo(() => withThreads(a.managers as unknown as Cap[], p.recents, p.working, p.needSids), [a.managers, p.recents, p.working, p.needSids]);
  const needs = useNeeds(identity, p.recents);
  const now = useNow();
  const est = useMemo(() => estimator(caps), [caps]);
  const [answered, setAnswered] = useState<Set<string>>(() => new Set());
  const asks = useMemo(() => asksOf(caps, needs.items, now).filter((x) => !answered.has(x.id)), [caps, needs.items, now, answered]);
  const m = p.at.captain ? caps.find((x) => x.id === p.at.captain) : undefined;
  const goals = useMemo(() => (m ? goalsOf(m) : []), [m]);
  const goal = m && p.at.goal ? goals.find((g) => g.key === p.at.goal) : undefined;
  const [review, setReview] = useState<{ open: boolean; first?: string }>({ open: false });
  const openReview = (first?: string) => setReview({ open: true, ...(first ? { first } : {}) });
  // A Captain is a project linked up, in one pick (Arun, 2026-12-04: "it should only offer to link up to a project"): made with
  // the defaults (asks before bringing work in), then its page opens on "What should it get done?".
  const [adding, setAdding] = useState<string | null>(null);
  const addTo = async (pick: CapPick) => {
    if (adding) return;
    setAdding(pick.folder);
    // A project you made keeps the folder picked for it, and its Captain is its own (Arun, 2026-12-05: "Build it").
    if (pick.projectId && !p.projects.find((x) => x.id === pick.projectId)?.folder) p.setProjectFolder?.(pick.projectId, pick.folder);
    const look = FACES[[...pick.name].reduce((n, c) => n + c.charCodeAt(0), 0) % FACES.length]!;
    const ok = await a.create({ folder: pick.folder, name: pick.name, look, level: "run", autonomy: "merge", mind: false, startThreads: true, startQueued: true, checkWork: true, splitWork: true, tidyIdle: true, dailyWakes: 40, quiet: null, tool: "claude", model: "haiku", stepUp: "sonnet", ...(pick.projectId ? { projectId: pick.projectId } : {}) });
    if (!ok) fail(a.lastError() || `Couldn't add a Captain to ${pick.name}.`);
    const got = ok ? await api<{ managers?: Cap[] }>(p.identity, "/api/managers").catch(() => null) : null;
    setAdding(null);
    const made = got?.managers?.find((x) => (pick.projectId ? x.project.projectId === pick.projectId : !x.project.projectId) && sameFolder(x.project.folder, pick.folder));
    if (made) (refresh(), p.go({ captain: made.id }));
  };
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  // The right panel: Activity (Timeline in a goal), a task's agent, or the chat with the Captain; hidden is remembered.
  const [sideOn, setSideOn0] = useState(readSide);
  const setSideOn = (v: boolean) => (setSideOn0(v), keep(SIDE_KEY, v ? "shown" : null));
  const [side, setSide0] = useState<SideState>(() => (p.at.captain && !p.at.goal && readChat() ? { kind: "chat" } : { kind: "activity" }));
  // The chat's open or closed is kept; Activity, the monitor and goals leave it as it was.
  const setSide = (s: SideState) => (setSide0(s), s.kind !== "monitor" && keep(CHAT_KEY, s.kind === "chat" ? "open" : null));
  const [drawer, setDrawer] = useState<null | "recap" | "changes">(null);
  // The goal being edited in place (its key), from its row's Edit or its own Edit goal; left when you go elsewhere.
  const [edit, setEdit] = useState<string | null>(null);
  useEffect(() => setEdit((e) => (e && e === p.at.goal ? e : null)), [p.at.goal, p.at.captain]);
  const [crewView, setCrewView] = useState<"changes" | "cost">("changes");
  const [crewSel, setCrewSel] = useState<string | null>(null);
  useEffect(() => (setSide0((s) => (p.at.captain && (s.kind === "chat" || (!p.at.goal && readChat())) ? { kind: "chat" } : { kind: "activity" })), setDrawer(null)), [p.at.captain, p.at.goal]); // eslint-disable-line react-hooks/exhaustive-deps
  // Its settings opened over its Details or Changes: the drawer goes, or it sat over the settings page's sections (2026-12-07).
  useEffect(() => void (p.at.settings && setDrawer(null)), [p.at.settings]);
  // An older Captain opened here moves to the new way (plans and its own agents), from its old level, as its chat did on open.
  useEffect(() => {
    if (m && m.autonomy === undefined) void a.change(m.id, { autonomy: m.level === "watch" ? "ask" : m.level === "run" ? "run" : "merge" });
  }, [m?.id, m?.autonomy]); // eslint-disable-line react-hooks/exhaustive-deps
  // The Captain's chat events (CaptainChat, captain-places): "open the chat" and "show changes".
  useEffect(() => {
    const chat = (e: Event) => (e as CustomEvent<string>).detail === "open" && (setSide({ kind: "chat" }), setSideOn(true));
    const panel = () => setDrawer("changes");
    addEventListener("friday:captain-chat", chat);
    addEventListener("friday:captain-panel", panel);
    return () => (removeEventListener("friday:captain-chat", chat), removeEventListener("friday:captain-panel", panel));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Its width decides the layout: wide (list, center, side), middle (list, center), narrow (tabs and a switcher).
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1400);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const narrow = width < 760;
  const roomForSide = width >= 1080;
  const [tab, setTab] = useState<"caps" | "act">("caps");
  // The side panel's width, dragged by its left edge as the coding view's overview is (WorkRail's .wr-grip): Activity's and the
  // chat's each kept (Arun, 2026-12-04: "make the side panel for the side chat and timeline draggable").
  const [sideW, setSideW] = useState<{ act: number; chat: number }>(() => {
    try {
      return { act: 288, chat: 380, ...(JSON.parse(localStorage.getItem(SIDE_W_KEY) ?? "{}") as object) };
    } catch {
      return { act: 288, chat: 380 };
    }
  });

  const usage = useUsageLeft(identity);
  const refresh = () => (void a.read(), void needs.load());
  const done = (id: string) => setAnswered((s) => new Set(s).add(id));
  // What went wrong, said once at the foot of the page (the audit, 2026-12-04: Add Captain, Plan it, Retry and the rest failed silently).
  // Something that didn't go through is said the way the rest of the app says things: its notice.
  const fail = useCallback((msg: string) => void dispatchEvent(new CustomEvent("friday:notice", { detail: msg })), []);
  useEffect(() => {
    if (a.error) fail(a.error);
  }, [a.error, fail]);

  /** An ask answered from the Review sheet, a lane's pin or a goal's needs line. */
  const answer = async (ask: Ask, ans: DecisionAnswer, always = false) => {
    done(ask.id);
    const cap = ask.cap;
    const post = (path: string, body?: unknown) => api(identity, path, { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) }).then(() => true, () => false);
    let ok = true;
    if (ask.kind === "question" && ask.at && cap) {
      const text = typeof ans === "object" ? ("text" in ans ? ans.text : (ask.options?.find((o) => o.id === ans.option)?.title ?? "")) : ans === "approve" ? "Yes" : "No";
      ok = await a.answer(cap, ask.at, text);
    } else if (ask.need) {
      const n = ask.need;
      const value = typeof ans === "object" ? ("text" in ans ? ans.text : ans.option) : ans === "approve" ? (n.choices.find((c) => c.value === "yes")?.value ?? n.choices[0]?.value ?? "yes") : (n.choices.find((c) => c.value === "no")?.value ?? "no");
      ok = await post("/api/needs-you/answer", { id: n.id, answer: value, edited: typeof ans === "object" && "text" in ans, ...(always && ans === "approve" ? { always: true } : {}) });
    } else if (ask.kind === "plan" && cap && ask.plan) {
      // Not now moves on: the plan stays a draft on its goal for later.
      if (ans === "approve") ok = await post(`/api/managers/${cap}/plans/${ask.plan}/start`);
    } else if (ask.kind === "hold" && cap && ask.plan) {
      if (ans === "approve") ok = await post(`/api/managers/${cap}/plans/${ask.plan}/merge`);
      else if (ask.goal) (setAnswered((s) => (s.delete(ask.id), new Set(s))), setReview({ open: false }), p.go({ captain: cap, goal: ask.goal }));
    } else if (ask.kind === "goahead" && cap && ask.agent) ok = await a.answerAgent(cap, ask.agent, ans === "approve");
    // It didn't go: the ask comes back, saying so.
    if (!ok) (setAnswered((s) => (s.delete(ask.id), new Set(s))), fail("That didn't go through. Try again."));
    refresh();
  };

  const openTask = (sid?: string) => sid && p.onOpen(sid);
  const shared: Shared = { p, a, caps, asks, est, now, openReview, answer, usage, narrow, addTo: (x) => void addTo(x), adding, fail, refresh, openTask, edit, setEdit, confirm: setConfirm };
  // One level up: out of an edit, a goal to its Captain, a Captain or the sessions board to All. The header's ← and ⌘[.
  const up = () => (edit ? setEdit(null) : p.at.goal || p.at.settings ? p.go({ captain: p.at.captain! }) : p.at.captain || p.at.sessions ? p.go({}) : undefined);
  const upRef = useRef(up);
  upRef.current = up;
  const keysRef = useRef({ review: () => {}, write: () => {} });
  keysRef.current = {
    // R: the asks, when there are any.
    review: () => asks.length > 0 && openReview(),
    // N: the Captain's box, or on All a new goal (one Captain: straight to its box).
    write: () => {
      const box = document.querySelector<HTMLTextAreaElement>(".cps-ctr .cps-box textarea, .cps-ctr .cps-start textarea");
      if (box) return box.focus();
      if (caps.length === 1) return ((focusNext = true), p.go({ captain: caps[0]!.id }));
      document.querySelector<HTMLElement>('[data-testid="new-goal"]')?.click();
    },
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const typing = !!(e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]");
      if (typing || e.defaultPrevented) return;
      if (e.key === "[" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) return (e.preventDefault(), upRef.current());
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || document.querySelector("[role=dialog], [role=menu]")) return;
      const key = e.key.toLowerCase();
      if (key === "r") (e.preventDefault(), keysRef.current.review());
      else if (key === "n") (e.preventDefault(), keysRef.current.write());
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);

  // A new page: if what was clicked went away with the old one, the focus starts at its heading, not lost on the body.
  const navKey = `${p.at.captain ?? ""}|${p.at.goal ?? ""}|${p.at.sessions ? 1 : 0}|${p.at.settings ? 1 : 0}`;
  const firstNav = useRef(true);
  useEffect(() => {
    if (firstNav.current) return void (firstNav.current = false);
    const t = setTimeout(() => {
      const f = document.activeElement;
      if (f && f !== document.body && f.isConnected) return;
      const h = document.querySelector<HTMLElement>(".cps-ctr h2, .cps-ctr h1");
      if (!h) return;
      if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
      h.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(t);
  }, [navKey]);

  const loaded = a.loaded;
  const empty = loaded && !caps.length && !p.at.sessions;
  // A Captain or goal gone: back to All, saying so.
  const gone = !!p.at.captain && loaded && !m;
  const scope = goal && m ? { kind: "goal" as const, m, goal } : m ? { kind: "cap" as const, m } : { kind: "all" as const };
  const setting = !!p.at.settings && !!m && !p.at.sessions;
  const sideShown = !p.at.sessions && !setting && !empty && sideOn && (roomForSide || narrow);

  // The panel's buttons only where the panel can show: beside the page when there's room, as the Activity tab when narrow (the
  // audit, 2026-12-04: between the two they did nothing).
  const sideToggle = roomForSide ? (
    <SideToggle on={sideShown} set={setSideOn} chat={side.kind === "chat"} onChat={() => (setSide(side.kind === "chat" ? { kind: "activity" } : { kind: "chat" }), setSideOn(true))} />
  ) : narrow ? (
    <IconButton icon={<Icon name="message" size={16} />} label="Chat with the Captain" onClick={() => (setSide({ kind: "chat" }), setSideOn(true), setTab("act"))} />
  ) : null;
  const center = p.at.sessions ? (
    <>
      <header className="cps-hd">
        <Back onClick={() => p.go({})} />
        <Breadcrumb items={[{ label: "Captains", onClick: () => p.go({}) }, { label: "Sessions" }]} />
        <span className="cps-sp" />
        <ViewMenu sh={shared} />
      </header>
      <div className="cps-board">{p.board()}</div>
    </>
  ) : setting && m ? (
    <Suspense fallback={null}>
      <CaptainSettingsPage m={m as unknown as ManagerView} a={a} onBack={() => p.go({ captain: m.id })} onGone={() => p.go({})} />
    </Suspense>
  ) : empty ? (
    <Empty sh={shared} />
  ) : scope.kind === "goal" ? (
    <GoalView sh={shared} m={scope.m} g={scope.goal} setConfirm={setConfirm} side={side} setSide={(s) => (setSide(s), setSideOn(true))} onDrawer={setDrawer} sideToggle={sideToggle} />
  ) : scope.kind === "cap" ? (
    <CaptainView sh={shared} m={scope.m} onSettings={() => p.go({ captain: scope.m.id, settings: true })} onDrawer={setDrawer} setConfirm={setConfirm} sideToggle={sideToggle} />
  ) : (
    <AllView sh={shared} gone={gone} sideToggle={!sideShown && roomForSide ? <IconButton icon={<Icon name="rewind" size={16} />} label="Show history" onClick={() => setSideOn(true)} /> : null} />
  );

  const sidePanel =
    side.kind === "chat" && m ? (
      <ChatSide m={m} a={a} onClose={() => setSide({ kind: "activity" })} open={p.onOpen} />
    ) : side.kind === "monitor" && scope.kind === "goal" ? (
      <MonitorSide sh={shared} m={scope.m} g={scope.goal} task={side.task} onClose={() => setSide({ kind: "activity" })} />
    ) : (
      <ActivitySide sh={shared} scope={scope} onHide={() => setSideOn(false)} narrow={narrow} />
    );

  const sideKind = side.kind === "chat" && m ? "chat" : "act";
  const sideMax = Math.max(SIDE_MIN, width - 200 - 480);
  const sideWidth = Math.round(Math.min(Math.max(sideW[sideKind], SIDE_MIN), sideMax));
  const keepSideW = (w: number) =>
    setSideW((x) => {
      const kept = { ...x, [sideKind]: Math.round(Math.min(Math.max(w, SIDE_MIN), sideMax)) };
      try {
        localStorage.setItem(SIDE_W_KEY, JSON.stringify(kept));
      } catch {
        /* a preference */
      }
      return kept;
    });
  const dragSide = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = root.current;
    if (!el) return;
    e.preventDefault();
    const right = el.getBoundingClientRect().right;
    let next = sideWidth;
    let frame = 0;
    document.body.classList.add("resizing", "resizing-x");
    const held = dragEnds(e, () => up());
    const move = (ev: PointerEvent) => {
      if (!held.live(ev)) return;
      next = Math.min(Math.max(right - ev.clientX, SIDE_MIN), sideMax);
      frame ||= requestAnimationFrame(() => ((frame = 0), el.style.setProperty("--side-w", `${next}px`)));
    };
    const up = () => {
      if (frame) cancelAnimationFrame(frame);
      document.body.classList.remove("resizing", "resizing-x");
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", held.stop);
      removeEventListener("pointercancel", held.stop);
      keepSideW(next);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", held.stop);
    addEventListener("pointercancel", held.stop);
  };

  return (
    <div ref={root} style={{ "--side-w": `${sideWidth}px` } as CSSProperties} className={`cps${narrow ? " narrow" : ""}${sideShown && !narrow ? (side.kind === "chat" && m ? " chat" : "") : " noside"}`} data-testid="captains-page">
      {/* A Captain's page has its own panel (its tasks); everywhere else, the list of Captains. */}
      {!narrow && (m && !p.at.sessions && !setting ? <CapPanel sh={shared} m={m} sel={goal?.key} /> : <CapList sh={shared} sel={p.at.sessions ? "sessions" : (m?.id ?? (gone ? "" : "all"))} />)}
      {/* A Captain picked: its page (the testid older specs and tools reach a Captain's page by). */}
      <section className="cps-ctr" aria-label={m ? `${m.project.name}'s Captain` : "Captains"} {...(m && !p.at.sessions ? { "data-testid": "captain-page" } : {})}>
        {narrow && !p.at.sessions && !empty && (
          <NarrowHead sh={shared} m={m} goal={goal} tab={tab} setTab={setTab} />
        )}
        {narrow && tab === "act" && !p.at.sessions && !empty ? <div className="cps-narrow-act">{sidePanel}</div> : center}
        {drawer && m && (
          <div className={`cps-drawer ${drawer}`} role="region" aria-label={drawer === "recap" ? "Details" : "Changes and cost"}>
            <Suspense fallback={null}>
              {drawer === "recap" ? (
                <CaptainRecapPage identity={identity} m={m as unknown as ManagerView} a={a} open={p.onOpen} onBack={() => setDrawer(null)} />
              ) : (
                <CrewPanel identity={identity} m={m as unknown as ManagerView} open setOpen={(o) => !o && setDrawer(null)} sel={crewSel} setSel={setCrewSel} view={crewView} setView={setCrewView} />
              )}
            </Suspense>
          </div>
        )}
      </section>
      {sideShown && !narrow && (
        <aside className="cps-side">
          <div
            className="wr-grip"
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize the side panel"
            aria-valuenow={sideWidth}
            aria-valuemin={SIDE_MIN}
            aria-valuemax={sideMax}
            onPointerDown={dragSide}
            onDoubleClick={() => keepSideW(sideKind === "chat" ? 380 : 288)}
            onKeyDown={(e) => {
              const by = e.key === "ArrowLeft" ? 24 : e.key === "ArrowRight" ? -24 : 0;
              if (!by && e.key !== "Home") return;
              e.preventDefault();
              keepSideW(e.key === "Home" ? (sideKind === "chat" ? 380 : 288) : sideWidth + by);
            }}
          />
          {sidePanel}
        </aside>
      )}
      <ReviewSheet sh={shared} open={review.open} first={review.first} onClose={() => setReview({ open: false })} />
      {confirm && <ConfirmDialog confirmation={confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}

interface Shared {
  p: CaptainsPageProps;
  a: ManagersApi;
  caps: Cap[];
  asks: Ask[];
  est: Est;
  now: number;
  openReview: (first?: string) => void;
  answer: (ask: Ask, ans: DecisionAnswer, always?: boolean) => Promise<void>;
  usage: { tool: string; left: number }[];
  narrow: boolean;
  addTo: (pick: CapPick) => void;
  adding: string | null;
  /** Says what went wrong at the foot of the page. */
  fail: (msg: string) => void;
  /** Asks before something that can't be taken back (the app's ConfirmDialog). */
  confirm: (c: Confirmation) => void;
  refresh: () => void;
  openTask: (sid?: string) => void;
  edit: string | null;
  setEdit: (key: string | null) => void;
}

/** The projects Friday knows from the sessions list: their folders, and how many sessions run in each. */
/**
 * The projects in use, as the coding sidebar shows them (Arun, 2026-12-04: "THIS SHOULD ONLY APPEAR FOR CURRENT PROJECTS IN USE"):
 * a card per repo by name, from your own threads' home folder; never a crew room or a crew mate's, never a folder Friday made for
 * one thread, never its worktree copies as projects of their own. Those without a Captain, busiest first.
 */
/**
 * A Captain's threads, the ones its project's card in the sidebar holds: every session of yours filed under that repo (its copies
 * and other clones too), not settled or snoozed away unless it waits on you, with what the Captain knows of each (its question, its
 * tool) and the state Attention sees now. One the Captain keeps that the sidebar doesn't list stays when it waits on you.
 */
function withThreads(list: Cap[], recents: readonly RecentSession[], working: ReadonlySet<string>, needs: ReadonlySet<string>): Cap[] {
  const t0 = Date.now();
  const norm = (x: string) => x.replace(/[\\/]+$/, "").toLowerCase();
  const shown = (r: RecentSession) => !isTeamSid(r.sid) && ((!r.settledAt && !(r.snoozedUntil && r.snoozedUntil > t0)) || needs.has(r.sid));
  const bySid = new Map(recents.map((r) => [r.sid, r]));
  return list.map((m) => {
    const name = m.project.name.toLowerCase();
    const folder = norm(m.project.folder);
    // Its project's threads: the project you made it from, by its id; else its folder's; by its repo's name only for Friday's copies
    // and threads with no folder, and only when no other Captain has that name (Arun, 2026-12-05: "Build it": two "web"s, two
    // Captains).
    const pid = m.project.projectId;
    const byName = list.filter((x) => x.project.name.toLowerCase() === name).length === 1;
    const mine = recents.filter((r) => {
      const u = r.repos?.[0];
      if (!shown(r)) return false;
      if (pid && r.projectId === pid) return true;
      if (!u) return false;
      if (u.path && norm(u.path) === folder) return true;
      return byName && !pid && u.name.toLowerCase() === name && (!u.path || isCopyFolder(u.path));
    });
    const kept = new Map((m.threads ?? []).map((t) => [t.sid, t]));
    const stateOf = (sid: string, had?: ManagerThread["state"]): ManagerThread["state"] => (needs.has(sid) || had === "needs" ? "needs" : working.has(sid) || had === "working" ? "working" : (had ?? "idle"));
    const threads: ManagerThread[] = mine.map((r) => {
      const k = kept.get(r.sid);
      return { ...(k ?? {}), sid: r.sid, title: r.alias || r.title || k?.title || "A thread", state: stateOf(r.sid, k?.state), since: k?.since || r.openedAt };
    });
    for (const k of kept.values()) {
      if (threads.some((t) => t.sid === k.sid)) continue;
      const r = bySid.get(k.sid);
      if ((r && !shown(r)) || (!r && k.state !== "needs" && k.state !== "working")) continue;
      threads.push({ ...k, state: stateOf(k.sid, k.state) });
    }
    const rank: Record<ManagerThread["state"], number> = { needs: 0, working: 1, idle: 2, stopped: 3 };
    threads.sort((x, y) => rank[x.state] - rank[y.state] || y.since - x.since);
    return { ...m, threads };
  });
}

/** A project a Captain can be added to: a repo or a folder Friday made, by its folder, or a project you made (`projectId`). */
type CapPick = { name: string; folder: string; projectId?: string };
type Free = CapPick & { running: number; last: number; count: number; /** Its parent folder's name, when another project shown has its name. */ word: string };

/**
 * The projects without a Captain, as the coding sidebar has them (Arun, 2026-12-05: "Build it", projects + Captains mock): each
 * repo by its folder (two "web"s are two), a folder Friday made too, then the projects you made (one with no folder yet has
 * folder ""). Never a crew room or a crew mate's home, never Friday's own copies. Busiest first.
 */
function projectsOf(recents: RecentSession[], caps: readonly Cap[], working?: ReadonlySet<string>, projects: readonly Project[] = []): Free[] {
  const live = new Set(projects.map((x) => x.id));
  const mine = recents.filter((r) => !isTeamSid(r.sid));
  // Threads filed in a project you made are that project's, as in the sidebar.
  const loose = mine.filter((r) => !(r.projectId && live.has(r.projectId)) && !!r.repos?.[0]?.path);
  const minded = (folder: string) => caps.some((m) => normFolder(m.project.folder) === normFolder(folder));
  const repos = repoGroupsOf(loose, repoKeyer(mine))
    .filter((g) => !!g.folder && !minded(g.folder))
    .map((g) => ({ name: g.name, folder: g.folder!, running: g.chats.filter((c) => working?.has(c.sid)).length, last: Math.max(0, ...g.chats.map((c) => c.openedAt)), count: g.chats.length }))
    .sort((x, y) => y.running - x.running || y.last - x.last);
  const made = projects
    .map((x) => ({ x, chats: mine.filter((r) => r.projectId === x.id) }))
    .map(({ x, chats }) => ({ name: x.name, folder: x.folder ?? capFolder(chats) ?? "", projectId: x.id, running: chats.filter((c) => working?.has(c.sid)).length, last: Math.max(x.createdAt, ...chats.map((c) => c.openedAt)), count: chats.length }))
    .filter((x) => !managerFor(caps, { projectId: x.projectId, folder: x.folder }, live) && !(x.folder && minded(x.folder)));
  const all = [...repos, ...made];
  const word = sameNameWord([...caps.map((m) => ({ name: m.project.name, folder: m.project.folder })), ...all]);
  return all.map((x) => ({ ...x, word: word(x) }));
}

function SideToggle({ on, set, chat, onChat }: { on: boolean; set: (v: boolean) => void; chat: boolean; onChat: () => void }) {
  return (
    <>
      <IconButton icon={<Icon name="message" size={16} />} label={chat ? "Back to Activity" : "Chat with the Captain"} pressed={chat && on} onClick={onChat} />
      <IconButton icon={<Icon name="rewind" size={16} />} label={on ? "Hide history" : "Show history"} pressed={on} onClick={() => set(!on)} />
    </>
  );
}

/* ── Simpler parts (Arun, 2026-12-04: "too much info and not easy to follow", then "easy to setup and run", mock v6) ──────── */

/** The way back up: a goal to its Captain, a Captain or the sessions board to All. ⌘[ does the same. */
function Back({ onClick }: { onClick: () => void }) {
  return (
    <Tooltip content="Back" shortcut="⌘[">
      <IconButton className="cps-back" icon={<Icon name="arrowLeft" size={14} />} label="Back" size="sm" onClick={onClick} />
    </Tooltip>
  );
}

/**
 * Each ask in full, as the thread's permission card shows it (Arun, 2026-12-04: "fully functional and shows everything"): a command
 * whole in its block with what it does chipped beside the question and Always allow, a plan's every step with its tool.
 */
const decisionsOf = (asks: readonly Ask[]): Decision[] =>
  asks.map((x) => {
    const risk = x.command?.length ? commandRisk(x.command) : null;
    const detail = x.command?.length ? (
      <pre className="cps-cmd">{x.command.map((c) => `$ ${c}`).join("\n")}</pre>
    ) : x.steps?.length ? (
      <ol className="cps-steps">
        {x.steps.map((t, i) => (
          <li key={i}>
            <span className="n">{i + 1}</span>
            <span className="t">{t.title}</span>
            {t.tool && <EngineMark tool={t.tool as EngineTool} size={13} />}
          </li>
        ))}
      </ol>
    ) : null;
    return {
      id: x.id,
      question: x.question,
      task: x.meta,
      ...(risk?.label ? { tag: { label: risk.label, ...(risk.tone ? { tone: risk.tone } : {}) } } : {}),
      ...(detail ? { detail } : {}),
      ...(x.kind === "question" ? { kind: "decision" as const, options: (x.options ?? []).map((o) => ({ id: o.id, title: o.title, ...(o.summary ? { summary: o.summary } : {}), ...(o.recommended ? { recommended: true } : {}) })) } : { kind: "approval" as const, facts: [...(x.facts ?? []), ...(x.effect ? [{ label: "Meanwhile", value: x.effect }] : [])], ...askLabels(x), ...(x.always?.length ? { always: `Always allow ${x.always.map((a) => (a.endsWith("*") ? `${a.slice(0, -1).trim()} …` : a)).join(", ")}` } : {}) }),
    };
  });
// Each ask's own words (a stack can hold a plan, a hold and a question), so paging never shows Start on a question.
const askLabels = (cur?: Ask) => ({ approve: cur?.kind === "plan" ? "Start" : cur?.kind === "hold" ? "Bring it together" : cur?.command?.length ? "Run it" : "Yes", decline: cur?.kind === "hold" ? "Look first" : cur?.command?.length ? "Don't" : "Not now" });
const CARD_LABELS = { needsYou: "Needs you", own: "Something else…" };

/** What waits on you, answered where you are: the first ask open with its choices, the rest behind it. */
function NeedsYou({ sh, asks }: { sh: Shared; asks: Ask[] }) {
  if (!asks.length) return null;
  return (
    <section className="cps-needs" data-testid="needs-you" aria-label="Needs you">
      <DecisionCard
        decisions={decisionsOf(asks)}
        onDecide={(id, ans, extra) => {
          const x = asks.find((y) => y.id === id);
          if (x) void sh.answer(x, ans, !!extra?.always);
        }}
        labels={CARD_LABELS}
      />
    </section>
  );
}

/** A button's call to the server: true when it went, else what went wrong is said at the foot of the page. */
/**
 * A goal deleted, from its row or its page, after one question (Arun, 2026-12-04: "be able to delete and edit goals too more
 * easily"): a running one is stopped first, then the goal and its plans leave the list. Sessions its agents worked in stay.
 */
function deleteGoal(sh: Shared, m: Cap, g: GoalRef) {
  const running = g.plan?.status === "running" || g.plan?.status === "draft";
  sh.confirm({
    title: `Delete “${clipText(g.title, 60)}”?`,
    body: g.plan?.status === "running" ? "Its agents stop first. What they made stays in their sessions." : "It leaves the list. Its sessions stay.",
    action: "Delete",
    danger: true,
    onConfirm: () =>
      void (async () => {
        if (running && !(await act(sh, `/api/managers/${m.id}/plans/${g.plan!.id}/cancel`))) return;
        if (!(await act(sh, `/api/managers/${m.id}/forget`, { ...(g.goal ? { goal: g.goal.id } : {}), ...(g.plan ? { plan: g.plan.id } : {}) }))) return;
        if (sh.p.at.goal === g.key) sh.p.go({ captain: m.id });
      })(),
  });
}

async function act(sh: Shared, path: string, body?: unknown): Promise<boolean> {
  const ok = await api(sh.p.identity, path, { method: "POST", ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }).then(
    () => true,
    (e: Error) => (sh.fail(e?.message ? `That didn't go through: ${clipText(e.message, 120)}` : "That didn't go through. Try again."), false),
  );
  sh.refresh();
  return ok;
}

/** A plan's pause, stop or edit sent; what went wrong, or "". */
async function planCall(sh: Shared, m: Cap, pid: string, what: "pause" | "cancel" | "edit", body?: unknown): Promise<string> {
  const r = await api<{ error?: string }>(sh.p.identity, `/api/managers/${m.id}/plans/${pid}/${what}`, { method: "POST", body: JSON.stringify(body ?? {}) }).catch((e: Error) => ({ error: e.message }));
  sh.refresh();
  return r?.error ?? "";
}

/**
 * Edit, Pause or Resume, and Stop for a running goal, one click each (Arun, 2026-12-04: "easy stopping and editing the goals ...
 * so responsive and easy"). Paused, its agents finish the step they're on and nothing new starts. Stop asks once more, in place.
 * Icons on a row; words in a goal's header.
 */
function GoalControls({ sh, m, g, labels }: { sh: Shared; m: Cap; g: GoalRef; labels?: boolean }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState<"" | "pause" | "cancel">("");
  const plan = g.plan;
  const running = plan?.status === "running";
  const editable = plan?.status === "running" || plan?.status === "draft";
  const paused = !!plan?.paused;
  const run = async (what: "pause" | "cancel", body?: unknown) => {
    if (!plan) return;
    setBusy(what);
    const err = await planCall(sh, m, plan.id, what, body);
    if (err) sh.fail(`Couldn't ${what === "cancel" ? "stop" : paused ? "resume" : "pause"} it: ${clipText(err, 100)}`);
    setBusy("");
    setSure(false);
  };
  const stopEv = (e: { stopPropagation: () => void }) => e.stopPropagation();
  // A running goal opens in its editor; a plan waiting for Start is edited where it shows.
  const edit = () => (running && sh.setEdit(g.key), sh.p.go({ captain: m.id, goal: g.key }));
  const del = () => deleteGoal(sh, m, g);
  const pause = () => void run("pause", { pause: !paused });
  if (sure)
    return (
      <span className={`cps-ctl sure${labels ? " big" : ""}`} onClick={stopEv} data-testid="stop-confirm">
        {labels && <span className="q">Stop every agent? What they made stays.</span>}
        <Button size="sm" variant="destructive" loading={busy === "cancel"} onClick={() => void run("cancel")}>
          Stop
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setSure(false)}>
          {labels ? "Cancel" : "Keep"}
        </Button>
      </span>
    );
  return labels ? (
    <span className="cps-ctl big" data-testid="goal-controls">
      {running && (
        <Button size="sm" variant="ghost" icon={<Icon name="pencil" size={13} />} onClick={edit}>
          Edit task
        </Button>
      )}
      {running && (
        <Tooltip content={paused ? "Start the next steps again" : "Agents finish the step they're on; nothing new starts"}>
          <Button size="sm" variant="ghost" icon={<Icon name={paused ? "play" : "pause"} size={13} />} loading={busy === "pause"} onClick={pause}>
            {paused ? "Resume" : "Pause"}
          </Button>
        </Tooltip>
      )}
      {running && (
        <Button size="sm" variant="ghost" icon={<Icon name="stop" size={13} />} onClick={() => setSure(true)}>
          Stop
        </Button>
      )}
      <Button size="sm" variant="ghost" icon={<Icon name="trash" size={13} />} onClick={del} data-testid="goal-delete">
        Delete
      </Button>
    </span>
  ) : (
    <span className="cps-ctl" onClick={stopEv} onKeyDown={stopEv} data-testid="row-controls">
      {editable ? <IconButton size="sm" icon={<Icon name="pencil" size={13} />} label="Edit task" onClick={edit} /> : <span className="slot" />}
      {running ? <IconButton size="sm" icon={<Icon name={paused ? "play" : "pause"} size={13} />} label={paused ? "Resume" : "Pause"} onClick={pause} disabled={!!busy} /> : <span className="slot" />}
      {running ? <IconButton size="sm" icon={<Icon name="stop" size={13} />} label="Stop" onClick={() => setSure(true)} /> : <span className="slot" />}
      <IconButton size="sm" icon={<Icon name="trash" size={13} />} label="Delete task" onClick={del} data-testid="row-delete" />
    </span>
  );
}

/**
 * A running goal changed in place: its name, and its steps that haven't started (reworded, given another tool, dropped, added).
 * Started steps show as they are. Saved, the Captain carries on with the new list; agents on the other steps never stop.
 */
function EditGoal({ sh, m, g, onDone }: { sh: Shared; m: Cap; g: GoalRef; onDone: () => void }) {
  const plan = g.plan!;
  const tasks = realTasks(plan);
  const open = (t: PlanTask) => t.status === "queued" || t.status === "blocked";
  const [title, setTitle] = useState(g.title);
  const [rows, setRows] = useState(() => tasks.filter(open).map((t) => ({ key: t.id, id: t.id as string | undefined, text: t.text, tool: t.tool as EngineTool | undefined })));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (i: number, v: Partial<(typeof rows)[number]>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...v } : r)));
  // Dragged by its handle, or moved with ⌥↑ ⌥↓ in its box: the order the steps that haven't started go in.
  const [drag, setDrag] = useState<number | null>(null);
  const move = (from: number, to: number) => setRows((rs) => (to < 0 || to >= rs.length ? rs : ((c) => (c.splice(to, 0, c.splice(from, 1)[0]!), c))([...rs])));
  const save = async () => {
    setBusy(true);
    setErr("");
    const e = await planCall(sh, m, plan.id, "edit", { title, tasks: rows.filter((r) => r.text.trim()).map((r) => ({ ...(r.id ? { id: r.id } : {}), text: r.text, ...(r.tool ? { tool: r.tool } : {}) })) });
    setBusy(false);
    if (e && !/Nothing changed/.test(e)) setErr(e);
    else onDone();
  };
  // A step whose agent waits on you is amber, as in the step list and everywhere else (2026-12-07 audit: it was the working blue).
  const dot = (t: PlanTask): DotKind => {
    if (t.status === "done") return "done";
    if (t.status === "failed") return "bad";
    const ag = agentOf(m, t.agent);
    return ag && agentStatus(ag) === "needs" ? "need" : "live";
  };
  return (
    <div
      className="cps-edit"
      data-testid="goal-edit"
      onKeyDown={(e) => {
        // Esc leaves it as it was; ⌘↵ saves, like the plan's Start.
        if (e.key === "Escape" && !e.defaultPrevented) (e.preventDefault(), e.stopPropagation(), onDone());
        else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !busy) (e.preventDefault(), void save());
      }}
    >
      <input className="ttl" value={title} onChange={(e) => setTitle(e.currentTarget.value)} aria-label="Goal" maxLength={160} />
      <div className="steps">
        {tasks.filter((t) => !open(t)).map((t) => (
          <div className="st locked" key={t.id}>
            <Dot s={dot(t)} />
            <span className="t">{taskTitle(t)}</span>
            <span className="who">{taskTool(m, t) ? <EngineMark tool={taskTool(m, t)!} size={12} /> : null}{toolName(taskTool(m, t))}</span>
          </div>
        ))}
        {rows.map((r, i) => (
          <div
            className={`st${drag === i ? " dragging" : ""}`}
            key={r.key}
            data-testid="edit-step"
            onDragOver={(e) => {
              if (drag === null) return;
              e.preventDefault();
              if (drag !== i) (move(drag, i), setDrag(i));
            }}
            onDrop={(e) => e.preventDefault()}
          >
            <span className="grip" draggable onDragStart={(e) => (e.dataTransfer.setData("text/plain", r.key), (e.dataTransfer.effectAllowed = "move"), setDrag(i))} onDragEnd={() => setDrag(null)} title="Drag to move" aria-hidden>
              <Icon name="grip" size={14} />
            </span>
            <input
              value={r.text}
              onChange={(e) => set(i, { text: e.currentTarget.value })}
              onKeyDown={(e) => e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && (e.preventDefault(), move(i, i + (e.key === "ArrowUp" ? -1 : 1)))}
              aria-label={`Step ${i + 1}`}
              placeholder="What this step does"
              autoFocus={!r.id && i === rows.length - 1}
            />
            <DropdownMenu
              align="end"
              aria-label="Coding tool"
              items={[{ label: "Captain picks", icon: <Face seed={m.look} size={14} cap />, checked: !r.tool, onSelect: () => set(i, { tool: undefined }) }, ...ENGINE_TOOLS.map((t) => ({ label: ENGINE_NAMES[t], icon: <EngineMark tool={t} size={14} />, checked: r.tool === t, onSelect: () => set(i, { tool: t }) }))]}
              trigger={({ triggerProps }) => (
                <Button {...triggerProps} size="sm" variant="secondary" icon={r.tool ? <EngineMark tool={r.tool} size={13} /> : <Face seed={m.look} size={13} cap />} iconRight={<Icon name="chevronDown" size={11} />}>
                  {r.tool ? ENGINE_NAMES[r.tool] : "Captain picks"}
                </Button>
              )}
            />
            <IconButton size="sm" icon={<Icon name="x" size={13} />} label="Drop this step" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} />
          </div>
        ))}
        <button type="button" className="st add" onClick={() => setRows((rs) => [...rs, { key: `n${Date.now()}`, id: undefined, text: "", tool: undefined }])}>
          <Icon name="plus" size={13} />
          Add a step
        </button>
      </div>
      {err && <p className="cps-err" role="alert">{err}</p>}
      <div className="pfoot">
        <Tooltip content="Save the plan" shortcut="⌘↵">
          <Button variant="primary" onClick={() => void save()} loading={busy}>
            Save
          </Button>
        </Tooltip>
        <Tooltip content="Leave it as it was" shortcut="Esc">
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </Tooltip>
      </div>
    </div>
  );
}

/* ── Making the plan (Arun, 2026-12-04: "i need some visual feedback ... for the captain plan ... as it works to make the plan") ── */

type Pending = { text: string; at: number };
const PLANNING_KEY = "fw.captains.planning";
const readPlanning = (): Record<string, Pending> => {
  try {
    return JSON.parse(sessionStorage.getItem(PLANNING_KEY) ?? "{}") as Record<string, Pending>;
  } catch {
    return {};
  }
};
const markPlanning = (id: string, v: Pending | null) => {
  try {
    const all = readPlanning();
    if (v) all[id] = v;
    else delete all[id];
    sessionStorage.setItem(PLANNING_KEY, JSON.stringify(all));
  } catch {
    /* it shows without */
  }
  dispatchEvent(new Event(PLANNING_KEY));
};
/** A goal just asked for, until its plan is made: then the goal opens (its plan to approve, or it running on Run to ready). */
function usePlanning(sh: Shared, m: Cap): Pending | null {
  const [all, setAll] = useState(readPlanning);
  useEffect(() => {
    const on = () => setAll(readPlanning());
    addEventListener(PLANNING_KEY, on);
    return () => removeEventListener(PLANNING_KEY, on);
  }, []);
  const pl = all[m.id];
  const made = pl ? (m.plans ?? []).filter((x) => x.at >= pl.at - 2000).sort((a, b) => b.at - a.at)[0] : undefined;
  const stale = !!pl && sh.now - pl.at > 15 * 60_000;
  useEffect(() => {
    if (!pl) return;
    if (stale) return markPlanning(m.id, null);
    if (!made) return;
    markPlanning(m.id, null);
    const g = goalsOf(m).find((x) => x.plans.some((y) => y.id === made.id));
    if (g) sh.p.go({ captain: m.id, goal: g.key });
  }, [pl, made?.id, stale]);
  return pl && !made && !stale ? pl : null;
}

const STEP_MARK: Record<string, string> = { read: "file", search: "search", run: "terminal", edit: "pencil", web: "globe" };

/** The Captain at work on the plan: what you asked, its steps as they happen, the plan's place drawn in until it lands. */
function Planning({ sh, m, pl }: { sh: Shared; m: Cap; pl: Pending }) {
  const c = m.captain;
  const working = c?.state === "running";
  const turn = c?.since && c.since >= pl.at - 5000 ? c : undefined;
  const steps = turn?.steps ?? [];
  const reply = [...(m.chat ?? [])].reverse().find((x) => x.who === "captain" && x.at >= pl.at);
  // Its own second hand (the page's clock moves slower than a timer should), stopped once it has stopped.
  const [now, setNow] = useState(Date.now);
  const quiet = !working && now - pl.at > 20_000;
  const over = quiet || c?.state === "errored";
  useEffect(() => {
    if (over) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [over]);
  const stoppedAt = Math.max(pl.at, ...(turn?.steps ?? []).map((x) => x.at), reply?.at ?? 0);
  const took = Math.max(0, Math.round(((over ? stoppedAt : now) - pl.at) / 1000));
  const last = steps.at(-1);
  const thinking = working && !!turn?.activity && (!last || last.done);
  return (
    <div className="cps-planning" data-testid="captain-planning">
      <div className="phd">
        <span className={`face${!over ? " on" : ""}`} aria-hidden><Face seed={m.look} size={32} cap /></span>
        <div>
          <h2 role="status">{c?.state === "errored" ? "It couldn't start on the plan" : quiet ? (reply ? "The Captain answered" : "It stopped before a plan") : "Making the plan"}</h2>
          <div className="s">
            <span className="q">“{clipText(pl.text, 140)}”</span>
            <span className="t" aria-hidden>{Math.floor(took / 60)}:{String(took % 60).padStart(2, "0")}</span>
          </div>
        </div>
      </div>
      {c?.state === "errored" && c.reason && <p className="cps-err" role="alert">{c.reason}</p>}
      <div className="trail">
        {steps.map((x, i) => (
          <div className={`st${x.done ? " ok" : " go"}`} key={`${x.at}:${i}`}>
            <span className="k">{x.done ? <Icon name="check" size={11} /> : null}</span>
            {STEP_MARK[x.kind] ? <Icon name={STEP_MARK[x.kind] as never} size={13} className="ic" /> : <span className="ic" />}
            <span className="tx">{x.text}</span>
          </div>
        ))}
        {(thinking || (!steps.length && !quiet)) && (
          <div className="st go">
            <span className="k" />
            <span className="tx">{turn?.activity ?? "Reading what you asked"}</span>
          </div>
        )}
      </div>
      {reply && quiet && <p className="reply">{clipText(reply.text, 600)}</p>}
      {!quiet && (
        <div className="ghost" aria-hidden>
          <div className="gh-t">The plan</div>
          {[0.9, 0.7, 0.8].map((w, i) => (
            <div className="gh-r" key={i}><span className="n">{i + 1}</span><span className="bar" style={{ width: `${w * 60}%` }} /></div>
          ))}
        </div>
      )}
      <div className="foot">
        {quiet || c?.state === "errored" ? (
          <>
            <Button size="sm" variant="primary" onClick={() => void sh.a.say(m.id, pl.text).then(() => (markPlanning(m.id, { text: pl.text, at: Date.now() }), sh.refresh()))}>Ask again</Button>
            <Button size="sm" variant="ghost" onClick={() => markPlanning(m.id, null)}>Back</Button>
          </>
        ) : (
          <span className="mu">{m.autonomy === "run" ? "Starts on its own" : "Waits for your Start"}</span>
        )}
      </div>
    </div>
  );
}


const SIDE_W_KEY = "fw.captains.sideW";
const SIDE_MIN = 260;

const FACES = ["cap:ada", "cap:bo", "cap:cy", "cap:dee", "cap:eli", "cap:fay", "cap:gus", "cap:hal", "cap:ivy", "cap:jo"];
const sameFolder = (x: string, y: string) => x.replace(/[\\/]+$/, "").toLowerCase() === y.replace(/[\\/]+$/, "").toLowerCase();

/**
 * A project's Captain added on one page (Arun, 2026-12-04: "so easy to add a captain ... to a project where there is alot of
 * threads"): the sessions it takes over, how far it goes on its own, one button. Its tool, model and limits start as the New
 * Captain sheet's do and are in its settings.
 */
/** A folder that isn't a project yet, from the computer's own picker. */
const otherFolder = (sh: Shared) => {
  const pick = window.fridayDesktop?.pickFolder;
  if (pick) void pick().then((f) => f && sh.addTo({ name: f.split(/[\\/]/).filter(Boolean).pop() ?? f, folder: f }), () => sh.fail("The folder picker didn't open. Try again."));
};

/** A project you made with no folder yet: a folder of yours, or a new one in ~/Friday/Projects, then its Captain there. */
const whereFor = (sh: Shared, x: Free): DropdownMenuItem[] => {
  const pick = window.fridayDesktop?.pickFolder;
  return [
    ...(pick ? [{ label: "Choose a folder…", icon: <Icon name="folder" size={14} />, onSelect: () => void pick().then((f) => f && sh.addTo({ ...x, folder: f }), () => sh.fail("The folder picker didn't open. Try again.")) }] : []),
    {
      label: "Make a new one",
      icon: <Icon name="folderPlus" size={14} />,
      shortcut: "~/Friday/Projects",
      onSelect: () =>
        void hostApi<{ folder: string }>(sh.p.identity, "/api/runner/folder.new", { method: "POST", body: JSON.stringify({ name: x.name }) }).then(
          (r) => sh.addTo({ ...x, folder: r.folder }),
          (e: Error) => sh.fail(`Couldn't make a folder for ${x.name}: ${e.message}`),
        ),
    },
  ];
};

/** The + by Captains: the projects without one, a pick links it up. Nothing else to fill in. */
function LinkProject({ sh, size }: { sh: Shared; size?: "sm" }) {
  const free = projectsOf(sh.p.recents, sh.caps, sh.p.working, sh.p.projects);
  const items: DropdownMenuItem[] = [
    // A repo by its tile, a project you made by its folder; the faint parent folder when two have one name (the mock's "web
    // side-project"). One you made with no folder asks where it lives (Arun, 2026-12-05: "Build it").
    ...free.map((x): DropdownMenuItem => ({
      label: x.name,
      ...(x.projectId ? { icon: <Icon name="folder" size={14} /> } : { logo: <RepoTile name={x.name} /> }),
      ...(x.word ? { shortcut: x.word } : {}),
      disabled: !!sh.adding,
      ...(x.folder ? { onSelect: () => sh.addTo(x) } : { submenu: whereFor(sh, x) }),
    })),
    ...(window.fridayDesktop?.pickFolder ? [{ label: "Another folder…", icon: <Icon name="folder" size={14} />, divider: free.length > 0, onSelect: () => otherFolder(sh) }] : []),
  ];
  return (
    <DropdownMenu
      align="end"
      title="Add a Captain to"
      menuClassName="cps-link-menu"
      items={items}
      empty="Every project has a Captain"
      trigger={({ triggerProps }) => <IconButton {...triggerProps} icon={<Icon name="plus" size={15} />} label="Add a Captain" {...(size ? { size } : {})} data-testid="link-project" />}
    />
  );
}

/** Projects with sessions and no Captain, one button each, under All. */
function NoCaptain({ sh }: { sh: Shared }) {
  const list = projectsOf(sh.p.recents, sh.caps, sh.p.working, sh.p.projects).filter((x) => x.folder).slice(0, 8);
  if (!list.length || sh.narrow) return null;
  return (
    <section className="cps-noc" data-testid="no-captain" aria-label="No Captain yet">
      <div className="sec"><b>No Captain yet</b></div>
      {list.map((x) => (
        <div className="pj" key={x.folder}>
          <Icon name="folder" size={14} />
          <span className="t">
            {x.name}
            {x.word && <span className="w">{x.word}</span>}
          </span>
          <span className="n">{x.count} session{x.count === 1 ? "" : "s"}</span>
          <Button size="sm" variant="secondary" loading={sh.adding === x.folder} onClick={() => sh.addTo(x)}>
            Add Captain
          </Button>
        </div>
      ))}
    </section>
  );
}

/* ── The Captains list ──────────────────────────────────────────────────────────────────────────────────────────────── */

function CapList({ sh, sel }: { sh: Shared; sel: string }) {
  const { caps, asks, p } = sh;
  const failed = (m: Cap) => !!m.stall || m.captain?.state === "errored" || (m.plans ?? []).some((x) => x.status === "running" && x.tasks.some((t) => t.status === "failed"));
  // Two projects shown with one name: each Captain's says its parent folder after it, faint (the mock's "web  acme"), only then.
  const word = sameNameWord([...caps.map((m) => ({ name: m.project.name, folder: m.project.folder })), ...projectsOf(p.recents, caps, p.working, p.projects)]);
  const row = (id: string, icon: ReactNode, t: ReactNode, onClick: () => void, end?: ReactNode) => (
    <button key={id} type="button" className={`li${sel === id ? " on" : ""}`} aria-current={sel === id ? "page" : undefined} onClick={onClick}>
      {icon}
      <span className="t">{t}</span>
      {end}
    </button>
  );
  return (
    <aside className="cps-list" aria-label="Captains list">
      <div className="cl-h">
        Captains
        <span className="cps-sp" />
        <LinkProject sh={sh} size="sm" />
      </div>
      <div className="cl-b">
        {!caps.length ? (
          null
        ) : (
          <>
            {row("all", <span className="gi"><Icon name="grid" size={14} /></span>, "All", () => p.go({}), asks.length ? <span className="n need">{asks.length}</span> : null)}
            {caps.map((m) => {
              const n = asks.filter((x) => x.cap === m.id).length;
              return row(
                m.id,
                <Face seed={m.look} cap off={!m.on} />,
                ((w) => (w ? <>{m.project.name}<span className="w">{w}</span></> : m.project.name))(word({ name: m.project.name, folder: m.project.folder })),
                () => p.go({ captain: m.id }),
                <>
                  {failed(m) && <span className="pd bad" role="img" aria-label="something failed" />}
                  {n ? <span className="n need">{n}</span> : null}
                </>,
              );
            })}
          </>
        )}
        <div className="cl-sep" />
        {row("sessions", <span className="gi"><Icon name="board" size={14} /></span>, "Sessions board", () => p.go({ sessions: true }))}
      </div>
    </aside>
  );
}

/** Table, the sessions board, and which rows to show. */
function ViewMenu({ sh }: { sh: Shared }) {
  const sessions = !!sh.p.at.sessions;
  const items: DropdownMenuItem[] = [
    { label: "Tasks", icon: <Icon name="list" size={14} />, checked: !sessions, onSelect: () => sh.p.go({}) },
    { label: "Sessions board", description: "Every session as cards, its Timeline", icon: <Icon name="board" size={14} />, checked: sessions, onSelect: () => sh.p.go({ sessions: true }) },
  ];
  return (
    <DropdownMenu
      align="end"
      items={items}
      aria-label="View"
      trigger={({ triggerProps }) => (
        <Button {...triggerProps} variant="ghost" size="sm" iconRight={<Icon name="chevronDown" size={12} />}>
          {sessions ? "Sessions board" : "Tasks"}
        </Button>
      )}
    />
  );
}

/* ── All ────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

function AllView({ sh, gone, sideToggle }: { sh: Shared; gone: boolean; sideToggle: ReactNode }) {
  const { caps, asks, p } = sh;
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"open" | "done">("open");
  const search = useRef<HTMLInputElement>(null);
  // Every Captain's tasks in one list, the way one Captain's page has them (Arun, 2026-12-08: "Yes, rework All"): what needs you
  // first, then what's ready, then what's working; each card names its project.
  const q = query.trim().toLowerCase();
  const rows = caps
    .flatMap((m) => tasksOf(m, asks).map((r) => ({ m, r })))
    .filter(({ m, r }) => !q || `${m.project.name} ${r.g.title}`.toLowerCase().includes(q))
    .sort((x, y) => TASK_RANK[x.r.s] - TASK_RANK[y.r.s] || y.r.g.at - x.r.g.at);
  const open = rows.filter(({ r }) => openState(r.s));
  const done = rows.filter(({ r }) => !openState(r.s));
  const list = view === "open" ? open : done;
  // What a Captain asks that isn't any one task's.
  const loose = asks.filter((x) => !x.goal || !caps.some((m) => m.id === x.cap && goalsOf(m).some((g) => g.key === x.goal)));
  const looseS = looseSids(caps, [...p.working, ...p.needSids]);
  // "/" finds, as the board's did.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || (e.target as Element | null)?.closest?.("input, textarea, [contenteditable]")) return;
      e.preventDefault();
      search.current?.focus();
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);
  return (
    <>
      {!sh.narrow && (
        <header className="cps-hd">
          {/* The search on the left, a field with its / key, as Skills, Plugins and Settings have it (Arun, 2026-11-19). */}
          <label className="cps-find">
            <Icon name="search" size={14} />
            <input
              ref={search}
              type="search"
              value={query}
              placeholder="Search tasks"
              aria-label="Search tasks"
              onChange={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => e.key === "Escape" && query && (e.stopPropagation(), setQuery(""))}
            />
            {!query && <kbd>/</kbd>}
          </label>
          <span className="cps-sp" />
          {sideToggle}
          {caps.length > 0 && <NewGoal sh={sh} />}
        </header>
      )}
      <div className="cps-main simple" data-testid="captains-all">
        {gone && <p className="cps-gone" role="status">That Captain is gone. It may have been removed.</p>}
        <NeedsYou sh={sh} asks={loose} />
        {caps.length > 0 && <TaskStart sh={sh} m={caps[0]!} pick={caps} />}
        {caps.length > 0 && (
          <section className="cps-tasks" aria-label="Tasks">
            <div className="sec">
              <b>{view === "open" ? "Open" : "Done"}</b>{list.length}
              <span className="cps-sp" />
              <SegmentedControl size="sm" value={view} onChange={setView} aria-label="Open or done tasks" options={[{ value: "open", label: "Open", count: open.length }, { value: "done", label: "Done", count: done.length }]} />
            </div>
            {list.map(({ m, r }) => (
              <TaskCard key={`${m.id}:${r.g.key}`} sh={sh} m={m} r={r} showCap={caps.length > 1} />
            ))}
            {!list.length && <p className="cps-none">{q ? "Nothing matches." : view === "open" ? "Nothing open. Hand a Captain something above." : "Nothing done yet."}</p>}
          </section>
        )}
        {looseS.length > 0 && <LooseStack sh={sh} sids={looseS} />}
        <NoCaptain sh={sh} />
        {/* Tickets (Ticket → PR): each ticket's stage, its plan with Start, its pull request with Merge (Tickets.tsx). */}
        <TicketsSection identity={sh.p.identity} narrow={sh.narrow} />
      </div>
    </>
  );
}

function LooseStack({ sh, sids }: { sh: Shared; sids: string[] }) {
  const r = sh.p.recents.find((x) => x.sid === sids[0]);
  return (
    <button type="button" className="sr" onClick={() => sh.p.go({ sessions: true })}>
      <span className="gi"><Icon name="chat" size={14} /></span>
      <span className="l l1"><span className="t mu">No Captain</span></span>
      <span className="l"><span className="t">{r?.alias || r?.title || "A session"}</span></span>
      <span className="l l3"><Dot s={sh.p.needSids.has(sids[0]!) ? "need" : "live"} /><span className="t">{sids.length} session{sids.length === 1 ? "" : "s"}</span></span>
      <span className="l" />
    </button>
  );
}

/** The narrow header: the switcher (where you are, as a menu), then Captains · Activity. */
function NarrowHead({ sh, m, goal, tab, setTab }: { sh: Shared; m: Cap | undefined; goal: GoalRef | undefined; tab: "caps" | "act"; setTab: (t: "caps" | "act") => void }) {
  const items: DropdownMenuItem[] = [{ label: "All", checked: !m, onSelect: () => sh.p.go({}) }, ...sh.caps.map((c) => ({ label: c.project.name, checked: m?.id === c.id, onSelect: () => sh.p.go({ captain: c.id }) })), { label: "Sessions board", divider: true, onSelect: () => sh.p.go({ sessions: true }) }];
  const evN = (m ? eventsOf(m, sh.now) : allEvents(sh.caps, sh.now)).filter((e) => sh.now - e.at < 864e5).length;
  return (
    <>
      <header className="cps-hd">
        <DropdownMenu
          items={items}
          aria-label="Where"
          trigger={({ triggerProps }) => (
            <Button {...triggerProps} variant="ghost" size="sm" className="cps-switch" iconRight={<Icon name="chevronDown" size={12} />}>
              {m ? `${m.project.name}${goal ? ` / ${goal.title}` : ""}` : "Captains"}
            </Button>
          )}
        />
        <span className="cps-sp" />
        <LinkProject sh={sh} />
      </header>
      <div className="cps-tabs">
        <SegmentedControl
          kind="tabs"
          variant="underline"
          size="sm"
          value={tab}
          onChange={setTab}
          aria-label="Captains or Activity"
          options={[
            { value: "caps", label: m ? (goal ? "Task" : m.project.name) : "Captains", ...(m ? {} : { count: sh.caps.length }) },
            { value: "act", label: goal ? "Timeline" : "Activity", count: evN },
          ]}
        />
      </div>
    </>
  );
}

/* ── A Captain ──────────────────────────────────────────────────────────────────────────────────────────────────────── */

/* ── The simpler Captain: hand it a task, get back a change or a question (Arun, 2026-12-07, phase 1) ───────────────────── */

/** Every task of a Captain with its state, for the page's list and the left panel: open ones by what they ask of you, then newest. */
type TaskRow = { g: GoalRef; s: TaskState; asks: Ask[] };
function tasksOf(m: Cap, asks: readonly Ask[]): TaskRow[] {
  return goalsOf(m)
    .map((g) => {
      const mine = asks.filter((x) => x.cap === m.id && x.goal === g.key);
      return { g, s: taskStateOf(g, mine.length), asks: mine };
    })
    .sort((a, b) => TASK_RANK[a.s] - TASK_RANK[b.s] || b.g.at - a.g.at);
}
const openState = (s: TaskState) => s === "needs" || s === "ready" || s === "working";

/** A task's state in its one word: the app's Badge, with a turning ring while it works. */
function TaskChip({ s }: { s: TaskState }) {
  return (
    <Badge tone={TASK_TONE[s]} className={`cps-chip ${s}`} data-testid="state-chip" {...(s === "working" ? { icon: <span className="cps-spin" aria-hidden /> } : {})}>
      {TASK_WORD[s]}
    </Badge>
  );
}

/** "4m", "2h", "3d": how long ago, short. */
const ago = (at: number, now: number) => {
  const m = Math.max(0, Math.round((now - at) / 60_000));
  return m < 60 ? `${m || 1}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};

/** The ··· of a task: edit, pause or resume, stop (asked first), delete. */
function TaskMenu({ sh, m, g }: { sh: Shared; m: Cap; g: GoalRef }) {
  const plan = g.plan;
  const running = plan?.status === "running";
  const editable = running || plan?.status === "draft";
  const paused = !!plan?.paused;
  const call = async (what: "pause" | "cancel", body?: unknown) => {
    if (!plan) return;
    const err = await planCall(sh, m, plan.id, what, body);
    if (err) sh.fail(`Couldn't ${what === "cancel" ? "stop" : paused ? "resume" : "pause"} it: ${clipText(err, 100)}`);
  };
  const items: DropdownMenuItem[] = [
    ...(editable ? [{ label: "Edit task", onSelect: () => (running && sh.setEdit(g.key), sh.p.go({ captain: m.id, goal: g.key })) }] : []),
    ...(running ? [{ label: paused ? "Resume" : "Pause", onSelect: () => void call("pause", { pause: !paused }) }] : []),
    ...(running ? [{ label: "Stop", onSelect: () => sh.confirm({ title: `Stop "${clipText(g.title, 60)}"?`, body: "Every agent on it stops. What they made stays.", action: "Stop", danger: true, onConfirm: () => void call("cancel") }) }] : []),
    { label: "Delete", danger: true, divider: editable || running, onSelect: () => deleteGoal(sh, m, g) },
  ];
  return (
    <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <DropdownMenu align="end" aria-label="Task" items={items} trigger={({ triggerProps }) => <IconButton {...triggerProps} size="sm" icon={<Icon name="more" size={14} />} label="Task menu" />} />
    </span>
  );
}

/**
 * The page's centre: the Captain's face, "What should shop get done?", the box, the one switch and a few starters (Arun, 2026-12-07:
 * "make the chat input box the center focus"). Off, the Captain plans and starts, and its finished work waits for "Put in my folder";
 * on, every task waits for Start. A Captain set to run to ready reads as off until the switch is touched.
 */
const STARTERS = ["Find and fix bugs", "Tighten up the tests", "What should we work on next?"];
function TaskStart({ sh, m: m0, pick }: { sh: Shared; m: Cap; pick?: readonly Cap[] }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // On All, which Captain gets it: the one you picked, else the first.
  const [chosen, setChosen] = useState<string | null>(null);
  const m = (pick && pick.find((c) => c.id === chosen)) || m0;
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => takeFocus(box.current), [m0.id]);
  const planFirst = (m.autonomy ?? "merge") === "ask";
  const send = async (t: string) => {
    const v = t.trim();
    if (!v || busy) return;
    setBusy(true);
    const at = Date.now();
    if (await sh.a.say(m.id, v)) {
      setText("");
      markPlanning(m.id, { text: v, at });
      sh.refresh();
      // From All, its Captain's page shows it being planned.
      if (pick) sh.p.go({ captain: m.id });
    }
    setBusy(false);
  };
  const many = !!pick && pick.length > 1;
  return (
    <div className="cps-start hero" data-testid="captain-start">
      <Face seed={m.look} size={44} cap off={!m.on} />
      <h2>{many ? "What should get done?" : `What should ${m.project.name} get done?`}</h2>
      <form
        className="box"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <textarea
          ref={box}
          aria-label="What should get done"
          placeholder={`Describe a change to ${m.project.name}`}
          rows={1}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(text);
            }
          }}
        />
        <div className="ft">
          {many && (
            <DropdownMenu
              align="start"
              aria-label="Which Captain"
              items={pick!.map((c) => ({ label: c.project.name, icon: <Face seed={c.look} size={14} cap />, checked: c.id === m.id, onSelect: () => setChosen(c.id) }))}
              trigger={({ triggerProps }) => (
                <button {...triggerProps} type="button" className="cps-pick" data-testid="task-for">
                  <Face seed={m.look} size={16} cap />
                  {m.project.name}
                  <Icon name="chevronDown" size={12} />
                </button>
              )}
            />
          )}
          <span className="cps-sp" />
          <Switch
            size="sm"
            placement="end"
            label="Show me the plan first"
            checked={planFirst}
            onChange={(e) => void sh.a.change(m.id, { autonomy: e.currentTarget.checked ? "ask" : "merge" })}
            data-testid="plan-first"
          />
          <i className="cps-ft-sep" aria-hidden />
          <IconButton icon={<Icon name="arrowUp" size={15} />} label="Hand it over" variant="secondary" disabled={!text.trim() || busy} type="submit" />
        </div>
      </form>
      <div className="starters">
        {STARTERS.map((t) => (
          <button key={t} type="button" className="starter" onClick={() => void send(t)} disabled={busy}>
            {t}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The tools a task's agents run on, as their marks: who is doing it, at a glance. */
function TaskTools({ m, g }: { m: Cap; g: GoalRef }) {
  const tools = [...new Set((g.plan ? realTasks(g.plan) : []).map((t) => taskTool(m, t)).filter(Boolean) as string[])].slice(0, 3);
  if (!tools.length) return <Face seed={m.look} size={22} cap off={!m.on} />;
  return (
    <span className="cps-tools" aria-label={tools.map(toolName).join(", ")}>
      {tools.map((t) => (
        <span key={t} className="mk"><EngineMark tool={t as EngineTool} size={14} /></span>
      ))}
    </span>
  );
}

/** One task, as a card in the page's list: its head (tools, title, state, menu), then what the state asks of you. */
function TaskCard({ sh, m, r, showCap }: { sh: Shared; m: Cap; r: TaskRow; showCap?: boolean }) {
  const { g, s } = r;
  const { now, p } = sh;
  const open = () => p.go({ captain: m.id, goal: g.key });
  const plan = g.plan;
  const tasks = plan ? realTasks(plan) : [];
  const [merging, setMerging] = useState(false);
  const head = (
    <div className="tc-h">
      <TaskTools m={m} g={g} />
      <button type="button" className="tc-t" onClick={open} title={g.title}>{g.title}</button>
      {showCap && (
        <button type="button" className="tc-cap" onClick={() => p.go({ captain: m.id })}>
          {m.project.name}
        </button>
      )}
      <span className="cps-sp" />
      <TaskChip s={s} />
      <TaskMenu sh={sh} m={m} g={g} />
    </div>
  );
  if (s === "needs") {
    return (
      <article className="cps-task needs" data-testid={`task-${g.key}`}>
        {head}
        {r.asks.length ? (
          <DecisionCard
            decisions={decisionsOf(r.asks)}
            onDecide={(id, ans, extra) => {
              const x = r.asks.find((y) => y.id === id);
              if (x) void sh.answer(x, ans, !!extra?.always);
            }}
            labels={CARD_LABELS}
          />
        ) : plan ? (
          <div className="tc-b">
            <span className="tc-s">The plan is ready: {plural(tasks.length, "step")}{((ts) => (ts.length ? `, on ${ts.join(", ")}` : ""))([...new Set(tasks.map((t) => toolName(taskTool(m, t))).filter(Boolean))])}.</span>
            <span className="cps-sp" />
            <Button size="sm" variant="ghost" onClick={open}>See the plan</Button>
            <Button size="sm" variant="primary" onClick={() => sh.openReview(`plan:${m.id}:${plan.id}`)}>Start</Button>
          </div>
        ) : null}
      </article>
    );
  }
  if (s === "ready") {
    const ship = plan?.shipped;
    const part = plan?.hold && plan.status === "running" ? `${plan.hold.tasks.length} of ${tasks.length} steps ready` : null;
    const merge = () => plan && (setMerging(true), void act(sh, `/api/managers/${m.id}/plans/${plan.id}/merge`).finally(() => setMerging(false)));
    const facts = [part ?? plural(tasks.length, "step"), plan?.final && plan.final.status !== "none" ? `end check ${plan.final.status}` : "", ship?.branch ?? ""].filter(Boolean);
    return (
      <article className="cps-task ready" data-testid={`task-${g.key}`}>
        <button type="button" className="tc-tile" onClick={open} aria-label={`Review ${g.title}`}>
          <i className="tl-bar" /><i className="tl-ln w1" /><i className="tl-ln w2" /><i className="tl-ln w3" /><i className="tl-ln w2" />
        </button>
        <div className="tc-main">
          {head}
          <div className="tc-facts">{facts.map((f, i) => <span key={i}>{i > 0 && <Sep />}{f}</span>)}</div>
          <div className="tc-acts">
            <Button size="sm" variant="primary" icon={<Icon name="eye" size={13} />} onClick={open}>Review</Button>
            {ship?.prUrl && <Button size="sm" variant="secondary" icon={<Icon name="gitPullRequest" size={13} />} onClick={() => window.open(ship.prUrl, "_blank", "noopener")}>Open PR</Button>}
            {plan?.hold && <Button size="sm" variant="secondary" icon={<Icon name="folder" size={13} />} loading={merging} onClick={merge} data-testid="put-in-folder">Put in my folder</Button>}
          </div>
        </div>
      </article>
    );
  }
  if (s === "working") {
    const busy = (m.agents ?? []).filter((x) => (agentStatus(x) === "working" || agentStatus(x) === "needs") && tasks.some((t) => t.id === x.task && t.agent === x.id));
    const lead = busy[0];
    const leadTask = lead ? tasks.find((t) => t.id === lead.task) : undefined;
    const failed = tasks.find((t) => t.status === "failed");
    const started = Math.min(...tasks.map((t) => t.started ?? Infinity));
    const line = plan?.paused ? "Paused: nothing new starts" : failed ? `${taskTitle(failed)} failed, trying again` : lead ? clipText(lead.activity ?? (leadTask ? taskTitle(leadTask) : "Working"), 90) : g.state === "running" ? "Between steps" : "Working";
    return (
      <article className="cps-task working click" data-testid={`task-${g.key}`} onClick={open}>
        {head}
        <div className="tc-b">
          <span className="tc-s">{line.replace(/^./, (c) => c.toUpperCase())}</span>
          <span className="cps-sp" />
          {g.total > 1 && <span className="tc-n">{g.done} of {g.total}</span>}
          {started < Infinity && <span className="tc-n">{mins(now - started)}</span>}
        </div>
      </article>
    );
  }
  // Done and Didn't finish: one quiet row.
  const ship = plan?.shipped;
  const why = s === "failed" ? (plan?.final?.why ?? tasks.find((t) => t.status === "failed")?.result ?? (g.state === "stopped" ? "Stopped" : "")) : ship?.prUrl ? "Pull request opened" : ship?.branch ? `On ${ship.branch}` : "";
  return (
    <article className={`cps-task row ${s} click`} data-testid={`task-${g.key}`} onClick={open}>
      <span className={`tc-ic ${s}`} aria-hidden><Icon name={s === "done" ? "check" : "x"} size={11} /></span>
      <span className="tc-t">{g.title}</span>
      {why && <span className="tc-why">{clipText(why, 70)}</span>}
      <span className="cps-sp" />
      {s === "failed" && (
        <Button size="sm" variant="ghost" icon={<Icon name="refresh" size={13} />} onClick={(e) => (e.stopPropagation(), void sh.a.say(m.id, g.goal?.ask || g.title).then((ok) => ok && markPlanning(m.id, { text: g.title, at: Date.now() })))}>
          Try again
        </Button>
      )}
      <TaskChip s={s} />
      <span className="tc-n">{ago(g.at, now)}</span>
    </article>
  );
}

/** The left column on a Captain's page: its face, name and On switch, then its tasks with their states. */
function CapPanel({ sh, m, sel }: { sh: Shared; m: Cap; sel?: string }) {
  const rows = tasksOf(m, sh.asks);
  const [more, setMore] = useState(false);
  const recent = rows.filter((r) => openState(r.s) || sh.now - r.g.at < 86_400_000 * 2);
  const shown = more ? rows : recent.length ? recent : rows.slice(0, 6);
  const earlier = rows.length - shown.length;
  return (
    <aside className="cps-list cap-panel" aria-label={`${m.project.name}'s Captain`}>
      <div className="cp-h">
        <Face seed={m.look} size={32} cap off={!m.on} />
        <b className="nm" title={m.project.name}>{m.project.name}</b>
        <Switch size="sm" aria-label={m.on ? "Captain on" : "Captain off"} checked={m.on} onChange={(e) => void sh.a.change(m.id, { on: e.currentTarget.checked })} data-testid="captain-on" />
      </div>
      <div className="cl-b">
        <div className="cp-sec"><b>Tasks</b>{rows.length > 0 && <span>{rows.length}</span>}</div>
        {!rows.length && <p className="cp-none">Nothing handed over yet.</p>}
        {shown.map(({ g, s }) => (
          <button key={g.key} type="button" className={`cp-task${sel === g.key ? " on" : ""}`} aria-current={sel === g.key ? "page" : undefined} onClick={() => sh.p.go({ captain: m.id, goal: g.key })}>
            <span className="t">{g.title}</span>
            <span className="s"><TaskChip s={s} /><span className="cps-sp" /><span className="a">{ago(g.at, sh.now)}</span></span>
          </button>
        ))}
        {earlier > 0 && (
          <button type="button" className="cp-more" aria-expanded={more} onClick={() => setMore(true)}>
            <Icon name="chevronRight" size={12} />Earlier<span className="cps-sp" /><span>{earlier}</span>
          </button>
        )}
      </div>
    </aside>
  );
}

function CaptainView({ sh, m, onSettings, onDrawer, setConfirm, sideToggle }: { sh: Shared; m: Cap; onSettings: () => void; onDrawer: (d: "recap" | "changes") => void; setConfirm: (c: Confirmation) => void; sideToggle: ReactNode }) {
  const { asks, p, a } = sh;
  const mine = asks.filter((x) => x.cap === m.id);
  const goals = goalsOf(m);
  const planning = usePlanning(sh, m);
  const rows = tasksOf(m, asks);
  const open = rows.filter((r) => openState(r.s));
  const done = rows.filter((r) => !openState(r.s));
  const [view, setView] = useState<"open" | "done">("open");
  const more: DropdownMenuItem[] = [
    { label: "Details", description: "What it noticed, decided and its notebook", onSelect: () => onDrawer("recap") },
    { label: "Changes and cost", onSelect: () => onDrawer("changes") },
    { label: m.on ? "Turn it off" : "Turn it on", divider: true, onSelect: () => void a.change(m.id, { on: !m.on }) },
    { label: "New conversation", onSelect: () => void a.newChat(m.id) },
    { label: "Remove Captain", danger: true, divider: true, onSelect: () => setConfirm({ title: `Remove ${m.project.name}'s Captain?`, body: "Its tasks and plans go with it. Your sessions and files stay.", action: "Remove", danger: true, onConfirm: async () => void (await a.remove(m.id), p.go({})) }) },
  ];
  return (
    <>
      <header className="cps-hd">
        {!sh.narrow && <Back onClick={() => p.go({})} />}
        {!sh.narrow && <Breadcrumb items={[{ label: "Captains", onClick: () => p.go({}) }, { label: m.project.name }]} />}
        <span className="cps-sp" />
        <IconButton icon={<Icon name="settings" size={16} />} label="Captain settings" onClick={onSettings} />
        {sideToggle}
        <DropdownMenu align="end" aria-label="More" items={more} trigger={({ triggerProps }) => <IconButton {...triggerProps} icon={<Icon name="more" size={16} />} label="More" />} />
      </header>
      <div className="cps-main simple">
        {m.stall && <p className="cps-err" role="alert">{m.stall.why}</p>}
        {/* What it asks that isn't any one task's. */}
        <NeedsYou sh={sh} asks={mine.filter((x) => !x.goal || !goals.some((g) => g.key === x.goal))} />
        <TaskStart sh={sh} m={m} />
        {planning && <Planning sh={sh} m={m} pl={planning} />}
        {rows.length > 0 && (
          <section className="cps-tasks" aria-label="Tasks">
            <div className="sec">
              <b>{view === "open" ? "Open" : "Done"}</b>{(view === "open" ? open : done).length}
              <span className="cps-sp" />
              <SegmentedControl size="sm" value={view} onChange={setView} aria-label="Open or done tasks" options={[{ value: "open", label: "Open", count: open.length }, { value: "done", label: "Done", count: done.length }]} />
            </div>
            {(view === "open" ? open : done).map((r) => (
              <TaskCard key={r.g.key} sh={sh} m={m} r={r} />
            ))}
            {view === "open" && !open.length && <p className="cps-none">Nothing open. Hand it something above.</p>}
          </section>
        )}
        {(m.threads?.length ?? 0) > 0 && (
          // Under the start box it keeps the box's column; under Goals, the page's.
          <div className="cps-thr-sec in-start">
            <div className="sec"><b>Threads</b>{m.threads!.length}<span className="cps-sp" /><Button size="sm" variant="ghost" icon={<Icon name="plus" size={13} />} onClick={() => newThreadIn(sh, m)}>New thread</Button></div>
            <ThreadList sh={sh} m={m} />
          </div>
        )}

        {(m.queue?.length ?? 0) > 0 && (
          <>
            <div className="sec"><b>Queued</b>{m.queue!.length}</div>
            <div className="cps-tb goals">
              {m.queue!.map((t) => (
                <div className="tr" key={t.id}>
                  <div className="cell"><div className="p1"><span className="t nm">{clipText(t.text, 80)}</span></div><div className="p2">queued {hhmm(t.at)}</div></div>
                  <div className="cell"><div className="p1"><span className="t mu">Waits its turn</span></div></div>
                  <div className="cell" /><div className="cell" /><div className="cell" />
                  <div className="cell r-end"><div className="p1"><Button size="sm" variant="ghost" onClick={() => void a.unqueue(m.id, t.id)}>Drop</Button></div></div>
                </div>
              ))}
            </div>
          </>
        )}

      </div>
    </>
  );
}


/* ── A goal ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

type SideState = { kind: "activity" } | { kind: "chat" } | { kind: "monitor"; task: string };

function GoalView({ sh, m, g, setConfirm, side, setSide, onDrawer, sideToggle }: { sh: Shared; m: Cap; g: GoalRef; setConfirm: (c: Confirmation) => void; side: SideState; setSide: (s: SideState) => void; onDrawer: (d: "recap" | "changes") => void; sideToggle: ReactNode }) {
  const { p, a } = sh;
  const plan = g.plan;
  const editing = sh.edit === g.key && !!plan && (plan.status === "running" || plan.status === "draft") && g.state === "running";
  const more: DropdownMenuItem[] = [
    { label: "Details", description: "Notebook, what it noticed and decided", onSelect: () => onDrawer("recap") },
    { label: "Changes and cost", onSelect: () => onDrawer("changes") },
    ...(g.goal?.mission && (g.goal.status === "working" || g.goal.status === "checking") ? [{ label: g.goal.mission.paused ? "Carry on the mission" : "Pause the mission", onSelect: () => void a.pauseMission(m.id, g.goal!.id, !g.goal!.mission!.paused) }, { label: "Stop the mission", danger: true, onSelect: () => void a.stopMission(m.id, g.goal!.id) }] : []),
  ];
  return (
    <>
      <header className="cps-hd">
        {!sh.narrow && <Back onClick={() => (editing ? sh.setEdit(null) : p.go({ captain: m.id }))} />}
        {!sh.narrow && <Breadcrumb items={[{ label: "Captains", onClick: () => p.go({}) }, { label: m.project.name, onClick: () => p.go({ captain: m.id }) }, { label: g.title }]} />}
        <span className="cps-sp" />
        {!editing && <GoalControls sh={sh} m={m} g={g} labels />}
        {sideToggle}
        <DropdownMenu align="end" aria-label="More" items={more} trigger={({ triggerProps }) => <IconButton {...triggerProps} icon={<Icon name="more" size={16} />} label="More" />} />
      </header>
      <div className="cps-main">
        {editing ? (
          <EditGoal key={plan!.id} sh={sh} m={m} g={g} onDone={() => sh.setEdit(null)} />
        ) : g.state === "plan" && plan ? (
          <PlanView key={plan.id} sh={sh} m={m} g={g} />
        ) : plan && g.state === "running" ? (
          <RunView sh={sh} m={m} g={g} side={side} setSide={setSide} />
        ) : plan ? (
          <DoneView sh={sh} m={m} g={g} onDrawer={onDrawer} />
        ) : (
          <ThreadsGoal sh={sh} m={m} g={g} />
        )}
        <div className="gap-auto" />
        <Box m={m} a={a} />
      </div>
    </>
  );
}

const SHIP_LINE: Record<string, string> = { folder: "the project folder, uncommitted", branch: "a friday/ branch on this computer", push: "a friday/ branch, pushed", pr: "a pull request" };

function PlanView({ sh, m, g }: { sh: Shared; m: Cap; g: GoalRef }) {
  const plan = g.plan!;
  const tasks = realTasks(plan);
  const est = sh.est;
  const estOf = (t: PlanTask) => est(taskTool(m, t));
  const toSteps = (): PlanStep[] =>
    tasks.map((t, i) => {
      const e = estOf(t);
      const after = t.after.map((x) => tasks.findIndex((u) => u.id === x) + 1).filter((n) => n > 0);
      return { id: t.id, title: taskTitle(t), detail: [toolName(taskTool(m, t)) || "Auto", t.role, clipText(t.text.includes(":") ? t.text.slice(t.text.indexOf(":") + 1) : "", 90), after.length ? `after ${after.join(", ")}` : i === 0 ? "first" : "at once"].filter(Boolean).join(" · "), ...(e !== null ? { tool: `~${Math.max(1, Math.round(e / 60_000))}m` } : {}) };
    });
  const [steps, setSteps] = useState<PlanStep[]>(toSteps);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const total = tasks.reduce((n, t) => n + (estOf(t) ?? 0), 0);
  const known = tasks.every((t) => estOf(t) !== null);
  const tools = [...new Set(tasks.map((t) => toolName(taskTool(m, t))).filter(Boolean))];
  const start = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    const edited = JSON.stringify(steps.map((s) => [s.id, s.title])) !== JSON.stringify(toSteps().map((s) => [s.id, s.title]));
    const body = edited
      ? {
          tasks: steps.map((s, i) => {
            const t = tasks.find((x) => x.id === s.id);
            const title = taskTitle(t ?? { text: s.title });
            const text = !t ? s.title : s.title === title ? t.text : t.text.startsWith(title) ? `${s.title}${t.text.slice(title.length)}` : `${s.title}: ${t.text}`;
            const earlier = new Set(steps.slice(0, i).map((x) => x.id));
            return { ...(t ? { id: t.id, role: t.role, after: t.after.filter((x) => earlier.has(x)) } : {}), text };
          }),
        }
      : {};
    const r = await api<{ error?: string }>(sh.p.identity, `/api/managers/${m.id}/plans/${plan.id}/start`, { method: "POST", body: JSON.stringify(body) }).catch((e: Error) => ({ error: e.message }));
    setBusy(false);
    if (r?.error) setErr(r.error);
    else sh.refresh();
  };
  const [asking, setAsking] = useState(false);
  const again = async () => {
    if (asking) return;
    setAsking(true);
    const text = g.goal?.ask ?? g.title;
    const at = Date.now();
    const ok = (await act(sh, `/api/managers/${m.id}/plans/${plan.id}/cancel`)) && (await sh.a.say(m.id, `Plan this again, differently: ${text}`));
    setAsking(false);
    // Its new plan is made where you can watch it, then opens.
    if (ok) (markPlanning(m.id, { text, at }), sh.p.go({ captain: m.id }));
  };
  // ⌘↵ starts it, as its tooltip says; never from the Captain's box, where ⌘↵ sends.
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.defaultPrevented && !(e.target as Element | null)?.closest?.(".cps-box, .cps-edit") && !document.querySelector("[role=dialog]") && (e.preventDefault(), void start());
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });
  return (
    <div className="cps-plan" data-testid="goal-plan">
      <div className="gh">
        <div>
          <h2>{g.title}</h2>
          <div className="s"><Badge tone="warning" dot>Plan ready</Badge>{tasks.length} step{tasks.length === 1 ? "" : "s"}{known && total > 0 ? ` · about ${mins(total)}` : ""}{tools.length > 0 ? ` · ${tools.join(", ")}` : ""}</div>
        </div>
      </div>
      <div className={`plan-wrap${sh.now - plan.at < 30_000 ? " fresh" : ""}`}>
        <AgentPlan title={g.title} {...(known && total ? { estimate: `~${mins(total)}` } : {})} steps={steps} onChange={setSteps} status="draft" />
      </div>
      <div className="lines">
        {(g.goal?.criteria?.length ?? 0) > 0 && (
          <Line k="Done when" icon={<Icon name="check" size={13} />}>
            {g.goal!.criteria!.map((c, i) => (
              <span key={i}>{i > 0 && <Sep />}{c}</span>
            ))}
          </Line>
        )}
        <Line k="Lands in" icon={<Icon name="gitMerge" size={13} />}>
          {SHIP_LINE[m.ship ?? "folder"] ?? SHIP_LINE.folder}
        </Line>
      </div>
      {err && <p className="cps-err" role="alert">{err}</p>}
      <div className="pfoot">
        <Tooltip content="Start the plan" shortcut="⌘↵">
          <Button variant="primary" onClick={() => void start()} loading={busy}>
            Start
          </Button>
        </Tooltip>
        <Button variant="ghost" loading={asking} onClick={() => void again()}>
          Ask again
        </Button>
      </div>
    </div>
  );
}

/** A plan's lanes, faces drawn in, its pin opening the Review sheet on that ask. */
function GoalLanes({ sh, m, lanes, compact, selected, onPick, title, summary }: { sh: Shared; m: Cap; lanes: NonNullable<ReturnType<typeof lanesOf>>; compact?: boolean; selected?: string | null; onPick?: (t: LaneTask) => void; title?: string; summary?: ReactNode }) {
  const agents = lanes.agents.map((x) => ({ id: x.id, name: x.name, model: x.model, face: <Face seed={x.look} size={16} cap={!!x.captain} />, ...(x.tag ? { tag: x.tag } : {}) }));
  const onAsk = (t: LaneTask) => {
    const ag = agentOf(m, lanes.agents.find((x) => x.id === t.agentId)?.id);
    const ask = sh.asks.find((x) => x.cap === m.id && x.kind === "question" && x.at && ag?.lane && m.log.some((l) => l.at === x.at && l.lane === ag.lane));
    sh.openReview(ask?.id);
  };
  return <AgentLanes agents={agents} tasks={lanes.tasks} from={lanes.from} to={lanes.to} {...(lanes.now ? { now: lanes.now } : {})} ticks={lanes.ticks} {...(selected !== undefined ? { selected } : {})} {...(onPick ? { onSelect: onPick } : {})} onAsk={onAsk} {...(compact ? { compact } : {})} {...(title ? { title } : {})} {...(summary ? { summary } : {})} />;
}

function RunView({ sh, m, g, side, setSide }: { sh: Shared; m: Cap; g: GoalRef; side: SideState; setSide: (s: SideState) => void }) {
  const { now, est, asks } = sh;
  const plan = g.plan!;
  const tasks = realTasks(plan);
  const lanes = lanesOf(m, plan, est, now);
  const pr = proofCounts(tasks);
  const left = planLeft(m, plan, est, now);
  const started = Math.min(...tasks.map((t) => t.started ?? Infinity));
  const failed = tasks.filter((t) => t.status === "failed");
  const mine = asks.filter((x) => x.cap === m.id && (x.goal === g.key || (x.kind === "question" && !x.goal)));
  const live = tasks.filter((t) => t.started);
  const pick0 = live.find((t) => t.status === "failed") ?? live.find((t) => t.status === "running" || t.status === "checking") ?? live.at(-1);
  const [sel, setSel] = useState<string | null>(pick0?.id ?? null);
  const task = tasks.find((t) => t.id === sel) ?? pick0;
  const logs = useLaneLogs(sh.p.identity, m, true);
  const landing = landingOf(m, plan);
  const working = (m.agents ?? []).filter((x) => agentStatus(x) === "working" && tasks.some((t) => t.agent === x.id)).length;
  const notes = g.goal?.notebook ?? [];
  const changed = changedOf(logs, new Set((m.agents ?? []).filter((x) => x.lane && tasks.some((t) => t.agent === x.id)).map((x) => x.lane!)), started < Infinity ? started : 0);
  const [notesOpen, setNotesOpen] = useState(false);
  // A block's or a step's menu: the app's own right-click menu (the board's, the tree's), on the block under the pointer.
  const [menuOn, setMenuOn] = useState<string | null>(null);
  const menuTask = menuOn ? tasks.find((t) => t.id === menuOn) : undefined;
  const taskOf = (el: HTMLElement) => tasks.find((t) => t.id === el.closest<HTMLElement>("[data-task]")?.dataset.task);
  const menuItems = (el: HTMLElement): ContextMenuItem[] => {
    const t = taskOf(el);
    if (!t) return [];
    const redo = (how: "retry" | "skip") => void act(sh, `/api/managers/${m.id}/plans/${plan.id}/tasks/${t.id}/${how}`);
    return [
      ...(t.agent ? [{ label: "Open agent", onSelect: () => setSide({ kind: "monitor", task: t.id }) }] : []),
      ...(t.sid ? [{ label: "Open session", onSelect: () => sh.openTask(t.sid) }] : []),
      ...(t.status === "failed" || t.status === "blocked" ? [{ label: "Run it again", onSelect: () => redo("retry") }] : []),
      { label: "Edit the task", onSelect: () => sh.setEdit(g.key) },
      ...(t.status === "queued" || t.status === "blocked" || t.status === "failed" ? [{ label: "Skip it", danger: true, divider: true, onSelect: () => redo("skip") }] : []),
    ];
  };
  const waits = tasks.some((t) => (t.status === "running" || t.status === "checking") && agentStatus(agentOf(m, t.agent) ?? ({} as never)) === "needs");
  const state = plan.paused ? "Paused, agents finish the step they're on" : failed.length ? `${plural(failed.length, "step")} failed` : waits ? "Waits on you" : plan.final?.status === "checking" ? "Checking the whole task" : "Building";
  return (
    // A block's or a step's menu is a right-click (or the menu key, ⇧F10) away; a click only picks it (Arun, 2026-12-04: "stop
    // having this pop over appear everytime i click").
    <ContextMenu items={menuItems} {...(menuTask ? { title: taskTitle(menuTask) } : {})} aria-label="Step" menuClassName="cps-blockmenu" onOpenChange={(o, el) => setMenuOn(o && el ? (taskOf(el)?.id ?? null) : null)}>
    <div data-testid="goal-running">
      <div className="gh">
        <div>
          <h2>{g.title}</h2>
          <div className="s">
            <Dot s={plan.paused ? "idle" : failed.length ? "bad" : waits ? "need" : "live"} />
            {state} · {g.done} of {g.total} done{left && !plan.paused && !failed.length && !waits ? ` · about ${mins(left)} left` : ""}
            <span className="proof-in"><ProofMarks p={pr} /></span>
            {changed && <span className="mu">{changed}</span>}
          </div>
          <div className="cps-prog" aria-hidden><i style={{ width: `${g.total ? (g.done / g.total) * 100 : 0}%` }} /></div>
        </div>
      </div>
      <NeedsYou sh={sh} asks={mine} />
      {lanes ? (
        <div>
          <GoalLanes sh={sh} m={m} lanes={lanes} selected={task?.id ?? null} onPick={(t) => (setSel(t.id), side.kind === "monitor" && setSide({ kind: "monitor", task: t.id }))} title="Agents" summary={<>{plural(lanes.agents.length, "agent")} · {working} working</>} />
        </div>
      ) : (
        <p className="cps-quiet">Not started</p>
      )}
      {task && task.started && <TaskTrail sh={sh} m={m} t={task} logs={logs} onOpen={() => setSide({ kind: "monitor", task: task.id })} />}
      <div className="lines">
        <Line k="Landing" icon={<Icon name="gitMerge" size={13} />} end={landing.hold ? <Button size="sm" variant="secondary" onClick={() => void act(sh, `/api/managers/${m.id}/plans/${plan.id}/merge`)}>Bring it together</Button> : undefined}>
          {landing.parts.map((x, i) => (
            <span key={i}>{i > 0 && <Sep />}{x}</span>
          ))}
        </Line>
        {notes.length > 0 && (
          <Line k="Agent notes" icon={<Icon name="message" size={13} />} end={<Button size="sm" variant="ghost" onClick={() => setNotesOpen(!notesOpen)}>{notesOpen ? "Fold" : "Open"}</Button>}>
            {notes.length} note{notes.length === 1 ? "" : "s"}
            <Sep />
            last {hhmm(notes.at(-1)!.at)} {notes.at(-1)!.by}: “{clipText(notes.at(-1)!.text, 90)}”
          </Line>
        )}
        {notesOpen && (
          <div className="cps-notes">
            {[...notes].reverse().map((n, i) => (
              <div className="ev" key={i}><span className="tm">{hhmm(n.at)}</span><span className="tx"><b>{n.by}</b> {n.text}</span></div>
            ))}
          </div>
        )}
      </div>
      <div className="sec"><b>Steps</b>{g.done} of {g.total}</div>
      <StepList m={m} tasks={tasks} sel={task?.id ?? null} onPick={(t) => t.started && setSel(t.id)} />
    </div>
    </ContextMenu>
  );
}

/** Every step of a goal in order, one line each: done, at work, waiting on you, failed, or waiting its turn (mock v6). */
function StepList({ m, tasks, sel, onPick, done }: { m: Cap; tasks: PlanTask[]; sel?: string | null; onPick?: (t: PlanTask, e: { clientX: number; clientY: number }) => void; done?: boolean }) {
  return (
    <div className="cps-stepl" data-testid={done ? "done-steps" : "step-list"}>
      {tasks.map((t) => {
        const ag = agentOf(m, t.agent);
        const asks = !!ag && agentStatus(ag) === "needs" && (t.status === "running" || t.status === "checking");
        const k = t.status === "done" ? "ok" : t.status === "failed" ? "bad" : asks ? "wait" : t.status === "running" || t.status === "checking" ? "go" : "q";
        const line = done ? "" : k === "bad" ? clipText(t.result ?? "It failed", 90) : k === "wait" ? "Waiting on your answer" : k === "go" ? clipText(ag?.activity ?? (t.status === "checking" ? "Checking its work" : "Working"), 90) : t.status === "blocked" ? "Held up by a failed step" : k === "q" ? "Waits its turn" : "";
        const inner = (
          <>
            <span className={`k ${k}`}>{k === "ok" ? <Icon name="check" size={11} /> : k === "bad" ? <Icon name="x" size={10} /> : null}</span>
            <span className="t">
              <span className="n">{taskTitle(t)}</span>
              {line && <span className={`l ${k}`}>{line}</span>}
            </span>
            {done && <ProofWord k={proofOfTask(t)} />}
            <span className="who">{toolName(taskTool(m, t)) || t.role}</span>
          </>
        );
        return onPick ? (
          <button type="button" className={`st${sel === t.id ? " on" : ""}`} key={t.id} data-task={t.id} onClick={(e) => onPick(t, e)} aria-current={sel === t.id ? "true" : undefined}>
            {inner}
          </button>
        ) : (
          <div className="st" key={t.id} title={t.checked ?? t.result ?? ""}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}

/** All's New goal: pick the Captain; its page opens with the box ready (one Captain: straight there). */
function NewGoal({ sh }: { sh: Shared }) {
  const go = (id: string) => ((focusNext = true), sh.p.go({ captain: id }));
  if (sh.caps.length === 1)
    return (
      <Tooltip content="New task" shortcut="N">
        <Button size="sm" variant="primary" icon={<Icon name="plus" size={13} />} onClick={() => go(sh.caps[0]!.id)}>
          New task
        </Button>
      </Tooltip>
    );
  return (
    <DropdownMenu
      align="end"
      title="New task for"
      items={[...sh.caps.map((c) => ({ label: c.project.name, icon: <Face seed={c.look} size={14} cap />, onSelect: () => go(c.id) }))]}
      trigger={({ triggerProps }) => (
        <Button {...triggerProps} size="sm" variant="primary" icon={<Icon name="plus" size={13} />} data-testid="new-goal">
          New task
        </Button>
      )}
    />
  );
}

function TaskTrail({ sh, m, t, logs, onOpen }: { sh: Shared; m: Cap; t: PlanTask; logs: LaneLog[]; onOpen: () => void }) {
  const ag = agentOf(m, t.agent);
  const log = ag?.lane ? logs.find((x) => x.lane === ag.lane) : undefined;
  const steps = trailOf(m, t, { ...(log ? { turns: log.turns, edits: log.edits, runStart: log.start } : {}), now: sh.now });
  const e = sh.est(taskTool(m, t));
  const took = t.started ? (t.ended ?? sh.now) - t.started : 0;
  const meta = [toolName(taskTool(m, t)) || t.role, t.tries > 1 ? `try ${t.tries}` : "", t.started ? `${mins(took)}${t.ended ? "" : " so far"}${e !== null ? `, est ${mins(e)}` : ""}` : ""].filter(Boolean).join(" · ");
  const [redoing, setRedoing] = useState<"" | "retry" | "skip">("");
  const redo = (how: "retry" | "skip") => (setRedoing(how), void act(sh, `/api/managers/${m.id}/plans/${planOfTask(m, t)?.id}/tasks/${t.id}/${how}`).finally(() => setRedoing("")));
  return (
    <AgentTrail
      key={t.id}
      title={taskTitle(t)}
      agent={<Face seed={ag?.look ?? `${m.id}:${t.role}`} size={16} />}
      meta={meta}
      steps={steps}
      end={
        <span className="cps-trail-acts">
          {t.status === "failed" && (
            <>
              <Button variant="secondary" size="sm" loading={redoing === "retry"} disabled={!!redoing} onClick={() => redo("retry")}>Retry</Button>
              <Button variant="ghost" size="sm" loading={redoing === "skip"} disabled={!!redoing} onClick={() => redo("skip")}>Skip it</Button>
            </>
          )}
          {t.sid && <Button variant="ghost" size="sm" onClick={() => sh.openTask(t.sid)}>Session</Button>}
          <Button variant="ghost" size="sm" iconRight={<Icon name="chevronRight" size={11} />} onClick={onOpen}>Open agent</Button>
        </span>
      }
    />
  );
}
const planOfTask = (m: Cap, t: PlanTask) => m.plans?.find((p) => p.tasks.includes(t));

function DoneView({ sh, m, g, onDrawer }: { sh: Shared; m: Cap; g: GoalRef; onDrawer: (d: "recap" | "changes") => void }) {
  const { now, est } = sh;
  const plan = g.plan!;
  const tasks = realTasks(plan);
  const lanes = lanesOf(m, plan, est, now);
  const pr = proofCounts(tasks);
  const started = Math.min(...tasks.map((t) => t.started ?? Infinity));
  const ended = Math.max(...tasks.map((t) => t.ended ?? 0), plan.final?.at ?? 0);
  const wall = started < Infinity && ended ? ended - started : 0;
  const ship = plan.shipped;
  const left = (plan.verdict?.criteria ?? []).filter((c) => !c.ok);
  const stopped = g.state === "stopped";
  const logs = useLaneLogs(sh.p.identity, m, true, true);
  const changed = changedOf(logs, new Set((m.agents ?? []).filter((x) => x.lane && tasks.some((t) => t.agent === x.id)).map((x) => x.lane!)), started < Infinity ? started : 0);
  const [clips, setClips] = useState(0);
  const [how, setHow] = useState(false);
  const [merging, setMerging] = useState(false);
  const [nexting, setNexting] = useState(false);
  useEffect(() => {
    void api<{ clips: { body: { type: string } }[] }>(sh.p.identity, `/api/managers/${m.id}/clips`).then((r) => setClips(r.clips.filter((c) => c.body.type === "proof.clip").length), () => {});
  }, [sh.p.identity, m.id]);
  const merge = () => (setMerging(true), void act(sh, `/api/managers/${m.id}/plans/${plan.id}/merge`).finally(() => setMerging(false)));
  // Where it is first; a goal not fully met still says it landed, and Left for later carries the rest.
  const chip = stopped ? "Stopped" : plan.hold ? "Ready to merge" : ship && !ship.error ? "Landed" : plan.verdict && !plan.verdict.met ? "Not met yet" : "Ready for you";
  const good = chip === "Ready to merge" || chip === "Landed" || chip === "Ready for you";
  return (
    <div data-testid="goal-done">
      <div className="gh">
        <div>
          <h2>{g.title}</h2>
          <div className="s">
            <Badge tone={good ? "success" : chip === "Not met yet" ? "warning" : "neutral"} dot={good} data-testid="done-chip">{chip}</Badge>
            {wall ? `took ${mins(wall)}` : ended ? hhmm(ended) : ""}
          </div>
        </div>
      </div>
      <Card className="res" as="section">
        <div className="res-b">
          <div className="cps-facts">
            <span><b>{pr.ok} of {tasks.length}</b> steps proven</span>
            {changed && <span>{changed}</span>}
            {ship?.branch && <span>{ship.branch}{ship.sha ? ` · ${ship.sha.slice(0, 7)}` : ""}</span>}
            {plan.final && plan.final.status !== "none" && <span>end check {plan.final.status}</span>}
          </div>
          {ship?.error && <p className="res-sum">Couldn't ship: {clipText(ship.error, 120)}</p>}
          {plan.report && <p className="res-sum">{clipText(plan.report.trim().replace(/([^.!?:])\s*\n+/g, "$1. ").replace(/\n+/g, " "), 260)}</p>}
          <div className="acts">
            {plan.hold && <Button variant="primary" size="sm" loading={merging} onClick={merge}>Merge</Button>}
            {ship?.prUrl && <Button variant={plan.hold ? "secondary" : "primary"} size="sm" onClick={() => window.open(ship.prUrl, "_blank", "noopener")}>Open PR</Button>}
            {clips > 0 && <Button variant="secondary" size="sm" onClick={() => onDrawer("recap")}>Watch clips</Button>}
            <Button variant={plan.hold || ship?.prUrl ? "ghost" : "secondary"} size="sm" onClick={() => onDrawer("changes")}>Review changes</Button>
            <Button variant="ghost" size="sm" onClick={() => onDrawer("recap")}>Details</Button>
          </div>
        </div>
      </Card>
      <StepList m={m} tasks={tasks} done />
      {left.length > 0 && (
        <div className="cps-left">
          <span className="t">Left for later: {left.map((c) => c.text).join("; ")}</span>
          <Button
            size="sm"
            variant="secondary"
            loading={nexting}
            onClick={() => {
              const text = left.map((c) => c.text).join("; ");
              const at = Date.now();
              setNexting(true);
              void sh.a.say(m.id, `Next goal: ${text}`).then((ok) => (setNexting(false), ok && (markPlanning(m.id, { text, at }), sh.p.go({ captain: m.id }))));
            }}
          >
            Make it the next task
          </Button>
        </div>
      )}
      {lanes && (
        <>
          <button type="button" className="cps-fold" aria-expanded={how} onClick={() => setHow((v) => !v)} data-testid="how-fold">
            <Icon name="chevronRight" size={12} className={how ? "dn" : ""} />How it went
          </button>
          {how && <GoalLanes sh={sh} m={m} lanes={lanes} title="How it went" summary={<>{started < Infinity ? `${hhmm(started)} – ${hhmm(ended)} · ` : ""}{plural(tasks.length, "task")}, {plural(lanes.agents.filter((x) => !x.captain).length, "agent")}{plan.final ? " and the Captain's end check" : ""}</>} />}
        </>
      )}
    </div>
  );
}

/** An older Captain's goal: its threads, tracked to ready and shipped. */
function ThreadsGoal({ sh, m, g }: { sh: Shared; m: Cap; g: GoalRef }) {
  const threads = g.goal?.threads ?? [];
  return (
    <div>
      <div className="gh"><div><h2>{g.title}</h2><div className="s">{g.done} of {g.total} ready{g.goal?.mission ? " · a mission" : ""}</div></div></div>
      {g.goal?.ask && <p className="cps-quiet">You asked: {clipText(g.goal.ask, 240)}</p>}
      <div className="cps-tb goals" role="table" aria-label="Threads">
        {threads.map((t) => (
          <div className="tr click" role="row" tabIndex={0} key={t.sid} onClick={() => sh.openTask(t.sid)} onKeyDown={(e) => e.key === "Enter" && sh.openTask(t.sid)}>
            <div className="cell"><div className="p1"><span className="t nm">{clipText(t.task, 80)}</span></div></div>
            <div className="cell"><div className="p1"><Dot s={t.state === "running" ? "live" : t.state === "stuck" ? "bad" : "done"} /><span className="t">{t.state === "running" ? "Working" : t.state === "stuck" ? "Stuck" : t.state === "shipped" ? "Shipped" : "Ready"}</span></div></div>
            <div className="cell" /><div className="cell" /><div className="cell" />
            <div className="cell r-end"><div className="p1"><span className="mu">Open</span></div></div>
          </div>
        ))}
      </div>
      {!threads.length && <p className="cps-quiet">Not started</p>}
      {(m.queue ?? []).filter((q) => q.goal === g.goal?.id).length > 0 && <p className="cps-quiet">{(m.queue ?? []).filter((q) => q.goal === g.goal?.id).length} more queued.</p>}
    </div>
  );
}

/** The threads a Captain keeps going in its project (the sidebar's card for it): state, what each waits on, open or answer. */
function ThreadList({ sh, m, max }: { sh: Shared; m: Cap; max?: number }) {
  const all = m.threads ?? [];
  const threads = max ? all.slice(0, max) : all;
  if (!threads.length) return null;
  const askOf = (sid: string) => sh.asks.find((x) => x.need?.where.sid === sid);
  const asking = threads.some((t) => t.state === "needs");
  return (
    <div className={`cps-tb thr${asking ? " asking" : ""}`} role="table" aria-label={`${m.project.name} threads`}>
      {threads.map((t) => {
        const ask = t.state === "needs" ? askOf(t.sid) : undefined;
        const now = t.question ?? t.ask ?? "";
        const open = () => sh.openTask(t.sid);
        return (
          <div className="tr click" role="row" tabIndex={0} key={t.sid} data-testid={`thread-${t.sid}`} aria-label={`Open ${t.title || "thread"}`} onClick={open} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && open()}>
            <div role="cell" className="cell">
              <div className="p1">
                {t.tool ? <EngineMark tool={t.tool} size={12} /> : null}
                <span className="t nm" title={now ? `${t.title}: ${now}` : t.title}>{t.title || "A thread"}</span>
                {now && <span className="t mu now">{clipText(now, 120)}</span>}
              </div>
            </div>
            <div role="cell" className="cell"><div className="p1"><Dot s={t.state === "working" ? "live" : t.state === "needs" ? "need" : "idle"} /><span className="t">{t.state === "working" ? "Working" : t.state === "needs" ? "Needs you" : t.state === "stopped" ? "Stopped" : "Idle"}</span></div></div>
            <div role="cell" className="cell r-end"><div className="p1"><time className="mu" dateTime={new Date(t.since).toISOString()} title={new Date(t.since).toLocaleString()}>{relTime(t.since)}</time></div></div>
            {asking && (
              <div role="cell" className="cell r-end">
                <div className="p1">{t.state === "needs" && <Button size="sm" variant="secondary" onClick={(e) => (e.stopPropagation(), ask ? sh.openReview(ask.id) : open())}>Answer</Button>}</div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** New thread in the Captain's project: its newest thread opens with New thread up, as the sidebar's + does. */
function newThreadIn(sh: Shared, m: Cap) {
  const sid = (m.threads ?? []).slice().sort((a, b) => b.since - a.since)[0]?.sid;
  if (!sid) return;
  try {
    sessionStorage.setItem(NEW_THREAD_ON_OPEN, sid);
  } catch {
    /* it opens without */
  }
  sh.openTask(sid);
}

/* ── The side panel ─────────────────────────────────────────────────────────────────────────────────────────────────── */

const MK: Record<Ev["kind"], ReactNode> = {
  ok: <i className="p ok" />,
  bad: <i className="p bad" />,
  need: <span className="pd need" />,
  live: <span className="pd live" />,
  hand: <Icon name="handoff" size={13} />,
  land: <Icon name="gitMerge" size={13} />,
  you: <Icon name="message" size={13} />,
  plan: <Icon name="star" size={13} />,
};
function Stream({ evs, showProject, hl, days = true }: { evs: Ev[]; showProject: boolean; hl?: string; /** Day lines between days ("Today"); off where a heading already says what the list is. */ days?: boolean }) {
  if (!evs.length) return <div className="act-none">Nothing here yet.</div>;
  let day = "";
  return (
    <>
      {evs.map((e, i) => {
        const d = new Date(e.at).toDateString();
        const label = days && d !== day ? (d === new Date().toDateString() ? "Today" : new Date(e.at).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })) : null;
        day = d;
        return (
          <div key={`${e.at}:${i}`}>
            {label && <div className="ai-day">{label}</div>}
            <div className={`ai${e.kind === "bad" ? " bad" : ""}${hl && e.task === hl ? " hl" : ""}`} title={e.sub || undefined}>
              <span className="mk">{MK[e.kind]}</span>
              <span className="tx">
                <b>{e.lead}</b>
                {e.text}
                {showProject && <span className="pj"> · {e.project}</span>}
              </span>
              <span className="tm">{hhmm(e.at)}</span>
            </div>
          </div>
        );
      })}
    </>
  );
}

type Scope = { kind: "all" } | { kind: "cap"; m: Cap } | { kind: "goal"; m: Cap; goal: GoalRef };
function ActivitySide({ sh, scope, onHide, narrow }: { sh: Shared; scope: Scope; onHide: () => void; narrow: boolean }) {
  const [cap, setCap] = useState<string>("all");
  const [kind, setKind] = useState<"all" | "need" | "bad">("all");
  const fixed = scope.kind === "goal";
  const base = scope.kind === "all" ? (cap === "all" ? allEvents(sh.caps, sh.now) : eventsOf(sh.caps.find((m) => m.id === cap) ?? sh.caps[0]!, sh.now)) : eventsOf(scope.m, sh.now);
  // A goal's timeline: its own events, and what you said while it ran (not another goal's chat).
  const plan = scope.kind === "goal" ? scope.goal.plan : undefined;
  const from = plan?.at ?? (scope.kind === "goal" ? scope.goal.at : 0);
  const to = plan && plan.status !== "running" && plan.status !== "draft" ? Math.max(...plan.tasks.map((t) => t.ended ?? 0), plan.final?.at ?? 0, plan.shipped?.at ?? 0) || Infinity : Infinity;
  let evs = scope.kind === "goal" ? base.filter((e) => e.goal === scope.goal.key || (!e.goal && e.kind === "you" && e.at >= from - 60_000 && e.at <= to)) : base;
  if (kind !== "all") evs = evs.filter((e) => e.kind === kind);
  // Live only when something in this view is at work.
  const live =
    scope.kind === "goal"
      ? !!plan && plan.status === "running" && !plan.paused && (scope.m.agents ?? []).some((x) => agentStatus(x) === "working" && plan.tasks.some((t) => t.agent === x.id))
      : (scope.kind === "cap" ? [scope.m] : sh.caps).some((m) => (m.agents ?? []).some((x) => agentStatus(x) === "working"));
  const label = kind === "need" ? "Needs you" : kind === "bad" ? "Failed" : scope.kind === "cap" ? scope.m.project.name : scope.kind === "goal" ? "This task" : cap === "all" ? "All Captains" : (sh.caps.find((m) => m.id === cap)?.project.name ?? "All Captains");
  const items: DropdownMenuItem[] = [
    ...(scope.kind === "all" ? [{ label: "All Captains", checked: cap === "all" && kind === "all", onSelect: () => (setCap("all"), setKind("all")) }, ...sh.caps.map((m) => ({ label: m.project.name, checked: cap === m.id && kind === "all", onSelect: () => (setCap(m.id), setKind("all")) }))] : [{ label: scope.kind === "cap" ? scope.m.project.name : "This task", checked: kind === "all", onSelect: () => setKind("all") }]),
    { label: "Needs you only", checked: kind === "need", divider: true, onSelect: () => setKind(kind === "need" ? "all" : "need") },
    { label: "Failed only", checked: kind === "bad", onSelect: () => setKind(kind === "bad" ? "all" : "bad") },
  ];
  return (
    <div className="act" data-testid="activity">
      {!narrow && (
        <div className="act-h">
          <b>{fixed ? "Timeline" : "Activity"}</b>
          {live && <Badge dot>live</Badge>}
          <span className="cps-sp" />
          <DropdownMenu align="end" items={items} title="Show" trigger={({ triggerProps }) => <Button {...triggerProps} variant="ghost" size="sm" iconRight={<Icon name="chevronDown" size={12} />}>{label}</Button>} />
          <IconButton icon={<Icon name="panelRight" size={15} />} label="Hide" onClick={onHide} />
        </div>
      )}
      <ScrollArea style={{ flex: 1, minHeight: 0 }} fade>
        <div className="act-b">
          <Stream evs={evs} showProject={scope.kind === "all"} />
        </div>
      </ScrollArea>
    </div>
  );
}

/** "Open agent" on a trail: the task's agent as Agent Monitor, its facts, and the timeline of that task. */
function MonitorSide({ sh, m, g, task, onClose }: { sh: Shared; m: Cap; g: GoalRef; task: string; onClose: () => void }) {
  const t = g.plan?.tasks.find((x) => x.id === task);
  const logs = useLaneLogs(sh.p.identity, m, true);
  // Its task gone (dropped in an edit): back to the timeline rather than an empty panel.
  useEffect(() => {
    if (!t) onClose();
  }, [!t]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!t) return null;
  const ag = agentOf(m, t.agent);
  const log = ag?.lane ? logs.find((x) => x.lane === ag.lane) : undefined;
  const steps: TrailStep[] = trailOf(m, t, { ...(log ? { turns: log.turns, edits: log.edits, runStart: log.start } : {}), now: sh.now });
  const tool = taskTool(m, t);
  const mark = (id: string, label: string) => ({ id, label, mark: id === "engine" && tool ? <EngineMark tool={tool} size={11} /> : <Icon name={id === "fail" ? "x" : id === "ask" ? "hand" : "check"} size={11} /> });
  const fin = steps.filter((s) => (s.state === "done" || s.state === "failed") && s.ms).map((s) => ({ id: s.id, text: s.title, ms: s.ms!, tool: mark(s.state === "failed" ? "fail" : "engine", s.state === "failed" ? "Failed" : toolName(tool) || "Step"), ...(s.state === "failed" ? { failed: true } : {}), ...(s.note ? { note: s.note } : {}) })).reverse();
  const run = steps.find((s) => s.state === "running");
  const status = t.status === "failed" ? "failed" : t.status === "done" ? "done" : ag && agentStatus(ag) === "needs" ? "needs" : t.status === "running" || t.status === "checking" ? "working" : "queued";
  const evs = eventsOf(m, sh.now).filter((e) => e.task === t.id);
  const e = sh.est(tool);
  return (
    <div className="act mon" data-testid="agent-monitor">
      <div className="act-h">
        <Button variant="ghost" size="sm" icon={<Icon name="arrowLeft" size={12} />} onClick={onClose}>Timeline</Button>
        <span className="cps-sp" />
        {status === "needs" && !ag?.goAhead && (
          <Button size="sm" variant="secondary" onClick={() => sh.openReview()}>
            Answer
          </Button>
        )}
      </div>
      <div className="mon-b">
        <Suspense fallback={null}>
          <AgentMonitor
            name={toolName(tool) || t.role}
            subtitle={[modelWord(ag?.model), ag?.name].filter(Boolean).join(" · ")}
            avatar={<Face seed={ag?.look ?? `${m.id}:${t.role}`} size={20} />}
            status={status}
            words={{ working: "Working", done: "Done", queued: "Waiting" }}
            {...(run ? { current: { key: run.id, text: run.title, tool: mark("engine", toolName(tool) || "Step"), since: run.since ?? sh.now } } : {})}
            {...(ag?.goAhead ? { ask: { title: "Wants to run", command: ag.goAhead, onAllow: () => void sh.a.answerAgent(m.id, ag.id, true), onDecline: () => void sh.a.answerAgent(m.id, ag.id, false) } } : {})}
            steps={fin}
            progress={{ done: steps.filter((s) => s.state === "done").length, total: steps.length }}
            {...(t.started ? { started: t.started } : {})}
            {...(t.sid ? { onLog: () => sh.openTask(t.sid), logLabel: "Session" } : {})}
          />
        </Suspense>
        <div className="mon-facts">
          <div><span>Task</span><b>{clipText(t.text, 160)}</b></div>
          <div><span>Where</span><b>{t.copy ? (t.applied ? `its copy, now in ${m.project.name}` : "a copy of its own") : m.project.name}</b></div>
          <div><span>Proof</span><b>{t.checked ? clipText(t.checked, 120) : t.status === "done" || t.status === "failed" ? PROOF_WORD[proofOfTask(t)].toLowerCase() : "not yet"}</b></div>
          <div><span>Time</span><b>{t.started ? `${mins((t.ended ?? sh.now) - t.started)}${e !== null ? `, est ${mins(e)}` : ""}` : "not started"}{t.tries > 1 ? ` · try ${t.tries}` : ""}</b></div>
        </div>
        <Separator label="This task" />
        <Stream evs={evs} showProject={false} days={false} />
      </div>
    </div>
  );
}

/** The chat with the Captain (CaptainChat: its header, history, plan cards, needs card, autonomy and box), in the side panel. */
function ChatSide({ m, a, onClose, open }: { m: Cap; a: ManagersApi; onClose: () => void; open: (sid: string) => void }) {
  const [head, setHead] = useState<HTMLElement | null>(null);
  return (
    <div className="act cps-chat" data-testid="captain-chat-side">
      {/* Its header (face, name, how it stands, the way back to Activity) is the panel's own top bar. */}
      <div ref={setHead} className="act-h cps-chat-head" />
      {head && (
        <Suspense fallback={null}>
          <CaptainChat key={m.id} m={m as unknown as ManagerView} api={a} headIn={head} onSettings={() => {}} open={open} onBack={onClose} panel="open" setPanel={(x) => x !== "open" && onClose()}>
            {null}
          </CaptainChat>
        </Suspense>
      )}
    </div>
  );
}

/* ── Review ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

function ReviewSheet({ sh, open, first, onClose }: { sh: Shared; open: boolean; first?: string | undefined; onClose: () => void }) {
  // The asks as they stood when it opened, the one asked for first; answered ones leave as they are answered.
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    const all = sh.asks.map((x) => x.id);
    setIds(first && all.includes(first) ? [first, ...all.filter((x) => x !== first)] : all);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const left = ids.map((id) => sh.asks.find((x) => x.id === id)).filter((x): x is Ask => !!x);
  const decisions = decisionsOf(left);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => body.current?.querySelector<HTMLElement>('[role="option"][tabindex="0"]')?.focus({ preventScroll: true }), 80);
    return () => clearTimeout(t);
  }, [open, left[0]?.id]);
  const cur = left[0];
  // The last one answered: it says so, then gets out of the way.
  const cleared = open && ids.length > 0 && !left.length;
  useEffect(() => {
    if (!cleared) return;
    const t = setTimeout(onClose, 1200);
    return () => clearTimeout(t);
  }, [cleared]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      width={560}
      title="Review"
      {...(left.length ? { description: `${plural(left.length, "ask")}${nobodyBlocked(left) ? "" : " · an agent waits"}` } : {})}
      closeButton
      closeOnBackdrop
      className="cps-rv"
    >
      {left.length ? (
        <div ref={body} data-testid="review-sheet">
          {cur?.effect && cur.kind === "question" && <p className="rv-eff">{cur.effect}</p>}
          <DecisionCard
            decisions={decisions}
            onDecide={(id, ans, extra) => {
              const x = left.find((y) => y.id === id);
              if (x) void sh.answer(x, ans, !!extra?.always);
            }}
            onLater={() => onClose()}
            labels={CARD_LABELS}
          />
          {left.length > 1 && (
            <div className="rv-next">
              <h5>Also waiting</h5>
              {left.slice(1).map((x) => (
                <div key={x.id}>
                  <span className="pd need" />
                  {x.project} · {clipText(x.question, 90)}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="mu rv-done">Nothing waits on you.</div>
      )}
    </Dialog>
  );
}

/* ── Empty ──────────────────────────────────────────────────────────────────────────────────────────────────────────── */

function Empty({ sh }: { sh: Shared }) {
  const projects = projectsOf(sh.p.recents, sh.caps, sh.p.working, sh.p.projects).filter((x) => x.folder).slice(0, 6);
  return (
    <>
      <header className="cps-hd"><b>Captains</b></header>
      <div className="cps-empty" data-testid="captains-empty">
        <EmptyState bare icon={<Face seed="captain:empty" size={32} cap />} title="Give a project a Captain" />
        <div className="projs">
          {projects.map((x) => (
            <div className="pj" key={x.folder}>
              <Icon name="folder" size={15} />
              <span>{x.name}</span>
              <span className="m">{x.running ? `${x.running} session${x.running === 1 ? "" : "s"} running` : `last used ${new Date(x.last).toLocaleDateString([], { month: "short", day: "numeric" })}`}</span>
              <Button size="sm" variant="secondary" loading={sh.adding === x.folder} onClick={() => sh.addTo(x)}>
                Add Captain
              </Button>
            </div>
          ))}
          <button type="button" className="pj more" onClick={() => otherFolder(sh)}>
            <Icon name="plus" size={15} />
            <span>Another folder…</span>
          </button>
        </div>
        {/* Tickets need no Captain: a ticket's own session works it (Tickets.tsx). */}
        <div className="cps-empty-tk">
          <TicketsSection identity={sh.p.identity} narrow={sh.narrow} />
        </div>
      </div>
    </>
  );
}
