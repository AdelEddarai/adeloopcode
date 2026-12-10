// Autonomy Dial (affectUI Pro, rebuilt by hand from its public preview, clean style): how much an agent may do on its own, a three-stop dial with its real actions gliding between "Runs on its own" and "Asks you first", and a lock for what always asks.
"use client";

import { useCallback, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

/*
 * One self-contained file, the clean style. A white card with hairline shadows: a blue spark, the title and one line under it,
 * then the three levels as equal gray rounded squares where the chosen one turns white and raised. Under a hairline the actions
 * sit in two groups, each with a small white count chip. Risky and destructive actions carry a soft orange or red tag after the
 * name; safe ones stay quiet. A lock appears on hover or focus and stays shown once set. On a change every moving row glides
 * from where it was to its new place (420ms, 20ms apart), the card's height follows and the counts roll up or down. With
 * prefers-reduced-motion everything switches instantly. The risk and lock glyphs are drawn here in the Hugeicons style.
 * Friday: levelLabels/levelHints rename the stops (the Captain's "Ask first", "Ask before bringing in", "Run to ready").
 */

export type AutonomyLevel = 0 | 1 | 2;
export type AgentActionRisk = "safe" | "risky" | "destructive";

export type AgentAction = {
  id: string;
  label: string;
  /** A short second line under the name, e.g. "Drive · Notion"; leave out to keep the row to one line */
  detail?: string;
  risk: AgentActionRisk;
  /** 16px icon on the left; defaults to a muted bolt */
  icon?: ReactNode;
};

export type AutonomyDialProps = {
  actions: AgentAction[];
  /** Controlled level: 0 Always ask, 1 If risky (safe actions run), 2 Full auto */
  level?: AutonomyLevel;
  /** Starting level when uncontrolled */
  defaultLevel?: AutonomyLevel;
  onLevelChange?: (level: AutonomyLevel) => void;
  /** Controlled ids of actions that always ask, whatever the level */
  pinned?: string[];
  /** Starting locks when uncontrolled */
  defaultPinned?: string[];
  onPinnedChange?: (pinned: string[]) => void;
  /** Friday: false shows a locked action's lock without a button, and no lock on the rest (locks the app can't keep). */
  lockable?: boolean;
  /** Heading, e.g. the agent's name */
  title?: string;
  /** Line under the heading; pass "" to hide it */
  subtitle?: string;
  className?: string;
  /** Friday: the three stops' names in place of "Always ask", "If risky", "Full auto" */
  levelLabels?: readonly [string, string, string];
  /** Friday: what each stop means, read to screen readers as the group's description */
  levelHints?: readonly [string, string, string];
};

/** The one rule, shared with the agent at run time: pinned always asks; 0 asks for everything; 1 runs only safe actions; 2 runs everything not pinned. */
export function asksFirst(action: Pick<AgentAction, "id" | "risk">, level: AutonomyLevel, pinned: readonly string[]): boolean {
  if (pinned.includes(action.id)) return true;
  if (level === 0) return true;
  if (level === 1) return action.risk !== "safe";
  return false;
}

const LABELS = ["Always ask", "If risky", "Full auto"] as const;
const HINTS = ["Nothing happens without your OK", "Safe actions run, risky ones wait for you", "Everything runs, except what you locked"] as const;
const LEVELS: AutonomyLevel[] = [0, 1, 2];

const GLIDE = { duration: 420, easing: "cubic-bezier(0.4, 0, 0.2, 1)", stagger: 20 };

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** A count that rolls: the new number comes up from below when it grows and down from above when it shrinks. */
function Count({ value }: { value: number }) {
  const [roll, setRoll] = useState<{ v: number; dir?: "up" | "down" }>({ v: value });
  if (roll.v !== value) setRoll({ v: value, dir: value > roll.v ? "up" : "down" });
  return (
    <span className="ui-adlc__count">
      <span key={value} className="ui-adlc__roll" data-dir={roll.dir}>
        {value}
      </span>
    </span>
  );
}

type Snapshot = { key: string; rows: Map<string, number>; height: number };

export function AutonomyDial({
  actions,
  level: levelProp,
  defaultLevel = 1,
  onLevelChange,
  pinned: pinnedProp,
  defaultPinned = [],
  onPinnedChange,
  lockable = true,
  title = "Agent permissions",
  subtitle = "What it may do without asking you",
  className,
  levelLabels = LABELS,
  levelHints = HINTS,
}: AutonomyDialProps) {
  const id = useId();
  const [levelState, setLevelState] = useState<AutonomyLevel>(defaultLevel);
  const [pinnedState, setPinnedState] = useState<string[]>(defaultPinned);
  const level = levelProp ?? levelState;
  const pinned = pinnedProp ?? pinnedState;
  const [announce, setAnnounce] = useState("");

  const rootRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const radios = useRef<(HTMLButtonElement | null)[]>([]);
  const refocus = useRef<string | null>(null);
  const running = useRef<Animation[]>([]);

  const own = actions.filter((a) => !asksFirst(a, level, pinned));
  const ask = actions.filter((a) => asksFirst(a, level, pinned));
  const key = `${level}|${ask.map((a) => a.id).join(",")}|${actions.map((a) => a.id).join(",")}`;

  // Where every row and the card are on screen right before a change commits, read while the old DOM is still up.
  const lastKey = useRef(key);
  const snap = useRef<Snapshot | null>(null);
  if (key !== lastKey.current && snap.current?.key !== key && rootRef.current && cardRef.current) {
    const rows = new Map<string, number>();
    rootRef.current.querySelectorAll<HTMLElement>(".ui-adlc__row[data-id]").forEach((el) => rows.set(el.dataset.id!, el.getBoundingClientRect().top));
    snap.current = { key, rows, height: cardRef.current.getBoundingClientRect().height };
  }

  useLayoutEffect(() => {
    if (refocus.current) {
      rootRef.current?.querySelector<HTMLButtonElement>(`.ui-adlc__pin[data-id="${CSS.escape(refocus.current)}"]`)?.focus({ preventScroll: true });
      refocus.current = null;
    }
    if (key === lastKey.current) return;
    lastKey.current = key;
    const before = snap.current;
    snap.current = null;
    const root = rootRef.current;
    const card = cardRef.current;
    if (!before || before.key !== key || !root || !card) return;
    for (const a of running.current) a.cancel();
    running.current = [];
    if (reducedMotion()) return;
    // The card's rendered height is scaled when an ancestor is zoomed; work in its own pixels.
    const scale = card.offsetHeight ? card.getBoundingClientRect().height / card.offsetHeight || 1 : 1;
    const toHeight = card.getBoundingClientRect().height;
    if (Math.abs(toHeight - before.height) > 0.5) {
      running.current.push(
        card.animate([{ height: `${before.height / scale}px` }, { height: `${toHeight / scale}px` }], { duration: GLIDE.duration, easing: GLIDE.easing }),
      );
    }
    let i = 0;
    root.querySelectorAll<HTMLElement>(".ui-adlc__row[data-id]").forEach((el) => {
      const from = before.rows.get(el.dataset.id!);
      if (from == null) return;
      const dy = (from - el.getBoundingClientRect().top) / scale;
      if (Math.abs(dy) < 0.5) return;
      running.current.push(
        el.animate([{ transform: `translateY(${dy}px)`, zIndex: 2 }, { transform: "none", zIndex: 2 }], {
          duration: GLIDE.duration,
          easing: GLIDE.easing,
          delay: i++ * GLIDE.stagger,
          fill: "backwards",
        }),
      );
    });
  });

  const say = useCallback(
    (nextLevel: AutonomyLevel, nextPinned: readonly string[]) => {
      const asks = actions.filter((a) => asksFirst(a, nextLevel, nextPinned)).length;
      setAnnounce(`${levelLabels[nextLevel]}: ${actions.length - asks} on its own, ${asks} ask first`);
    },
    [actions, levelLabels],
  );

  const pick = (next: AutonomyLevel, focus = false) => {
    if (focus) radios.current[next]?.focus();
    if (next === level) return;
    if (levelProp === undefined) setLevelState(next);
    onLevelChange?.(next);
    say(next, pinned);
  };

  const toggle = (actionId: string) => {
    const next = pinned.includes(actionId) ? pinned.filter((p) => p !== actionId) : [...pinned, actionId];
    refocus.current = actionId;
    if (pinnedProp === undefined) setPinnedState(next);
    onPinnedChange?.(next);
    say(level, next);
  };

  const onRadioKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = Math.min(2, Math.max(0, level + step)) as AutonomyLevel;
    pick(next, true);
  };

  const group = (which: "own" | "ask", list: AgentAction[]) => (
    <section className="ui-adlc__group" aria-labelledby={`${id}-${which}`}>
      <h4 className="ui-adlc__group-head" id={`${id}-${which}`}>
        {which === "own" ? "Runs on its own" : "Asks you first"}
        <Count value={list.length} />
      </h4>
      <ul className="ui-adlc__list">
        {list.length === 0 && <li className="ui-adlc__empty">{which === "own" ? "Every action waits for you" : "The agent runs everything itself"}</li>}
        {list.map((a) => {
          const locked = pinned.includes(a.id);
          return (
            <li key={a.id} className="ui-adlc__row" data-id={a.id} data-asks={which === "ask" ? "" : undefined}>
              <span className="ui-adlc__icon" aria-hidden="true">
                {a.icon ?? <BoltGlyph />}
              </span>
              <span className="ui-adlc__name">
                <span className="ui-adlc__line">
                  <span className="ui-adlc__label" dir="auto" title={a.label}>
                    {a.label}
                  </span>
                  {a.risk !== "safe" && (
                    <span className="ui-adlc__risk" data-risk={a.risk}>
                      {a.risk === "risky" ? <TriangleGlyph /> : <DiamondGlyph />}
                      {a.risk === "risky" ? "Risky" : "Destructive"}
                    </span>
                  )}
                </span>
                {a.detail && (
                  <span className="ui-adlc__detail" dir="auto" title={a.detail}>
                    {a.detail}
                  </span>
                )}
              </span>
              {lockable ? (
                <button
                  type="button"
                  className="ui-adlc__pin"
                  data-id={a.id}
                  aria-pressed={locked}
                  aria-label={locked ? `${a.label}: always asks – unlock` : `Always ask before: ${a.label}`}
                  title={locked ? "Always asks – click to follow the dial again" : "Always ask, whatever the dial says"}
                  onClick={() => toggle(a.id)}
                >
                  <LockGlyph open={!locked} />
                </button>
              ) : (
                locked && (
                  <span className="ui-adlc__pin" aria-pressed="true" role="img" aria-label={`${a.label}: always asks`} title="Always asks">
                    <LockGlyph open={false} />
                  </span>
                )
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <div ref={rootRef} className={className ? `ui-adlc ${className}` : "ui-adlc"} data-level={level}>
      <style href="ui-autonomy-dial-clean" precedence="default">
        {css}
      </style>
      <div ref={cardRef} className="ui-adlc__card">
        <header className="ui-adlc__head">
          <span className="ui-adlc__spark" aria-hidden="true">
            <svg viewBox="0 0 14 14" width="14" height="14">
              <path d="M6 .9c.36 2.72 2.38 4.74 5.1 5.1-2.72.36-4.74 2.38-5.1 5.1C5.64 8.38 3.62 6.36.9 6 3.62 5.64 5.64 3.62 6 .9Z" fill="currentColor" />
              <circle cx="11.7" cy="11.7" r="1.3" fill="currentColor" opacity=".6" />
            </svg>
          </span>
          <span className="ui-adlc__heading">
            <span className="ui-adlc__title" dir="auto" title={title}>
              {title}
            </span>
            {subtitle && (
              <span className="ui-adlc__sub" dir="auto" title={subtitle}>
                {subtitle}
              </span>
            )}
          </span>
        </header>
        <div className="ui-adlc__levels">
          <div className="ui-adlc__segmented" role="radiogroup" aria-label="Autonomy" aria-describedby={`${id}-hint`}>
            {LEVELS.map((l) => (
              <button
                key={l}
                ref={(el) => {
                  radios.current[l] = el;
                }}
                type="button"
                role="radio"
                aria-checked={l === level}
                tabIndex={l === level ? 0 : -1}
                data-level={l}
                className="ui-adlc__level"
                onClick={() => pick(l)}
                onKeyDown={onRadioKey}
              >
                {levelLabels[l]}
              </button>
            ))}
          </div>
          <span className="ui-adlc__sr" id={`${id}-hint`}>
            {levelHints[level]}
          </span>
        </div>
        <div className="ui-adlc__groups">
          {group("own", own)}
          {group("ask", ask)}
        </div>
      </div>
      <span className="ui-adlc__sr" aria-live="polite">
        {announce}
      </span>
    </div>
  );
}

function BoltGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
      <path d="M13.5 2.5 5 13.5h6.5l-1 8 8.5-11h-6.5l1-8Z" />
    </svg>
  );
}

function TriangleGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10.27 4.03 2.9 16.9c-.77 1.34.2 3.1 1.74 3.1h14.72c1.55 0 2.5-1.76 1.74-3.1L13.73 4.03c-.77-1.37-2.7-1.37-3.46 0Z" />
      <path d="M12 9.5v4" />
      <path d="M12 16.75v.01" strokeWidth="2.4" />
    </svg>
  );
}

function DiamondGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10.4 2.9 2.9 10.4a2.26 2.26 0 0 0 0 3.2l7.5 7.5a2.26 2.26 0 0 0 3.2 0l7.5-7.5a2.26 2.26 0 0 0 0-3.2l-7.5-7.5a2.26 2.26 0 0 0-3.2 0Z" />
      <path d="M12 8v4.5" />
      <path d="M12 15.75v.01" strokeWidth="2.4" />
    </svg>
  );
}

function LockGlyph({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4.5" y="10" width="15" height="11" rx="3.5" />
      <path d={open ? "M7.5 10V7.5a4.5 4.5 0 0 1 8.65-1.75" : "M7.5 10V7.5a4.5 4.5 0 0 1 9 0V10"} />
      <path d="M12 14.6v2.2" strokeWidth="1.8" />
      <circle cx="12" cy="14.6" r=".9" fill="currentColor" stroke="none" />
    </svg>
  );
}

const css = `
.ui-adlc {
  --ui-adlc-card: var(--aui-surface, #ffffff);
  --ui-adlc-ink: var(--aui-ink, #000000);
  --ui-adlc-text: var(--aui-muted, rgba(0, 0, 0, 0.61));
  --ui-adlc-faint: var(--aui-placeholder, rgba(0, 0, 0, 0.45));
  --ui-adlc-line: var(--aui-border, rgba(0, 0, 0, 0.06));
  --ui-adlc-shadow: var(--aui-shadow-card, 0 0 0 var(--hair) rgba(0, 0, 0, 0.06), 0 1px 1px -1px rgba(0, 0, 0, 0.1), 0 1px 2px rgba(0, 0, 0, 0.05));
  --ui-adlc-blue: var(--aui-blue, rgba(0, 96, 226, 0.765));
  --ui-adlc-focus: var(--aui-focus, rgba(0, 96, 226, 0.7));
  --ui-adlc-amber: var(--aui-amber, #b25e00);
  --ui-adlc-amber-soft: var(--aui-warning-soft, rgba(255, 156, 0, 0.16));
  --ui-adlc-red: var(--aui-red, rgba(215, 36, 0, 0.855));
  --ui-adlc-red-soft: var(--aui-danger-soft, rgba(245, 43, 0, 0.094));
  --ui-adlc-r: var(--aui-radius-lg, 10px);
  --ui-adlc-r-sm: var(--aui-radius-sm, 6px);
  position: relative;
  width: 100%;
  max-width: 400px;
  font-family: var(--aui-font, Inter, InterVariable, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: 13px;
  line-height: 20px;
  color: var(--ui-adlc-text);
  -webkit-font-smoothing: antialiased;
}
:where(.dark, [data-theme="dark"]) .ui-adlc {
  --ui-adlc-card: var(--aui-surface, #1c1c1f);
  --ui-adlc-ink: var(--aui-ink, #ffffff);
  --ui-adlc-text: var(--aui-muted, rgba(255, 255, 255, 0.62));
  --ui-adlc-faint: var(--aui-placeholder, rgba(255, 255, 255, 0.45));
  --ui-adlc-line: var(--aui-border, rgba(255, 255, 255, 0.08));
  --ui-adlc-shadow: var(--aui-shadow-card, 0 0 0 var(--hair) rgba(255, 255, 255, 0.1), 0 1px 2px rgba(0, 0, 0, 0.4));
  --ui-adlc-blue: var(--aui-blue, #4fb0fe);
  --ui-adlc-amber: var(--aui-amber, #ffb35c);
  --ui-adlc-amber-soft: var(--aui-warning-soft, rgba(251, 106, 0, 0.145));
  --ui-adlc-red: var(--aui-red, #ff8a7a);
  --ui-adlc-red-soft: var(--aui-danger-soft, rgba(255, 53, 35, 0.17));
}
.ui-adlc *, .ui-adlc *::before, .ui-adlc *::after { box-sizing: border-box; }
.ui-adlc__card {
  overflow: hidden;
  border-radius: var(--ui-adlc-r);
  background: var(--ui-adlc-card);
  box-shadow: var(--ui-adlc-shadow);
}
.ui-adlc__head { display: flex; align-items: center; gap: 10px; padding: 16px 16px 0; }
.ui-adlc__spark { display: grid; place-items: center; flex: none; width: 16px; height: 14px; color: var(--ui-adlc-blue); }
.ui-adlc__spark svg { display: block; }
.ui-adlc__heading { display: grid; min-width: 0; }
.ui-adlc__title, .ui-adlc__sub, .ui-adlc__label, .ui-adlc__detail { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ui-adlc__title { font-weight: 500; color: var(--ui-adlc-ink); }
.ui-adlc__sub { font-size: 12px; line-height: 16px; color: var(--ui-adlc-faint); }
.ui-adlc__levels { padding: 16px 16px 18px; }
.ui-adlc__segmented { position: relative; display: flex; gap: 8px; }
.ui-adlc__level {
  position: relative;
  flex: 1 1 0;
  height: 24px;
  margin: 0;
  padding: 3px 8px;
  border: 0;
  border-radius: var(--ui-adlc-r-sm);
  background: color-mix(in srgb, var(--ui-adlc-ink) 6%, transparent);
  color: var(--ui-adlc-text);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
  white-space: nowrap;
  cursor: pointer;
  outline: none;
  transition: color 0.18s, background-color 0.18s, box-shadow 0.18s;
}
.ui-adlc__level:hover { background: color-mix(in srgb, var(--ui-adlc-ink) 9%, transparent); color: color-mix(in srgb, var(--ui-adlc-ink) 88%, transparent); }
.ui-adlc__level[aria-checked="true"] { background: var(--ui-adlc-card); color: var(--ui-adlc-ink); box-shadow: var(--ui-adlc-shadow); }
.ui-adlc__level:focus-visible, .ui-adlc__pin:focus-visible { outline: 2px solid var(--ui-adlc-focus); outline-offset: 2px; }
.ui-adlc__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}
.ui-adlc__groups { display: grid; gap: 14px; padding: 14px 10px 12px; border-top: 1px solid var(--ui-adlc-line); }
.ui-adlc__group { min-width: 0; }
.ui-adlc__group-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 6px 4px;
  font-size: 12px;
  font-weight: 400;
  line-height: 16px;
  color: var(--ui-adlc-faint);
}
.ui-adlc__count {
  display: grid;
  place-items: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  overflow: hidden;
  border-radius: 4px;
  background: var(--ui-adlc-card);
  box-shadow: var(--ui-adlc-shadow);
  color: var(--ui-adlc-text);
  font-size: 10px;
  font-weight: 500;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
}
.ui-adlc__roll { display: block; }
.ui-adlc__roll[data-dir="up"] { animation: ui-adlc-roll-up 0.36s cubic-bezier(0.32, 0.72, 0.24, 1) both; }
.ui-adlc__roll[data-dir="down"] { animation: ui-adlc-roll-down 0.36s cubic-bezier(0.32, 0.72, 0.24, 1) both; }
@keyframes ui-adlc-roll-up { from { transform: translateY(70%); opacity: 0; } }
@keyframes ui-adlc-roll-down { from { transform: translateY(-70%); opacity: 0; } }
.ui-adlc__list { display: grid; margin: 0; padding: 0; list-style: none; }
.ui-adlc__row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 30px;
  padding: 0 4px 0 6px;
  border-radius: var(--ui-adlc-r-sm);
  background: var(--ui-adlc-card);
  transition: background-color 0.16s;
}
.ui-adlc__row:hover { background: color-mix(in srgb, var(--ui-adlc-ink) 3%, var(--ui-adlc-card)); }
.ui-adlc__icon { display: grid; place-items: center; flex: none; width: 16px; height: 16px; overflow: hidden; color: var(--ui-adlc-faint); }
.ui-adlc__icon > svg, .ui-adlc__icon > img { display: block; width: 16px; height: 16px; }
.ui-adlc__name { display: grid; flex: 1; min-width: 0; padding: 4px 0; }
.ui-adlc__line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.ui-adlc__label { min-width: 0; color: color-mix(in srgb, var(--ui-adlc-ink) 88%, transparent); }
.ui-adlc__detail { margin-top: -2px; font-size: 12px; line-height: 16px; color: var(--ui-adlc-faint); }
.ui-adlc__risk {
  display: flex;
  align-items: center;
  flex: none;
  gap: 3px;
  height: 18px;
  padding: 0 6px 0 4px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
}
.ui-adlc__risk svg { display: block; flex: none; }
.ui-adlc__risk[data-risk="risky"] { background: var(--ui-adlc-amber-soft); color: var(--ui-adlc-amber); }
.ui-adlc__risk[data-risk="destructive"] { background: var(--ui-adlc-red-soft); color: var(--ui-adlc-red); }
.ui-adlc__pin {
  display: grid;
  place-items: center;
  flex: none;
  width: 28px;
  height: 28px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: var(--ui-adlc-r-sm);
  background: transparent;
  color: color-mix(in srgb, var(--ui-adlc-ink) 27%, transparent);
  cursor: pointer;
  opacity: 0;
  outline: none;
  transition: opacity 0.16s, color 0.16s, background-color 0.16s;
}
.ui-adlc__pin svg { display: block; }
.ui-adlc__row:hover .ui-adlc__pin, .ui-adlc__pin:focus-visible, .ui-adlc__pin[aria-pressed="true"] { opacity: 1; }
.ui-adlc__pin[aria-pressed="true"] { color: var(--ui-adlc-faint); }
.ui-adlc__pin:hover { background: color-mix(in srgb, var(--ui-adlc-ink) 6%, transparent); color: color-mix(in srgb, var(--ui-adlc-ink) 88%, transparent); }
.ui-adlc__pin[aria-pressed="true"]:hover { color: var(--ui-adlc-faint); }
@media (hover: none) { .ui-adlc__pin { opacity: 1; } }
.ui-adlc__empty {
  display: grid;
  place-items: center;
  min-height: 30px;
  margin: 2px 0;
  padding: 6px 10px;
  border-radius: var(--ui-adlc-r-sm);
  background: color-mix(in srgb, var(--ui-adlc-ink) 3%, transparent);
  color: var(--ui-adlc-faint);
  font-size: 12px;
  line-height: 16px;
  text-align: center;
}
@media (prefers-reduced-motion: reduce) {
  .ui-adlc__level, .ui-adlc__row, .ui-adlc__pin { transition: none; }
  .ui-adlc__roll[data-dir] { animation: none; }
}
`;
