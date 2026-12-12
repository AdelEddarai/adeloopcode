import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ApiInit } from "../api.js";
import type { Identity } from "../storage.js";
import type { DiffFile, SessionEvent } from "../../types.js";
import { ENGINE_NAMES, ENGINE_TOOLS } from "../../types.js";
import { App } from "../App.js";
import { answerBody } from "./attention-answer.js";
import { latestEngine, pendingApproval } from "./session-asks.js";
import { diffTotals, fileLabel, patchLines } from "./diffs.js";
import { agoShort, clock } from "./time.js";
import { filterSessions } from "./search.js";
import { loadQueue, saveQueue } from "./send-queue.js";
import { wantedSid } from "./deep-link.js";
import { useMobileWebShell } from "./shell-guard.js";

/**
 * Phone web shell (ACode M4): the one-hand companion for ACode Web — sessions,
 * what needs you, the board, and a chat-first session view (read, answer,
 * steer). No editor/terminal/panels: on a phone the job is unblocking agents,
 * not typing code (see root plan.md "Mobile web UX"). Same brain, same APIs
 * as the desktop (api.ts); the desktop app never sees this shell
 * (shell-guard.ts checks for the Electron bridge).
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

const fieldClass =
  "w-full rounded-xl border border-black/10 bg-transparent px-4 py-3 text-base outline-none focus:border-black/40 dark:border-white/15 dark:focus:border-white/40";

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

/** The ACode mark (same tile as the web dashboard's BrandMark). */
function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <rect width="24" height="24" rx="6" fill="#059669" />
      <path d="M12 5.5 18.5 18.5h-2.6l-1.4-3h-5l-1.4 3H5.5L12 5.5Zm0 4.6-1.7 3.4h3.4L12 10.1Z" fill="#fff" />
    </svg>
  );
}

const strokeProps = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function ChatIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5Z" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9Z" />
      <path d="M10 20a2.2 2.2 0 0 0 4 0" />
    </svg>
  );
}

function BoardIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16M15 4v16" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.8-3.8" />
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
  const [pushSupported] = useState(
    () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
  );
  const [pushOn, setPushOn] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const flushingRef = useRef(false);
  const chatRef = useRef<HTMLElement | null>(null);
  const nearBottomRef = useRef(true);
  const [error, setError] = useState<string | null>(null);
  const openRef = useRef<MineSession | null>(null);
  openRef.current = open;

  const loadHistory = useCallback(async (s: MineSession) => {
    const got = await api<{ events: SessionEvent[] }>(
      ME,
      `/api/sessions/${encodeURIComponent(s.sid)}/history?invite=${encodeURIComponent(s.invite)}&limit=60`,
      // A sleeping free host can take a minute to answer; the phone waits.      { timeout: 120_000 },
    ).catch(() => null);
    if (got && openRef.current?.sid === s.sid) setEvents(got.events);
  }, []);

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
    }
  }, [loadHistory]);

  useEffect(() => {
    void loadAll();
    const t = setInterval(() => void loadAll(), 15_000);
    return () => clearInterval(t);
  }, [loadAll]);

  // Keep the chat pinned to the newest message while the person is at the bottom (not while reading up).
  useEffect(() => {
    const el = chatRef.current;
    if (el && nearBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [events, open]);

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
    try {
      setQueued(loadQueue(window.localStorage, s.sid).length);
    } catch {
      setQueued(0);
    }
    void loadHistory(s);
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

  /** Allow / Don't on the in-session approval card (same /answer route as Needs You). */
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

  if (open) {
    return (
      <div className="flex min-h-dvh flex-col">
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-black/10 bg-background/90 px-4 py-3 backdrop-blur dark:border-white/15 [padding-top:max(0.75rem,env(safe-area-inset-top))]">
          <button
            type="button"
            className="flex items-center gap-1 rounded-full border border-black/15 px-3 py-1.5 text-sm dark:border-white/20"
            onClick={() => setOpen(null)}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" {...strokeProps}>
              <path d="m14 6-6 6 6 6" />
            </svg>
            Back
          </button>
          <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{open.title}</h1>
          {open.project && (
            <span className="max-w-[35%] shrink-0 truncate rounded-full bg-black/5 px-2 py-0.5 text-xs font-medium dark:bg-white/10">{open.project}</span>
          )}
          {toolName && (
            <span className="shrink-0 rounded-full bg-black/5 px-2 py-0.5 text-xs font-medium dark:bg-white/10">{toolName}</span>
          )}
          {working.has(open.sid) && <span className="shrink-0 animate-pulse text-xs text-emerald-500">● working</span>}
        </header>

        <main
          ref={chatRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
          }}
          className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 pb-28"
        >
          {events.length === 0 && <p className="text-sm text-zinc-500">Loading…</p>}
          {events.map((ev) => {
            if (ev.body.type === "agent.diff") return <DiffCard key={ev.seq} files={ev.body.files} more={ev.body.more} actor={ev.actor?.name} />;
            if (ev.body.type === "folder.committed") return <CommittedCard key={ev.seq} body={ev.body} />;
            const text = eventText(ev);
            if (!text) return null;
            const mine = ev.body.type === "instruction";
            const when = clock(ev.ts);
            if (mine)
              return (
                <div key={ev.seq} className="max-w-[85%] self-end">
                  <div className="rounded-2xl rounded-br-sm bg-foreground px-4 py-3 text-sm whitespace-pre-wrap text-background">{text}</div>
                  {when && <p className="mt-0.5 text-right text-[11px] text-zinc-400">{when}</p>}
                </div>
              );
            const name = ev.actor?.name ?? "Agent";
            return (
              <div key={ev.seq} className="flex max-w-[92%] items-end gap-2 self-start">
                <span
                  aria-hidden="true"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600/15 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                >
                  {name.trim().charAt(0).toUpperCase() || "A"}
                </span>
                <div className="min-w-0">
                  <div className="rounded-2xl rounded-bl-sm bg-black/5 px-4 py-3 text-sm whitespace-pre-wrap dark:bg-white/10">
                    <p className="mb-1 text-xs font-medium text-zinc-500">{name}</p>
                    {text}
                  </div>
                  {when && <p className="mt-0.5 text-[11px] text-zinc-400">{when}</p>}
                </div>
              </div>
            );
          })}
          {pending && (
            <div className="self-stretch rounded-2xl border border-amber-500/40 bg-amber-500/5 px-4 py-3">
              <p className="text-xs font-semibold tracking-wide text-amber-600 uppercase dark:text-amber-400">
                Needs your OK{pending.guard ? ` · ${pending.guard}` : ""}
              </p>
              {pending.why && <p className="mt-1 text-sm text-zinc-500">{pending.why}</p>}
              {pending.items.length > 0 && (
                <ul className="mt-2 flex flex-col gap-1">
                  {pending.items.slice(0, 5).map((item, i) => (
                    <li key={i} className="truncate font-mono text-xs text-zinc-600 dark:text-zinc-300">
                      {item}
                    </li>
                  ))}
                  {pending.items.length > 5 && <li className="text-xs text-zinc-500">+{pending.items.length - 5} more</li>}
                </ul>
              )}
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  disabled={answering === pending.id}
                  className={`rounded-full px-4 py-2 text-sm font-medium disabled:opacity-40 ${
                    pending.guard ? "border border-black/15 dark:border-white/20" : "bg-emerald-600 text-white"
                  }`}
                  onClick={() => void answerPending(true)}
                >
                  {answering === pending.id ? "…" : pending.scope === "commands" ? "Run it" : "Allow"}
                </button>
                <button
                  type="button"
                  disabled={answering === pending.id}
                  className={`rounded-full px-4 py-2 text-sm font-medium disabled:opacity-40 ${
                    pending.guard ? "bg-foreground text-background" : "border border-black/15 dark:border-white/20"
                  }`}
                  onClick={() => void answerPending(false)}
                >
                  Don't
                </button>
              </div>
            </div>
          )}
        </main>

        {error && <p role="alert" className="px-4 pb-2 text-sm text-red-500">{error}</p>}
        {queued > 0 && (
          <p className="px-4 pb-2 text-xs text-zinc-500">
            {queued} message{queued === 1 ? "" : "s"} queued — sending itself when you're back online
          </p>
        )}
        <form
          className="fixed right-0 bottom-0 left-0 flex items-end gap-2 border-t border-black/10 bg-background p-3 dark:border-white/15"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            aria-label="Message the agent"
            rows={1}
            className="max-h-[120px] min-h-[44px] min-w-0 flex-1 resize-none overflow-y-auto rounded-3xl border border-black/15 px-4 py-2.5 text-base outline-none dark:border-white/20"
            placeholder="Message the agent…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onInput={(e) => {
              const el = e.currentTarget;
              el.style.height = "auto";
              el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            className="shrink-0 rounded-full bg-foreground px-5 py-3 text-sm font-medium text-background disabled:opacity-40"
          >
            {sending ? "…" : "Send"}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="px-4 pt-5 pb-3 [padding-top:max(1.25rem,env(safe-area-inset-top))]">
        <div className="flex items-center gap-2.5">
          <BrandMark />
          <h1 className="flex-1 text-xl font-semibold">ACode</h1>
          {pushSupported && (
            <button
              type="button"
              aria-label={pushOn ? "Notifications on" : "Turn on notifications"}
              title={pushOn ? "Notifications on" : "Turn on notifications"}
              disabled={pushBusy || pushOn}
              onClick={() => void enablePush()}
              className={`flex h-9 w-9 items-center justify-center rounded-full border ${
                pushOn ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400" : "border-black/15 text-zinc-500 dark:border-white/20"
              }`}
            >
              {pushOn ? <CheckIcon /> : <BellIcon />}
            </button>
          )}
        </div>
        <p className="text-sm text-zinc-500">
          {needs.length > 0 ? `${needs.length} waiting on you` : "All quiet"}
        </p>
      </header>

      {error && <p role="alert" className="px-4 pb-2 text-sm text-red-500">{error}</p>}

      <main className="flex-1 overflow-y-auto px-4 pb-28">
        {tab === "sessions" && (
          <div className="mb-3">
            {!creating && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background"
                  onClick={() => setCreating(true)}
                >
                  + New session
                </button>
                <button
                  type="button"
                  className="rounded-full border border-black/15 px-4 py-2 text-sm font-medium dark:border-white/20"
                  disabled={importing}
                  onClick={() => void importFromComputer()}
                >
                  {importing ? "Importing…" : "Import from my computer"}
                </button>
              </div>
            )}
            {importNote && <p className="mt-2 text-xs text-zinc-500">{importNote}</p>}
            {creating && (
              <form
                className="flex flex-col gap-2 rounded-2xl border border-black/10 p-4 dark:border-white/15"
                onSubmit={(e) => {
                  e.preventDefault();
                  void createSession();
                }}
              >
                <textarea
                  aria-label="What should the agent do?"
                  rows={3}
                  className={fieldClass}
                  placeholder="What should the agent do?"
                  value={newGoal}
                  onChange={(e) => setNewGoal(e.target.value)}
                />
                <select
                  aria-label="Coding tool or ready model"
                  className={`${fieldClass} [&>option]:text-black`}
                  value={newEngine}
                  onChange={(e) => setNewEngine(e.target.value)}
                >
                  <option value="">Pick a ready model or a tool on your computer</option>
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
                <input
                  aria-label="GitHub repo (optional)"
                  className={fieldClass}
                  placeholder="GitHub repo, like owner/name (optional)"
                  value={newRepo}
                  onChange={(e) => setNewRepo(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <p className="text-xs text-zinc-500">
                  Starts on your linked computer. Chat and approvals happen right here; pick its folder in the web app to start the work.
                </p>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={creatingBusy || !newGoal.trim() || !newEngine}
                    className="rounded-full bg-foreground px-5 py-2.5 text-sm font-medium text-background disabled:opacity-40"
                  >
                    {creatingBusy ? "Starting…" : "Start session"}
                  </button>
                  <button
                    type="button"
                    className="rounded-full border border-black/15 px-4 py-2.5 text-sm dark:border-white/20"
                    onClick={() => setCreating(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {tab === "sessions" && (
          <>
            {sessions.length > 0 && (
              <div className="relative mb-3">
                <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-zinc-400">
                  <SearchIcon />
                </span>
                <input
                  aria-label="Search sessions"
                  className="w-full rounded-full border border-black/15 bg-transparent py-2.5 pr-4 pl-10 text-base outline-none dark:border-white/20"
                  placeholder="Search sessions…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
            )}
          <ul className="flex flex-col gap-2">
            {sessions.length === 0 && (
              <li className="flex flex-col items-center gap-2 py-10 text-center text-sm text-zinc-500">
                <span className="text-zinc-300 dark:text-zinc-600">
                  <ChatIcon />
                </span>
                No sessions yet — tap New session above, or start one on your computer.
              </li>
            )}
            {sessions.length > 0 && filtered.length === 0 && (
              <li className="py-8 text-center text-sm text-zinc-500">No sessions match “{query.trim()}”.</li>
            )}
            {filtered.map((s) => (
              <li key={s.sid}>
                <button type="button" className="w-full rounded-2xl border border-black/10 px-4 py-3 text-left dark:border-white/15" onClick={() => openSession(s)}>
                  <span className="flex items-center gap-2">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${s.running || working.has(s.sid) ? "bg-emerald-500 animate-pulse" : needs.some((n) => n.sid === s.sid) ? "bg-amber-500" : "bg-zinc-300 dark:bg-zinc-600"}`} />
                    <span className="min-w-0 flex-1 truncate font-medium">{s.title}</span>
                    <span className="shrink-0 text-xs text-zinc-400">{agoShort(s.at)}</span>
                  </span>
                  <span className="mt-1 block truncate text-xs text-zinc-500">
                    {[s.project, ...(s.tools ?? [])].filter(Boolean).join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          </>
        )}

        {tab === "needs" && (
          <ul className="flex flex-col gap-2">
            {needs.length === 0 && (
              <li className="flex flex-col items-center gap-2 py-10 text-center text-sm text-zinc-500">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-600/15 text-emerald-600 dark:text-emerald-400">
                  <CheckIcon />
                </span>
                Nothing waiting on you.
              </li>
            )}
            {needs.map((n) => {
              const s = sessionOf(n.sid);
              const key = `${n.sid}:${n.seq}`;
              const busy = answering === key;
              return (
                <li
                  key={key}
                  className={`rounded-2xl border px-4 py-3 ${
                    n.kind === "stopped"
                      ? "border-red-500/40 bg-red-500/5"
                      : n.kind === "approval" || n.kind === "question" || n.kind === "ask"
                        ? "border-amber-500/40 bg-amber-500/5"
                        : "border-black/10 dark:border-white/15"
                  }`}
                >
                  <button type="button" className="w-full text-left" onClick={() => s && openSession(s)}>
                    <span className="text-xs font-semibold tracking-wide text-amber-600 uppercase dark:text-amber-400">
                      {WHY[n.kind] ?? n.kind}
                      {n.agent ? ` · ${n.agent}` : ""}
                    </span>
                    <span className="mt-1 block truncate text-sm font-medium">{s?.title ?? n.sid}</span>
                    <span className="mt-0.5 line-clamp-2 block text-sm text-zinc-500">{n.text}</span>
                  </button>
                  {n.approval && (
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        className={`rounded-full px-4 py-2 text-sm font-medium disabled:opacity-40 ${
                          n.careful
                            ? "border border-black/15 dark:border-white/20"
                            : "bg-emerald-600 text-white"
                        }`}
                        onClick={() => void answer(n, true)}
                      >
                        {busy ? "…" : n.command ? "Run it" : "Allow"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className={`rounded-full px-4 py-2 text-sm font-medium disabled:opacity-40 ${
                          n.careful
                            ? "bg-foreground text-background"
                            : "border border-black/15 dark:border-white/20"
                        }`}
                        onClick={() => void answer(n, false)}
                      >
                        Don't
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {tab === "board" && (
          <ul className="flex flex-col gap-2">
            {cards.length === 0 && <li className="py-8 text-center text-sm text-zinc-500">No active tasks right now.</li>}
            {cards.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="w-full rounded-2xl border border-black/10 px-4 py-3 text-left dark:border-white/15"
                  onClick={() => {
                    const s = sessionOf(c.sid);
                    if (s) openSession(s);
                  }}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium">{c.title}</span>
                    {c.column && (
                      <span className="shrink-0 rounded-full bg-black/5 px-2 py-0.5 text-[11px] font-medium text-zinc-500 dark:bg-white/10">{c.column}</span>
                    )}
                  </span>
                  <span className="mt-0.5 block truncate text-sm text-zinc-500">
                    {c.agent} ·{" "}
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[11px] font-medium ${
                        /done|finish|complet/i.test(c.status)
                          ? "bg-emerald-600/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-black/5 dark:bg-white/10"
                      }`}
                    >
                      {c.status}
                    </span>
                    {c.detail ? ` — ${c.detail}` : ""}
                  </span>
                  {c.task && <span className="mt-1 line-clamp-2 block text-xs text-zinc-500">{c.task}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>

      <nav
        className="fixed right-0 bottom-0 left-0 grid grid-cols-3 border-t border-black/10 bg-background dark:border-white/15"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        aria-label="ACode mobile"
      >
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
            aria-current={tab === key ? "page" : undefined}
            className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${
              tab === key ? "text-emerald-600 dark:text-emerald-400" : "text-zinc-400"
            }`}
            onClick={() => setTab(key)}
          >
            <span className="relative">
              {key === "sessions" ? <ChatIcon /> : key === "needs" ? <BellIcon /> : <BoardIcon />}
              {key === "needs" && needs.length > 0 && (
                <span className="absolute -top-1 -right-3 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold text-white">
                  {needs.length}
                </span>
              )}
            </span>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

/** A change set (agent.diff): file list with +/− per file, one patch open at a time. */
function DiffCard({ files, more, actor }: { files: DiffFile[]; more?: string[]; actor?: string }) {
  const [openPath, setOpenPath] = useState<string | null>(null);
  const totals = diffTotals(files, more?.length ?? 0);
  return (
    <div className="self-stretch rounded-2xl border border-black/10 px-4 py-3 dark:border-white/15">
      <p className="text-sm font-medium">
        Changes{actor ? ` by ${actor}` : ""}{" "}
        <span className="text-zinc-500">
          · {totals.files} file{totals.files === 1 ? "" : "s"} · <span className="text-emerald-600">+{totals.additions}</span>{" "}
          <span className="text-red-500">−{totals.deletions}</span>
        </span>
      </p>
      <ul className="mt-2 flex flex-col divide-y divide-black/5 dark:divide-white/10">
        {files.map((f) => {
          const open = openPath === f.path;
          const patch = open && f.patch ? patchLines(f.patch) : null;
          return (
            <li key={f.path}>
              <button type="button" className="flex w-full items-center justify-between gap-2 py-1.5 text-left" onClick={() => setOpenPath(open ? null : f.path)}>
                <span className={`min-w-0 truncate font-mono text-xs ${f.status === "deleted" ? "line-through" : ""}`}>
                  {fileLabel(f)}
                  {f.truncated ? " …" : ""}
                </span>
                <span className="shrink-0 font-mono text-xs">
                  <span className="text-emerald-600">+{f.additions}</span> <span className="text-red-500">−{f.deletions}</span>
                </span>
              </button>
              {open &&
                (patch ? (
                  <div className="mb-2 overflow-x-auto rounded-lg bg-black/5 p-2 font-mono text-[11px] leading-relaxed dark:bg-white/10">
                    {patch.lines.map((l, i) => (
                      <div
                        key={i}
                        className={
                          l.startsWith("+") && !l.startsWith("+++")
                            ? "text-emerald-600 dark:text-emerald-400"
                            : l.startsWith("-") && !l.startsWith("---")
                              ? "text-red-500"
                              : "text-zinc-600 dark:text-zinc-300"
                        }
                      >
                        {l || " "}
                      </div>
                    ))}
                    {patch.cut > 0 && <div className="pt-1 text-zinc-500">+{patch.cut} more lines</div>}
                  </div>
                ) : (
                  <p className="mb-2 text-xs text-zinc-500">Patch not kept for this change set.</p>
                ))}
            </li>
          );
        })}
        {!!more?.length && <li className="py-1.5 text-xs text-zinc-500">+{more.length} more files</li>}
      </ul>
    </div>
  );
}

/** A commit landing (folder.committed): message, branch, files, and the PR when there is one. */
function CommittedCard({ body }: { body: Extract<SessionEvent["body"], { type: "folder.committed" }> }) {
  return (
    <div className="self-stretch rounded-2xl border border-black/10 px-4 py-3 dark:border-white/15">
      <p className="text-sm font-medium">
        Committed{body.pushed ? " and pushed" : body.local ? " (local only)" : ""}
        {body.prCreated ? " · PR opened" : ""}
      </p>
      <p className="mt-0.5 text-sm whitespace-pre-wrap text-zinc-600 dark:text-zinc-300">{body.message}</p>
      <p className="mt-1 font-mono text-xs text-zinc-500">
        {body.branch} · {body.files} file{body.files === 1 ? "" : "s"} · {body.sha.slice(0, 7)}
        {body.base ? ` → ${body.base}` : ""}
      </p>
      {body.prUrl && (
        <a href={body.prUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-sm font-medium underline underline-offset-4">
          Open pull request
        </a>
      )}
      {body.error && (
        <p role="alert" className="mt-1 text-sm text-red-500">
          {body.error}
        </p>
      )}
    </div>
  );
}

/** Entry: phone browser → mobile shell; desktop app / wide window → the full app. */
export function EntryShell() {
  const mobile = useMobileWebShell();
  return mobile ? <MobileShell /> : <App />;
}
