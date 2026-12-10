import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { shortPaths } from "./shortPaths.js";
import type { BoardCard, BoardColumn, WeekStats } from "../board.js";
import type { Need, NeedMark } from "../needs-rank.js";
import { NEEDS_CHANGED, withCode } from "./Attention.js";
import { api } from "./api.js";
import { EngineMark, FridayMark } from "./BrandMarks.js";
import { Avatar, Icon } from "./icons.js";
import { teamCards, teamFace } from "./Teammates.js";
import { PresenceRing, useNow, type Presence, tickEvery } from "./presence.js";
import { askCard } from "./card-ask.js";
import { Shine } from "./shine.js";
import { runClock } from "../step-words.js";
import { openOutside } from "./openOutside.js";
import type { Identity, Project, RecentSession } from "./storage.js";
import { ConfirmDialog, isTyping, relTime, type Confirmation } from "./ui.js";
import { hostApi, useMachine } from "./local.js";
import { usePrs } from "./prWatch.js";
import { shortTokens } from "../tool-usage.js";
import { QuickHeader, RiskChip, approveTogether, type Approvable } from "./reviewRisk.js";
import { ChartLineIcon, CheckIcon, ChevronRightIcon, CopyIcon, GitPullRequestIcon, LayoutGridIcon, SearchIcon, XIcon } from "lucide-react";
import { isLocal } from "./edition.js";
import { codeForBoard } from "../vscode-board.js";
import { useCodeChats } from "./ide/code-chats.js";
import { foldersOf, useIdeRoot } from "./ide/mode.js";
import { codeWhere, folderName, openWaiting } from "./ide/waiting.js";
import { cn } from "@/lib/utils";
import { CLASS_LABEL, commandRisk, headlineClass } from "../command-class.js";
import "./board.css";
import { Badge, Button, Checkbox, EmptyState, IconButton, SegmentedControl, Skeleton } from "@/components/affect";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/dass";
import { Count, Dot, Tip, type DotState } from "@/components/dass/page-bits";

/** Every Captain and its threads side by side (agent-viz/places.tsx, Agent Fleet): the board's Captains view, loaded when picked. */
const CaptainFleet = lazy(() => import("./components/agent-viz/places.js").then((m) => ({ default: m.CaptainFleet })));
/** While you were away, once, over the board (BoardAway.tsx). */
const BoardAway = lazy(() => import("./BoardAway.js"));
/** The Timeline view (BoardTimeline.tsx), a chunk of its own, loaded when picked. */
const BoardTimeline = lazy(() => import("./BoardTimeline.js"));

/**
 * The board's two views of the same agents: the lanes, and who has been doing what and since when. The board (the lanes) is
 * where it opens (Arun, 2026-11-28: "bring back the old agent board"), first in the switch; the pick is remembered, and
 * `?board=` names one outright. The Desk view is gone (Arun, 2026-11-28: "get rid of the desk view"): a Desk remembered from
 * before opens as the board.
 */
type BoardView = "timeline" | "board";
const VIEWS: BoardView[] = ["board", "timeline"];
const VIEW = "mpa.board.view";
/** Set once the old board is back: a Timeline remembered from when it was the default opens as the board, once. */
const BACK = "mpa.board.view.back";
function readView(): BoardView {
  const asked = new URLSearchParams(location.search).get("board") as BoardView | null;
  if (asked && VIEWS.includes(asked)) return asked;
  try {
    const kept = localStorage.getItem(VIEW) as BoardView | null;
    // A view no longer offered (the Desk) is put back to the board, so nothing remembered points at it.
    if (kept && !VIEWS.includes(kept)) localStorage.setItem(VIEW, "board");
    if (!localStorage.getItem(BACK)) {
      localStorage.setItem(BACK, "1");
      if (kept === "timeline") localStorage.setItem(VIEW, "board");
      return "board";
    }
    if (kept && VIEWS.includes(kept)) return kept;
  } catch {
    /* not remembered here */
  }
  return "board";
}

/**
 * The Agent Board: every agent working for you, in one place.
 *
 * One card per agent in every session this browser lists, sorted into what a person would do next: what is waiting on
 * them, what is running, what is up for review, what is ready to ship. The server arranges it from each session's own
 * log, so nothing here can disagree with the session. It polls while it is on screen and stops while the window is hidden.
 *
 * Built to be worked from the keyboard as much as the pointer: arrows (or j/k and h/l) move between cards, Enter opens one,
 * 1 to 4 jump to a column, / searches. What waits on you longest is first in its column; a card's branch can be copied and
 * its pull request opened from the card; the filters are remembered; the foot says whether the board is live.
 */

/**
 * What is waiting on you is not a column but a strip across the top, answered where it is (Arun, 2026-11-07, agent board design
 * A: "go with A for the agent board too but put a lot of attention to details and useful info"); the flow is the three lanes
 * under it.
 */
const COLUMNS: { id: Exclude<BoardColumn, "idle" | "needs">; title: string; hint: string; empty: string }[] = [
  { id: "working", title: "Working", hint: "Agents running right now", empty: "No agent is running" },
  { id: "review", title: "In review", hint: "A pull request is open", empty: "No pull requests open" },
  { id: "ready", title: "Ready", hint: "Ready to merge, or changes to commit, or a branch to open a pull request for", empty: "Nothing ready to ship yet" },
];

const POLL_MS = 5000;
const FILTERS = "mpa.board.filters";

function useBoard(identity: Identity, recents: RecentSession[], extra: string[] = []) {
  // `extra` (Code's chats) is sent apart from Agents' sessions: the cards are read for both, the week counts Agents' alone.
  const [cards, setCards] = useState<BoardCard[] | null>(null);
  const [week, setWeek] = useState<Week | null>(null);
  // Why the last reading failed ("" when it didn't): with nothing read yet, the board says so instead of loading forever.
  const [failed, setFailed] = useState("");
  // Each Try again that fails, counted, so the same words failing again are said again (the line is put back, and an alert put
  // back is read). Only those: the poll every few seconds failing while offline must not read it out each time.
  const [fails, setFails] = useState(0);
  const [at, setAt] = useState(0);
  const retry = useRef<() => Promise<boolean>>(async () => false);
  // A retry in flight, so Try again says it is trying and a second failure doesn't look like nothing happened.
  const [trying, setTrying] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  const sids = [...recents.map((r) => r.sid), ...extra].join(",");
  const codeIds = extra.join(",");

  useEffect(() => {
    if (!sids) {
      setCards([]);
      return;
    }
    let live = true;
    const ask = async (): Promise<boolean> => {
      if (document.hidden) return false;
      try {
        const got = await api<{ cards: BoardCard[]; week?: Week }>(identity, "/api/board", { method: "POST", body: JSON.stringify({ sids: sids.split(","), ...(codeIds ? { code: codeIds.split(",") } : {}) }) });
        if (live) (setCards(got.cards), setWeek(got.week ?? null), setFailed(""), setAt(Date.now()));
        return true;
      } catch (e) {
        // Never reached Friday: that sentence says it all. Anything else is the server's few words, so say what failed first.
        const said = (e as Error).message || "";
        if (live) setFailed(e instanceof TypeError ? said || "Couldn't reach Friday. Check your connection and try again." : `Couldn't load the board.${said ? ` ${said}` : ""}`);
        return false;
      }
    };
    retry.current = async () => {
      setTrying(true);
      const ok = await ask();
      if (live) (setTrying(false), ok || setFails((n) => n + 1));
      return ok;
    };
    void ask();
    const t = setInterval(ask, POLL_MS);
    const wake = () => (setHidden(document.hidden), !document.hidden && void ask());
    document.addEventListener("visibilitychange", wake);
    // Answered, asked or put off anywhere: read again now, as the badge is.
    const now = () => void ask();
    addEventListener("friday:attention", now);
    addEventListener(NEEDS_CHANGED, now);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", wake);
      removeEventListener("friday:attention", now);
      removeEventListener(NEEDS_CHANGED, now);
    };
  }, [identity.id, sids]);

  return { cards, week, failed, fails, at, hidden, trying, retry: () => retry.current() };
}

/** The week in three numbers, from the server. */
export type Week = { sessions: number; shipped: number; runs: number };

/** Each column's state, as a dot: teal is alive, amber waits on you, the rest are quiet. */
const DOT: Record<BoardColumn, DotState> = { needs: "needs", working: "working", review: "idle", ready: "done", idle: "idle" };

/** A column's state as the shared presence ring draws it on the card's face or mark (presence.tsx). */
const PRESENCE: Record<BoardColumn, Presence> = { needs: "needs", working: "working", review: "idle", ready: "idle", idle: "idle" };

/** The card's face (a teammate) or its coding tool's mark, wearing the ring of how it stands: the one state signal on a card. */
export function Mark({ card }: { card: BoardCard }) {
  let face = null as React.ReactNode;
  face = teamFace(card);
  if (face) return <span className="board-mark">{face}</span>;
  return (
    <span className="board-mark">
      <PresenceRing state={PRESENCE[card.column]} size={24} square>
        <span className="sb-mark-disc">{card.tool ? <EngineMark tool={card.tool} size={13} /> : card.agent === "Friday Code" ? <FridayMark size={13} /> : <Icon name="agent" size={13} />}</span>
      </PresenceRing>
    </span>
  );
}

/** Lines added and taken away across what an agent changed, from what the board read of its work (board.ts reviewFacts). */
function sizeOf(card: BoardCard): { files: number; add?: number; del?: number } | null {
  const f = card.review;
  if (f?.fileCount) {
    const fs = f.files ?? [];
    // Lines are known only when a diff was read; a file only seen edited says its count alone.
    if (!fs.some((x) => x.additions || x.deletions)) return { files: f.fileCount };
    return { files: f.fileCount, add: fs.reduce((n, x) => n + (x.additions ?? 0), 0), del: fs.reduce((n, x) => n + (x.deletions ?? 0), 0) };
  }
  return card.files > 0 ? { files: card.files } : null;
}

/** The one thing a card offers besides opening it: its pull request, its failing checks, Merge, or a review to do. */
export type CardAction = { label: string; title: string; primary?: boolean; icon?: boolean; run: () => void };

/** How long a run has been going, counted up in place (step-words.ts, shared with the sidebar's working rows). */
export { runClock };

/**
 * One agent: its mark, its piece of work and how long since it moved; one live line (what it is doing, or where its pull request
 * stands, with a dot only when that means something: running, failing, ready); who and which branch, how big its change is, and
 * at most one action. `solo`: every agent here is yours and nobody else is in the room, so names lose their "Arun's".
 */
export function Card({ card, onOpen, solo, focused, onFocus, action, where }: { card: BoardCard; onOpen: (sid: string) => void; solo: boolean; focused: boolean; onFocus: () => void; action?: CardAction | null; /** One of Code's chats: marked "Code" and read-only here, opening in Code. */ where?: { folder: string } }) {
  const agent = solo ? card.agent.replace(/^[^']+'s /, "") : card.agent;
  const el = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (focused && document.activeElement !== el.current) el.current?.focus({ preventScroll: false });
  }, [focused]);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const needsYou = card.you && card.column === "needs";
  // Up for review or ready to ship: the reason it sits where it does in its column. The quick ones say it in their heading.
  const risk = !where && (card.column === "review" || card.column === "ready") && card.risk && !card.risk.quick ? card.risk : null;
  const failing = card.gh?.checks === "failing" && card.gh.state === "open";
  // The mark's ring and the lane already say running or ready; a dot on the line is kept for what the lane can't say: failing.
  const lineDot: DotState | null = failing ? "bad" : null;
  const size = card.column === "needs" ? null : sizeOf(card);
  // The card as a working clock (Arun, 2026-11-21: "Add this", of the audit's mock): a working card counts how long its run has
  // gone and offers Open; a ready one says when it finished and, with changes and no pull request yet, Review and Commit, the
  // session's own (card-ask.ts: the session opens on its commit dialog, or its Changes).
  const running = card.column === "working" && !!card.since;
  const now = useNow(running ? 1_000 : 30_000);
  const when = running ? runClock(now - card.since!) : card.column === "ready" ? (relTime(card.at) === "now" ? "done just now" : `done ${relTime(card.at)} ago`) : relTime(card.at);
  const whenTitle = running ? `Working since ${new Date(card.since!).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : new Date(card.at).toLocaleString();
  const pct = running && card.ctx && card.ctx.window > 0 ? Math.min(100, Math.round((card.ctx.used / card.ctx.window) * 100)) : null;
  // The pull request's checks, as GitHub has them, said on the card while it is open (the failing ones have their own button).
  const checks = !where && card.pr && card.gh?.state === "open" && card.gh.checks !== "none" && !(card.gh.checks === "failing" && action) ? card.gh.checks : null;
  const quick: CardAction[] =
    card.column === "working"
      ? [{ label: "Open", title: "Open the session", run: () => onOpen(card.sid) }]
      : card.column === "ready" && !where && !action && !card.pr && card.files > 0 && (card.mine || solo)
        ? [
            { label: "Review", title: "Open the session at its changes", run: () => (askCard(card.sid, card.lane, "review"), onOpen(card.sid)) },
            { label: "Commit", title: "Commit these changes: the session's commit, its message drafted", primary: true, run: () => (askCard(card.sid, card.lane, "commit"), onOpen(card.sid)) },
          ]
        : [];
  const sizeEl = size ? (
    <span className="bd-card-size tabular-nums" title={`${size.files} file${size.files === 1 ? "" : "s"} changed${size.add !== undefined ? `, ${size.add} lines added and ${size.del} taken away` : ""}`}>
      {size.add !== undefined && (size.add || size.del) ? (
        <>
          <span className="text-[var(--green)]">+{size.add}</span> <span className="text-[var(--red)]">−{size.del}</span>
          {/* The words go on a narrow card, to keep room for its buttons. */}
          <span className="hidden @min-[22rem]:inline"> in {size.files} file{size.files === 1 ? "" : "s"}</span>
        </>
      ) : (
        `${size.files} file${size.files === 1 ? "" : "s"}`
      )}
    </span>
  ) : null;
  return (
    // An article holding a button and the card's own buttons beside it, rather than one big role="button": a button's
    // contents are read as plain text, so its actions couldn't be reached by a screen reader, and Enter on them opened the
    // session too. The title is the way in; its press area covers the card (::after). Its own layer (isolate): the action row's
    // z-10, over that press area, stays inside the card and never over the page's footer (Arun, 2026-11-18: a risk chip drawn
    // over the Board's status bar as the cards scrolled under it).
    <article
      // The shared kit's task card (Agent Inbox): radius 10, its edge a ring rather than a border, raised a little on hover.
      className={cn("board-card group/card @container relative isolate flex cursor-pointer flex-col", needsYou && "needs-you")}
      data-card={card.id}
      onClick={() => onOpen(card.sid)}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Mark card={card} />
        <button
          ref={el}
          type="button"
          data-open
          className="bd-card-title outline-none after:absolute after:inset-0 after:rounded-[10px] after:content-[''] focus-visible:shadow-none!"
          onFocus={onFocus}
          onClick={(e) => (e.stopPropagation(), onOpen(card.sid))}
          title={card.task && card.task !== card.title ? card.task : card.title}
          aria-label={`${where ? "Code chat, " : ""}${card.title}, ${agent}: ${card.status}${card.you ? ", waiting on you" : ""}`}
        >
          {card.title}
        </button>
        {card.at > 0 && (
          <span className={cn("bd-card-when tabular-nums", running && "run")} title={whenTitle}>
            {when}
          </span>
        )}
      </div>
      {/* One live line: the question when it waits on you, in ink; otherwise what it is doing, or where its pull request stands. */}
      <p className={cn("bd-card-line", needsYou && "needs", failing && "bad")} title={card.detail || undefined}>
        {lineDot && <Dot state={lineDot} className="mt-[5px] shrink-0" />}
        {/* At work, the step shines as a reply's step does (shine.tsx). */}
        <Shine on={card.column === "working" && !!card.detail} className="line-clamp-2 min-w-0">
          {card.detail ? shortPaths(card.detail) : card.status}
        </Shine>
      </p>
      {/* How full its context is, while it works: the kit's Context Window as one thin bar, amber once it is nearly full. */}
      {pct !== null && (
        <span className={cn("bd-card-ctx", pct >= 85 && "full")} role="img" aria-label={`Context ${pct}% full`} title={`Context ${pct}% full: ${shortTokens(card.ctx!.used)} of ${shortTokens(card.ctx!.window)} tokens`}>
          <i style={{ width: `${pct}%` }} />
        </span>
      )}
      <div className="bd-card-meta">
        {where && (
          <Badge title={`${codeWhere(where)}: opens in Code`} data-where="code">
            Code
          </Badge>
        )}
        {/* On a narrow card with buttons, the name gives way: the card's mark already says which tool it is. */}
        <span className={cn("min-w-0 truncate", quick.length > 1 && "hidden @min-[22rem]:inline")} title={`${agent}${card.branch ? ` · ${card.branch}` : ""}`}>
          {where && where.folder ? `${folderName(where.folder)} · ` : ""}
          {agent}
          {card.branch && (
            <>
              <span aria-hidden> · </span>
              <span className="font-mono text-[12px]">{card.branch}</span>
            </>
          )}
        </span>
        {size && !action && sizeEl}
        {/* What has gone into the run so far (Agent Inbox's meta counts); they give way on a narrow card. */}
        {pct !== null && <span className="bd-card-fact hidden tabular-nums @min-[20rem]:inline">{pct}% context</span>}
        {!!card.steps && (
          <span className="bd-card-fact hidden tabular-nums @min-[24rem]:inline" title={`${card.steps} tool call${card.steps === 1 ? "" : "s"} in this run`}>
            {card.steps} tool{card.steps === 1 ? "" : "s"}
          </span>
        )}
        {/* Who is in the room right now; a ring on whoever the agent is waiting on. */}
        {!solo && card.people && card.people.length > 0 && (
          <span className="flex shrink-0 items-center -space-x-1.5" aria-label={`In the room: ${card.people.map((p) => p.name).join(", ")}`}>
            {card.people.slice(0, 3).map((p) => (
              <span key={p.id} className={cn("rounded-[8px] ring-2 ring-[var(--bg)]", p.waiting && "ring-[var(--dass-needs)]")} title={p.waiting ? `${p.name} · the agent is waiting on them` : `${p.name} is here`}>
                <Avatar name={p.name} id={p.id} size={18} />
              </span>
            ))}
            {card.people.length > 3 && <span className="pl-2.5 text-[12px] text-[var(--text-muted)]">+{card.people.length - 3}</span>}
          </span>
        )}
        <span className="relative z-10 ml-auto flex shrink-0 items-center gap-0.5" onClick={stop} onKeyDown={stop}>
          {/* Copy the branch: on hover and focus, so it doesn't crowd every card. */}
          {card.branch && (
            <Tip label={copied ? "Copied" : "Copy branch name"}>
              <IconButton
                size="sm"
                title=""
                className="opacity-0 transition-opacity duration-150 group-hover/card:opacity-100 group-focus-within/card:opacity-100"
                label={`Copy branch ${card.branch}`}
                icon={copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                onClick={() => void navigator.clipboard?.writeText(card.branch).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1400)))}
              />
            </Tip>
          )}
          {quick.map((a) => (
            <Tip key={a.label} label={a.title}>
              <Button size="sm" variant={a.primary ? "primary" : "secondary"} className="ml-1" icon={a.label === "Commit" ? <Icon name="commit" size={14} /> : undefined} onClick={a.run}>
                {a.label}
              </Button>
            </Tip>
          ))}
        </span>
      </div>
      {/* The card's one action, on its own line with how big the change is: a pull request, its failing checks, or Merge. */}
      {(action || risk || checks) && (
        <div className="bd-card-meta relative z-10" onClick={stop} onKeyDown={stop}>
          {risk && <RiskChip risk={risk} />}
          {checks && (
            <span className="bd-card-checks" data-checks={checks} title={`Checks ${checks} on GitHub`}>
              <i aria-hidden /><i aria-hidden /><i aria-hidden />
              {checks === "passing" ? "Checks pass" : checks === "failing" ? "Checks failing" : "Checks running"}
            </span>
          )}
          {action && sizeEl}
          {action && (
            <span className="ml-auto shrink-0">
              <Tip label={action.title}>
                <Button size="sm" variant={action.primary ? "primary" : "secondary"} icon={action.icon ? <GitPullRequestIcon /> : undefined} onClick={action.run}>
                  {action.label}
                </Button>
              </Tip>
            </span>
          )}
        </div>
      )}
    </article>
  );
}

/** What waits on you, as the Needs you page has it (needs-you.ts): read with the board, so it can be answered here. */
export function useNeedItems(identity: Identity, recents: RecentSession[]) {
  const [items, setItems] = useState<Need[] | null>(null);
  const sids = recents.map((r) => r.sid).join(",");
  const load = useCallback(async () => {
    if (document.hidden) return;
    try {
      const got = await api<{ items: Need[] }>(identity, "/api/needs-you", { method: "POST", body: JSON.stringify({ sids: sids ? sids.split(",") : [] }) });
      setItems(got.items);
    } catch {
      // The board's own reading says when Friday can't be reached; the strip keeps what it had.
    }
  }, [identity, sids]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    const now = () => void load();
    addEventListener("friday:attention", now);
    addEventListener(NEEDS_CHANGED, now);
    document.addEventListener("visibilitychange", now);
    return () => {
      clearInterval(t);
      removeEventListener("friday:attention", now);
      removeEventListener(NEEDS_CHANGED, now);
      document.removeEventListener("visibilitychange", now);
    };
  }, [load]);
  return { items, load };
}

/**
 * The answer a card puts first: for a command or a change, letting it, at the end of the row as the thread's permission card has
 * it (the redesign of 2026-11-27: Run it is the main answer whatever the command, its risk chip doing the warning); otherwise the
 * one Friday or the asker suggests.
 */
export function firstChoice(n: Need): string | null {
  if (n.kind === "approval" || n.kind === "plan") return n.choices.find((c) => c.value === "yes")?.value ?? null;
  if (n.suggestion && n.choices.some((c) => c.value === n.suggestion!.answer)) return n.suggestion.answer;
  return null;
}

/** The commands a go-ahead asks to run: each on its own line when there are several, else the one in its words' backticks. */
const commandsOf = (n: Need): string[] => (n.detail ? n.detail.split("\n").filter(Boolean) : [...n.text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!).slice(0, 1));

export { commandRisk };
const runKey = () => (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘↵" : "Ctrl ↵");

/**
 * The question, in full (Arun, 2026-12-02: "the text is getting off"): wrapping however long; past six lines it folds with Show all,
 * never cut off without a way to read the rest.
 */
function NeedQuestion({ text }: { text: string }) {
  const el = useRef<HTMLParagraphElement>(null);
  const [all, setAll] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const p = el.current;
    if (!p || all) return;
    const ro = new ResizeObserver(() => setLong(p.scrollHeight > p.clientHeight + 1));
    ro.observe(p);
    return () => ro.disconnect();
  }, [text, all]);
  return (
    <div className="bd-need-qbox">
      <p ref={el} className="bd-need-q" data-all={all || undefined}>
        {withCode(text)}
      </p>
      {(long || all) && (
        <button type="button" className="bd-need-all link-btn" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  );
}

/**
 * One thing waiting on you, answered here (design A), drawn as an approval request (the shared kit's Approval Gates card, radius
 * 14 and raised): who asks and from which piece of work with how long it has waited, and its risk or what it holds up as a chip;
 * the question as the card's title, a command's lines in a well, the suggested answer and why; under a hairline, the agent and
 * branch, Reply for words of your own, and the answers, the main one last on the right. A go-ahead reads as the thread's
 * permission card does: Don't a quiet button (Esc), Run it the main one (⌘↵), the keys shown while the card has the keyboard.
 */
export function NeedCard({ need, card, busy, error, solo, onAnswer, onOpen, onDismiss, where }: { need: Need; card?: BoardCard; busy: boolean; error: string; solo: boolean; onAnswer: (value: string, edited?: boolean, always?: boolean) => void; onOpen: () => void; /** Off this list without an answer (Arun, 2026-12-02: "be able to dimiss needs you too"). */ onDismiss?: () => void; /** One of Code's chats: marked "Code" as its card is, opening in Code. */ where?: { folder: string } | undefined }) {
  const [replying, setReplying] = useState(false);
  const [draft, setDraft] = useState("");
  const agent = card ? (solo ? card.agent.replace(/^[^']+'s /, "") : card.agent) : need.who;
  const first = firstChoice(need);
  const choices = need.choices.length > 4 || need.asks?.length ? [] : need.choices;
  const goAhead = need.kind === "approval" && choices.some((c) => c.value === "no") && choices.some((c) => c.value === "yes");
  const ordered = [...choices.filter((c) => c.value !== first), ...choices.filter((c) => c.value === first)];
  const lines = need.detail?.split("\n").filter(Boolean) ?? [];
  const suggested = need.suggestion && (need.choices.find((c) => c.value === need.suggestion!.answer)?.label ?? (need.choices.length ? null : need.suggestion.answer));
  const holds = need.blocks.agents > 1 || need.blocks.tasks > 0 ? [need.blocks.agents > 1 ? `holds up ${need.blocks.agents} agents` : "", need.blocks.tasks ? `${need.blocks.tasks} task${need.blocks.tasks === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ") : "";
  const risk = need.kind === "approval" && need.command ? commandRisk(commandsOf(need)) : null;
  // A go-ahead's rule reason without its kind, which the chip already says ("Deletes files: they can't be brought back…").
  const reason = goAhead && need.suggestion?.by === "rule" && need.suggestion.reason ? need.suggestion.reason.replace(/^[^:]+:\s*/, "") : "";
  const note = reason && reason[0]!.toUpperCase() + reason.slice(1);
  const no = goAhead ? choices.find((c) => c.value === "no")! : null;
  // Always allow, as the thread's permission card has it: a box ticked on purpose, then Run it, which puts its commands on the
  // session's allow list first (needs-you.ts). Offered on the owner's own commands only (command-allow.ts alwaysOffer).
  const [always, setAlways] = useState(false);
  const offerAlways = goAhead && !!need.always?.length;
  const allowSaid = need.always?.map((a) => (a.endsWith("*") ? `“${a.slice(0, -1).trim()} …”` : `“${a}”`)).join(", ") ?? "";
  const yes = (value: string) => onAnswer(value, false, offerAlways && always && value === "yes");
  return (
    <article
      className="bd-need"
      aria-label={`${need.where.title}: ${need.text}`}
      tabIndex={goAhead ? 0 : undefined}
      // As on the thread's card: with focus anywhere on it, Esc is Don't and ⌘↵ the main answer, as its buttons show.
      onKeyDown={(e) => {
        if (!goAhead || busy || replying || isTyping(e.target)) return;
        if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), onAnswer("no"));
        else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && first) (e.preventDefault(), e.stopPropagation(), yes(first));
      }}
    >
      <div className="bd-need-who">
        {card ? <Mark card={card} /> : <span className="board-mark"><PresenceRing state="needs" size={24} square><span className="sb-mark-disc"><Icon name="agent" size={13} /></span></PresenceRing></span>}
        {/* Who asks, then from which piece of work (Approval Gates' requester row: "Growth agent · Message · just now"). */}
        <span className="bd-need-agent">{agent}</span>
        <span aria-hidden>·</span>
        <button type="button" className="bd-need-where link-btn" onClick={onOpen} title={`Open “${need.where.title}”`}>
          {need.where.title}
        </button>
        <span className="bd-need-when" title={need.why || undefined}>
          <span aria-hidden>· </span>waited {relTime(need.since)}
        </span>
        {/* A Code chat's wait says so, as the Needs you page said "in Code · folder" (2026-11-23, before v0.4.1). */}
        {where && (
          <Badge title={`${codeWhere(where)}: opens in Code`} data-where="code">
            Code
          </Badge>
        )}
        {risk ? (
          <Badge tone={risk.tone === "bad" || risk.tone === "warn" ? "warning" : "neutral"}>{risk.label}</Badge>
        ) : holds ? (
          <Badge tone="warning">{holds[0]!.toUpperCase() + holds.slice(1)}</Badge>
        ) : null}
        {onDismiss && (
          <button type="button" className="bd-need-dismiss" aria-label="Dismiss" title={need.kind === "decision" ? "Dismiss: not a decision for you" : "Dismiss: off this list; the agent still waits in its chat"} disabled={busy} onClick={onDismiss}>
            <XIcon className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      <NeedQuestion text={need.text} />
      {/* An open decision's detail is the agent's own words, a quiet line; a command's lines stay in their well. */}
      {lines.length > 0 && (need.kind === "decision" ? <p className="bd-need-rec">{lines.join(" ")}</p> : <pre className="bd-need-pre">{lines.join("\n")}</pre>)}
      {note ? (
        <p className="bd-need-note">{note}</p>
      ) : suggested && need.suggestion && !(need.kind === "decision" && choices.some((c) => c.value === need.suggestion!.answer)) ? (
        <p className="bd-need-why">
          {need.suggestion.by === "asker" ? `${agent} recommends` : "Friday suggests"} <b>{suggested}</b>
          {need.suggestion.reason && need.suggestion.by !== "asker" ? `: ${need.suggestion.reason}` : ""}
        </p>
      ) : null}
      {need.noSuggestion && <p className="bd-need-why">{need.noSuggestion}</p>}
      {/* An open decision's choices are sentences: each its own row that wraps, its agent's pick marked, never a button that runs
          off the card (Arun, 2026-12-02, a screenshot of them spilling out). */}
      {need.kind === "decision" && choices.length > 0 && !replying && (
        <div className="bd-need-opts" role="group" aria-label="Choices">
          {choices.map((c, i) => (
            <button key={c.value} type="button" className="bd-need-opt" data-pick={c.value === need.suggestion?.answer || undefined} disabled={busy} onClick={() => yes(c.value)}>
              <span className="bd-need-opt-k" aria-hidden>{i + 1}</span>
              <span className="bd-need-opt-t">{c.label}</span>
              {c.value === need.suggestion?.answer && <span className="bd-need-opt-rec">Recommended</span>}
            </button>
          ))}
        </div>
      )}
      {replying ? (
        <div className="bd-need-reply">
          <Textarea
            className="min-h-16 rounded-lg border-[var(--border)] bg-[var(--bg)] text-[13px] md:text-[13px]"
            rows={2}
            autoFocus
            value={draft}
            placeholder={`Answer ${agent}`}
            aria-label={`Your answer to ${agent}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && draft.trim()) onAnswer(draft.trim(), true);
              if (e.key === "Escape") (e.stopPropagation(), setReplying(false));
            }}
          />
          <div className="bd-need-acts">
            <Button variant="ghost" onClick={() => setReplying(false)}>
              Cancel
            </Button>
            <Button disabled={!draft.trim() || busy} onClick={() => onAnswer(draft.trim(), true)}>
              {busy ? "Sending…" : "Send"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="bd-need-foot">
          {offerAlways ? (
            <Checkbox className="bd-need-always" label="Always allow" checked={always} disabled={busy} title={`From now on run ${allowSaid} without asking`} onChange={(e) => setAlways(e.currentTarget.checked)} />
          ) : (
            <span className="bd-need-branch" title={card?.branch || undefined}>
              {card?.branch && <span className="font-mono">{card.branch}</span>}
            </span>
          )}
          <span className="bd-need-acts">
            {(!choices.length || need.free) && (
              <Button variant="ghost" onClick={() => (choices.length ? (setDraft(""), setReplying(true)) : onOpen())}>
                {choices.length ? "Reply…" : "Answer in the session"}
              </Button>
            )}
            {no && (
              <Button variant="ghost" className="bd-keyed" disabled={busy} title="Don't run it" aria-keyshortcuts="Escape" iconRight={<kbd>Esc</kbd>} onClick={() => onAnswer(no.value)}>
                {no.label}
              </Button>
            )}
            {ordered
              .filter((c) => c !== no && need.kind !== "decision")
              .map((c) => (
                <Button key={c.value} variant={c.value === first ? "primary" : "secondary"} className={goAhead && c.value === first ? "bd-keyed" : undefined} disabled={busy} aria-keyshortcuts={goAhead && c.value === first ? "Meta+Enter Control+Enter" : undefined} iconRight={goAhead && c.value === first ? <kbd>{runKey()}</kbd> : undefined} title={goAhead && c.value === first && offerAlways && always ? "Run it, and from now on without asking" : undefined} onClick={() => yes(c.value)}>
                  {c.label}
                </Button>
              ))}
          </span>
        </div>
      )}
      {error && (
        <p className="bd-need-err" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}

/**
 * What waits on you longest goes first; up for review or ready, the riskiest change (review-risk.ts), with the quick ones
 * gathered after the rest; elsewhere, what moved most recently.
 */
const reviewing = (col: BoardColumn) => col === "review" || col === "ready";
const isQuick = (c: BoardCard) => reviewing(c.column) && !!c.risk?.quick;
const order = (col: BoardColumn, cs: BoardCard[]) =>
  [...cs].sort((a, b) =>
    col === "needs"
      ? Number(b.you) - Number(a.you) || a.at - b.at
      : reviewing(col)
        ? Number(isQuick(a)) - Number(isQuick(b)) || (b.risk?.score ?? -1) - (a.risk?.score ?? -1) || b.at - a.at
        : b.at - a.at,
  );

function readFilters(): { project: string; onlyYou: boolean } {
  try {
    return { project: "", onlyYou: false, ...(JSON.parse(localStorage.getItem(FILTERS) ?? "{}") as object) };
  } catch {
    return { project: "", onlyYou: false };
  }
}

/** A filter chip: pressed or not, monochrome; a segment of the kit's buttons style, the picked one raised (board.css). */
function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="bd-filter" aria-pressed={on} onClick={onClick}>
      {children}
    </button>
  );
}

export function Board({ identity, recents, projects, onOpen: openAgents, onNew, onReview, solo = false, needs = [], off, embedded = false }: { identity: Identity; recents: RecentSession[]; projects: Project[]; onOpen: (sid: string) => void; onNew: () => void; /** A pull request asked of you: Code Review. */ onReview?: () => void; solo?: boolean; /** What the Needs you page lists, not put off (Attention.tsx). */ needs?: NeedMark[]; off?: Set<string>; /** The Captains page's sessions board (CaptainsPage.tsx): its header is the page's, so none of its own. */ embedded?: boolean }) {
  // Code's chats in the folders these sessions work in (and the one Code has open), beside them, each marked "Code" and opening in
  // Code, never as a page of Agents (Arun, 2026-11-20: "Agents' own board shows Code chats for the same folder, read-only rows
  // that open in Code"). They are listed here only: App keeps them out of Agents' sidebar and its own list.
  const codeChats = useCodeChats();
  const ideRoot = useIdeRoot();
  const codeHere = useMemo(() => (isLocal() ? codeForBoard(codeChats, recents.flatMap((r) => [...foldersOf(r), ...(r.repos ?? []).flatMap((x) => [x.path, x.cwd]).filter((f): f is string => !!f)]), ideRoot) : []), [codeChats, recents, ideRoot]);
  const codeBySid = useMemo(() => new Map(codeHere.map((c) => [c.sid, c])), [codeHere]);
  const codeSids = useMemo(() => codeHere.map((c) => c.sid), [codeHere]);
  const onOpen = (sid: string) => (codeBySid.has(sid) ? openWaiting(sid) : openAgents(sid));
  const board = useBoard(identity, recents, codeSids);
  // What waits on you, in full, to be answered on the board's strip (design A).
  const { items: needItems, load: loadNeeds } = useNeedItems(identity, recents);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [answering, setAnswering] = useState("");
  const [needError, setNeedError] = useState<{ id: string; text: string } | null>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(""), 4000);
    return () => clearTimeout(t);
  }, [said]);
  // Dismissed: off the list and every count at once; a decision in prose is put aside in its session too (needs-you.ts dismiss).
  const dismissNeed = async (n: Need) => {
    setGone((g) => new Set(g).add(n.id));
    try {
      await api(identity, "/api/needs-you/dismiss", { method: "POST", body: JSON.stringify({ id: n.id }) });
      setSaid(n.kind === "decision" ? "Dismissed" : `Dismissed: ${n.who} still waits in its chat`);
    } catch {
      setGone((g) => (g.delete(n.id), new Set(g)));
      setNeedError({ id: n.id, text: "Couldn't dismiss it. Try again." });
    }
    dispatchEvent(new Event("friday:attention"));
    void loadNeeds();
  };
  const answer = async (n: Need, value: string, edited = false, always = false) => {
    if (answering) return;
    setAnswering(n.id);
    setNeedError(null);
    try {
      const r = await api<{ said: string }>(identity, "/api/needs-you/answer", { method: "POST", body: JSON.stringify({ id: n.id, answer: value, edited, ...(always ? { always: true } : {}) }) });
      setSaid(`${r.said}: sent to ${n.who}`);
      setGone((g) => new Set(g).add(n.id));
      dispatchEvent(new Event("friday:attention"));
      void loadNeeds();
    } catch (e) {
      const text = (e as Error).message;
      setNeedError({ id: n.id, text });
      // Answered somewhere else meanwhile: it goes, with the reason said.
      if (/no longer waiting/.test(text)) setTimeout(() => (setGone((g) => new Set(g).add(n.id)), void loadNeeds()), 1200);
    } finally {
      setAnswering("");
    }
  };
  let { cards } = board;
  const { week, failed, fails, at, hidden, trying, retry } = board;
  // A team's cards are its teammates', named and faced as the sidebar has them, never a raw error (Teammates.tsx teamCards).
  cards = teamCards(cards);
  // What waits on you outside the sessions on the Board, a workflow at its Your OK, a pull request to review, as a card each in
  // Needs you, so its count is the Needs you page's: the Board said 3 and 5 over a page of 3, and nothing for a workflow waiting on
  // you (2026-11-04 retest). Opened, each goes to the Needs you page, where it is answered.
  const { prs: reviewing } = usePrs();
  if (cards) {
    // Not already a card waiting on you there: a workflow in a room whose teammates' cards rest is a card of its own.
    const onBoard = new Set(cards.filter((c) => c.you).map((c) => c.sid));
    const card = (id: string, title: string, who: string, text: string, since: number): BoardCard => ({ id: `need|${id}`, sid: "", lane: "", title, task: "", agent: who, tool: null, column: "needs", status: "Needs you", detail: text, branch: "", files: 0, pr: null, at: since, you: true, mine: true });
    cards = [
      ...cards,
      ...needs.filter((n) => !n.sid || !onBoard.has(n.sid)).map((n) => card(n.id, n.title, n.who, n.text, n.since)),
      ...(reviewing?.review ?? []).filter((p) => !off?.has(`review~${p.url}`)).map((p) => card(`review~${p.url}`, p.repo, p.author, `Asked for your review: #${p.number} ${p.title}`, Date.parse(p.requestedAt ?? p.createdAt ?? p.updatedAt) || 0)),
    ];
  }
  // A retry that works takes the Try again button away; the focus goes to the board's heading, not to the page.
  const heading = useRef<HTMLHeadingElement>(null);
  const retried = useRef(false);
  useEffect(() => {
    if (!retried.current || cards === null) return;
    retried.current = false;
    if (document.activeElement === document.body) heading.current?.focus();
  }, [cards]);
  const [query, setQuery] = useState("");
  const [fleet, setFleet] = useState(false);
  const [view, setViewNow] = useState(readView);
  const setView = (v: BoardView) => {
    setViewNow(v);
    try {
      localStorage.setItem(VIEW, v);
    } catch {
      /* for this visit only */
    }
  };
  // The away card's "Start with what waits": to the lanes, where it is answered, and the focus on the first of them (at once
  // when the lanes are already up, after they are drawn when they aren't).
  const startWaiting = () => {
    const first = () => document.querySelector<HTMLElement>(".bd-need[tabindex], .bd-need-acts button")?.focus();
    if (view === "board") return first();
    setView("board");
    setTimeout(first, 80);
  };
  // Where the Timeline's range switch goes: the board's top row, beside the views.
  const [rangeSlot, setRangeSlot] = useState<HTMLSpanElement | null>(null);
  const [filters, setFilters] = useState(readFilters);
  const { project, onlyYou } = filters;
  const setFilter = (f: Partial<typeof filters>) =>
    setFilters((cur) => {
      const next = { ...cur, ...f };
      try {
        localStorage.setItem(FILTERS, JSON.stringify(next));
      } catch {
        /* remembered for this visit only */
      }
      return next;
    });
  const [idleOpen, setIdleOpen] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  // Approving goes through this person's own computer, signed in to GitHub as them, as on Code Review.
  const { state: machine } = useMachine(identity);
  const linked = machine.mode === "local" || machine.mode === "linked";
  const { prs } = usePrs();
  const yours = useMemo(() => new Set((prs?.mine ?? []).map((p) => p.url)), [prs]);
  /** The quick pull requests this person may approve: open, not approved yet, and not their own (GitHub refuses those). */
  const approvable = (list: BoardCard[]): Approvable[] =>
    linked
      ? list
          .filter((c) => !codeBySid.has(c.sid))
          .filter((c) => c.pr && c.column === "review" && c.gh?.state !== "merged" && c.gh?.state !== "closed" && c.gh?.review !== "approved" && !c.gh?.draft)
          .filter((c) => (prs ? !yours.has(c.pr!.url) : !c.mine))
          .map((c) => ({ url: c.pr!.url, title: c.title }))
      : [];
  const approveAll = (list: Approvable[]) =>
    setConfirm({
      title: `Approve ${list.length} pull request${list.length === 1 ? "" : "s"}?`,
      body: `${list.length === 1 ? "It is" : "Each is"} small, touches nothing sensitive, and has nothing failing or found by the reviewer. ${list.length === 1 ? "It gets" : "They get"} your approval on GitHub: ${list.map((p) => p.title).join(", ")}.`,
      action: `Approve ${list.length}`,
      danger: false,
      onConfirm: () => approveTogether(identity, list),
    });
  const [weekOpen, setWeekOpen] = useState(false);
  const [focus, setFocus] = useState<string>("");
  const search = useRef<HTMLInputElement>(null);
  // The "updated 3s ago" in the foot moves on its own.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    // The page's one 1-second ticker, shared with every other clock and still while the window is hidden (presence.tsx).
    return tickEvery(1000, setNow);
  }, []);

  const projectOf = useMemo(() => new Map(recents.map((r) => [r.sid, r.projectId ?? ""])), [recents]);
  // What the search and the project leave; "Needs you" narrows it further. The tabs' counts are of this, so they follow the
  // search, and All counts the idle ones too, which it shows under the lanes (Arun, 2026-10-28: "TEST EVERYTHING… EVERY INTERACTION, EVERY VISUAL").
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (cards ?? []).filter((c) => {
      if (project && projectOf.get(c.sid) !== project) return false;
      return !q || [c.title, c.agent, c.branch, c.task, c.status].some((t) => t.toLowerCase().includes(q));
    });
  }, [cards, query, project, projectOf]);
  const shown = useMemo(() => (onlyYou ? found.filter((c) => c.column === "needs" && c.you) : found), [found, onlyYou]);
  // A column key pressed on a column with nothing in it: the lane is marked a moment, and its emptiness said.
  const [ping, setPing] = useState<{ col: number; at: number } | null>(null);
  useEffect(() => {
    if (!ping) return;
    const t = setTimeout(() => setPing(null), 1400);
    return () => clearTimeout(t);
  }, [ping]);

  const by = (col: BoardColumn) => order(col, shown.filter((c) => c.column === col));
  const grid = COLUMNS.map((c) => by(c.id));
  // The strip: each thing waiting on you that can be answered here, then the rest of what sits in Needs you (a pull request
  // asked of you, an agent waiting on somebody else) as cards to open.
  const q = query.trim().toLowerCase();
  const open = (needItems ?? []).filter((n) => !n.putOff && !gone.has(n.id) && n.kind !== "review" && (!project || !n.where.sid || projectOf.get(n.where.sid) === project) && (!q || [n.text, n.who, n.where.title].some((t) => t.toLowerCase().includes(q))));
  const answered = new Set((needItems ?? []).map((n) => n.id));
  const askingSids = new Set((needItems ?? []).filter((n) => !n.putOff && n.where.sid).map((n) => n.where.sid!));
  const rest = by("needs").filter((c) => (c.id.startsWith("need|") ? !answered.has(c.id.slice(5)) || c.id.startsWith("need|review~") : !needItems || !askingSids.has(c.sid) || !c.you));
  const cardOf = (sid?: string) => (sid ? (cards ?? []).find((c) => c.sid === sid && c.column === "needs") ?? (cards ?? []).find((c) => c.sid === sid) : undefined);
  const waitingOnYou = needItems ? open.length + rest.filter((c) => c.you).length : found.filter((c) => c.column === "needs" && c.you).length;
  const running = found.filter((c) => c.column === "working").length;
  const readyN = found.filter((c) => c.column === "ready").length;
  /** A card's one action: its pull request (its checks when they fail), Merge when it is ready, or a review asked of you. */
  const actionOf = (c: BoardCard): CardAction | null => {
    if (c.id.startsWith("need|review~")) return onReview ? { label: "Review", title: "Open it in Code Review", run: onReview } : null;
    if (!c.pr || c.gh?.state === "merged" || c.gh?.state === "closed") return null;
    const n = c.pr.number ? `#${c.pr.number}` : "PR";
    if (c.column === "ready" && linked && c.mine && c.gh && !c.gh.draft && c.gh.checks !== "failing" && c.gh.mergeable !== false)
      return {
        label: "Merge",
        title: `Squash and merge ${n} on GitHub`,
        primary: true,
        run: () =>
          setConfirm({
            title: `Squash and merge ${n}?`,
            body: `${c.title} goes into its base branch. This can't be undone from here.`,
            action: "Squash and merge",
            danger: false,
            onConfirm: async () => {
              await hostApi(identity, "/api/runner/pr.act", { method: "POST", body: JSON.stringify({ url: c.pr!.url, action: "merge", method: "squash" }) });
              dispatchEvent(new Event("friday:attention"));
            },
          }),
      };
    if (c.gh?.checks === "failing") return { label: `${n} checks`, title: "Its failing checks, on GitHub", icon: true, run: () => openOutside(`${c.pr!.url}/checks`) };
    return { label: n, title: "Open the pull request on GitHub", icon: true, run: () => openOutside(c.pr!.url) };
  };
  const idle = by("idle");
  // What the board shows: in the open-source edition, without the idle ones it no longer lists.
  const active = isLocal() ? found.length - idle.length : found.length;
  const usedProjects = projects.filter((p) => recents.some((r) => r.projectId === p.id));

  // Keys: the board is a grid of cards.
  const keys = useRef({ grid, focus, onOpen, own: view !== "board" });
  keys.current = { grid, focus, onOpen, own: view !== "board" };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector(".overlay")) return;
      if (isTyping(e.target)) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      // On the Timeline the keys are its own (J, K, the arrows); the search keeps its slash.
      if (keys.current.own && e.key !== "/") return;
      const g = keys.current.grid;
      let c = g.findIndex((col) => col.some((x) => x.id === keys.current.focus));
      let r = c === -1 ? -1 : g[c]!.findIndex((x) => x.id === keys.current.focus);
      const go = (col: number, row: number) => {
        const list = g[col];
        if (!list?.length) return false;
        setFocus(list[Math.max(0, Math.min(list.length - 1, row))]!.id);
        return true;
      };
      if (e.key === "/") search.current?.focus();
      else if (/^[1-3]$/.test(e.key)) {
        if (!go(Number(e.key) - 1, 0)) setPing({ col: Number(e.key) - 1, at: Date.now() });
      }
      else if (c === -1 && ["ArrowDown", "ArrowRight", "j", "l"].includes(e.key)) g.some((_, i) => go(i, 0));
      else if (e.key === "ArrowDown" || e.key === "j") go(c, r + 1);
      else if (e.key === "ArrowUp" || e.key === "k") go(c, r - 1);
      else if (e.key === "ArrowRight" || e.key === "l") {
        for (let i = c + 1; i < g.length; i++) if (go(i, r)) break;
      } else if (e.key === "ArrowLeft" || e.key === "h") {
        for (let i = c - 1; i >= 0; i--) if (go(i, r)) break;
      } else return;
      e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const ago = at ? Math.max(0, Math.round((now - at) / 1000)) : null;
  // No sessions: nothing to read, and anything started shows at once, so it is Live, not "Reading…" forever (audit REST-3).
  const freshness = hidden ? "Paused while hidden" : failed ? (cards === null ? "Couldn't load" : "Couldn't refresh, showing the last answer") : ago === null ? (cards?.length === 0 ? "Live" : "Reading…") : ago < 5 ? "Live" : `Updated ${ago < 60 ? `${ago}s` : relTime(at)} ago`;
  const filtered = !!(query || project || onlyYou);

  return (
    <div className="page conns-page board-page px-6! max-[640px]:px-4!">
      {/* Its columns go by the board's own width, not the window's (Arun, 2026-10-22: "make this four columns"): with the
          sidebar open a wide window still had room for four, and got two. */}
      <div className="page-inner @container">
        {embedded ? <h1 ref={heading} tabIndex={-1} className="sr-only">Sessions board</h1> : <PageHeader title="Agent Board" titleRef={heading} />}
        {confirm && <ConfirmDialog confirmation={confirm} onClose={() => setConfirm(null)} />}

        {/* One row: finding on the left, which cards and the week on the right, all 32px and centred on one line. */}
        <div className="page-top flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-[340px] min-w-[220px] flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <Input
              ref={search}
              value={query}
              placeholder="Search agents, tasks, branches"
              aria-label="Search the board"
              className="bd-search h-8 rounded-[8px] border-0 bg-[var(--card)] pr-9 pl-8 text-[13px] placeholder:text-[var(--text-muted)] focus-visible:ring-0 md:text-[13px]"
              onChange={(e) => setQuery(e.target.value)}
              // Escape clears the search and leaves it: left filled, the board stayed narrowed by a search no longer in view
              // (audit e2e, Arun 2026-11-04).
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                e.preventDefault();
                setQuery("");
                e.currentTarget.blur();
              }}
            />
            <span className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center">
              {query ? (
                <IconButton size="sm" label="Clear search" icon={<XIcon size={14} />} onClick={() => setQuery("")} />
              ) : (
                <kbd aria-hidden>/</kbd>
              )}
            </span>
          </div>
          {usedProjects.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Project">
              <Chip on={project === ""} onClick={() => setFilter({ project: "" })}>
                All projects
              </Chip>
              {usedProjects.map((p) => (
                <Chip key={p.id} on={project === p.id} onClick={() => setFilter({ project: project === p.id ? "" : p.id })}>
                  {p.name}
                </Chip>
              ))}
            </div>
          )}
          {/* Wraps from the right on a narrow board, so the range and the views never push the page sideways. */}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
            {/* The board in a line: how many run, wait on you and are ready, so a glance says whether to look further. */}
            {cards !== null && found.length > 0 && (
              <span className="hidden text-[12px] text-[var(--text-muted)] tabular-nums @min-[720px]:inline">
                {[`${running} running`, waitingOnYou ? `${waitingOnYou} need${waitingOnYou === 1 ? "s" : ""} you` : "", readyN ? `${readyN} ready` : ""].filter(Boolean).join(" · ")}
              </span>
            )}
            {/* The Timeline's range (30m, 2h, Today), put here by the Timeline itself while it is the view. */}
            <span ref={setRangeSlot} className="contents" />
            {!fleet && (
              <SegmentedControl<BoardView>
                aria-label="View"
                variant="tray"
                value={view}
                onChange={setView}
                options={[
                  { value: "board", label: "Board" },
                  { value: "timeline", label: "Timeline" },
                ]}
              />
            )}
            {/* The kit's tray (Agent Inbox's Board/List switch): a count only when there is one, the one waiting on you amber (Arun,
                2026-11-07: "make the space next to needs you dynamic"). */}
            <SegmentedControl<"all" | "you" | "captains">
              aria-label="Show"
              variant="tray"
              value={fleet ? "captains" : onlyYou ? "you" : "all"}
              onChange={(v) => (setFleet(v === "captains"), v !== "captains" && setFilter({ onlyYou: v === "you" }))}
              options={[
                { value: "all", label: "All", ...(active > 0 ? { count: active } : {}) },
                { value: "you", label: "Needs you", ...(waitingOnYou > 0 ? { badge: <Badge count={waitingOnYou} tone="warning" /> } : {}) },
                ...(isLocal() ? [{ value: "captains" as const, label: "Captains" }] : []),
              ]}
            />
          </div>
        </div>

        {/* While you were away, once, over whichever view is up; starting with what waits goes to the lanes, where it is answered. */}
        {!fleet && !!cards?.length && (
          <Suspense fallback={null}>
            <BoardAway cards={cards} needs={open} onStart={startWaiting} />
          </Suspense>
        )}
        {fleet ? (
          <div className="board-fleet">
            <Suspense fallback={null}>
              <CaptainFleet identity={identity} onOpen={onOpen} />
            </Suspense>
          </div>
        ) : view === "timeline" && (cards === null ? !failed : cards.length > 0) ? (
          // Nothing drawn while the first reading is out: the lanes' placeholders are the Board view's, not this one's.
          cards === null ? null : <Suspense fallback={null}>
            <BoardTimeline rangeSlot={rangeSlot} identity={identity} cards={shown.filter((c) => c.sid)} sids={[...recents.map((r) => r.sid), ...codeSids]} projectOf={projectOf} projects={projects} needs={open} onOpen={onOpen} onAnswer={(n, v) => void answer(n, v)} solo={solo} query={query} />
          </Suspense>
        ) : cards === null && failed ? (
          // Nothing read yet and the reading failed: say so, with the way to try again, rather than placeholders forever.
          <EmptyState
            className="bd-empty"
            icon={<LayoutGridIcon />}
            title="Couldn't load the board"
            action={
              // aria-disabled, not disabled, so the focus stays on it while it tries.
              <Button variant="secondary" aria-disabled={trying || undefined} onClick={() => !trying && ((retried.current = true), void retry().then((ok) => ok || (retried.current = false)))}>
                {trying ? "Trying…" : "Try again"}
              </Button>
            }
            // The alert is the reason alone, so "Trying…" and "Try again" changing on the button don't read it all out again.
            text={
              <span role="alert" key={fails}>
                {failed}
              </span>
            }
          />
        ) : cards !== null && cards.length === 0 ? (
          <EmptyState className="bd-empty" icon={<LayoutGridIcon />} title="No agents yet" text="Start a session and the agents working in it show up here, sorted by what needs you." action={<Button variant="secondary" onClick={onNew}>{isLocal() ? "New thread" : "New session"}</Button>} />
        ) : (
          <>
            {/* A filter that matches nothing is said once, across the board, with the way back; not four boxes that each say it. */}
            {cards !== null && shown.length === 0 && cards.length > 0 && filtered && (
              <div className="flex items-center gap-3 border-b border-[var(--border)] px-1 pb-3 text-[13px] text-[var(--ink-2)]" role="status">
                Nothing on the board matches{query ? ` “${query.trim()}”` : " these filters"}.
                <Button variant="secondary" className="ml-auto" onClick={() => (setQuery(""), setFilter({ project: "", onlyYou: false }))}>
                  Clear filters
                </Button>
              </div>
            )}
            <span className="sr-only" role="status">
              {ping ? `${COLUMNS[ping.col]!.title}: ${onlyYou && ping.col > 0 ? "not shown while Needs you is picked" : "nothing here"}` : ""}
            </span>
            {/* Needs you, across the top: answered here, and the agent carries on (design A). Not there when nothing waits. */}
            {/* Kept a moment after the last answer, so what was sent is said where it was answered. */}
            {(open.length > 0 || rest.length > 0 || onlyYou || !!said) && (
              <section className="bd-needs mt-1 flex flex-col gap-2" aria-label={`Needs you, ${open.length + rest.length}`}>
                <div className="bd-needs-head">
                  <Dot state="needs" />
                  <span className="bd-needs-title">Needs you</span>
                  <Badge count={open.length + rest.length} tone={open.length + rest.length > 0 ? "warning" : "neutral"} />
                  <span className="bd-needs-said">{said || (open.length ? "Answer here and the agent carries on" : "")}</span>
                  <span className="sr-only" role="status">
                    {said}
                  </span>
                </div>
                {open.length + rest.length === 0 ? (
                  <p className="m-0 px-1 text-[13px] leading-5 text-[var(--text-muted)]">Nothing is waiting on you.</p>
                ) : (
                  <div className="grid grid-cols-1 items-start gap-3 @min-[720px]:grid-cols-2 @min-[1180px]:grid-cols-3">
                    {open.map((n) => (
                      <NeedCard key={n.id} need={n} card={cardOf(n.where.sid)} solo={solo} busy={answering === n.id} error={needError?.id === n.id ? needError.text : ""} onAnswer={(v, edited, always) => void answer(n, v, edited, always)} onOpen={() => onOpen(n.where.sid ?? "")} onDismiss={() => void dismissNeed(n)} where={codeBySid.get(n.where.sid ?? "")} />
                    ))}
                    {rest.map((c) => (
                      <Card key={c.id} card={c} onOpen={onOpen} solo={solo} focused={focus === c.id} onFocus={() => setFocus(c.id)} action={codeBySid.has(c.sid) ? null : actionOf(c)} where={codeBySid.get(c.sid)} />
                    ))}
                  </div>
                )}
              </section>
            )}
            <div className={cn("mt-1 grid grid-cols-1 items-start gap-3 @min-[480px]:grid-cols-2 @min-[720px]:grid-cols-3", onlyYou && "hidden")}>
              {COLUMNS.map((col, i) => {
                const list = grid[i]!;
                const wide = false;
                return (
                  // A lane: a quiet well the cards sit in, its head saying what is in it, how many, and its key.
                  <section key={col.id} data-ping={ping?.col === i ? ping.at : undefined} className={cn("board-lane group/lane flex min-w-0 flex-col", wide && "col-span-full")} aria-label={`${col.title}, ${list.length}`}>
                    {/* The kit's column head (Agent Inbox): its state's dot, the name in small capitals in the middle, the count; the
                        key that jumps to it is in its tooltip. */}
                    <Tip label={col.hint} keys={String(i + 1)}>
                      <div className="bd-lane-head">
                        <Dot state={DOT[col.id]} />
                        <span className="bd-lane-title">{col.title}</span>
                        <Badge count={list.length} className="bd-count" />
                      </div>
                    </Tip>
                    <div className={wide ? "grid grid-cols-1 gap-1.5 @min-[480px]:grid-cols-2 @min-[720px]:grid-cols-4" : "flex flex-col gap-1.5"}>
                      {list.filter((c) => !isQuick(c)).map((c) => (
                        <Card key={c.id} card={c} onOpen={onOpen} solo={solo} focused={focus === c.id} onFocus={() => setFocus(c.id)} action={codeBySid.has(c.sid) ? null : actionOf(c)} where={codeBySid.get(c.sid)} />
                      ))}
                      {(() => {
                        const quick = list.filter(isQuick);
                        if (!quick.length) return null;
                        const ok = col.id === "review" ? approvable(quick) : [];
                        return (
                          <div className="flex flex-col gap-1.5" role="group" aria-label={`Quick to review, ${quick.length}`}>
                            <QuickHeader n={quick.length}>
                              {ok.length > 0 && (
                                <Tip label="Approve these on GitHub together">
                                  <Button variant="ghost" size="sm" icon={<CheckIcon />} onClick={() => approveAll(ok)}>
                                    {`Approve ${ok.length === quick.length && ok.length > 1 ? "all" : ok.length}`}
                                  </Button>
                                </Tip>
                              )}
                            </QuickHeader>
                            {quick.map((c) => (
                              <Card key={c.id} card={c} onOpen={onOpen} solo={solo} focused={focus === c.id} onFocus={() => setFocus(c.id)} action={codeBySid.has(c.sid) ? null : actionOf(c)} where={codeBySid.get(c.sid)} />
                            ))}
                          </div>
                        );
                      })()}
                      {!list.length &&
                        (cards === null ? (
                          <>
                            <Skeleton className="bd-skel" height={84} radius={10} />
                            <Skeleton className="bd-skel" height={84} radius={10} />
                          </>
                        ) : filtered && !shown.length ? null : (
                          // An empty column is its heading and its 0 (2026-10-29 direction §9.4): no box saying so; said to a
                          // screen reader only.
                          <p className="sr-only">{filtered ? "Nothing here matches" : col.empty}</p>
                        ))}
                    </div>
                  </section>
                );
              })}
            </div>

            {/* Sessions with nothing running: folded under a hairline, so the four lanes stay the board. */}
            {/* Shown only when something is idle: "Idle 0 · Nothing running" said nothing worth a line. */}
            {/* None in the open-source edition (Arun, 2026-11-15: "get rid of this idle stuff too"): the board is what is moving. */}
            {!isLocal() && !onlyYou && idle.length > 0 && (
            <Collapsible open={idleOpen} onOpenChange={setIdleOpen} className="mt-2 border-t border-[var(--border)] pt-3">
              <CollapsibleTrigger asChild>
                <Button variant="ghost">
                  <ChevronRightIcon className={cn("text-[var(--text-muted)] transition-transform duration-[var(--dass-med)] ease-[var(--dass-ease)]", idleOpen && "rotate-90")} />
                  <Dot state="idle" />
                  Idle
                  <Count n={idle.length} />
                  <span className="font-normal text-[12px] text-[var(--text-muted)]">Nothing running</span>
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="grid grid-cols-1 gap-1.5 pt-2 @min-[480px]:grid-cols-2 @min-[720px]:grid-cols-4">
                  {idle.map((c) => (
                    <Card key={c.id} card={c} onOpen={onOpen} solo={solo} focused={focus === c.id} onFocus={() => setFocus(c.id)} where={codeBySid.get(c.sid)} />
                  ))}
                  {!idle.length && <div className="px-2 text-[13px] text-[var(--text-muted)]">Nothing idle</div>}
                </div>
              </CollapsibleContent>
            </Collapsible>
            )}
          </>
        )}

        {/* No week's numbers over the foot: shipped, runs and the median wait, each with its change, said nothing to act on (Arun,
            2026-11-30: "get rid of this in the agent board"). The status bar keeps the week in a line. */}

        {/* As in a session: the week and whether the board is live on the left, the keys on the right. */}
        <footer className="status-bar bd-status-bar mx-[-24px]! max-[640px]:mx-[-16px]!" aria-label="Agent Board status">
          <div className="stb-start">
            <span className="stb-run" role="status">
              <Dot state={failed ? "bad" : hidden || (ago === null && cards?.length !== 0) ? "idle" : "working"} />
              <span className="stb-run-text">{freshness}</span>
            </span>
            {week && (week.sessions || week.runs) ? (
              <span className="stb-item stb-quiet">
                This week: {week.sessions} session{week.sessions === 1 ? "" : "s"} · {week.shipped} shipped · {week.runs} run{week.runs === 1 ? "" : "s"}
              </span>
            ) : null}
          </div>
          {/* The keys move between cards, so with no card to move to (none yet, or the first reading failed) they aren't offered
              (audit REST-30). */}
          {!!cards?.length && (
            <div className="stb-end rv-status-keys" aria-hidden>
              {fleet ? null : view === "timeline" ? (
                <>
                  <span><kbd>J</kbd><kbd>K</kbd> Agent</span>
                  <span><kbd>←</kbd><kbd>→</kbd> Block</span>
                  <span><kbd>↵</kbd> Open</span>
                </>
              ) : (
                <>
                  <span><kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd> Move</span>
                  <span><kbd>↵</kbd> Open</span>
                  <span><kbd>1</kbd>–<kbd>3</kbd> Column</span>
                </>
              )}
              <span><kbd>/</kbd> Search</span>
            </div>
          )}
        </footer>
      </div>
    </div>
  );
}
