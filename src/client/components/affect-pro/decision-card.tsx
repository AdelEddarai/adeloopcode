// Decision Card (affectUI Pro, rebuilt by hand from its public preview, clean style): an agent's question in its own card above the composer, with numbered rows, preview tiles or Approve / Decline, a field for your own words, a pager and Later.
"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";

/*
 * One self-contained file, the clean style. A white card with a hairline and a soft lift. The head holds the amber "Needs you"
 * badge, the task, the pager ("1 of 3" with arrows, only when more than one waits) and Later. Under it the question and its
 * answers: numbered rows (title and a one-line summary, a gray "Recommended" tag), preview tiles for kind "pick" (a wireframe
 * from `blocks` or your own `preview`; below 420px they turn into rows), or the facts and Approve / Decline for kind
 * "approval". The last row is a field for your own words; a send button appears once you type. Later folds the card to one
 * line, "2 decisions waiting · Show". An answer leaves at once, the next decision fades in; after the last one the card folds
 * away (height to zero, then gone). `reveal` brings it up with one gray pulse. Keyboard: 1–9, arrows, Home / End, Enter, Esc.
 *
 * Friday fits the same API: the Captain's needs card is a Decision with string options mapped to { id, title } (no options
 * means only the field), "put away" is onLater, and a thread agent's question is one more Decision in the same array.
 *
 * `blocks` (not spelled out by the docs) is a list of rectangles on a 120×80 page: { x, y, w, h, r?, tone? } where tone is
 * "ink" (dark), "mid" (default) or "soft".
 */

export type DecisionKind = "decision" | "pick" | "approval";

export type DecisionBlock = { x: number; y: number; w: number; h: number; r?: number; tone?: "ink" | "mid" | "soft" };

export type DecisionOption = {
  id: string;
  title: string;
  /** One line under the title in a row; tiles show only the title */
  summary?: string;
  /** Marks the row with "Recommended" and selects it first; mark at most one */
  recommended?: boolean;
  /** A tile's picture (kind "pick"); wins over `blocks` */
  preview?: ReactNode;
  /** A tile's wireframe on a 120×80 page (kind "pick") */
  blocks?: DecisionBlock[];
};

export type DecisionFact = { label: string; value: ReactNode };

export type Decision = {
  id: string;
  question: string;
  task?: string;
  /** "decision" (default) numbered rows · "pick" preview tiles · "approval" facts with Approve / Decline */
  kind?: DecisionKind;
  /** Three to five, each with a one-line summary */
  options?: DecisionOption[];
  /** Two or three { label, value } for an approval */
  facts?: DecisionFact[];
  /** An approval's own button words, over the card's labels (each ask in a stack can be a different kind) */
  approve?: string;
  decline?: string;
  /** A chip beside the question: what a command does ("Deletes files"), red for "bad", amber for "warn" */
  tag?: { label: string; tone?: "bad" | "warn" };
  /** Shown whole under the question: a command to run, a plan's steps (scrolls past about ten lines, never cut) */
  detail?: ReactNode;
  /** An approval's "Always allow …" box: ticked, Approve also says so (onDecide's third argument) */
  always?: string;
};

export type DecisionAnswer = { option: string } | { text: string } | "approve" | "decline";

export type DecisionCardLabels = {
  needsYou: string;
  later: string;
  show: string;
  recommended: string;
  approve: string;
  decline: string;
  own: string;
  send: string;
  previous: string;
  next: string;
  waiting: (n: number) => string;
  of: (i: number, n: number) => string;
  /** Announced after an answer: what you picked and how many still wait */
  answered: (what: string, left: number) => string;
  /** Announced after Later */
  folded: (n: number) => string;
};

export type DecisionCardProps = {
  /** The open decisions, oldest first; an answered one leaves the card at once, drop it from the array in onDecide */
  decisions: Decision[];
  /** { option } for a row or tile, { text } for your own words, "approve" or "decline" */
  onDecide: (id: string, answer: DecisionAnswer, extra?: { always?: boolean }) => void;
  /** Later or Esc folded the card to one line */
  onLater?: (id: string) => void;
  /** Start folded to "2 decisions waiting · Show" */
  defaultFolded?: boolean;
  /** Change it to bring the card up: it unfolds, pulses gray once and focuses the selected row */
  reveal?: number;
  labels?: Partial<DecisionCardLabels>;
  className?: string;
};

const LABELS: DecisionCardLabels = {
  needsYou: "Needs you",
  later: "Later",
  show: "Show",
  recommended: "Recommended",
  approve: "Approve",
  decline: "Decline",
  own: "Something else…",
  send: "Send",
  previous: "Previous decision",
  next: "Next decision",
  waiting: (n) => `${n} decision${n === 1 ? "" : "s"} waiting`,
  of: (i, n) => `${i} of ${n}`,
  answered: (what, left) => `Answered: ${what}. ${left ? `${left} still wait${left === 1 ? "s" : ""}` : "Nothing else waits"}`,
  folded: (n) => `Later – ${n} decision${n === 1 ? "" : "s"} waiting`,
};

type Row = { key: string; title: string; summary?: string; recommended?: boolean; preview?: ReactNode; blocks?: DecisionBlock[]; answer: DecisionAnswer };
type Mode = "full" | "min";
type FocusTarget = "row" | "show" | "field" | null;

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function rowsOf(d: Decision, l: DecisionCardLabels): Row[] {
  if (d.kind === "approval")
    return [
      { key: "approve", title: d.approve ?? l.approve, answer: "approve" },
      { key: "decline", title: d.decline ?? l.decline, answer: "decline" },
    ];
  return (d.options ?? []).map((o) => ({ key: o.id, title: o.title, summary: o.summary, recommended: o.recommended, preview: o.preview, blocks: o.blocks, answer: { option: o.id } }));
}

const firstPick = (rows: Row[]) => Math.max(0, rows.findIndex((r) => r.recommended));

function Chevron({ dir }: { dir: "prev" | "next" }) {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d={dir === "prev" ? "M15 6C15 6 9 10.42 9 12C9 13.58 15 18 15 18" : "M9 6C9 6 15 10.42 15 12C15 13.58 9 18 9 18"} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
    </svg>
  );
}

function Wire({ blocks }: { blocks?: DecisionBlock[] }) {
  return (
    <svg className="ui-dcc__wire" viewBox="0 0 120 80" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <rect className="ui-dcc__wire-page" x="0.5" y="0.5" width="119" height="79" rx="6" />
      {blocks?.map((b, i) => <rect key={i} data-tone={b.tone ?? "mid"} x={b.x} y={b.y} width={b.w} height={b.h} rx={b.r ?? Math.min(2, b.h / 2)} />)}
    </svg>
  );
}

export function DecisionCard({ decisions, onDecide, onLater, defaultFolded = false, reveal, labels, className }: DecisionCardProps) {
  const l = { ...LABELS, ...labels };
  const uid = useId();
  const qId = `ui-dcc-q-${uid}`;

  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  const visible = decisions.filter((d) => !answered.has(d.id));
  const n = visible.length;
  // Forget an answer once the array dropped it, so the same id asked again shows again.
  useEffect(() => {
    if ([...answered].some((id) => !decisions.some((d) => d.id === id))) setAnswered((s) => new Set([...s].filter((id) => decisions.some((d) => d.id === id))));
  }, [decisions, answered]);

  const [mode, setMode] = useState<Mode>(defaultFolded ? "min" : "full");
  const [curId, setCurId] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [text, setText] = useState("");
  const [always, setAlways] = useState(false);
  const [say, setSay] = useState("");
  const [pulse, setPulse] = useState(false);

  // Where we are: the decision we were on, or the one that took its place when it left.
  const lastIdx = useRef(0);
  let idx = visible.findIndex((d) => d.id === curId);
  if (idx < 0) idx = Math.max(0, Math.min(lastIdx.current, n - 1));
  lastIdx.current = idx;
  const live = visible[idx];
  // A tick is for the ask it was made on: paging to another one clears it.
  useEffect(() => setAlways(false), [live?.id]);

  // After the last answer the card keeps the last decision on screen while it folds away, then lets it go.
  const lastSeen = useRef<Decision | undefined>(live);
  if (live) lastSeen.current = live;
  const [gone, setGone] = useState(n === 0);
  const [opening, setOpening] = useState(false);
  const wasEmpty = useRef(n === 0);
  useLayoutEffect(() => {
    if (n === 0 && !wasEmpty.current) {
      wasEmpty.current = true;
      if (reduced()) setGone(true);
      else {
        const t = setTimeout(() => setGone(true), 440);
        return () => clearTimeout(t);
      }
    } else if (n > 0 && wasEmpty.current) {
      wasEmpty.current = false;
      setGone(false);
      if (!reduced()) {
        // Render one frame shut, then open, so the height can glide up.
        setOpening(true);
        let r2 = 0;
        const r1 = requestAnimationFrame(() => (r2 = requestAnimationFrame(() => setOpening(false))));
        return () => (cancelAnimationFrame(r1), cancelAnimationFrame(r2));
      }
    }
  }, [n]);

  const d = live ?? lastSeen.current;
  const closing = n === 0;
  const rows = d ? rowsOf(d, l) : [];
  const tiles = d?.kind === "pick";
  const sel = d ? Math.min(picked[d.id] ?? firstPick(rows), Math.max(0, rows.length - 1)) : 0;
  const ownKey = rows.length + 1;

  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusNext = useRef<FocusTarget>(null);

  // Focus never falls back to the page: after an answer, Later or Show it lands on the row, Show or field we name here.
  useLayoutEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    focusNext.current = null;
    const root = rootRef.current;
    if (!root) return;
    const el =
      want === "show"
        ? root.querySelector<HTMLElement>(".ui-dcc__show")
        : want === "field"
          ? inputRef.current
          : root.querySelector<HTMLElement>('[role="option"][tabindex="0"]') ?? inputRef.current;
    el?.focus({ preventScroll: true });
  });

  // The next decision fades in, in place, so a pager arrow keeps its focus while you page.
  const shownId = useRef(live?.id);
  useEffect(() => {
    if (!live || live.id === shownId.current) return;
    const had = shownId.current;
    shownId.current = live.id;
    setText("");
    if (had && !reduced()) boxRef.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "ease" });
  }, [live?.id]);

  // reveal: unfold, one gray pulse, focus on the selected row.
  const seenReveal = useRef(reveal);
  useEffect(() => {
    if (reveal === seenReveal.current) return;
    seenReveal.current = reveal;
    // Friday: let go of (undefined) is no new ask to reveal.
    if (!n || reveal === undefined) return;
    // Friday: focused now, on the frame after it unfolds, not on whatever render comes next (a poll seconds later pulled the focus
    // out of what the person was doing into this card).
    setMode("full");
    requestAnimationFrame(() => (rootRef.current?.querySelector<HTMLElement>('[role="option"][tabindex="0"]') ?? inputRef.current)?.focus({ preventScroll: true }));
    if (reduced()) {
      rootRef.current?.querySelector<HTMLElement>('[role="option"][tabindex="0"]')?.focus({ preventScroll: true });
      return;
    }
    setPulse(true);
    const t = setTimeout(() => setPulse(false), 420);
    return () => clearTimeout(t);
  }, [reveal, n]);

  const answer = useCallback(
    (a: DecisionAnswer, what: string) => {
      if (!live) return;
      const left = n - 1;
      setAnswered((s) => new Set(s).add(live.id));
      setSay(l.answered(what, left));
      setText("");
      if (left > 0) focusNext.current = "row";
      onDecide(live.id, a, a === "approve" && live.always && always ? { always: true } : undefined);
      setAlways(false);
    },
    [live, n, l, onDecide, always],
  );

  const later = () => {
    if (!live) return;
    setMode("min");
    setSay(l.folded(n));
    focusNext.current = "show";
    onLater?.(live.id);
  };

  const show = () => {
    setMode("full");
    focusNext.current = "row";
  };

  const page = (step: 1 | -1) => {
    if (n < 2) return;
    setCurId(visible[(idx + step + n) % n].id);
  };

  const pick = (i: number, focus = true) => {
    if (!d) return;
    setPicked((p) => ({ ...p, [d.id]: i }));
    if (focus) focusNext.current = "row";
  };

  const sendOwn = () => {
    const t = text.trim();
    if (t) answer({ text: t }, t);
  };

  const narrow = () => (rootRef.current?.offsetWidth ?? 999) < 420;

  const onRowsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = rows.length - 1;
    const rtl = rootRef.current ? getComputedStyle(rootRef.current).direction === "rtl" : false;
    const across = tiles && !narrow();
    let k = e.key;
    if (rtl && (k === "ArrowLeft" || k === "ArrowRight")) k = k === "ArrowLeft" ? "ArrowRight" : "ArrowLeft";
    const fwd = across ? k === "ArrowRight" : k === "ArrowDown";
    const back = across ? k === "ArrowLeft" : k === "ArrowUp";
    if (fwd) {
      e.preventDefault();
      if (sel < last) pick(sel + 1);
      else inputRef.current?.focus();
    } else if (back) {
      e.preventDefault();
      if (sel > 0) pick(sel - 1);
    } else if (across && k === "ArrowDown") {
      e.preventDefault();
      inputRef.current?.focus();
    } else if (k === "Home") {
      e.preventDefault();
      pick(0);
    } else if (k === "End") {
      e.preventDefault();
      pick(last);
    }
  };

  const onBoxKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") {
      e.preventDefault();
      later();
      return;
    }
    const inField = e.target === inputRef.current;
    if (inField) return;
    if (/^[1-9]$/.test(e.key)) {
      const k = Number(e.key);
      if (k <= rows.length) {
        e.preventDefault();
        const r = rows[k - 1];
        answer(r.answer, r.title);
      } else if (k === ownKey) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    }
  };

  const onFieldKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      sendOwn();
    } else if (e.key === "ArrowUp" && !text && rows.length) {
      e.preventDefault();
      pick(sel);
    }
  };

  const shut = closing || opening;
  const rootClass = ["ui-dcc", className].filter(Boolean).join(" ");

  return (
    <div ref={rootRef} className={rootClass} data-mode={shut ? "none" : mode}>
      <span className="ui-dcc__sr" role="status" aria-live="polite">
        {say}
      </span>
      <div className="ui-dcc__wrap" inert={closing || undefined}>
        {d && !gone && (
          <div className="ui-dcc__inner" key={mode}>
            {mode === "min" && !closing ? (
              <div className="ui-dcc__box ui-dcc__box--min">
                <div className="ui-dcc__head">
                  <span className="ui-dcc__badge">{l.needsYou}</span>
                  <span className="ui-dcc__task ui-dcc__num">{l.waiting(n)}</span>
                  <span className="ui-dcc__tools">
                    <button type="button" className="ui-dcc__link ui-dcc__show" onClick={show}>
                      {l.show}
                    </button>
                  </span>
                </div>
              </div>
            ) : (
              <div ref={boxRef} className="ui-dcc__box" role="group" aria-labelledby={qId} data-pulse={pulse || undefined} onKeyDown={onBoxKey}>
                <div className="ui-dcc__head">
                  <span className="ui-dcc__badge">{l.needsYou}</span>
                  <span className="ui-dcc__task" dir="auto">
                    {d.task}
                  </span>
                  <span className="ui-dcc__tools">
                    {n > 1 && (
                      <span className="ui-dcc__pager">
                        <button type="button" className="ui-dcc__page" data-step="prev" aria-label={l.previous} onClick={() => page(-1)}>
                          <Chevron dir="prev" />
                        </button>
                        <span className="ui-dcc__num ui-dcc__count" style={{ minWidth: "6ch" }}>
                          {l.of(idx + 1, n)}
                        </span>
                        <button type="button" className="ui-dcc__page" data-step="next" aria-label={l.next} onClick={() => page(1)}>
                          <Chevron dir="next" />
                        </button>
                      </span>
                    )}
                    <button type="button" className="ui-dcc__link" aria-keyshortcuts="Escape" onClick={later}>
                      {l.later}
                    </button>
                  </span>
                </div>
                <div className="ui-dcc__body">
                  <p id={qId} className="ui-dcc__q" dir="auto">
                    <span>{d.question}</span>
                    {d.tag && (
                      <span className="ui-dcc__risk" data-tone={d.tag.tone || undefined}>
                        {d.tag.label}
                      </span>
                    )}
                  </p>
                  {d.detail ? <div className="ui-dcc__detail">{d.detail}</div> : null}
                  {d.kind === "approval" && d.facts?.length ? (
                    <dl className="ui-dcc__facts">
                      {d.facts.map((f, i) => (
                        <div key={i}>
                          <dt title={f.label}>{f.label}</dt>
                          <dd dir="auto">{f.value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                  {rows.length > 0 && (
                    <div
                      className={tiles ? "ui-dcc__tiles" : "ui-dcc__rows"}
                      role="listbox"
                      aria-labelledby={qId}
                      aria-orientation={tiles ? "horizontal" : "vertical"}
                      style={tiles ? ({ "--ui-dcc-cols": Math.max(3, rows.length) } as CSSProperties) : undefined}
                      onKeyDown={onRowsKey}
                    >
                      {rows.map((r, i) => (
                        <button
                          key={r.key}
                          type="button"
                          role="option"
                          className={tiles ? "ui-dcc__tile" : "ui-dcc__opt"}
                          data-row={i}
                          aria-selected={i === sel}
                          aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}
                          tabIndex={i === sel ? 0 : -1}
                          onFocus={() => i !== sel && pick(i, false)}
                          onClick={() => answer(r.answer, r.title)}
                        >
                          {tiles && (
                            <span className="ui-dcc__frame" aria-hidden="true">
                              {r.preview ?? <Wire blocks={r.blocks} />}
                            </span>
                          )}
                          {tiles && r.recommended && <span className="ui-dcc__tag ui-dcc__tag--tile">{l.recommended}</span>}
                          <span className="ui-dcc__row">
                            <span className="ui-dcc__key ui-dcc__num" aria-hidden="true">
                              {i < 9 ? i + 1 : ""}
                            </span>
                            <span className="ui-dcc__text">
                              <span className="ui-dcc__title" dir="auto">
                                {r.title}
                              </span>
                              {!tiles && r.summary && (
                                <span className="ui-dcc__summary" dir="auto">
                                  {r.summary}
                                </span>
                              )}
                            </span>
                            {r.recommended && <span className="ui-dcc__tag ui-dcc__tag--row">{l.recommended}</span>}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  {d.kind === "approval" && d.always && (
                    <label className="ui-dcc__always">
                      <input type="checkbox" checked={always} onChange={(e) => setAlways(e.currentTarget.checked)} />
                      <span dir="auto">{d.always}</span>
                    </label>
                  )}
                  <div className="ui-dcc__own" onMouseDown={(e) => e.target !== inputRef.current && (e.preventDefault(), inputRef.current?.focus())}>
                    <span className="ui-dcc__key ui-dcc__num" aria-hidden="true">
                      {ownKey <= 9 ? ownKey : ""}
                    </span>
                    <input
                      ref={inputRef}
                      className="ui-dcc__input"
                      placeholder={l.own}
                      aria-label={`${l.own.replace(/[….]+$/, "")}: ${d.question}`}
                      aria-keyshortcuts={ownKey <= 9 ? String(ownKey) : undefined}
                      dir="auto"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={onFieldKey}
                    />
                    <button
                      type="button"
                      className="ui-dcc__send"
                      aria-label={l.send}
                      title={l.send}
                      aria-disabled={!text.trim() || undefined}
                      tabIndex={text.trim() ? 0 : -1}
                      data-on={text.trim() ? "" : undefined}
                      onClick={sendOwn}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M12 5.5V19" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" />
                        <path d="M6 11l6-6 6 6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" />
                      </svg>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      <style href="ui-decision-card-clean" precedence="default">
        {CSS}
      </style>
    </div>
  );
}

export default DecisionCard;

const CSS = `
.ui-dcc {
  --dcc-card: var(--aui-surface, #ffffff);
  --dcc-ink: var(--aui-ink, rgba(0, 0, 0, 0.88));
  --dcc-text: var(--aui-muted, rgba(0, 0, 0, 0.61));
  --dcc-faint: color-mix(in srgb, var(--dcc-ink) 51%, transparent);
  --dcc-placeholder: var(--aui-placeholder, rgba(0, 0, 0, 0.36));
  --dcc-hover: var(--aui-subtle, rgba(0, 0, 0, 0.05));
  --dcc-tint: color-mix(in srgb, var(--dcc-ink) 2.7%, transparent);
  --dcc-edge: var(--aui-border, rgba(0, 0, 0, 0.06));
  --dcc-amber: var(--aui-amber, rgb(178, 94, 0));
  --dcc-amber-soft: var(--aui-warning-soft, rgba(255, 156, 0, 0.16));
  --dcc-focus: var(--aui-focus, rgba(0, 96, 226, 0.7));
  --dcc-shadow: var(--aui-shadow-card, 0 0 0 var(--hair) rgba(0, 0, 0, 0.07)), 0 1px 2px rgba(0, 0, 0, 0.05), 0 10px 28px -12px rgba(0, 0, 0, 0.16);
  --dcc-raised: 0 0 0 var(--hair) rgba(0, 0, 0, 0.06), 0 1px 1px -1px rgba(0, 0, 0, 0.1), 0 1px 2px rgba(0, 0, 0, 0.05);
  --dcc-wire-mid: color-mix(in srgb, var(--dcc-ink) 18%, transparent);
  --dcc-wire-soft: color-mix(in srgb, var(--dcc-ink) 8%, transparent);
  --dcc-wire-ink: color-mix(in srgb, var(--dcc-ink) 48%, transparent);
  --dcc-r: var(--aui-radius-lg, 14px);
  --dcc-r-row: var(--aui-radius, 8px);
  --dcc-r-sm: var(--aui-radius-sm, 6px);
  --dcc-ease: cubic-bezier(0.23, 1, 0.32, 1);
  position: relative;
  container: ui-dcc / inline-size;
  font-family: var(--aui-font, Inter, InterVariable, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: 13px;
  line-height: 20px;
  color: var(--dcc-text);
  -webkit-font-smoothing: antialiased;
}
.ui-dcc *, .ui-dcc *::before, .ui-dcc *::after { box-sizing: border-box; }
:where(.ui-dcc) button { font: inherit; color: inherit; background: none; border: 0; margin: 0; padding: 0; text-align: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; }
:where(.ui-dcc) button:focus { outline: none; }
:where(.ui-dcc) button:focus-visible { outline: 2px solid var(--dcc-focus); outline-offset: 1px; }
.ui-dcc__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.ui-dcc__num { font-variant-numeric: tabular-nums; }

/* Fold away: the height to zero, then gone */
.ui-dcc__wrap { display: grid; grid-template-rows: 1fr; transition: grid-template-rows 0.42s var(--dcc-ease), opacity 0.26s ease; }
.ui-dcc[data-mode="none"] .ui-dcc__wrap { grid-template-rows: 0fr; opacity: 0; }
.ui-dcc__inner { min-height: 0; padding: 8px; margin: -8px; animation: ui-dcc-clip 0.42s linear; }
.ui-dcc[data-mode="none"] .ui-dcc__inner { overflow: hidden; }
@keyframes ui-dcc-clip { 0%, 99.9% { overflow: hidden; } 100% { overflow: visible; } }
@keyframes ui-dcc-in { from { opacity: 0; } to { opacity: 1; } }

.ui-dcc__box {
  display: flex; flex-direction: column; gap: 2px; padding: 6px;
  background: var(--dcc-card); border-radius: var(--dcc-r); box-shadow: var(--dcc-shadow);
  transition: background-color 0.4s; animation: ui-dcc-in 0.26s ease;
}
.ui-dcc__box--min { animation-duration: 0.2s; }
.ui-dcc__box[data-pulse] { background: color-mix(in srgb, var(--dcc-ink) 6%, var(--dcc-card)); }

.ui-dcc__head { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 2px 0 6px; min-width: 0; }
.ui-dcc__badge { flex: none; padding: 0 6px; font-size: 11px; font-weight: 500; line-height: 18px; color: var(--dcc-amber); background: var(--dcc-amber-soft); border-radius: 5px; white-space: nowrap; }
.ui-dcc__task { flex: 1 1 0; min-width: 0; font-size: 12px; color: var(--dcc-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ui-dcc__tools { flex: none; display: flex; align-items: center; gap: 4px; }
.ui-dcc__pager { display: flex; align-items: center; gap: 2px; font-size: 12px; color: var(--dcc-faint); }
.ui-dcc__count { text-align: center; white-space: nowrap; }
.ui-dcc__page { position: relative; display: grid; place-items: center; width: 22px; height: 22px; border-radius: var(--dcc-r-sm); color: var(--dcc-faint); transition: background-color 0.14s, color 0.14s; }
.ui-dcc__link { position: relative; display: flex; align-items: center; height: 24px; padding: 0 8px; font-size: 12px; font-weight: 500; color: var(--dcc-text); border-radius: var(--dcc-r-sm); white-space: nowrap; transition: background-color 0.14s, color 0.14s; }
@media (hover: hover) {
  .ui-dcc__page:hover, .ui-dcc__link:hover { background: var(--dcc-hover); color: var(--dcc-ink); }
}

.ui-dcc__body { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ui-dcc__q { display: flex; align-items: flex-start; gap: 10px; margin: 0; padding: 4px 6px 2px; font-size: 14px; font-weight: 500; line-height: 20px; color: var(--dcc-ink); overflow-wrap: anywhere; }
.ui-dcc__q > span:first-child { flex: 1; min-width: 0; white-space: pre-wrap; }
.ui-dcc__risk { flex: none; margin-top: 1px; padding: 0 6px; border-radius: 5px; font-size: 12px; font-weight: 500; line-height: 18px; color: var(--dcc-faint); background: var(--dcc-tint); }
/* Friday: a risk is a heads-up, amber whether "bad" or "warn" (Cobalt: red only for failed). */
.ui-dcc__risk:is([data-tone="bad"], [data-tone="warn"]) { color: var(--amber); background: var(--amber-soft); }
.ui-dcc__detail { margin: 2px 6px 4px; max-height: 232px; overflow: auto; min-width: 0; }
.ui-dcc__always { display: flex; align-items: center; gap: 8px; min-height: 28px; padding: 2px 6px; font-size: 13px; color: var(--dcc-ink); cursor: pointer; }
.ui-dcc__always input { margin: 0; width: 14px; height: 14px; accent-color: var(--dcc-ink); }

/* Rows */
.ui-dcc__rows { display: grid; min-width: 0; }
.ui-dcc__opt { display: flex; align-items: center; min-height: 36px; padding: 4px 8px 4px 6px; border-radius: var(--dcc-r-row); color: var(--dcc-ink); transition: background-color 0.12s; min-width: 0; }
.ui-dcc .ui-dcc__opt:focus-visible, .ui-dcc .ui-dcc__tile:focus-visible { outline-offset: -2px; }
.ui-dcc__row { display: flex; align-items: center; gap: 10px; flex: 1 1 0; min-width: 0; }
.ui-dcc__key {
  flex: none; display: grid; place-items: center; width: 22px; height: 22px; border-radius: var(--dcc-r-sm);
  font-size: 12px; font-weight: 500; line-height: 16px; color: var(--dcc-faint); background: var(--dcc-hover);
  transition: background-color 0.12s, box-shadow 0.12s;
}
.ui-dcc__text { display: flex; flex-direction: column; flex: 1 1 0; min-width: 0; }
.ui-dcc__title { display: block; font-size: 13px; font-weight: 500; line-height: 20px; color: var(--dcc-ink); overflow-wrap: anywhere; }
.ui-dcc__summary { display: block; font-size: 12px; line-height: 16px; color: var(--dcc-faint); overflow-wrap: anywhere; }
.ui-dcc__tag { flex: none; padding: 0 6px; font-size: 11px; font-weight: 500; line-height: 18px; color: var(--dcc-faint); background: var(--dcc-hover); border-radius: 5px; white-space: nowrap; transition: background-color 0.12s, box-shadow 0.12s; }
.ui-dcc__opt:focus-visible, .ui-dcc__tile:focus-visible { background: var(--dcc-hover); }
.ui-dcc__opt:focus-visible .ui-dcc__key, .ui-dcc__tile:focus-visible .ui-dcc__key { background: var(--dcc-card); box-shadow: var(--dcc-raised); }
@media (hover: hover) {
  .ui-dcc__opt:hover, .ui-dcc__tile:hover { background: var(--dcc-hover); }
  .ui-dcc__opt:hover .ui-dcc__key, .ui-dcc__tile:hover .ui-dcc__key { background: var(--dcc-card); box-shadow: var(--dcc-raised); }
}

/* Tiles (kind "pick"); one or two keep the size of three */
.ui-dcc__tiles { display: grid; grid-template-columns: repeat(var(--ui-dcc-cols, 3), minmax(0, 1fr)); gap: 4px; min-width: 0; }
.ui-dcc__tile { position: relative; display: flex; flex-direction: column; gap: 6px; padding: 4px; border-radius: calc(var(--dcc-r-row) + 2px); color: var(--dcc-ink); transition: background-color 0.12s; min-width: 0; }
.ui-dcc__frame { position: relative; display: grid; aspect-ratio: 3 / 2; padding: 6px; overflow: hidden; border-radius: 7px; background: var(--dcc-tint); box-shadow: inset 0 0 0 1px var(--dcc-edge); }
.ui-dcc__frame > * { width: 100%; height: 100%; min-width: 0; min-height: 0; }
.ui-dcc__wire { display: block; overflow: hidden; }
.ui-dcc__wire-page { fill: var(--dcc-card); }
.ui-dcc__wire [data-tone="mid"] { fill: var(--dcc-wire-mid); }
.ui-dcc__wire [data-tone="soft"] { fill: var(--dcc-wire-soft); }
.ui-dcc__wire [data-tone="ink"] { fill: var(--dcc-wire-ink); }
.ui-dcc__tile .ui-dcc__row { flex: none; gap: 8px; padding: 0 2px 2px; }
.ui-dcc__tile .ui-dcc__key { width: 20px; height: 20px; font-size: 11px; }
.ui-dcc__tag--tile { position: absolute; top: 10px; right: 10px; background: var(--dcc-card); box-shadow: var(--dcc-raised); }
.ui-dcc__tile .ui-dcc__tag--row { display: none; }
@container ui-dcc (max-width: 420px) {
  .ui-dcc__tiles { grid-template-columns: minmax(0, 1fr); gap: 0; }
  .ui-dcc__tile { flex-direction: row; align-items: center; min-height: 36px; padding: 4px 8px 4px 6px; border-radius: var(--dcc-r-row); }
  .ui-dcc__tile .ui-dcc__frame, .ui-dcc__tag--tile { display: none; }
  .ui-dcc__tile .ui-dcc__tag--row { display: block; }
  .ui-dcc__tile .ui-dcc__row { flex: 1 1 0; gap: 10px; padding: 0; }
  .ui-dcc__tile .ui-dcc__key { width: 22px; height: 22px; font-size: 12px; }
}

/* Facts (kind "approval") */
.ui-dcc__facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 2px 12px; margin: 0; padding: 2px 6px 4px; }
.ui-dcc__facts > div { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; }
.ui-dcc__facts dt { max-width: 120px; color: var(--dcc-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ui-dcc__facts dd { margin: 0; color: var(--dcc-ink); overflow-wrap: anywhere; }

/* Your own words: no ring, only a firmer edge */
.ui-dcc__own { display: flex; align-items: center; gap: 10px; min-height: 36px; padding: 4px 6px; border-radius: var(--dcc-r-row); cursor: text; transition: background-color 0.12s, box-shadow 0.12s; }
.ui-dcc__own:focus-within { background: var(--dcc-tint); box-shadow: inset 0 0 0 1px var(--dcc-edge); }
@media (hover: hover) { .ui-dcc__own:hover { background: var(--dcc-tint); } }
.ui-dcc__input { flex: 1 1 0; min-width: 0; height: 28px; padding: 0; margin: 0; border: 0; outline: 0; background: none; font: inherit; color: var(--dcc-ink); }
.ui-dcc__input::placeholder { color: var(--dcc-placeholder); opacity: 1; }
.ui-dcc__send {
  position: relative; flex: none; display: grid; place-items: center; width: 24px; height: 24px; border-radius: 7px;
  background: var(--dcc-ink); color: var(--dcc-card);
  opacity: 0; transform: scale(0.8); pointer-events: none;
  transition: opacity 0.14s, transform 0.18s var(--dcc-ease);
}
.ui-dcc__send[data-on] { opacity: 1; transform: none; pointer-events: auto; }

/* Touch: rows 44px tall, buttons 32px to see and 40px to hit */
@media (pointer: coarse) {
  .ui-dcc__opt, .ui-dcc__own { min-height: 44px; }
  .ui-dcc__page { width: 32px; height: 32px; }
  .ui-dcc__link { height: 32px; }
  .ui-dcc__send { width: 32px; height: 32px; }
  .ui-dcc__page::after, .ui-dcc__link::after, .ui-dcc__send::after { content: ""; position: absolute; inset: -4px; }
}

/* Dark mode without the kit's variables: a .dark class or data-theme="dark" on any ancestor */
:where(.dark, [data-theme="dark"]) .ui-dcc {
  --dcc-card: var(--aui-surface, rgb(28, 28, 31));
  --dcc-ink: var(--aui-ink, rgba(255, 255, 255, 0.9));
  --dcc-text: var(--aui-muted, rgba(255, 255, 255, 0.62));
  --dcc-placeholder: var(--aui-placeholder, rgba(255, 255, 255, 0.36));
  --dcc-hover: var(--aui-subtle, rgba(255, 255, 255, 0.07));
  --dcc-tint: color-mix(in srgb, var(--dcc-ink) 4%, transparent);
  --dcc-edge: var(--aui-border, rgba(255, 255, 255, 0.08));
  --dcc-amber: var(--aui-amber, rgb(255, 179, 92));
  --dcc-amber-soft: var(--aui-warning-soft, rgba(251, 106, 0, 0.145));
  --dcc-focus: var(--aui-focus, rgba(77, 141, 255, 0.8));
  --dcc-shadow: var(--aui-shadow-card, 0 0 0 var(--hair) rgba(255, 255, 255, 0.12)), 0 12px 28px -10px rgba(0, 0, 0, 0.6);
  --dcc-raised: 0 0 0 var(--hair) rgba(255, 255, 255, 0.1), 0 1px 2px rgba(0, 0, 0, 0.4);
  --dcc-wire-mid: color-mix(in srgb, var(--dcc-ink) 22%, transparent);
  --dcc-wire-soft: color-mix(in srgb, var(--dcc-ink) 9%, transparent);
  --dcc-wire-ink: color-mix(in srgb, var(--dcc-ink) 55%, transparent);
}

@media (prefers-reduced-motion: reduce) {
  .ui-dcc__wrap, .ui-dcc__box, .ui-dcc__inner, .ui-dcc__send, .ui-dcc__opt, .ui-dcc__tile, .ui-dcc__key, .ui-dcc__own, .ui-dcc__page, .ui-dcc__link { transition: none; animation: none; }
}
`;
