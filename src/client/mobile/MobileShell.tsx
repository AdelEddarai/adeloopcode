import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type ApiInit } from "../api.js";
import type { Identity } from "../storage.js";
import type { DiffFile, SessionEvent } from "../../types.js";
import { ENGINE_NAMES, ENGINE_TOOLS } from "../../types.js";
import { App } from "../App.js";
import { answerBody } from "./attention-answer.js";
import { latestEngine, pendingApproval } from "./session-asks.js";
import { diffTotals, fileLabel, patchLines } from "./diffs.js";
import { agoShort, clock, dayLabel } from "./time.js";
import { filterSessions } from "./search.js";
import { loadQueue, saveQueue } from "./send-queue.js";
import { wantedSid } from "./deep-link.js";
import { useMobileWebShell } from "./shell-guard.js";
import { splitFences } from "./code-text.js";
import { PatchSource, useFullFiles } from "../patchSource.js";
import "./mobile.css";

/**
 * Phone web shell (ACode M4): the one-hand companion for ACode Web — sessions,
 * what needs you, the board, and a chat-first session view (read, answer,
 * steer, stop). No editor/terminal/panels: on a phone the job is unblocking
 * agents, not typing code (see root plan.md "Mobile web UX"). Same brain, same
 * APIs as the desktop (api.ts); the desktop app never sees this shell
 * (shell-guard.ts checks for the Electron bridge).
 *
 * Layout rules (mobile.css, token-driven): 44px+ targets, 16px inputs (no iOS
 * zoom), state said in words not colour alone, approvals pinned above the
 * composer — never buried at the end of the message stream or truncated.
 */
const ME: Identity = { id: "local", name: "You" };

interface MineSession {
  sid: string;
  title: string;
  invite: string;
  at: number;
  running?: boolean;
  project?: string;
  tools?: string[];
}

interface AttentionItem {
  sid: string;
  seq: number;
  kind: string;
  text: string;
  lane?: string;
  agent?: string;
  /** A permission request's id, answerable without opening the session. */
  approval?: string;
  /** What the request is for: a command to run. */
  command?: boolean;
  /** A command to look at before saying yes. */
  careful?: boolean;
  items?: string[];
  forTask?: boolean;
}

interface BoardCardLite {
  id: string;
  sid: string;
  title: string;
  task: string;
  agent: string;
  column: string;
  status: string;
  detail: string;
}

type Tab = "sessions" | "needs" | "board";

const WHY: Record<string, string> = {
  approval: "Wants your OK",
  question: "Waiting on your answer",
  ask: "Waiting on your answer",
  decision: "Waiting on your decision",
  control: "Waiting for the wheel",
  handover: "Handed to you",
  stopped: "Stopped",
  mention: "Mentioned you",
};

function eventText(ev: SessionEvent): string | null {
  const body = ev.body as { text?: unknown };
  if (typeof body.text === "string" && body.text.trim()) return body.text;
  if (ev.body.type === "run.ended") return "Run ended.";
  if (ev.body.type === "folder.committed") return "Work committed.";
  return null;
}

/** The ACode mark in its black tile (same tile as the dashboard's BrandMark / app icon). */
function BrandMark() {
  return (
    <span className="mp-brandtile" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 100 100" fill="#fff">
        <path d="M6.1 74.6L45 25.4L44.4 36.6L14.9 74.9ZM24.3 74.9L44.4 48.6L45 48.6L44.7 59.1L32.3 74.9ZM55.6 58.2L56.3 48.6L76.4 74.9L68.4 74.9ZM55.6 35.4L56.3 24.9L94 74.9L85.7 74.9Z" />
      </svg>
    </span>
  );
}

const strokeProps = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function ChatIcon() {
  return (
    <svg width="23" height="23" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5Z" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9Z" />
      <path d="M10 20a2.2 2.2 0 0 0 4 0" />
    </svg>
  );
}

function BoardIcon() {
  return (
    <svg width="23" height="23" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16M15 4v16" />
    </svg>
  );
}

function CheckIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.8-3.8" />
    </svg>
  );
}

function ChevronLeftIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <path d="m14 6-6 6 6 6" />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function ArrowUpIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps} strokeWidth={2.2}>
      <path d="M12 19V5M5 12l7-7 7 7" />
    </svg>
  );
}

function ArrowDownIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps} strokeWidth={2.1}>
      <path d="M12 5v14M19 12l-7 7-7-7" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps} strokeWidth={2.1}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function XIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps} strokeWidth={2.1}>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps} style={{ verticalAlign: "-2px" }}>
      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4M12 17h.01" />
    </svg>
  );
}

/** VAPID public key (base64url) → the bytes pushManager.subscribe expects. */
function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = window.atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** A tiny haptic tick when something lands (sent / answered / imported); silent where unsupported. */
function buzz(): void {
  try {
    navigator.vibrate?.(10);
  } catch {
    /* no vibration API */
  }
}

export function MobileShell() {
  const [tab, setTab] = useState<Tab>("sessions");
  const [sessions, setSessions] = useState<MineSession[]>([]);
  const [needs, setNeeds] = useState<AttentionItem[]>([]);
  const [working, setWorking] = useState<Set<string>>(new Set());
  const [cards, setCards] = useState<BoardCardLite[]>([]);
  const [open, setOpen] = useState<MineSession | null>(null);
  const [pendingSid, setPendingSid] = useState<string | null>(() =>
    typeof window === "undefined" ? null : wantedSid(window.location.search),
  );
  const [events, setEvents] = useState<SessionEvent[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [answering, setAnswering] = useState<string | null>(null);
  const [queued, setQueued] = useState(0);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [newGoal, setNewGoal] = useState("");
  const [newEngine, setNewEngine] = useState("");
  const [newRepo, setNewRepo] = useState("");
  const [cloudModels, setCloudModels] = useState<{ id: string; label: string; free: boolean }[]>([]);
  const [creatingBusy, setCreatingBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);
  const [booted, setBooted] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [histLoading, setHistLoading] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [confirmStop, setConfirmStop] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [chatView, setChatView] = useState<"chat" | "changes">("chat");
  const [pushSupported] = useState(
    () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
  );
  const [pushOn, setPushOn] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const flushingRef = useRef(false);
  const chatRef = useRef<HTMLElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const nearBottomRef = useRef(true);
  const [error, setError] = useState<string | null>(null);
  const openRef = useRef<MineSession | null>(null);
  openRef.current = open;

  const loadHistory = useCallback(async (s: MineSession) => {
    setHistLoading(true);
    try {
      const got = await api<{ events: SessionEvent[]; more?: boolean }>(
        ME,
        `/api/sessions/${encodeURIComponent(s.sid)}/history?invite=${encodeURIComponent(s.invite)}&limit=60`,
        // A sleeping free host can take a minute to answer; the phone waits.
        { timeout: 120_000 },
      ).catch(() => null);
      if (got && openRef.current?.sid === s.sid) {
        setEvents(got.events);
        setHasOlder(!!got.more);
      }
    } finally {
      if (openRef.current?.sid === s.sid) setHistLoading(false);
    }
  }, []);

  /** One page further back (the history route's `before`), prepended without the view jumping. */
  const loadOlder = async () => {
    const s = openRef.current;
    const first = events[0];
    if (!s || !first || loadingOlder) return;
    setLoadingOlder(true);
    const el = chatRef.current;
    const prevH = el?.scrollHeight ?? 0;
    const prevT = el?.scrollTop ?? 0;
    try {
      const got = await api<{ events: SessionEvent[]; more?: boolean }>(
        ME,
        `/api/sessions/${encodeURIComponent(s.sid)}/history?invite=${encodeURIComponent(s.invite)}&limit=60&before=${first.seq}`,
        { timeout: 120_000 },
      ).catch(() => null);
      if (got && openRef.current?.sid === s.sid) {
        setHasOlder(!!got.more);
        setEvents((cur) => {
          const seen = new Set(cur.map((e) => e.seq));
          return [...got.events.filter((e) => !seen.has(e.seq)), ...cur];
        });
        requestAnimationFrame(() => {
          const el2 = chatRef.current;
          if (el2 && prevH) el2.scrollTop = prevT + (el2.scrollHeight - prevH);
        });
      }
    } finally {
      setLoadingOlder(false);
    }
  };

  /** Sends the oldest offline-queued message for this session, when the brain answers again. */
  const flushQueue = async (s: MineSession): Promise<boolean> => {
    if (flushingRef.current) return false;
    let storage: Storage;
    try {
      storage = window.localStorage;
    } catch {
      return false;
    }
    const queue = loadQueue(storage, s.sid);
    setQueued(queue.length);
    const head = queue[0];
    if (!head) return false;
    flushingRef.current = true;
    try {
      await api(
        ME,
        `/api/sessions/${encodeURIComponent(s.sid)}/instruct?invite=${encodeURIComponent(s.invite)}`,
        // Shorter than the write default: a sleeping brain shouldn't hold the poll open for 2 minutes.
        { method: "POST", body: JSON.stringify({ text: head.text }), timeout: 30_000 } satisfies ApiInit,
      );
      const rest = loadQueue(storage, s.sid).slice(1);
      saveQueue(storage, s.sid, rest);
      setQueued(rest.length);
      return true;
    } catch {
      return false;
    } finally {
      flushingRef.current = false;
    }
  };

  const loadAll = useCallback(async () => {
    try {
      const mine = await api<{ sessions: MineSession[] }>(ME, "/api/sessions/mine", { timeout: 120_000 });
      const list = mine.sessions ?? [];
      setSessions(list);
      setError(null);
      const sids = list.map((s) => s.sid).join(",");
      if (sids) {
        const [att, board] = await Promise.all([
          api<{ items: AttentionItem[]; working?: { sid: string }[] }>(ME, "/api/attention", {
            method: "POST",
            body: JSON.stringify({ sids }),
          }).catch(() => null),
          api<{ cards: BoardCardLite[] }>(ME, "/api/board", {
            method: "POST",
            body: JSON.stringify({ sids }),
          }).catch(() => null),
        ]);
        if (att) {
          setNeeds(att.items ?? []);
          setWorking(new Set((att.working ?? []).map((w) => w.sid)));
          if ((att.items?.length ?? 0) > 0 && !openRef.current) setTab("needs");
        }
        if (board) setCards(board.cards ?? []);
      }
      if (openRef.current) {
        const s = openRef.current;
        void flushQueue(s).then(() => loadHistory(s));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your sessions.");
    } finally {
      setBooted(true);
    }
  }, [loadHistory]);

  const refreshNow = () => {
    setRefreshing(true);
    void loadAll().finally(() => setRefreshing(false));
  };

  useEffect(() => {
    void loadAll();
    const t = setInterval(() => void loadAll(), 15_000);
    return () => clearInterval(t);
  }, [loadAll]);

  // Keep the chat pinned to the newest message while the person is at the bottom (not while reading up).
  useEffect(() => {
    const el = chatRef.current;
    if (el && nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setAtBottom(true);
    }
  }, [events, open]);

  // The composer shrinks back to one line once its words are sent or cleared.
  useEffect(() => {
    if (!draft && composerRef.current) composerRef.current.style.height = "auto";
  }, [draft]);

  // Already subscribed on this phone? (the bell then shows on, no prompt needed)
  useEffect(() => {
    if (!pushSupported) return;
    void navigator.serviceWorker
      .getRegistration()
      .then(async (reg) => {
        const sub = await reg?.pushManager.getSubscription().catch(() => null);
        setPushOn(!!sub);
      })
      .catch(() => {});
  }, [pushSupported]);

  // Ready hosted models (cloud catalogue) for the new-session picker, loaded when the form opens.
  useEffect(() => {
    if (!creating) return;
    void api<{ models: { id: string; label: string; free: boolean }[] }>(ME, "/api/cloud/models")
      .then((r) => setCloudModels(r.models ?? []))
      .catch(() => setCloudModels([]));
  }, [creating]);

  const openSession = (s: MineSession) => {
    setOpen(s);
    setEvents([]);
    setHasOlder(false);
    setConfirmStop(false);
    setChatView("chat");
    setAtBottom(true);
    nearBottomRef.current = true;
    try {
      setQueued(loadQueue(window.localStorage, s.sid).length);
    } catch {
      setQueued(0);
    }
    void loadHistory(s);
  };

  const scrollToLatest = () => {
    const el = chatRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    nearBottomRef.current = true;
    setAtBottom(true);
  };

  /**
   * Start a session from the phone (POST /api/sessions): the goal, the coding
   * tool picked here, optionally a repo to clone on the linked computer.
   * The folder pick still happens in the full web app; the session and its
   * first message exist right away and show up here.
   */
  const createSession = async () => {
    const goal = newGoal.trim();
    if (!goal || !newEngine || creatingBusy) return;
    setCreatingBusy(true);
    setError(null);
    try {
      const title = goal.split("\n")[0]!.slice(0, 120);
      const pickedModel = newEngine.startsWith("model:") ? newEngine.slice(6) : null;
      const r = await api<{ sessionId: string; invites: { owner: string } }>(ME, "/api/sessions", {
        method: "POST",
        body: JSON.stringify({
          goal,
          title,
          ...(pickedModel ? { model: pickedModel } : { engine: newEngine }),
          ...(newRepo.trim() ? { repo: newRepo.trim() } : {}),
        }),
        timeout: 120_000,
      } satisfies ApiInit);
      setCreating(false);
      setNewGoal("");
      setNewEngine("");
      setNewRepo("");
      await loadAll();
      openSession({ sid: r.sessionId, title, invite: r.invites.owner, at: Date.now(), tools: [pickedModel ? "ACode model" : newEngine] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't start that session. Try again.");
    } finally {
      setCreatingBusy(false);
    }
  };

  /** Bring this computer's own (pre-link) sessions into the cloud (POST /api/cloud/import). */
  const importFromComputer = async () => {
    if (importing) return;
    setImporting(true);
    setImportNote(null);
    setError(null);
    try {
      const r = await api<{ imported: number; skipped: number }>(ME, "/api/cloud/import", {
        method: "POST",
        body: "{}",
        timeout: 180_000,
      } satisfies ApiInit);
      setImportNote(
        r.imported > 0
          ? `Imported ${r.imported} session${r.imported === 1 ? "" : "s"} from your computer.${r.skipped ? ` (${r.skipped} already here)` : ""}`
          : "Nothing new to import — your computer's sessions are already here.",
      );
      buzz();
      await loadAll();
    } catch (e) {
      setImportNote(e instanceof Error ? e.message : "Couldn't import. Is your computer linked?");
    } finally {
      setImporting(false);
    }
  };

  // A link from the dashboard (`?sid=…`) opens that session once it is in the list.
  useEffect(() => {
    if (!pendingSid || open) return;
    const wanted = sessions.find((s) => s.sid === pendingSid);
    if (!wanted) return;
    setPendingSid(null);
    openSession(wanted);
  }, [pendingSid, sessions, open]);

  const send = async () => {
    const text = draft.trim();
    const s = openRef.current;
    if (!text || !s || sending) return;
    setSending(true);
    setDraft("");
    try {
      await api(
        ME,
        `/api/sessions/${encodeURIComponent(s.sid)}/instruct?invite=${encodeURIComponent(s.invite)}`,
        { method: "POST", body: JSON.stringify({ text: text.slice(0, 7900) }) } satisfies ApiInit,
      );
      buzz();
      await loadHistory(s);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      // Offline or the free brain is asleep waking: keep the words queued in this browser and send them when it answers.
      if (e instanceof TypeError || /reach|answer|offline|timed out|timeout/i.test(msg)) {
        try {
          const storage = window.localStorage;
          const queue = [...loadQueue(storage, s.sid), { text: text.slice(0, 7900), at: Date.now() }];
          saveQueue(storage, s.sid, queue);
          setQueued(queue.length);
          setError("You're offline — queued. It'll send itself when you're back.");
          return;
        } catch {
          /* fall through to putting the words back in the box */
        }
      }
      setError(msg || "Could not send. Try again.");
      setDraft(text);
    } finally {
      setSending(false);
    }
  };

  const sessionOf = (sid: string) => sessions.find((s) => s.sid === sid);

  /** The open session's unanswered permission ask, if any (session-asks.ts). */
  const pending = pendingApproval(events);
  const filtered = filterSessions(sessions, query);
  const engineTool = latestEngine(events);
  const toolName = engineTool ? ENGINE_NAMES[engineTool] : null;

  /** How many things wait on you, per session (the Needs You count by row). */
  const needsBySid = new Map<string, number>();
  for (const n of needs) needsBySid.set(n.sid, (needsBySid.get(n.sid) ?? 0) + 1);

  const isWorking = (s: MineSession) => !!(s.running || working.has(s.sid));
  const waitingSessions = filtered.filter((s) => needsBySid.has(s.sid));
  const workingSessions = filtered.filter((s) => !needsBySid.has(s.sid) && isWorking(s));
  const earlierSessions = filtered.filter((s) => !needsBySid.has(s.sid) && !isWorking(s));

  /** Board cards grouped by their column, in the order the columns first appear. */
  const boardGroups: { column: string; items: BoardCardLite[] }[] = [];
  for (const c of cards) {
    const g = boardGroups.find((x) => x.column === (c.column || "Tasks"));
    if (g) g.items.push(c);
    else boardGroups.push({ column: c.column || "Tasks", items: [c] });
  }

  /** Day separators: which events start a new day (Today / Yesterday / 12 Dec). */
  let lastDay = "";
  const dayRows = events.map((ev) => {
    const key = Number.isFinite(ev.ts) && ev.ts > 0 ? new Date(ev.ts).toDateString() : "";
    const showDay = !!key && key !== lastDay;
    if (key) lastDay = key;
    return { ev, showDay };
  });

  /** The session's change sets and commits, for the Changes view; the file count for its tab and the status bar. */
  const changeEvents = events.filter((e) => e.body.type === "agent.diff" || e.body.type === "folder.committed");
  const changedFiles = changeEvents.reduce((n, e) => n + (e.body.type === "agent.diff" ? e.body.files.length + (e.body.more?.length ?? 0) : 0), 0);

  /** Where the open session's patch texts are fetched from, when a diff file is opened (patchSource.ts). */
  const patchValue = useMemo(
    () => (open ? { sid: open.sid, invite: open.invite } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open?.sid, open?.invite],
  );

  /** Allow / Don't from the list itself (POST /api/sessions/:sid/answer) — no need to open the session. */
  const answer = async (n: AttentionItem, approve: boolean) => {
    const s = sessionOf(n.sid);
    const body = answerBody(n, approve);
    if (!s || !body || answering) return;
    setAnswering(`${n.sid}:${n.seq}`);
    setError(null);
    try {
      await api(
        ME,
        `/api/sessions/${encodeURIComponent(n.sid)}/answer?invite=${encodeURIComponent(s.invite)}`,
        { method: "POST", body: JSON.stringify(body) } satisfies ApiInit,
      );
      buzz();
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send that. Try again.");
    } finally {
      setAnswering(null);
    }
  };

  /** Allow / Don't on the pinned approval card (same /answer route as Needs You). */
  const answerPending = async (approve: boolean) => {
    const s = openRef.current;
    if (!s || !pending || answering) return;
    const body = answerBody({ approval: pending.id, ...(pending.lane ? { lane: pending.lane } : {}) }, approve);
    if (!body) return;
    setAnswering(pending.id);
    setError(null);
    try {
      await api(
        ME,
        `/api/sessions/${encodeURIComponent(s.sid)}/answer?invite=${encodeURIComponent(s.invite)}`,
        { method: "POST", body: JSON.stringify(body) } satisfies ApiInit,
      );
      buzz();
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send that. Try again.");
    } finally {
      setAnswering(null);
    }
  };

  /**
   * Stop the open session's run (POST /api/sessions/:sid/stop → run.cancel):
   * two taps, so a stray thumb can't kill a run — the header button arms
   * ("Tap again to stop") and only the second tap sends.
   */
  const stopRun = async () => {
    const s = openRef.current;
    if (!s || stopping) return;
    if (!confirmStop) {
      setConfirmStop(true);
      window.setTimeout(() => setConfirmStop(false), 3000);
      return;
    }
    setStopping(true);
    setError(null);
    try {
      await api(ME, `/api/sessions/${encodeURIComponent(s.sid)}/stop?invite=${encodeURIComponent(s.invite)}`, {
        method: "POST",
        body: JSON.stringify({}),
      } satisfies ApiInit);
      buzz();
      setConfirmStop(false);
      await loadAll();
      await loadHistory(s);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not stop that run.");
    } finally {
      setStopping(false);
    }
  };

  /** Turn on web-push on this phone: permission → subscribe → store it on the brain under this account. */
  const enablePush = async () => {
    if (pushBusy || pushOn) return;
    setPushBusy(true);
    try {
      const { publicKey } = await api<{ publicKey: string }>(ME, "/api/push/vapid-key");
      const reg = await navigator.serviceWorker.register("/sw.js");
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("Notifications weren't allowed — you can allow them in your browser settings.");
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
      await api(ME, "/api/push/subscribe", { method: "POST", body: JSON.stringify({ sub }) });
      setPushOn(true);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't turn on notifications.");
    } finally {
      setPushBusy(false);
    }
  };

  /** One session row: state dot + words, title, project/tool line, time and a state chip. */
  const sessionButton = (s: MineSession) => {
    const needCount = needsBySid.get(s.sid) ?? 0;
    const workingNow = isWorking(s);
    const state = needCount > 0 ? "needs" : workingNow ? "working" : "quiet";
    const sub = [s.project, ...(s.tools ?? [])].filter(Boolean).join(" · ");
    return (
      <button type="button" className="mp-row" onClick={() => openSession(s)}>
        <span className="mp-dot" data-s={state} aria-hidden="true" />
        <span className="mp-rowbody">
          <span className="mp-rowtitle">{s.title}</span>
          {sub && <span className="mp-rowsub">{sub}</span>}
        </span>
        <span className="mp-rowright">
          <span className="mp-rowtime">{agoShort(s.at)}</span>
          {needCount > 0 ? (
            <span className="mp-statechip" data-s="needs">
              Needs you{needCount > 1 ? ` · ${needCount}` : ""}
            </span>
          ) : workingNow ? (
            <span className="mp-statechip" data-s="working">
              Working
            </span>
          ) : (
            <ChevronRightIcon />
          )}
        </span>
      </button>
    );
  };

  /** The error banner with its way out: retry the load (or the history read, in a session). */
  const alertBox = error ? (
    <div className="mp-alert" role="alert">
      <span>{error}</span>
      <button
        type="button"
        className="mp-retry"
        onClick={() => {
          setError(null);
          if (openRef.current) void loadHistory(openRef.current);
          else refreshNow();
        }}
      >
        Retry
      </button>
    </div>
  ) : null;

  if (open) {
    const openWorking = working.has(open.sid);
    const subLine = [open.project, toolName, openWorking ? "Working" : null].filter(Boolean).join(" › ");
    return (
      <PatchSource.Provider value={patchValue}>
      <div className="mp-root mp-chat">
        <header className="mp-chathead">
          <button type="button" className="mp-iconbtn" aria-label="Back to sessions" onClick={() => setOpen(null)}>
            <ChevronLeftIcon />
          </button>
          <div className="mp-chathead-main">
            <span className="mp-chattitle">{open.title}</span>
            {subLine && <span className="mp-chatsub">{subLine}</span>}
          </div>
          {openWorking && !pending && (
            <button
              type="button"
              className="mp-stopbtn"
              data-armed={confirmStop || undefined}
              disabled={stopping}
              onClick={() => void stopRun()}
            >
              {stopping ? "Stopping…" : confirmStop ? "Tap again to stop" : "Stop"}
            </button>
          )}
        </header>

        <div className="mp-viewtabs" role="tablist" aria-label="Session view">
          <button
            type="button"
            role="tab"
            aria-selected={chatView === "chat"}
            className="mp-viewtab"
            data-active={chatView === "chat" || undefined}
            onClick={() => setChatView("chat")}
          >
            Chat
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={chatView === "changes"}
            className="mp-viewtab"
            data-active={chatView === "changes" || undefined}
            onClick={() => {
              setChatView("changes");
              if (chatRef.current) chatRef.current.scrollTop = 0;
            }}
          >
            Changes
            {changedFiles > 0 && <span className="mp-countpill">{changedFiles}</span>}
          </button>
        </div>

        <div className="mp-chatbody">
        <main
          ref={chatRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const at = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
            nearBottomRef.current = at;
            setAtBottom(at);
          }}
          className="mp-chatmain"
        >
          {chatView === "changes" ? (
            changeEvents.length === 0 ? (
              <div className="mp-empty">
                <span className="mp-emptytile" aria-hidden="true">
                  <BoardIcon />
                </span>
                No changes in this part of the conversation yet. Files your agent edits will be listed here, patch and all.
              </div>
            ) : (
              changeEvents.map((ev) =>
                ev.body.type === "agent.diff" ? (
                  <DiffCard key={ev.seq} files={ev.body.files} more={ev.body.more} actor={ev.actor?.name} />
                ) : (
                  <CommittedCard key={ev.seq} body={ev.body} />
                ),
              )
            )
          ) : (
            <>
          {hasOlder && (
            <button type="button" className="mp-olderbtn" disabled={loadingOlder} onClick={() => void loadOlder()}>
              {loadingOlder ? "Loading…" : "Load older messages"}
            </button>
          )}
          {histLoading && events.length === 0 ? (
            <>
              <p className="mp-help" role="status">
                Loading this conversation…
              </p>
              <div className="mp-skelbubble" aria-hidden="true" />
              <div className="mp-skelbubble" data-r="true" aria-hidden="true" />
              <div className="mp-skelbubble" aria-hidden="true" />
            </>
          ) : events.length === 0 ? (
            <p className="mp-help" role="status">
              No messages yet — say hello below.
            </p>
          ) : null}
          {dayRows.map(({ ev, showDay }) => {
            const day = showDay ? (
              <div key={`day-${ev.seq}`} className="mp-daysep">
                {dayLabel(ev.ts)}
              </div>
            ) : null;
            if (ev.body.type === "agent.diff")
              return (
                <div key={ev.seq} style={{ display: "contents" }}>
                  {day}
                  <DiffCard files={ev.body.files} more={ev.body.more} actor={ev.actor?.name} />
                </div>
              );
            if (ev.body.type === "folder.committed")
              return (
                <div key={ev.seq} style={{ display: "contents" }}>
                  {day}
                  <CommittedCard body={ev.body} />
                </div>
              );
            const text = eventText(ev);
            if (!text) return day;
            const mine = ev.body.type === "instruction";
            const when = clock(ev.ts);
            if (mine)
              return (
                <div key={ev.seq} style={{ display: "contents" }}>
                  {day}
                  <div className="mp-msgrow" data-mine="true">
                    <div className="mp-msgcol">
                      {when && (
                        <p className="mp-msgmeta">
                          You · <span className="mp-mtime">{when}</span>
                        </p>
                      )}
                      <div className="mp-bubble">
                        <FencedText text={text} />
                      </div>
                    </div>
                  </div>
                </div>
              );
            const name = ev.actor?.name ?? "Agent";
            return (
              <div key={ev.seq} style={{ display: "contents" }}>
                {day}
                <div className="mp-msgrow">
                  <span className="mp-avatar" aria-hidden="true">
                    {name.trim().charAt(0).toUpperCase() || "A"}
                  </span>
                  <div className="mp-msgcol">
                    <p className="mp-msgmeta">
                      <b>{name}</b>
                      {when && (
                        <>
                          {" · "}
                          <span className="mp-mtime">{when}</span>
                        </>
                      )}
                    </p>
                    <div className="mp-msgbody">
                      <FencedText text={text} />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          {openWorking && events.length > 0 && (
            <div className="mp-msgrow" aria-label="Agent is working">
              <span className="mp-avatar" aria-hidden="true">
                {(toolName ?? "A").trim().charAt(0).toUpperCase() || "A"}
              </span>
              <div className="mp-msgcol">
                <p className="mp-msgmeta">
                  <b>{toolName ?? "Agent"}</b> is working
                </p>
                <div className="mp-msgbody" aria-hidden="true">
                  <span className="mp-typing">
                    <i />
                    <i />
                    <i />
                  </span>
                </div>
              </div>
            </div>
          )}
            </>
          )}
        </main>

        {!atBottom && events.length > 0 && (
          <button type="button" className="mp-scrolldown" aria-label="Scroll to latest message" onClick={scrollToLatest}>
            <ArrowDownIcon />
          </button>
        )}
        </div>

        {pending && (
          <div className="mp-approvewrap">
            <div className="mp-needcard" data-tone="amber">
              <span className="mp-kindchip">
                Needs your OK{pending.guard ? ` · ${pending.guard}` : ""}
              </span>
              {pending.why && <span className="mp-needtext" style={{ WebkitLineClamp: 4 }}>{pending.why}</span>}
              {pending.items.length > 0 && (
                <div className="mp-cmdblock">
                  {pending.items.slice(0, 8).join("\n")}
                  {pending.items.length > 8 ? `\n…and ${pending.items.length - 8} more` : ""}
                </div>
              )}
              {pending.guard && <p className="mp-carefulnote">Check this carefully before you allow it.</p>}
              <div className="mp-actionrow">
                <button
                  type="button"
                  className="mp-allow"
                  data-careful={pending.guard ? "true" : undefined}
                  disabled={answering === pending.id}
                  onClick={() => void answerPending(true)}
                >
                  <CheckIcon size={19} />
                  {answering === pending.id ? "Sending…" : pending.scope === "commands" ? "Run it" : "Allow"}
                </button>
                <button
                  type="button"
                  className="mp-dont"
                  data-careful={pending.guard ? "true" : undefined}
                  disabled={answering === pending.id}
                  onClick={() => void answerPending(false)}
                >
                  Don't
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="mp-composerwrap">
          {alertBox}
          {queued > 0 && (
            <p className="mp-queued">
              {queued} message{queued === 1 ? "" : "s"} queued — sending itself when you're back online
            </p>
          )}
          <form
            className="mp-composer"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <textarea
              ref={composerRef}
              aria-label="Message the agent"
              rows={1}
              placeholder="Message the agent…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onInput={(e) => {
                const el = e.currentTarget;
                el.style.height = "auto";
                el.style.height = `${Math.min(el.scrollHeight, 124)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <button type="submit" className="mp-sendbtn" aria-label="Send message" disabled={sending || !draft.trim()}>
              {sending ? <span className="mp-spin" aria-hidden="true" /> : <ArrowUpIcon />}
            </button>
          </form>
        </div>

        <div className="mp-statusbar" aria-label="Session status">
          <span className="mp-statusitem">{open.project || "No folder"}</span>
          {toolName && <span className="mp-statusitem">{toolName}</span>}
          <span className="mp-statusright">
            {queued > 0 && <span className="mp-statusitem">{queued} queued</span>}
            {changedFiles > 0 && <span className="mp-statusitem">{changedFiles} changed</span>}
            <span className="mp-statusitem">
              {openWorking ? (
                <>
                  <span className="mp-statusdot" aria-hidden="true" />
                  Working
                </>
              ) : (
                "Idle"
              )}
            </span>
          </span>
        </div>
      </div>
      </PatchSource.Provider>
    );
  }

  const subStatus = needs.length > 0 ? `${needs.length} waiting on you` : working.size > 0 ? `${working.size} working now` : "All quiet — agents will ping you here";

  return (
    <div className="mp-root">
      <header className="mp-appbar">
        <div className="mp-appbar-row">
          <BrandMark />
          <div className="mp-apptitle">
            ACode
            <span className="mp-appsub" data-hot={needs.length > 0 || undefined} role="status">
              {subStatus}
            </span>
          </div>
          <button
            type="button"
            className="mp-iconbtn"
            aria-label={refreshing ? "Refreshing sessions" : "Refresh sessions"}
            title="Refresh"
            disabled={refreshing}
            onClick={refreshNow}
          >
            {refreshing ? <span className="mp-spin" aria-hidden="true" /> : <RefreshIcon />}
          </button>
          {pushSupported && (
            <button
              type="button"
              className="mp-iconbtn"
              data-on={pushOn || undefined}
              aria-pressed={pushOn}
              aria-label={pushOn ? "Notifications on" : "Turn on notifications"}
              title={pushOn ? "Notifications on" : "Turn on notifications"}
              disabled={pushBusy || pushOn}
              onClick={() => void enablePush()}
            >
              {pushOn ? <CheckIcon size={19} /> : <BellIcon />}
            </button>
          )}
        </div>
      </header>

      <main className="mp-main">
        {alertBox}

        {tab !== "needs" && needs.length > 0 && (
          <button type="button" className="mp-needshero" onClick={() => setTab("needs")}>
            <span className="mp-needshero-t">
              <b>
                {needs.length} waiting on you
              </b>
              <span>Approvals and questions — tap to review</span>
            </span>
            <ChevronRightIcon />
          </button>
        )}

        {tab === "sessions" && (
          <div className="mp-actions">
            {!creating ? (
              <>
                <button type="button" className="mp-primarybtn" onClick={() => setCreating(true)}>
                  <PlusIcon /> New session
                </button>
                <button type="button" className="mp-quietbtn" disabled={importing} onClick={() => void importFromComputer()}>
                  {importing ? "Importing…" : "Import from my computer"}
                </button>
                {importNote && <p className="mp-importnote">{importNote}</p>}
              </>
            ) : (
              <form
                className="mp-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void createSession();
                }}
              >
                <div>
                  <label className="mp-fieldlabel" htmlFor="mp-new-goal">
                    What should the agent do?
                  </label>
                  <textarea
                    id="mp-new-goal"
                    rows={3}
                    className="mp-field"
                    placeholder="e.g. Fix the failing refund test and explain why it broke"
                    value={newGoal}
                    onChange={(e) => setNewGoal(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mp-fieldlabel" htmlFor="mp-new-engine">
                    Use a ready model, or a tool on your computer
                  </label>
                  <div className="mp-selectwrap">
                    <select id="mp-new-engine" className="mp-field" value={newEngine} onChange={(e) => setNewEngine(e.target.value)}>
                      <option value="">Choose one…</option>
                      {cloudModels.length > 0 && (
                        <optgroup label="ACode models — ready, no install">
                          {cloudModels.map((m) => (
                            <option key={m.id} value={`model:${m.id}`}>
                              {m.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label="Coding tools on your computer">
                        {ENGINE_TOOLS.filter((t) => t !== "friday").map((t) => (
                          <option key={t} value={t}>
                            {ENGINE_NAMES[t]}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    <span className="mp-selectchev" aria-hidden="true">
                      <ChevronDownIcon />
                    </span>
                  </div>
                </div>
                <div>
                  <label className="mp-fieldlabel" htmlFor="mp-new-repo">
                    GitHub repo <span style={{ fontWeight: 400, color: "var(--text-muted)" }}>(optional)</span>
                  </label>
                  <input
                    id="mp-new-repo"
                    className="mp-field"
                    placeholder="owner/name — cloned on your computer"
                    value={newRepo}
                    onChange={(e) => setNewRepo(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
                <p className="mp-help">
                  It starts on your linked computer; chat and approvals happen right here. Pick its folder in the web app when
                  you're ready for it to start working.
                </p>
                <div className="mp-formrow">
                  <button type="submit" className="mp-primarybtn" disabled={creatingBusy || !newGoal.trim() || !newEngine}>
                    {creatingBusy ? "Starting…" : "Start session"}
                  </button>
                  <button type="button" className="mp-quietbtn" onClick={() => setCreating(false)}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {tab === "sessions" && sessions.length > 0 && (
          <div className="mp-searchwrap">
            <span className="mp-searchicon" aria-hidden="true">
              <SearchIcon />
            </span>
            <input
              aria-label="Search sessions"
              className="mp-searchinput"
              placeholder="Search sessions…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
            {query && (
              <button type="button" className="mp-searchclear" aria-label="Clear search" onClick={() => setQuery("")}>
                <XIcon />
              </button>
            )}
          </div>
        )}

        {tab === "sessions" &&
          (!booted && sessions.length === 0 ? (
            <div className="mp-skel" role="status" aria-label="Loading sessions">
              <div className="mp-skelrow" />
              <div className="mp-skelrow" />
              <div className="mp-skelrow" />
              <div className="mp-skelrow" />
            </div>
          ) : sessions.length === 0 ? (
            <div className="mp-empty">
              <span className="mp-emptytile" aria-hidden="true">
                <ChatIcon />
              </span>
              No sessions yet.
              <br />
              Start one above, or start one on your computer and it will show up here.
            </div>
          ) : filtered.length === 0 ? (
            <div className="mp-empty">
              No sessions match “{query.trim()}”.
              <button type="button" className="mp-quietbtn" style={{ width: "auto", padding: "0 20px" }} onClick={() => setQuery("")}>
                Clear search
              </button>
            </div>
          ) : (
            <>
              {waitingSessions.length > 0 && (
                <>
                  <h2 className="mp-sectionhead">
                    Waiting on you <span className="mp-countpill" data-hot="true">{waitingSessions.length}</span>
                  </h2>
                  <ul className="mp-list">
                    {waitingSessions.map((s) => (
                      <li key={s.sid}>{sessionButton(s)}</li>
                    ))}
                  </ul>
                </>
              )}
              {workingSessions.length > 0 && (
                <>
                  <h2 className="mp-sectionhead">
                    Working now <span className="mp-countpill">{workingSessions.length}</span>
                  </h2>
                  <ul className="mp-list">
                    {workingSessions.map((s) => (
                      <li key={s.sid}>{sessionButton(s)}</li>
                    ))}
                  </ul>
                </>
              )}
              {earlierSessions.length > 0 && (
                <>
                  <h2 className="mp-sectionhead">Earlier</h2>
                  <ul className="mp-list">
                    {earlierSessions.map((s) => (
                      <li key={s.sid}>{sessionButton(s)}</li>
                    ))}
                  </ul>
                </>
              )}
            </>
          ))}

        {tab === "needs" &&
          (needs.length === 0 ? (
            <div className="mp-empty">
              <span className="mp-emptytile" data-ok="true" aria-hidden="true">
                <CheckIcon size={26} />
              </span>
              Nothing waiting on you. When an agent needs a yes, a command check or an answer, it lands here — and as a
              notification if alerts are on.
            </div>
          ) : (
            <ul className="mp-list">
              {needs.map((n) => {
                const s = sessionOf(n.sid);
                const key = `${n.sid}:${n.seq}`;
                const busy = answering === key;
                return (
                  <li key={key}>
                    <div className="mp-needcard" data-tone={n.kind === "stopped" ? "red" : n.approval || n.kind === "question" || n.kind === "ask" ? "amber" : undefined}>
                      <button type="button" className="mp-needopen" onClick={() => s && openSession(s)}>
                        <span className="mp-kindchip">
                          {WHY[n.kind] ?? n.kind}
                          {n.agent ? ` · ${n.agent}` : ""}
                        </span>
                        <span className="mp-needtitle">{s?.title ?? n.sid}</span>
                        <span className="mp-needtext">{n.text}</span>
                      </button>
                      {n.items && n.items.length > 0 && (
                        <div className="mp-cmdblock">
                          {n.items.slice(0, 8).join("\n")}
                          {n.items.length > 8 ? `\n…and ${n.items.length - 8} more` : ""}
                        </div>
                      )}
                      {n.approval && n.careful && (
                        <p className="mp-carefulnote">
                          <AlertIcon /> Check this carefully before you allow it.
                        </p>
                      )}
                      {n.approval && (
                        <div className="mp-actionrow">
                          <button
                            type="button"
                            className="mp-allow"
                            data-careful={n.careful ? "true" : undefined}
                            disabled={busy}
                            onClick={() => void answer(n, true)}
                          >
                            <CheckIcon size={19} />
                            {busy ? "Sending…" : n.command ? "Run it" : "Allow"}
                          </button>
                          <button
                            type="button"
                            className="mp-dont"
                            data-careful={n.careful ? "true" : undefined}
                            disabled={busy}
                            onClick={() => void answer(n, false)}
                          >
                            Don't
                          </button>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ))}

        {tab === "board" &&
          (cards.length === 0 ? (
            <div className="mp-empty">
              <span className="mp-emptytile" aria-hidden="true">
                <BoardIcon />
              </span>
              No active tasks right now. Tasks your agents are working on will appear here.
            </div>
          ) : (
            boardGroups.map((g) => (
              <div key={g.column}>
                <h2 className="mp-sectionhead">
                  {g.column} <span className="mp-countpill">{g.items.length}</span>
                </h2>
                <ul className="mp-list">
                  {g.items.map((c) => {
                    const done = /done|finish|complet/i.test(c.status);
                    return (
                      <li key={c.id}>
                        <button
                          type="button"
                          className="mp-boardcard"
                          onClick={() => {
                            const s = sessionOf(c.sid);
                            if (s) openSession(s);
                          }}
                        >
                          <span className="mp-boardtitle">{c.title}</span>
                          <span className="mp-boardmeta">
                            <span className="mp-statuspill" data-done={done || undefined}>
                              {c.status}
                            </span>
                            {c.agent && <span>{c.agent}</span>}
                            {c.detail && <span>— {c.detail}</span>}
                          </span>
                          {c.task && <span className="mp-boardtask">{c.task}</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          ))}
      </main>

      <nav className="mp-tabbar" aria-label="ACode mobile">
        {(
          [
            ["sessions", "Sessions"],
            ["needs", "Needs You"],
            ["board", "Board"],
          ] as [Tab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className="mp-tabbtn"
            data-active={tab === key || undefined}
            aria-current={tab === key ? "page" : undefined}
            onClick={() => setTab(key)}
          >
            <span className="mp-tabicon">
              {key === "sessions" ? <ChatIcon /> : key === "needs" ? <BellIcon /> : <BoardIcon />}
              {key === "needs" && needs.length > 0 && <span className="mp-tab-badge">{needs.length}</span>}
            </span>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

/** A message's words with its fenced code drawn as code (code-text.ts): language label, copy button, mono block. */
function FencedText({ text }: { text: string }) {
  return (
    <>
      {splitFences(text).map((part, i) =>
        part.kind === "text" ? (
          <span key={i} className="mp-textpart">
            {part.text}
          </span>
        ) : (
          <CodeBlock key={i} lang={part.lang} code={part.text} />
        ),
      )}
    </>
  );
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    try {
      void navigator.clipboard?.writeText(code).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      }).catch(() => {});
    } catch {
      /* clipboard unavailable */
    }
  };
  return (
    <div className="mp-codeblock">
      <div className="mp-codehead">
        <span>{lang || "code"}</span>
        <button type="button" className="mp-copybtn" onClick={copy} aria-label="Copy code">
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre>{code}</pre>
    </div>
  );
}

/** A change set (agent.diff): file list with +/− per file, one patch open at a time. */
function DiffCard({ files, more, actor }: { files: DiffFile[]; more?: string[]; actor?: string }) {
  const [openPath, setOpenPath] = useState<string | null>(null);
  // Files sent by name and counts fetch their patch text when opened (patchSource.ts, the desktop's own route).
  const { files: fullFiles, loading: patchLoading } = useFullFiles(files, openPath !== null);
  const totals = diffTotals(files, more?.length ?? 0);
  return (
    <div className="mp-diffcard">
      <p className="mp-diffhead">
        Changes{actor ? ` by ${actor}` : ""}
        <span>
          {totals.files} file{totals.files === 1 ? "" : "s"} · <span className="mp-add">+{totals.additions}</span>{" "}
          <span className="mp-del">−{totals.deletions}</span>
        </span>
      </p>
      <ul style={{ listStyle: "none", margin: "6px 0 0", padding: 0 }}>
        {fullFiles.map((f) => {
          const open = openPath === f.path;
          const patch = open && f.patch ? patchLines(f.patch) : null;
          const fs = f.status === "added" ? "added" : f.status === "deleted" ? "deleted" : f.status === "renamed" ? "renamed" : "modified";
          const fsLetter = fs === "added" ? "A" : fs === "deleted" ? "D" : fs === "renamed" ? "R" : "M";
          return (
            <li key={f.path}>
              <button
                type="button"
                className="mp-filebtn"
                aria-expanded={open}
                onClick={() => setOpenPath(open ? null : f.path)}
              >
                <span className="mp-filestat" data-fs={fs} aria-label={fs}>
                  {fsLetter}
                </span>
                <span className="mp-filepath" data-del={f.status === "deleted" || undefined}>
                  {fileLabel(f)}
                  {f.truncated ? " …" : ""}
                </span>
                <span className="mp-filecounts">
                  <span className="mp-add">+{f.additions}</span> <span className="mp-del">−{f.deletions}</span>
                </span>
              </button>
              {open &&
                (patch ? (
                  <div className="mp-patch">
                    {patch.lines.map((l, i) => (
                      <div
                        key={i}
                        className={l.startsWith("+") && !l.startsWith("+++") ? "mp-pl-add" : l.startsWith("-") && !l.startsWith("---") ? "mp-pl-del" : "mp-pl-mid"}
                      >
                        {l || " "}
                      </div>
                    ))}
                    {patch.cut > 0 && <div className="mp-patchmore">+{patch.cut} more lines</div>}
                  </div>
                ) : (
                  <p className="mp-help" style={{ margin: "2px 0 10px" }}>
                    {patchLoading ? "Loading patch…" : "Patch not kept for this change set."}
                  </p>
                ))}
            </li>
          );
        })}
        {!!more?.length && <li className="mp-help" style={{ padding: "8px 0 2px" }}>+{more.length} more files</li>}
      </ul>
    </div>
  );
}

/** A commit landing (folder.committed): message, branch, files, and the PR when there is one. */
function CommittedCard({ body }: { body: Extract<SessionEvent["body"], { type: "folder.committed" }> }) {
  return (
    <div className="mp-commitcard">
      <div className="mp-commitrow">
        <span className="mp-committile" aria-hidden="true">
          <CheckIcon size={19} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p className="mp-committitle">
            Committed{body.pushed ? " and pushed" : body.local ? " (local only)" : ""}
            {body.prCreated ? " · PR opened" : ""}
          </p>
          <p className="mp-commitmsg">{body.message}</p>
          <p className="mp-commitmeta">
            {body.branch} · {body.files} file{body.files === 1 ? "" : "s"} · {body.sha.slice(0, 7)}
            {body.base ? ` → ${body.base}` : ""}
          </p>
          {body.prUrl && (
            <a href={body.prUrl} target="_blank" rel="noreferrer" className="mp-prlink">
              Open pull request <ChevronRightIcon />
            </a>
          )}
          {body.error && (
            <p role="alert" className="mp-commitmeta" style={{ color: "var(--red)" }}>
              {body.error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Entry: phone browser → mobile shell; desktop app / wide window → the full app. */
export function EntryShell() {
  const mobile = useMobileWebShell();
  return mobile ? <MobileShell /> : <App />;
}
