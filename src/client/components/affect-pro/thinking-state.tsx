// Thinking State (affectUI Pro, rebuilt by hand from its public preview, clean style): an AI working panel with a live timer, the
// sources it searched and the thinking steps it reveals one by one.
"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/*
 * Header: a 3x3 pixel mark that ripples while thinking, "Thinking" shimmering with a live clock, then "Worked for 7s" as the pixels
 * settle. Below it a timeline: each step fades up, the line grows down to its node, the active step's square dot pulses and its
 * words shimmer. A search step pops its source chips in one by one (hover or focus shows the link as a tooltip; "+N more" opens
 * the rest). The last row is "Finished thinking" with a blue check that pops in and draws its tick. The header folds the steps.
 * The styles are injected below, so no extra files are needed.
 */

export type ThinkingSource = {
  label: string;
  /** Opens in a new tab; shown as the tooltip unless `tooltip` is set */
  href?: string;
  tooltip?: string;
  /** Favicon or app mark, drawn in a 14px tile */
  icon?: ReactNode;
};

export type ThinkingStep = {
  kind: "search" | "step";
  label: string;
  /** Said while the step is under way – defaults to "Searching" for a search labelled "Searched" */
  activeLabel?: string;
  sources?: ThinkingSource[];
  /** Hidden behind a "+N more" chip */
  moreSources?: ThinkingSource[];
};

export type ThinkingStateProps = {
  steps: ThinkingStep[];
  doneLabel?: string;
  stepMs?: number;
  loop?: boolean;
  onDone?: (seconds: number) => void;
  className?: string;
  /**
   * Friday: driven by a real run instead of the demo's timer. `live` while it works (every step shown, the last one active), its
   * clock from `since` (ms), `title` the words for the step under way in place of "Thinking"; done, `took` (ms) is its time.
   */
  live?: boolean;
  since?: number;
  took?: number;
  title?: string;
  /** Friday: the header line alone (the run's tool card under it holds the steps). */
  headOnly?: boolean;
};

const CHIP_FIRST = 120;
const CHIP_GAP = 160;
const MORE_GAP = 70;
const LOOP_MS = 4000;

const chipCount = (s: ThinkingStep) => (s.sources?.length ?? 0) + (s.moreSources?.length ? 1 : 0);
/** How long a step stays active: the pause, plus the time its chips take to pop in. */
const stepDuration = (s: ThinkingStep | undefined, stepMs: number) => {
  if (!s) return stepMs;
  const n = s.kind === "search" ? chipCount(s) : 0;
  return stepMs + (n ? CHIP_FIRST + CHIP_GAP * (n - 1) : 0);
};
const fmt = (secs: number) => (secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`);
const linkText = (href: string) => href.replace(/^[a-z]+:\/\//i, "").replace(/\/$/, "");

export function ThinkingState(props: ThinkingStateProps) {
  return props.live === undefined ? <DemoThinking {...props} /> : <LiveThinking {...props} live={props.live} />;
}

/** Friday's: a real run's state, no timers but the clock. */
function LiveThinking({ steps, live, since, took, title, headOnly, doneLabel = "Finished thinking", className }: ThinkingStateProps & { live: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(!headOnly);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [live]);
  const elapsed = Math.max(0, Math.round((now - (since ?? now)) / 1000));
  const secs = Math.max(0, Math.round((took ?? 0) / 1000));
  const words = title || "Thinking";
  const head = (
    <>
      <span className="ui-thinkc__mark" aria-hidden="true">
        {Array.from({ length: 9 }, (_, i) => (
          <i key={i} style={{ animationDelay: `${((i % 3) + Math.floor(i / 3)) * 120}ms` }} />
        ))}
      </span>
      {live ? (
        <span key={`t${words}`} className="ui-thinkc__title">
          <span className="ui-thinkc__shimmer" data-text={words}>
            {words}
          </span>
          {since !== undefined && <span className="ui-thinkc__time">{fmt(elapsed)}</span>}
        </span>
      ) : (
        <span key="d" className="ui-thinkc__title">
          Worked for {fmt(secs)}
        </span>
      )}
    </>
  );
  return (
    <div className={`ui-thinkc${className ? ` ${className}` : ""}`} data-done={!live || undefined} data-head-only={headOnly || undefined}>
      <style href="ui-thinking-state-clean" precedence="default">
        {css}
      </style>
      {headOnly ? (
        <div className="ui-thinkc__head" role="status">{head}</div>
      ) : (
        <>
          <button type="button" className="ui-thinkc__head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {head}
          </button>
          {open && (
            <ol className="ui-thinkc__list" aria-live="polite">
              {steps.map((st, i) => (
                <li key={i} className="ui-thinkc__step" data-active={(live && i === steps.length - 1) || undefined}>
                  <span className="ui-thinkc__label">{st.label}</span>
                </li>
              ))}
              {!live && <li className="ui-thinkc__step" data-final="">{doneLabel}</li>}
            </ol>
          )}
        </>
      )}
    </div>
  );
}

function DemoThinking({ steps, doneLabel = "Finished thinking", stepMs = 1300, loop = false, onDone, className }: ThinkingStateProps) {
  const [run, setRun] = useState(0);
  const [shown, setShown] = useState(() => Math.min(1, steps.length));
  const [done, setDone] = useState(false);
  const [open, setOpen] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const startRef = useRef(Date.now());
  const [secs, setSecs] = useState(0);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const countRef = useRef(steps.length);
  countRef.current = steps.length;
  const dur = stepDuration(steps[shown - 1], stepMs);

  // A live list can start empty: the first step shows as soon as there is one.
  useEffect(() => {
    if (shown === 0 && steps.length > 0) setShown(1);
  }, [shown, steps.length]);

  // Reveal the next step once the active one has had its time; after the last, finish.
  useEffect(() => {
    if (done || shown === 0) return;
    const t = setTimeout(() => {
      if (shown < countRef.current) setShown(shown + 1);
      else {
        const s = Math.round((Date.now() - startRef.current) / 1000);
        setSecs(s);
        setDone(true);
        onDoneRef.current?.(s);
      }
    }, dur);
    return () => clearTimeout(t);
  }, [shown, done, dur, run]);

  // The clock, while thinking.
  useEffect(() => {
    if (done) return;
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, [done, run]);

  useEffect(() => {
    if (!done || !loop) return;
    const t = setTimeout(() => {
      startRef.current = Date.now();
      setNow(Date.now());
      setShown(Math.min(1, steps.length));
      setDone(false);
      setRun((r) => r + 1);
    }, LOOP_MS);
    return () => clearTimeout(t);
  }, [done, loop, steps.length]);

  const elapsed = Math.max(0, Math.round((now - startRef.current) / 1000));
  const visible = steps.slice(0, shown);

  return (
    <div className={`ui-thinkc${className ? ` ${className}` : ""}`} data-done={done || undefined}>
      <style href="ui-thinking-state-clean" precedence="default">
        {css}
      </style>
      <button type="button" className="ui-thinkc__head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="ui-thinkc__mark" aria-hidden="true">
          {Array.from({ length: 9 }, (_, i) => (
            <i key={i} style={{ animationDelay: `${((i % 3) + Math.floor(i / 3)) * 120}ms` }} />
          ))}
        </span>
        {done ? (
          <span key={`d${run}`} className="ui-thinkc__title">
            Worked for {fmt(secs)}
          </span>
        ) : (
          <span key={`t${run}`} className="ui-thinkc__title">
            <span className="ui-thinkc__shimmer" data-text="Thinking">
              Thinking
            </span>
            <span className="ui-thinkc__time">{fmt(elapsed)}</span>
          </span>
        )}
        <span className="ui-thinkc__chevron" aria-hidden="true">
          <svg viewBox="0 0 16 16">
            <path d="M4.5 6.25 8 9.75l3.5-3.5" />
          </svg>
        </span>
      </button>
      <div className="ui-thinkc__body" data-open={open} inert={!open}>
        <div className="ui-thinkc__clip">
          <ol key={run} className="ui-thinkc__list" aria-live="polite">
            {visible.map((s, i) => (
              <Item key={i} step={s} active={!done && i === shown - 1} />
            ))}
            {done && (
              <li className="ui-thinkc__item" data-kind="done">
                <span className="ui-thinkc__node" aria-hidden="true">
                  <svg viewBox="0 0 16 16" className="ui-thinkc__check">
                    <circle cx="8" cy="8" r="6.5" />
                    <path d="M5.3 8.2l1.8 1.8 3.6-3.7" />
                  </svg>
                </span>
                <div className="ui-thinkc__content">
                  <span className="ui-thinkc__label" dir="auto">
                    {doneLabel}
                  </span>
                </div>
              </li>
            )}
          </ol>
        </div>
      </div>
    </div>
  );
}

function Item({ step, active }: { step: ThinkingStep; active: boolean }) {
  const search = step.kind === "search";
  const label = active ? step.activeLabel ?? (search && step.label === "Searched" ? "Searching" : step.label) : step.label;
  return (
    <li className="ui-thinkc__item" data-kind={step.kind} data-active={active || undefined}>
      <span className="ui-thinkc__node" aria-hidden="true">
        {search ? <GlobeSearch /> : <span className="ui-thinkc__dot" />}
      </span>
      <div className="ui-thinkc__content">
        <span className={`ui-thinkc__label${active ? " ui-thinkc__shimmer" : ""}`} data-text={label} dir="auto">
          {label}
        </span>
        {search && chipCount(step) > 0 && <Sources sources={step.sources ?? []} more={step.moreSources ?? []} />}
      </div>
    </li>
  );
}

function Sources({ sources, more }: { sources: ThinkingSource[]; more: ThinkingSource[] }) {
  const [all, setAll] = useState(false);
  return (
    <div className="ui-thinkc__sources">
      {sources.map((s, i) => (
        <Chip key={i} source={s} delay={CHIP_FIRST + CHIP_GAP * i} />
      ))}
      {all && more.map((s, i) => <Chip key={`m${i}`} source={s} delay={MORE_GAP * i} />)}
      {more.length > 0 && (
        <button
          type="button"
          className="ui-thinkc__source ui-thinkc__more"
          aria-expanded={all}
          style={{ animationDelay: `${CHIP_FIRST + CHIP_GAP * sources.length}ms` }}
          onClick={() => setAll((a) => !a)}
        >
          {all ? "Show less" : `+${more.length} more`}
        </button>
      )}
    </div>
  );
}

function Chip({ source, delay }: { source: ThinkingSource; delay: number }) {
  const tip = source.tooltip ?? (source.href ? linkText(source.href) : undefined);
  const style: CSSProperties = { animationDelay: `${delay}ms` };
  const inner = (
    <>
      {source.icon != null && <span className="ui-thinkc__favicon">{source.icon}</span>}
      <span className="ui-thinkc__source-label" dir="auto">
        {source.label}
      </span>
      {tip && (
        <span className="ui-thinkc__tip" aria-hidden="true">
          {tip}
        </span>
      )}
    </>
  );
  return source.href ? (
    <a className="ui-thinkc__source" href={source.href} target="_blank" rel="noreferrer" style={style} data-icon={source.icon != null || undefined}>
      {inner}
    </a>
  ) : (
    <span className="ui-thinkc__source" data-static="" style={style} data-icon={source.icon != null || undefined} title={source.tooltip}>
      {inner}
    </span>
  );
}

function GlobeSearch() {
  return (
    <svg viewBox="0 0 24 24" className="ui-thinkc__globe" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20.2 11.6A9 9 0 1 0 11.6 20.2" />
      <path d="M11.2 2.3c-2.6 2.4-3.9 5.3-3.9 8.9 0 2.8.8 5.3 2.4 7.4" />
      <path d="M11.2 2.3c2.3 2.1 3.6 4.6 3.9 7.6" />
      <path d="M2.6 9.6h16.8" />
      <circle cx="17.2" cy="17.2" r="3" />
      <path d="M19.4 19.4 21.5 21.5" />
    </svg>
  );
}

const css = `
.ui-thinkc {
  --ts-ink: var(--aui-ink, rgba(0, 0, 0, 0.88));
  --ts-text: var(--aui-muted, rgba(0, 0, 0, 0.61));
  --ts-dim: color-mix(in srgb, var(--ts-ink) 51%, transparent);
  --ts-faint: var(--aui-placeholder, rgba(0, 0, 0, 0.27));
  --ts-line: var(--aui-border, rgba(0, 0, 0, 0.08));
  --ts-wash: var(--aui-subtle, rgba(0, 0, 0, 0.03));
  --ts-accent: var(--aui-blue, rgba(0, 96, 226, 0.765));
  --ts-chip: var(--aui-surface, #ffffff);
  --ts-chip-shadow: 0 0 0 var(--hair) rgba(0, 0, 0, 0.06), 0 1px 1px -1px rgba(0, 0, 0, 0.1), 0 1px 2px 0 rgba(0, 0, 0, 0.05);
  --ts-more-ring: inset 0 0 0 var(--hair) rgba(0, 0, 0, 0.06);
  --ts-fav-ring: 0 0 0 var(--hair) rgba(0, 0, 0, 0.1);
  --ts-tip: var(--aui-overlay, #ffffff);
  --ts-tip-shadow: var(--aui-shadow-popover, 0 0 0 var(--hair) rgba(0, 0, 0, 0.08), 0 12px 28px -10px rgba(0, 0, 0, 0.16), 0 1px 2px 0 rgba(0, 0, 0, 0.05));
  --ts-shine: rgba(255, 255, 255, 0.82);
  --ts-focus: var(--aui-focus, rgba(0, 96, 226, 0.6));
  --ts-ease: cubic-bezier(0.22, 1, 0.36, 1);
  position: relative;
  width: 100%;
  max-width: 440px;
  font-family: var(--aui-font, Inter, InterVariable, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: 13px;
  line-height: 20px;
  color: var(--ts-ink);
}
.ui-thinkc *, .ui-thinkc *::before, .ui-thinkc *::after { box-sizing: border-box; }

/* Header */
.ui-thinkc__head {
  display: flex;
  align-items: center;
  gap: 10px;
  width: fit-content;
  max-width: 100%;
  height: 36px;
  margin: 0;
  padding: 0 8px;
  border: 0;
  border-radius: var(--aui-radius, 8px);
  background: transparent;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.ui-thinkc__head:focus-visible { outline: 2px solid var(--ts-focus); outline-offset: -2px; }
.ui-thinkc__mark {
  display: grid;
  grid-template-columns: repeat(3, 3px);
  grid-template-rows: repeat(3, 3px);
  gap: 1.5px;
  justify-content: center;
  align-content: center;
  flex: none;
  width: 16px;
  height: 16px;
}
.ui-thinkc__mark i {
  display: block;
  width: 3px;
  height: 3px;
  border-radius: 0.75px;
  background: var(--ts-accent);
  animation: ui-thinkc-pixel 1.2s linear infinite both;
}
.ui-thinkc[data-done] .ui-thinkc__mark i { animation: ui-thinkc-settle 420ms linear 1 both; }
.ui-thinkc__title {
  display: flex;
  gap: 8px;
  min-width: 0;
  font-weight: 500;
  white-space: nowrap;
  transition: color 0.16s;
  animation: ui-thinkc-in 420ms linear 1 both;
}
.ui-thinkc__head:hover .ui-thinkc__title { color: var(--ts-dim); }
.ui-thinkc__time { font-weight: 400; color: var(--ts-faint); font-variant-numeric: tabular-nums; }
.ui-thinkc__chevron {
  display: grid;
  place-items: center;
  flex: none;
  width: 16px;
  height: 16px;
  margin-left: -4px;
  color: var(--ts-dim);
  opacity: 0;
  transition: opacity 0.16s;
}
.ui-thinkc__head:hover .ui-thinkc__chevron, .ui-thinkc__head:focus-visible .ui-thinkc__chevron { opacity: 0.6; }
.ui-thinkc__chevron svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.1;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.26s var(--ts-ease);
}
.ui-thinkc__head[aria-expanded="false"] .ui-thinkc__chevron svg { transform: rotate(-90deg); }

/* Shimmer: the words in a dim ink with a bright band sweeping across them */
.ui-thinkc__shimmer { position: relative; display: inline-block; color: var(--ts-dim); }
.ui-thinkc__shimmer::after {
  content: attr(data-text) / "";
  position: absolute;
  inset: 0;
  white-space: inherit;
  color: transparent;
  background-image: linear-gradient(90deg, transparent 38%, var(--ts-shine) 50%, transparent 62%);
  background-size: 300% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  pointer-events: none;
  animation: ui-thinkc-sweep 1.6s linear infinite;
}

/* Steps */
.ui-thinkc__body {
  display: grid;
  grid-template-rows: 1fr;
  transition: grid-template-rows 0.36s var(--ts-ease), opacity 0.26s;
}
.ui-thinkc__body[data-open="false"] { grid-template-rows: 0fr; opacity: 0; }
.ui-thinkc__clip { min-height: 0; overflow: hidden; }
.ui-thinkc__list { margin: 0; padding: 8px 8px 0; list-style: none; }
.ui-thinkc__item {
  position: relative;
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr);
  gap: 10px;
  padding-bottom: 12px;
  animation: ui-thinkc-in 520ms linear 1 both;
}
.ui-thinkc__item:not(:last-child)::before {
  content: "";
  position: absolute;
  top: 22px;
  bottom: 2px;
  left: 7.5px;
  width: 1px;
  background: var(--ts-line);
  transform-origin: top;
  animation: ui-thinkc-line 520ms linear 1 both;
}
.ui-thinkc__node { display: grid; place-items: center; height: 20px; }
.ui-thinkc__globe { width: 16px; height: 16px; stroke: var(--ts-dim); stroke-width: 1.6; }
.ui-thinkc__dot {
  display: block;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--ts-faint);
  transition: background-color 0.3s, border-radius 0.3s;
}
.ui-thinkc__item[data-active] .ui-thinkc__dot {
  width: 6px;
  height: 6px;
  border-radius: 1.5px;
  background: var(--ts-accent);
  animation: ui-thinkc-pulse 1s infinite;
}
.ui-thinkc__content { min-width: 0; }
.ui-thinkc__label {
  position: relative;
  display: inline-block;
  max-width: 100%;
  white-space: pre-line;
  color: var(--ts-text);
  transition: color 0.3s;
}
.ui-thinkc__label.ui-thinkc__shimmer { color: var(--ts-dim); }
.ui-thinkc__item[data-kind="done"] .ui-thinkc__label { color: var(--ts-ink); font-weight: 500; }
.ui-thinkc__check { width: 16px; height: 16px; animation: ui-thinkc-pop 460ms linear 1 both; }
.ui-thinkc__check circle { fill: var(--ts-accent); }
.ui-thinkc__check path {
  fill: none;
  stroke: #ffffff;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 9;
  stroke-dashoffset: 9;
  animation: ui-thinkc-draw 360ms linear 180ms 1 forwards;
}

/* Sources */
.ui-thinkc__sources { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; padding: 1px 0 2px; }
.ui-thinkc__source {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  height: 26px;
  margin: 0;
  padding: 0 8px;
  border: 0;
  border-radius: var(--aui-radius-sm, 6px);
  background: var(--ts-chip);
  box-shadow: var(--ts-chip-shadow);
  font: inherit;
  font-size: 12px;
  line-height: 16px;
  color: var(--ts-ink);
  text-decoration: none;
  cursor: pointer;
  transition: background-color 0.16s, color 0.16s;
  animation: ui-thinkc-chip 420ms linear 1 both;
}
.ui-thinkc__source[data-icon] { padding-left: 6px; }
.ui-thinkc__source[data-static] { cursor: default; }
.ui-thinkc__source:not([data-static]):hover { background: color-mix(in srgb, var(--ts-ink) 3.4%, var(--ts-chip)); }
.ui-thinkc__source:focus-visible { outline: 2px solid var(--ts-focus); outline-offset: 1px; }
.ui-thinkc__more { background: transparent; box-shadow: var(--ts-more-ring); color: var(--ts-text); font-weight: 500; }
.ui-thinkc__more:hover { background: var(--ts-wash); color: var(--ts-ink); }
.ui-thinkc__favicon {
  display: grid;
  place-items: center;
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 4px;
  box-shadow: var(--ts-fav-ring);
  overflow: hidden;
}
.ui-thinkc__favicon > * { display: block; width: 14px; height: 14px; }
.ui-thinkc__source-label { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ui-thinkc__tip {
  position: absolute;
  bottom: 32px;
  left: 50%;
  z-index: 2;
  width: max-content;
  max-width: 320px;
  padding: 4px 8px;
  border-radius: var(--aui-radius-sm, 6px);
  background: var(--ts-tip);
  box-shadow: var(--ts-tip-shadow);
  color: var(--ts-text);
  font-weight: 400;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
  opacity: 0;
  transform: translate(-50%, 4px);
  transition: opacity 0.14s, transform 0.2s var(--ts-ease);
}
.ui-thinkc__source:hover .ui-thinkc__tip, .ui-thinkc__source:focus-visible .ui-thinkc__tip { opacity: 1; transform: translate(-50%, 0); }

@keyframes ui-thinkc-in {
  from { opacity: 0; transform: translateY(6px); filter: blur(3px); animation-timing-function: var(--ts-ease); }
  to { opacity: 1; transform: none; filter: none; }
}
@keyframes ui-thinkc-line {
  from { transform: scaleY(0); animation-timing-function: var(--ts-ease); }
  to { transform: scaleY(1); }
}
@keyframes ui-thinkc-chip {
  from { opacity: 0; transform: translateY(4px) scale(0.92); animation-timing-function: var(--ts-ease); }
  to { opacity: 1; transform: none; }
}
@keyframes ui-thinkc-pixel {
  0%, 100% { opacity: 1; animation-timing-function: ease-in-out; }
  50% { opacity: 0.2; animation-timing-function: ease-in-out; }
}
@keyframes ui-thinkc-settle {
  from { opacity: 0.2; transform: scale(0.6); animation-timing-function: var(--ts-ease); }
  to { opacity: 1; transform: none; }
}
@keyframes ui-thinkc-sweep {
  from { background-position: 100% 0; }
  to { background-position: 0% 0; }
}
@keyframes ui-thinkc-pulse {
  0%, 100% { opacity: 1; transform: none; animation-timing-function: ease-in-out; }
  50% { opacity: 0.45; transform: scale(0.7); animation-timing-function: ease-in-out; }
}
@keyframes ui-thinkc-pop {
  0% { transform: scale(0.5); animation-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1); }
  60% { transform: scale(1.12); animation-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1); }
  100% { transform: scale(1); }
}
@keyframes ui-thinkc-draw {
  from { stroke-dashoffset: 9; animation-timing-function: var(--ts-ease); }
  to { stroke-dashoffset: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .ui-thinkc *, .ui-thinkc *::before, .ui-thinkc *::after {
    animation-duration: 1ms !important;
    animation-delay: 0ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 1ms !important;
  }
  .ui-thinkc__shimmer::after { display: none; }
  .ui-thinkc__check path { stroke-dashoffset: 0; }
}

/* Dark mode: follows a .dark class or data-theme="dark" on any ancestor, e.g. <html> */
:where(.dark, [data-theme="dark"]) .ui-thinkc {
  --ts-ink: var(--aui-ink, rgba(255, 255, 255, 0.9));
  --ts-text: var(--aui-muted, rgba(255, 255, 255, 0.62));
  --ts-faint: var(--aui-placeholder, rgba(255, 255, 255, 0.3));
  --ts-line: var(--aui-border, rgba(255, 255, 255, 0.1));
  --ts-wash: var(--aui-subtle, rgba(255, 255, 255, 0.04));
  --ts-accent: var(--aui-blue, #4fb0fe);
  --ts-chip: var(--aui-surface, #1c1c1e);
  --ts-chip-shadow: 0 0 0 var(--hair) rgba(255, 255, 255, 0.1), 0 1px 2px 0 rgba(0, 0, 0, 0.4);
  --ts-more-ring: inset 0 0 0 var(--hair) rgba(255, 255, 255, 0.08);
  --ts-fav-ring: 0 0 0 var(--hair) rgba(255, 255, 255, 0.14);
  --ts-tip: var(--aui-overlay, #232326);
  --ts-tip-shadow: var(--aui-shadow-popover, 0 0 0 var(--hair) rgba(255, 255, 255, 0.12), 0 12px 28px -10px rgba(0, 0, 0, 0.6));
  --ts-shine: #ffffff;
  --ts-focus: var(--aui-focus, rgba(77, 141, 255, 0.8));
}
`;
