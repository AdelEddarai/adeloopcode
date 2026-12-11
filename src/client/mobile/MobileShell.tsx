import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ApiInit } from "../api.js";
import type { Identity } from "../storage.js";
import type { SessionEvent } from "../../types.js";
import { App } from "../App.js";
import { answerBody } from "./attention-answer.js";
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
      if (openRef.current) void loadHistory(openRef.current);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your sessions.");
    }
  }, [loadHistory]);

  useEffect(() => {
    void loadAll();
    const t = setInterval(() => void loadAll(), 15_000);
    return () => clearInterval(t);
  }, [loadAll]);

  const openSession = (s: MineSession) => {
    setOpen(s);
    setEvents([]);
    void loadHistory(s);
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
      await loadHistory(s);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send. Try again.");
      setDraft(text);
    } finally {
      setSending(false);
    }
  };

  const sessionOf = (sid: string) => sessions.find((s) => s.sid === sid);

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
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send that. Try again.");
    } finally {
      setAnswering(null);
    }
  };

  if (open) {
    return (
      <div className="flex min-h-dvh flex-col">
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-black/10 px-4 py-3 dark:border-white/15">
          <button type="button" className="rounded-full border border-black/15 px-3 py-1.5 text-sm dark:border-white/20" onClick={() => setOpen(null)}>
            ‹ Back
          </button>
          <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{open.title}</h1>
          {working.has(open.sid) && <span className="shrink-0 text-xs text-emerald-500">● working</span>}
        </header>

        <main className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 pb-28">
          {events.length === 0 && <p className="text-sm text-zinc-500">Loading…</p>}
          {events.map((ev) => {
            const text = eventText(ev);
            if (!text) return null;
            const mine = ev.body.type === "instruction";
            return (
              <div key={ev.seq} className={mine ? "self-end" : "self-start"}>
                <div
                  className={
                    mine
                      ? "max-w-[85%] rounded-2xl rounded-br-sm bg-foreground px-4 py-3 text-sm whitespace-pre-wrap text-background"
                      : "max-w-[85%] rounded-2xl rounded-bl-sm bg-black/5 px-4 py-3 text-sm whitespace-pre-wrap dark:bg-white/10"
                  }
                >
                  {!mine && <p className="mb-1 text-xs font-medium text-zinc-500">{ev.actor?.name ?? "Agent"}</p>}
                  {text}
                </div>
              </div>
            );
          })}
        </main>

        {error && <p role="alert" className="px-4 pb-2 text-sm text-red-500">{error}</p>}
        <form
          className="fixed right-0 bottom-0 left-0 flex gap-2 border-t border-black/10 bg-background p-3 dark:border-white/15"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input
            aria-label="Message the agent"
            className="min-w-0 flex-1 rounded-full border border-black/15 px-4 py-3 text-base outline-none dark:border-white/20"
            placeholder="Message the agent…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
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
      <header className="px-4 pt-5 pb-3">
        <h1 className="text-xl font-semibold">ACode</h1>
        <p className="text-sm text-zinc-500">
          {needs.length > 0 ? `${needs.length} waiting on you` : "All quiet"}
        </p>
      </header>

      {error && <p role="alert" className="px-4 pb-2 text-sm text-red-500">{error}</p>}

      <main className="flex-1 overflow-y-auto px-4 pb-28">
        {tab === "sessions" && (
          <ul className="flex flex-col gap-2">
            {sessions.length === 0 && <li className="py-8 text-center text-sm text-zinc-500">No sessions yet. Start one from the desktop or web app.</li>}
            {sessions.map((s) => (
              <li key={s.sid}>
                <button type="button" className="w-full rounded-2xl border border-black/10 px-4 py-3 text-left dark:border-white/15" onClick={() => openSession(s)}>
                  <span className="flex items-center gap-2">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${s.running || working.has(s.sid) ? "bg-emerald-500" : needs.some((n) => n.sid === s.sid) ? "bg-amber-500" : "bg-zinc-300 dark:bg-zinc-600"}`} />
                    <span className="min-w-0 flex-1 truncate font-medium">{s.title}</span>
                  </span>
                  <span className="mt-1 block truncate text-xs text-zinc-500">
                    {[s.project, ...(s.tools ?? [])].filter(Boolean).join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {tab === "needs" && (
          <ul className="flex flex-col gap-2">
            {needs.length === 0 && <li className="py-8 text-center text-sm text-zinc-500">Nothing waiting on you. 🎉</li>}
            {needs.map((n) => {
              const s = sessionOf(n.sid);
              const key = `${n.sid}:${n.seq}`;
              const busy = answering === key;
              return (
                <li key={key} className="rounded-2xl border border-amber-500/40 bg-amber-500/5 px-4 py-3">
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
                  <span className="block truncate font-medium">{c.title}</span>
                  <span className="mt-0.5 block truncate text-sm text-zinc-500">{c.agent} · {c.status}{c.detail ? ` — ${c.detail}` : ""}</span>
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
            ["needs", `Needs You${needs.length ? ` (${needs.length})` : ""}`],
            ["board", "Board"],
          ] as [Tab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-current={tab === key ? "page" : undefined}
            className={`py-3 text-sm font-medium ${tab === key ? "text-foreground" : "text-zinc-400"}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

/** Entry: phone browser → mobile shell; desktop app / wide window → the full app. */
export function EntryShell() {
  const mobile = useMobileWebShell();
  return mobile ? <MobileShell /> : <App />;
}
