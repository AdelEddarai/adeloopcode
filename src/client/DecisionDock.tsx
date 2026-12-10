import { useRootFlag } from "./root-flags.js";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { approvers, steersLane } from "../agent-state.js";
import { questionsTo, runOf, type OpenQuestion, type SessionState } from "../session/projection.js";
import type { Ask } from "../ask-parse.js";
import type { SessionEvent } from "../types.js";
import { MAIN_LANE } from "../types.js";
import { TextArea } from "./components/affect/text-area.js";
import { FOCUS_EVENT, useMountDock, useNow, waited } from "./decision-dock-store.js";
import "./decision-dock.css";

/**
 * Decisions pinned over the box (Arun, 2026-12-02: "with the chat moving so fast and the agents working almost all of the time...
 * the decisions for you get hidden and you have to go search for it"; the approved mock in Friday Work HQ/product/designs/
 * decisions-pinned). Everything in the session on screen waiting on you lifts out of the feed into one dock directly over the
 * message box and stays there until it is answered: a command to run, an agent's question, a coding tool's question card, and an
 * open decision an agent ended its turn on in prose (decisions.ts). Where each was, the feed keeps one thin line (PinnedLine).
 *
 * One card, as the kit's Decision Card has it (affectUI Pro, rebuilt in its style; Arun, 2026-12-02: "the descision card thing needs
 * to be better the text is getting off"): a head with "Needs you", who asks and how long ago, a pager ("1 of 3") when several
 * wait, and Later; the question as its title, wrapping in full however long; the agent's pick as one quiet line; the choices as
 * numbered rows that wrap, the recommended one tagged; and a last row for your own words (the kit's Text Area, Enter sends). The
 * card stops at about half the window and its middle scrolls, so the box is never pushed off screen. A command to run, an agent's
 * question and a coding tool's question card are the feed's own cards (passed in as `render`), inside the same shell, answered as
 * they always are. Typing in the box, or Later (Esc), folds it to one pill; it never goes by itself, only an answer (or "Not a
 * decision" on an open decision) clears an item. Keys: 1–9 answer, ↑/↓ move between rows, ↓ from the last row into the field.
 */

export type DockKind = "approval" | "question" | "ask" | "decision";
export interface DockItem {
  key: string;
  kind: DockKind;
  lane: string;
  seq: number;
  /** One line for the pill's tooltip and the feed's thin line. */
  text: string;
}

/**
 * What waits on `meId` in this session, as the dock shows it: oldest first, one per thing asked. The same rules as attention.ts
 * attentionIn, which counts them for the sidebar (it can't be loaded here: it brings the server's session code with it).
 */
export function dockItems(state: SessionState, meId: string, lane?: string | null): DockItem[] {
  const out: DockItem[] = [];
  const add = (kind: DockKind, l: string, seq: number, text: string) => (!lane || l === lane) && out.push({ key: `${kind}:${l}:${seq}`, kind, lane: l, seq, text });
  for (const q of questionsTo(state, meId)) add("question", q.lane, q.seq, q.question);
  for (const l of [MAIN_LANE, ...state.lanes.map((x) => x.id)]) {
    const ask = state.approvals[l];
    if (ask && approvers(state, l)?.ids.includes(meId)) {
      add("approval", l, ask.seq, ask.items[0] ?? "");
      continue;
    }
    const asked = state.asks[l];
    if (asked?.questions.length && runOf(state, l).status !== "running" && steersLane(state, meId, l)) add("ask", l, asked.seq, asked.questions[0]!.question);
  }
  for (const [l, d] of Object.entries(state.decisions ?? {})) {
    const run = runOf(state, l);
    if (steersLane(state, meId, l) && !(run.status === "running" && run.sinceSeq < d.seq)) add("decision", l, d.seq, d.title);
  }
  return out.sort((x, y) => x.seq - y.seq);
}

export function DecisionDock({
  sid,
  state,
  meId,
  events,
  lane,
  who,
  render,
  send,
  dismiss,
  onShow,
}: {
  sid: string;
  state: SessionState;
  meId: string;
  events: readonly SessionEvent[];
  /** A column that shows one agent: only its own. */
  lane?: string | null;
  /** An agent's mark and name, as the chat shows it. */
  who: (lane: string) => { name: string; mark: ReactNode };
  /** The feed's own cards, answered as they always are. */
  render: { approval: (seq: number) => ReactNode; question: (q: OpenQuestion) => ReactNode; ask: (lane: string, seq: number, asks: Ask[]) => ReactNode };
  /** Words to an agent, as its next message. */
  send: (lane: string, text: string) => Promise<boolean>;
  dismiss: (lane: string, seq: number) => Promise<boolean>;
  /** Aim the message box at this agent, with the caret in it (kept for callers; the card has its own field now). */
  onReply?: (lane: string) => void;
  /** Scroll the chat to where it was asked. */
  onShow: (seq: number) => void;
}) {
  useMountDock(sid);
  // Read every render: the session's state is changed in place as events arrive, so a memo on it would keep the first answer.
  const items = dockItems(state, meId, lane);
  const [pick, setPick] = useState<string | null>(null);
  const idx = Math.max(0, items.findIndex((i) => i.key === pick));
  const current = items[idx];
  const root = useRef<HTMLDivElement>(null);
  const now = useNow(30_000);
  const tsOf = (seq: number) => events.find((e) => e.seq === seq)?.ts ?? now;

  // Typing in the box folds it to one pill (frame 2), until Show, or the box is empty again.
  const [typing, setTyping] = useState(false);
  const [opened, setOpened] = useState(false);
  // Later (or Esc): folded until Show, or until something new waits.
  const [laterOn, setLaterOn] = useState<string[] | null>(null);
  useEffect(() => {
    const box = root.current?.closest(".composer-dock");
    if (!box) return;
    let was = false;
    const look = () => {
      const t = [...box.querySelectorAll<HTMLTextAreaElement>("textarea")].find((x) => !x.closest(".dkd"));
      const has = !!t && t.value.trim() !== "";
      if (has !== was) {
        was = has;
        setTyping(has);
        if (has) setOpened(false);
      }
    };
    look();
    box.addEventListener("input", look);
    box.addEventListener("focusin", look);
    // The box empties as it sends, without an input event.
    const t = setInterval(look, 700);
    return () => (box.removeEventListener("input", look), box.removeEventListener("focusin", look), clearInterval(t));
  }, []);
  const fresh = laterOn ? items.some((i) => !laterOn.includes(i.key)) : false;
  const folded = (typing && !opened) || (!!laterOn && !fresh);
  // Its card open over the box: the corner's toasts wait (session-polish.css).
  useRootFlag("decision", !!current && !folded);

  // From a thin line in the feed: that one in front, the dock open and focused.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ sid: string; key: string }>).detail;
      if (d?.sid !== sid || !items.some((i) => i.key === d.key)) return;
      setPick(d.key);
      setOpened(true);
      setLaterOn(null);
      requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".dkd-body")?.focus({ preventScroll: true }));
    };
    window.addEventListener(FOCUS_EVENT, on);
    return () => window.removeEventListener(FOCUS_EVENT, on);
  }, [sid, items]);

  if (!current) return <div ref={root} className="dkd-none" hidden />;
  const oldest = Math.min(...items.map((i) => tsOf(i.seq)));

  if (folded)
    return (
      <div ref={root} className="dkd-pill-row">
        <div className="dkd-pill" role="status">
          <span className="dkd-dot" aria-hidden="true" />
          <span>{items.length === 1 ? "1 needs you" : `${items.length} need you`}</span>
          <span className="dkd-pill-age">· {((w) => (w === "now" ? "just now" : `oldest ${w}`))(waited(now - oldest))}</span>
          <button
            type="button"
            className="btn small dkd-pill-open"
            onClick={() => {
              setOpened(true);
              setLaterOn(null);
              requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".dkd-body")?.focus({ preventScroll: true }));
            }}
          >
            Show
          </button>
        </div>
      </div>
    );

  const later = () => setLaterOn(items.map((i) => i.key));
  const page = (step: 1 | -1) => setPick(items[(idx + step + items.length) % items.length]!.key);

  // 1–9 answer while focus is in the card and not in a field; Esc is Later.
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") {
      if (t.matches("input, textarea") && (t as HTMLInputElement).value) return;
      e.preventDefault();
      return later();
    }
    if (t.matches("input, textarea, [contenteditable='true']")) return;
    const n = /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
    if (n < 0) return;
    const body = root.current?.querySelector(".dkd-body");
    if (!body) return;
    const opts = [...body.querySelectorAll<HTMLElement>(".dkc-opt")];
    if (opts.length) {
      e.preventDefault();
      if (opts[n]) opts[n]!.click();
      else if (n === opts.length) body.querySelector<HTMLTextAreaElement>(".dkc-field textarea")?.focus();
      return;
    }
    // A coding tool's question card: its first question's choice, then Send when it asks only the one.
    const groups = [...body.querySelectorAll<HTMLElement>('[role="radiogroup"]')].filter((g) => !g.closest("[aria-hidden='true']"));
    const radio = groups[0]?.querySelectorAll<HTMLElement>('[role="radio"]')[n];
    if (!radio) return;
    e.preventDefault();
    radio.click();
    if (groups.length === 1) requestAnimationFrame(() => [...body.querySelectorAll<HTMLButtonElement>("button")].find((b) => /^Send answers?$/.test(b.textContent?.trim() ?? ""))?.click());
  };

  const mine = who(current.lane);
  const age = waited(now - tsOf(current.seq));
  const asks = current.kind === "decision" ? "needs your decision" : current.kind === "approval" && !state.approvals[current.lane]?.questions?.length ? "asks to go ahead" : "asks";
  let card: ReactNode = null;
  if (current.kind === "approval") card = render.approval(current.seq);
  else if (current.kind === "question") {
    const q = state.openQuestions[current.lane];
    card = q ? render.question(q) : null;
  } else if (current.kind === "ask") {
    const a = state.asks[current.lane];
    card = a ? render.ask(current.lane, a.seq, a.questions) : null;
  } else {
    const d = state.decisions?.[current.lane];
    if (d) card = <DecisionRows key={d.seq} id={d.seq} question={d.title} more={d.more ?? []} recommend={d.recommend} options={d.options} recommended={d.recommended} onAnswer={(text) => send(current.lane, text)} />;
  }

  return (
    <div ref={root} className="dkd" data-count={items.length}>
      <div className="dkc" role="group" aria-label={`${mine.name}: ${current.text}`}>
        <div className="dkd-head">
          <span className="dkc-badge">Needs you</span>
          <span className="dkd-who">
            <span className="dkd-mark">{mine.mark}</span>
            <b>{mine.name}</b>
            <span className="dkd-asks">{asks}</span>
            <span className="dkd-age">· {age === "now" ? "just now" : `${age} ago`}</span>
          </span>
          <span className="dkc-tools">
            {items.length > 1 && (
              <span className="dkc-pager">
                <button type="button" className="dkc-page" aria-label="Previous" onClick={() => page(-1)}>
                  <Chevron dir="prev" />
                </button>
                <span className="dkc-count">
                  {idx + 1} of {items.length}
                </span>
                <button type="button" className="dkc-page" aria-label="Next" onClick={() => page(1)}>
                  <Chevron dir="next" />
                </button>
              </span>
            )}
            <button type="button" className="dkc-link" onClick={() => onShow(current.seq)}>
              Show in chat
            </button>
            <button type="button" className="dkc-link" aria-keyshortcuts="Escape" title="Fold it away until you want it (Esc)" onClick={later}>
              Later
            </button>
          </span>
        </div>
        <div className="dkd-body" data-kind={current.kind} data-needs={current.lane} tabIndex={-1} onKeyDown={onKey} key={current.key}>
          {card}
        </div>
        {/* Show in chat sits in the head beside Later; a foot only for the rare "it wasn't a question" (Arun, 2026-12-04). */}
        {current.kind === "decision" && (
          <div className="dkd-acts">
            <button type="button" className="dkc-link" onClick={() => void dismiss(current.lane, current.seq)}>
              Not a decision
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function Chevron({ dir }: { dir: "prev" | "next" }) {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d={dir === "prev" ? "M15 6C15 6 9 10.42 9 12C9 13.58 15 18 15 18" : "M9 6C9 6 15 10.42 15 12C15 13.58 9 18 9 18"} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
    </svg>
  );
}

/**
 * An open decision's body: the question, wrapping in full; the agent's pick as one quiet line; a numbered row per choice (a listbox:
 * ↑/↓ between them, Enter or its number answers, ↓ from the last into the field), the recommended one first and tagged; and the
 * row for your own words, which sends on Enter (Shift+Enter for a new line). Pressed, it says what went while it goes.
 */
function DecisionRows({ question, more, recommend, options, recommended, onAnswer }: { id: number; question: string; more: string[]; recommend?: string | undefined; options: { label: string; send: string; detail?: string }[]; recommended?: string | undefined; onAnswer: (text: string) => Promise<boolean> }) {
  const qid = useId();
  const [sent, setSent] = useState<{ text: string; state: "sending" | "sent" } | null>(null);
  const [draft, setDraft] = useState("");
  const shown = recommended && options.some((o) => o.label === recommended) ? [options.find((o) => o.label === recommended)!, ...options.filter((o) => o.label !== recommended)] : options;
  const [sel, setSel] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const answer = (label: string, text: string) => {
    const t = text.trim();
    if (!t || sent) return;
    setSent({ text: label, state: "sending" });
    void onAnswer(t).then((ok) => setSent(ok ? { text: label, state: "sent" } : null));
  };
  const go = (i: number) => {
    setSel(i);
    list.current?.querySelectorAll<HTMLElement>('[role="option"]')[i]?.focus();
  };
  const onRows = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (sel < shown.length - 1) go(sel + 1);
      else field.current?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (sel > 0) go(sel - 1);
    } else if (e.key === "Home") (e.preventDefault(), go(0));
    else if (e.key === "End") (e.preventDefault(), go(shown.length - 1));
  };
  return (
    <div className="dkc-dec">
      {/* Every question it asked, in full and in order (Arun, 2026-12-05: "it is not covering everything that is being asked"). */}
      {more.length ? (
        <ol id={qid} className="dkc-qs">
          {[question, ...more].map((q, i) => (
            <li key={i} className="dkc-q">
              {q}
            </li>
          ))}
        </ol>
      ) : (
        <p id={qid} className="dkc-q">
          {question}
        </p>
      )}
      {recommend && <p className="dkc-rec">{recommend}</p>}
      {sent ? (
        <div className="dkc-sent" role="status">
          {sent.state === "sent" ? <span className="dkc-tick" aria-hidden="true">✓</span> : <span className="ring-spin" aria-hidden="true" />}
          <span className="dkc-sent-text">{sent.text}</span>
          <span className="dkc-sent-word">{sent.state === "sent" ? "Sent" : "Sending…"}</span>
        </div>
      ) : (
        <>
          {shown.length > 0 && (
            <div ref={list} className="dkc-rows" role="listbox" aria-labelledby={qid} onKeyDown={onRows}>
              {shown.map((o, i) => (
                <button key={o.label} type="button" role="option" aria-selected={i === sel} tabIndex={i === sel ? 0 : -1} className="dkc-opt" data-rec={o.label === recommended || undefined} onFocus={() => setSel(i)} onClick={() => answer(o.label, o.send)}>
                  <span className="dkc-key" aria-hidden="true">
                    {i < 9 ? i + 1 : ""}
                  </span>
                  <span className="dkc-title">
                    {o.label}
                    {o.detail && <span className="dkc-detail">{o.detail}</span>}
                  </span>
                  {o.label === recommended && <span className="dkc-tag">Recommended</span>}
                </button>
              ))}
            </div>
          )}
          <div className="dkc-own">
            {/* Numbered after the choices; with none, a number would read as answering the first question only. */}
            {shown.length > 0 && (
              <span className="dkc-key" aria-hidden="true">
                {shown.length + 1 <= 9 ? shown.length + 1 : ""}
              </span>
            )}
            <TextArea
              ref={field}
              className="dkc-field"
              minRows={1}
              maxRows={more.length ? 8 : 4}
              value={draft}
              placeholder={shown.length ? "Something else…" : more.length ? "Your answers…" : "Your answer…"}
              aria-label={`Your own answer: ${question}`}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  answer(draft.trim(), draft);
                } else if (e.key === "ArrowUp" && !draft && shown.length) {
                  e.preventDefault();
                  go(shown.length - 1);
                }
              }}
            />
            <button type="button" className="dkc-send" aria-label="Send your answer" title="Send (Enter)" disabled={!draft.trim()} onClick={() => answer(draft.trim(), draft)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M12 5.5V19" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" />
                <path d="M6 11l6-6 6 6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" />
              </svg>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
