// Agent Plan (affectUI Pro, rebuilt by hand from its public preview, clean style): an agent's step-by-step plan to review (rename, drag or Alt+arrow to reorder, remove, add) and then watch run, with live timers, a filling progress line and Retry from a failed step.
"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";

/*
 * One self-contained file, the clean style. Draft: a white card with a hairline, "Plan · N steps" and the estimate over the title,
 * the numbered steps (hairline-ring numbers, name, detail line and a mono tool chip), a grip and an x that show on hover or keyboard
 * focus, an "Add step" row, and a footer with Cancel and Run plan. Running: the grip column glides away, the numbers turn into a
 * ray spinner and then a blue check that draws itself, the line between numbers fills segment by segment, each step gets its time
 * on the right, Add step folds away and the footer swaps to "Running · 2 of 5" with a shimmer and the elapsed time, then
 * "Stopped · step 4 failed" or "Done in 14s" with Run again. Friday's rule: the "Drag to reorder · double-click to rename" helper
 * line of the preview is left out (the same words stay for screen readers).
 */

export type PlanStepStatus = "pending" | "active" | "done" | "failed";

export type PlanStep = {
  /** Stable id: reorder animations, timers and announcements follow it, not the index */
  id: string;
  title: string;
  /** One line under the title */
  detail?: string;
  /** Tool the step calls, shown as a mono chip, e.g. "db.query" */
  tool?: string;
  /** Leave out in review; "pending" | "active" | "done" | "failed" while running */
  status?: PlanStepStatus;
  /** How long the step took, in ms (or a ready string like "1.3s"); leave out to have it measured from when it turned active */
  duration?: number | string;
  /** Shown in red under a failed step */
  error?: string;
};

export type AgentPlanStatus = "draft" | "running" | "done";

export type AgentPlanProps = {
  /** Controlled steps; pair with onChange */
  steps?: PlanStep[];
  /** Initial steps when uncontrolled; edits are kept inside the component */
  defaultSteps?: PlanStep[];
  /** Review and edit, executing, or finished. Editing is only possible in draft */
  status?: AgentPlanStatus;
  /** Every edit during review: rename, remove, reorder, add */
  onChange?: (steps: PlanStep[]) => void;
  /** "Run plan" pressed, with the steps in their final order; also shows "Run again" once done */
  onRun?: (steps: PlanStep[]) => void;
  /** Shows a Cancel button next to Run plan */
  onCancel?: () => void;
  /** Shows "Retry from here" under failed steps */
  onRetry?: (stepId: string) => void;
  /** The goal of the plan: the heading and the list's label */
  title?: string;
  /** Estimated run time shown in review, e.g. "~2 min" */
  estimate?: string;
  className?: string;
};

const EMPTY: PlanStep[] = [];
let seq = 0;
const newId = () => `step-${Date.now().toString(36)}-${(seq++).toString(36)}`;

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function fmtStep(d: number | string | undefined) {
  if (d == null) return "";
  if (typeof d === "string") return d;
  const s = Math.max(0, d) / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  return `${Math.floor(s / 60)}m ${Math.floor(s % 60)}s`;
}
function fmtWhole(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
const parseMs = (d: number | string | undefined) => {
  if (typeof d === "number") return d;
  if (typeof d !== "string") return 0;
  const m = /^\s*(?:(\d+)m)?\s*(?:([\d.]+)s)?\s*$/.exec(d);
  return m ? (Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 1000 : 0;
};

const ListIcon = () => (
  <svg viewBox="0 0 16 16">
    <path d="M6.5 4.5h7M6.5 8h7M6.5 11.5h7" />
    <circle className="ui-plc__dot" cx="3.25" cy="4.5" r=".6" />
    <circle className="ui-plc__dot" cx="3.25" cy="8" r=".6" />
    <circle className="ui-plc__dot" cx="3.25" cy="11.5" r=".6" />
  </svg>
);
const Spinner = () => (
  <svg className="ui-plc__spinner" viewBox="0 0 16 16">
    {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
      <line key={i} x1="8" y1="1.75" x2="8" y2="4.75" transform={`rotate(${i * 45} 8 8)`} style={{ animationDelay: `${(i - 8) * 100}ms` }} />
    ))}
  </svg>
);
const RetryIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M13 8a5 5 0 1 1-1.6-3.7" />
    <path d="M13 3v2.6h-2.6" />
  </svg>
);

type Drag = { id: string; from: number; to: number; startY: number; tops: number[]; heights: number[]; ids: string[] };

export function AgentPlan({
  steps: stepsProp,
  defaultSteps = EMPTY,
  status = "draft",
  onChange,
  onRun,
  onCancel,
  onRetry,
  title,
  estimate,
  className,
}: AgentPlanProps) {
  const [inner, setInner] = useState<PlanStep[]>(defaultSteps);
  const steps = stepsProp ?? inner;
  const draft = status === "draft";
  const hintId = useId();

  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(() => new Set());
  const [entering, setEntering] = useState<ReadonlySet<string>>(() => new Set());
  const [dragId, setDragId] = useState<string | null>(null);
  const [adding, setAdding] = useState("");
  const [say, setSay] = useState("");
  const [, setTick] = useState(0);

  const latest = useRef(steps);
  latest.current = steps;
  const items = useRef(new Map<string, HTMLLIElement>());
  const flipFrom = useRef<Map<string, number> | null>(null);
  const lastTops = useRef(new Map<string, number>());
  const lastOrder = useRef(steps.map((s) => s.id).join("\n"));
  const refocus = useRef<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const editRef = useRef<{ id: string; value: string } | null>(null);
  editRef.current = editing;
  const addRef = useRef<HTMLInputElement>(null);

  const commit = useCallback(
    (next: PlanStep[]) => {
      if (stepsProp === undefined) setInner(next);
      onChange?.(next);
    },
    [stepsProp, onChange],
  );

  // Visual tops (transforms included) right before an internal reorder, so the glide starts where the eye is.
  const snapshot = () => {
    const m = new Map<string, number>();
    items.current.forEach((el, id) => m.set(id, el.getBoundingClientRect().top));
    return m;
  };
  const flip = (from: Map<string, number>) => {
    const els = [...items.current.entries()];
    for (const [, el] of els) {
      el.style.transition = "none";
      el.style.transform = "";
    }
    if (reduced()) {
      for (const [, el] of els) el.style.transition = "";
      return;
    }
    const moved: HTMLLIElement[] = [];
    for (const [id, el] of els) {
      const was = from.get(id);
      if (was == null) continue;
      const dy = was - el.getBoundingClientRect().top;
      if (Math.abs(dy) < 0.5) continue;
      el.style.transform = `translateY(${dy}px)`;
      moved.push(el);
    }
    void document.body.offsetHeight;
    for (const [, el] of els) el.style.transition = "";
    for (const el of moved) el.style.transform = "";
  };

  const order = steps.map((s) => s.id).join("\n");
  useLayoutEffect(() => {
    if (order !== lastOrder.current) {
      const prevIds = lastOrder.current.split("\n").sort().join("\n");
      const sameSet = prevIds === order.split("\n").sort().join("\n");
      const from = flipFrom.current ?? (sameSet ? lastTops.current : null);
      if (from && sameSet) flip(from);
      lastOrder.current = order;
    }
    flipFrom.current = null;
    if (refocus.current) {
      items.current.get(refocus.current)?.focus({ preventScroll: true });
      refocus.current = null;
    }
    const m = new Map<string, number>();
    items.current.forEach((el, id) => m.set(id, el.getBoundingClientRect().top));
    lastTops.current = m;
  });

  const announce = (msg: string) => setSay((s) => (s === msg ? `${msg} ` : msg));

  const move = (id: string, to: number) => {
    const cur = latest.current;
    const from = cur.findIndex((s) => s.id === id);
    if (from < 0 || to < 0 || to >= cur.length || to === from) return false;
    const next = cur.slice();
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    flipFrom.current = snapshot();
    commit(next);
    announce(`Moved “${it.title}” to position ${to + 1} of ${next.length}`);
    return true;
  };

  const remove = (id: string) => {
    const cur = latest.current;
    const i = cur.findIndex((s) => s.id === id);
    if (i < 0 || removing.has(id)) return;
    const it = cur[i];
    const el = items.current.get(id);
    const nextFocus = cur[i + 1]?.id ?? cur[i - 1]?.id ?? null;
    if (el && document.activeElement && el.contains(document.activeElement)) {
      if (nextFocus) items.current.get(nextFocus)?.focus({ preventScroll: true });
      else addRef.current?.focus();
    }
    const done = () => {
      setRemoving((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
      commit(latest.current.filter((s) => s.id !== id));
      announce(`Removed “${it.title}”`);
    };
    if (!el || reduced()) return done();
    el.style.height = `${el.offsetHeight}px`;
    void el.offsetHeight;
    setRemoving((s) => new Set(s).add(id));
    window.setTimeout(done, 280);
  };

  const add = () => {
    const t = adding.trim();
    if (!t) return;
    const id = newId();
    const next = [...latest.current, { id, title: t }];
    commit(next);
    setAdding("");
    setEntering((s) => new Set(s).add(id));
    window.setTimeout(
      () =>
        setEntering((s) => {
          const n = new Set(s);
          n.delete(id);
          return n;
        }),
      420,
    );
    announce(`Added “${t}” as step ${next.length}`);
  };

  const saveEdit = () => {
    const ed = editRef.current;
    if (!ed) return;
    editRef.current = null;
    const { id, value } = ed;
    setEditing(null);
    const t = value.trim();
    const it = latest.current.find((s) => s.id === id);
    if (!it || !t || t === it.title) return;
    commit(latest.current.map((s) => (s.id === id ? { ...s, title: t } : s)));
    announce(`Renamed to “${t}”`);
  };

  const onStepKey = (e: KeyboardEvent<HTMLLIElement>, s: PlanStep, i: number) => {
    if (!draft || e.target !== e.currentTarget) return;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const to = i + (e.key === "ArrowUp" ? -1 : 1);
      if (e.altKey) {
        if (move(s.id, to)) refocus.current = s.id;
      } else {
        const t = steps[to];
        if (t) items.current.get(t.id)?.focus();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      setEditing({ id: s.id, value: s.title });
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      remove(s.id);
    }
  };

  // Drag: the grip is pointer-only (Alt+arrows do the same from the keyboard). The dragged step follows the pointer, the others
  // slide aside by its height with the CSS transform transition, and the drop settles with the same FLIP glide as any reorder.
  const onGripDown = (e: ReactPointerEvent<HTMLSpanElement>, id: string) => {
    if (!draft || e.button !== 0) return;
    e.preventDefault();
    const ids = latest.current.map((s) => s.id);
    const els = ids.map((x) => items.current.get(x));
    if (els.some((x) => !x)) return;
    drag.current = {
      id,
      from: ids.indexOf(id),
      to: ids.indexOf(id),
      startY: e.clientY,
      ids,
      tops: els.map((x) => x!.offsetTop),
      heights: els.map((x) => x!.offsetHeight),
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragId(id);
  };
  const onGripMove = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const d = drag.current;
    if (!d) return;
    const { from, tops, heights, ids } = d;
    const last = ids.length - 1;
    const min = tops[0] - tops[from];
    const max = tops[last] + heights[last] - tops[from] - heights[from];
    const dy = Math.min(max, Math.max(min, e.clientY - d.startY));
    const mid = tops[from] + heights[from] / 2 + dy;
    let to = 0;
    ids.forEach((_, j) => {
      if (j !== from && tops[j] + heights[j] / 2 < mid) to++;
    });
    d.to = to;
    ids.forEach((x, j) => {
      const el = items.current.get(x);
      if (!el) return;
      if (j === from) el.style.transform = `translateY(${dy}px)`;
      else if (from < to && j > from && j <= to) el.style.transform = `translateY(${-heights[from]}px)`;
      else if (to < from && j >= to && j < from) el.style.transform = `translateY(${heights[from]}px)`;
      else el.style.transform = "";
    });
  };
  const onGripUp = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setDragId(null);
    if (d.to !== d.from) move(d.id, d.to);
    else flip(snapshot());
  };

  // Timers: each step measured from when it turned active, the run from when status turned "running".
  const clock = useRef({ runStart: 0, runEnd: 0, was: status as AgentPlanStatus, starts: new Map<string, number>(), took: new Map<string, number>() });
  const c = clock.current;
  const now = Date.now();
  if (status === "running" && c.was !== "running") {
    c.runStart = now;
    c.runEnd = 0;
    c.starts.clear();
    c.took.clear();
  }
  if (status === "done" && c.was !== "done") c.runEnd = now;
  c.was = status;
  for (const s of steps) {
    const st = s.status ?? "pending";
    if (st === "active" && !c.starts.has(s.id)) c.starts.set(s.id, now);
    else if ((st === "done" || st === "failed") && c.starts.has(s.id) && !c.took.has(s.id)) c.took.set(s.id, now - c.starts.get(s.id)!);
    else if (st === "pending") {
      c.starts.delete(s.id);
      c.took.delete(s.id);
    }
  }

  const failedAt = steps.findIndex((s) => s.status === "failed");
  const activeAt = steps.findIndex((s) => s.status === "active");
  const doneN = steps.filter((s) => s.status === "done").length;
  const phase = draft ? "draft" : status === "done" ? "done" : failedAt >= 0 && activeAt < 0 ? "failed" : "running";
  const ticking = phase === "running";

  useEffect(() => {
    if (!ticking) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 100);
    return () => window.clearInterval(t);
  }, [ticking]);

  const total = c.runStart && c.runEnd ? c.runEnd - c.runStart : steps.reduce((n, s) => n + (parseMs(s.duration) || c.took.get(s.id) || 0), 0);
  const doneLabel = total > 0 ? `Done in ${fmtWhole(total)}` : "Done";

  // Finished and failed steps are announced, and the finished run.
  const prevStates = useRef(new Map<string, PlanStepStatus>());
  const prevStatus = useRef(status);
  useEffect(() => {
    const prev = prevStates.current;
    let msg = "";
    for (const s of steps) {
      const st = s.status ?? "pending";
      if (!draft && prev.get(s.id) !== st) {
        if (st === "done") msg = `“${s.title}” done`;
        if (st === "failed") msg = `“${s.title}” failed`;
      }
    }
    prevStates.current = new Map(steps.map((s) => [s.id, s.status ?? "pending"]));
    if (status === "done" && prevStatus.current !== "done") msg = doneLabel;
    prevStatus.current = status;
    if (msg) announce(msg);
  }, [steps, draft, status]);

  const runN = activeAt >= 0 ? activeAt + 1 : Math.min(steps.length, doneN + 1);

  const timeOf = (s: PlanStep): string => {
    const st = s.status ?? "pending";
    if (st === "active") return fmtStep(s.duration ?? now - (c.starts.get(s.id) ?? now));
    if (st === "done") return fmtStep(s.duration ?? c.took.get(s.id));
    return "";
  };

  const stateWord: Record<PlanStepStatus, string> = { pending: "Pending", active: "Running", done: "Done", failed: "Failed" };

  return (
    <div className={`ui-plc${className ? ` ${className}` : ""}`} data-status={status}>
      <style href="ui-agent-plan-clean" precedence="default">
        {css}
      </style>
      <div className="ui-plc__card">
        <div className="ui-plc__head">
          <div className="ui-plc__meta">
            <span className="ui-plc__state">
              <span className="ui-plc__state-icon" aria-hidden="true">
                <ListIcon />
              </span>
              <span>
                Plan · {steps.length} step{steps.length === 1 ? "" : "s"}
              </span>
            </span>
            {estimate && draft && (
              <span className="ui-plc__estimate" title={estimate}>
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <circle cx="8" cy="8" r="6" />
                  <path d="M8 5v3.2l2 1.3" />
                </svg>
                <span>
                  <span className="ui-plc__sr">Estimated time </span>
                  {estimate}
                </span>
              </span>
            )}
          </div>
          {title && (
            <h3 className="ui-plc__title" dir="auto">
              {title}
            </h3>
          )}
        </div>

        <p id={hintId} className="ui-plc__sr">
          Press Enter to rename, Alt plus arrow keys to move, Delete to remove. Drag to reorder.
        </p>
        <ol className="ui-plc__list" aria-label={title ? `Plan: ${title}` : "Plan"}>
          {steps.map((s, i) => {
            const st = draft ? undefined : (s.status ?? "pending");
            const isEditing = draft && editing?.id === s.id;
            const time = draft ? "" : timeOf(s);
            return (
              <li
                key={s.id}
                ref={(el) => {
                  if (el) items.current.set(s.id, el);
                  else items.current.delete(s.id);
                }}
                className="ui-plc__step"
                data-step={st}
                data-dragging={dragId === s.id || undefined}
                data-removing={removing.has(s.id) || undefined}
                data-enter={entering.has(s.id) || undefined}
                tabIndex={draft ? 0 : undefined}
                aria-describedby={draft ? hintId : undefined}
                aria-current={st === "active" ? "step" : undefined}
                onKeyDown={(e) => onStepKey(e, s, i)}
              >
                {draft && (
                  <span
                    className="ui-plc__grip"
                    aria-hidden="true"
                    title="Drag to reorder"
                    onPointerDown={(e) => onGripDown(e, s.id)}
                    onPointerMove={onGripMove}
                    onPointerUp={onGripUp}
                    onPointerCancel={onGripUp}
                  >
                    <svg viewBox="0 0 16 16">
                      <circle cx="6" cy="4" r="1.1" />
                      <circle cx="10" cy="4" r="1.1" />
                      <circle cx="6" cy="8" r="1.1" />
                      <circle cx="10" cy="8" r="1.1" />
                      <circle cx="6" cy="12" r="1.1" />
                      <circle cx="10" cy="12" r="1.1" />
                    </svg>
                  </span>
                )}
                <span className="ui-plc__marker" aria-hidden="true">
                  {st === "active" ? (
                    <Spinner key="spin" />
                  ) : st === "done" ? (
                    <svg key="done" viewBox="0 0 16 16" className="ui-plc__mark">
                      <path d="M4.2 8.4 6.8 11l5-5.6" pathLength={1} className="ui-plc__draw" />
                    </svg>
                  ) : st === "failed" ? (
                    <svg key="fail" viewBox="0 0 16 16" className="ui-plc__mark">
                      <path d="M8 4.2v4.4M8 11.6h.01" />
                    </svg>
                  ) : (
                    <span className="ui-plc__num">{i + 1}</span>
                  )}
                </span>
                <div className="ui-plc__main">
                  {isEditing ? (
                    <input
                      className="ui-plc__edit"
                      dir="auto"
                      aria-label={`Rename step ${i + 1}`}
                      value={editing.value}
                      autoFocus
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setEditing({ id: s.id, value: e.currentTarget.value })}
                      onBlur={saveEdit}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          refocus.current = s.id;
                          saveEdit();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          editRef.current = null;
                          refocus.current = s.id;
                          setEditing(null);
                        }
                      }}
                    />
                  ) : (
                    <span className="ui-plc__name" dir="auto" onDoubleClick={draft ? () => setEditing({ id: s.id, value: s.title }) : undefined}>
                      {s.title}
                    </span>
                  )}
                  {(s.detail || s.tool) && (
                    <span className="ui-plc__sub">
                      {s.detail && (
                        <span className="ui-plc__detail" dir="auto">
                          {s.detail}
                        </span>
                      )}
                      {s.tool && (
                        <code className="ui-plc__tool" title={s.tool}>
                          {s.tool}
                        </code>
                      )}
                    </span>
                  )}
                  {st && <span className="ui-plc__sr">, {stateWord[st]}</span>}
                  {st === "failed" && (s.error || onRetry) && (
                    <span className="ui-plc__fail">
                      {s.error && (
                        <span className="ui-plc__error" dir="auto">
                          {s.error}
                        </span>
                      )}
                      {onRetry && (
                        <button type="button" className="ui-plc__btn ui-plc__btn--secondary ui-plc__retry" onClick={() => onRetry(s.id)}>
                          <RetryIcon />
                          Retry from here
                        </button>
                      )}
                    </span>
                  )}
                </div>
                <span className="ui-plc__aside">
                  {draft ? (
                    <button type="button" className="ui-plc__remove" aria-label={`Remove step ${i + 1}: ${s.title}`} tabIndex={isEditing ? -1 : 0} onClick={() => remove(s.id)}>
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
                      </svg>
                    </button>
                  ) : (
                    time && (
                      <span key={st} className="ui-plc__time" data-live={st === "active" || undefined}>
                        {time}
                      </span>
                    )
                  )}
                </span>
                {i < steps.length - 1 && <span className="ui-plc__rail" aria-hidden="true" />}
              </li>
            );
          })}
        </ol>

        <div className="ui-plc__tail" inert={!draft}>
          <div className="ui-plc__tail-inner">
            <label className="ui-plc__add">
              <span className="ui-plc__add-icon" aria-hidden="true">
                <svg viewBox="0 0 16 16">
                  <path d="M8 4.5v7M4.5 8h7" />
                </svg>
              </span>
              <input
                ref={addRef}
                placeholder="Add step"
                aria-label="Add a step at the end"
                enterKeyHint="done"
                value={adding}
                onChange={(e) => setAdding(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    add();
                  }
                }}
              />
            </label>
          </div>
        </div>

        <div className="ui-plc__foot" data-phase={phase}>
          {phase === "draft" ? (
            (onCancel || onRun) && (
              <span key="draft" className="ui-plc__actions">
                {onCancel && (
                  <button type="button" className="ui-plc__btn ui-plc__btn--secondary" onClick={onCancel}>
                    Cancel
                  </button>
                )}
                <button type="button" className="ui-plc__btn ui-plc__btn--primary ui-plc__run" onClick={() => onRun?.(latest.current)}>
                  Run plan
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M5.5 3.8v8.4L12 8z" />
                  </svg>
                </button>
              </span>
            )
          ) : phase === "running" ? (
            <>
              <span key="running" className="ui-plc__status">
                <span className="ui-plc__status-icon" aria-hidden="true">
                  <Spinner />
                </span>
                <span className="ui-plc__status-label ui-plc__shimmer" data-text={`Running · ${runN} of ${steps.length}`}>
                  Running · {runN} of {steps.length}
                </span>
              </span>
              {c.runStart > 0 && <span className="ui-plc__elapsed">{fmtWhole(now - c.runStart)}</span>}
            </>
          ) : phase === "failed" ? (
            <span key="failed" className="ui-plc__status">
              <span className="ui-plc__status-icon" aria-hidden="true">
                <svg viewBox="0 0 16 16" className="ui-plc__badge">
                  <circle cx="8" cy="8" r="7" />
                  <path d="M8 4.8v3.8M8 11.2h.01" />
                </svg>
              </span>
              <span className="ui-plc__status-label">Stopped · step {failedAt + 1} failed</span>
            </span>
          ) : (
            <>
              <span key="done" className="ui-plc__status">
                <span className="ui-plc__status-icon" aria-hidden="true">
                  <svg viewBox="0 0 16 16" className="ui-plc__badge">
                    <circle cx="8" cy="8" r="7" />
                    <path d="M5.2 8.2 7.1 10l3.7-4" pathLength={1} className="ui-plc__draw" />
                  </svg>
                </span>
                <span className="ui-plc__status-label">{doneLabel}</span>
              </span>
              {onRun && (
                <span className="ui-plc__actions">
                  <button type="button" className="ui-plc__btn ui-plc__btn--secondary ui-plc__again" onClick={() => onRun(latest.current)}>
                    <RetryIcon />
                    Run again
                  </button>
                </span>
              )}
            </>
          )}
        </div>
      </div>
      <p className="ui-plc__sr" role="status" aria-live="polite">
        {say}
      </p>
    </div>
  );
}

const css = `
.ui-plc {
  --plc-ink: var(--aui-ink, rgba(0, 0, 0, .88));
  --plc-muted: var(--aui-muted, rgba(0, 0, 0, .45));
  --plc-soft: color-mix(in srgb, var(--aui-ink, rgba(0, 0, 0, .88)) 70%, transparent);
  --plc-faint: var(--aui-placeholder, rgba(0, 0, 0, .27));
  --plc-surface: var(--aui-surface, #fff);
  --plc-line: var(--aui-border, rgba(0, 0, 0, .07));
  --plc-ring: var(--aui-border-strong, rgba(0, 0, 0, .1));
  --plc-fill: var(--aui-subtle, rgba(0, 0, 0, .043));
  --plc-hover: color-mix(in srgb, var(--aui-ink, #000) 3%, transparent);
  --plc-blue: var(--aui-blue, rgba(0, 96, 226, .765));
  --plc-red: var(--aui-red, rgb(240, 68, 56));
  --plc-red-soft: color-mix(in srgb, var(--aui-red, rgb(240, 68, 56)) 10%, transparent);
  --plc-focus: var(--aui-focus, rgba(0, 96, 226, .7));
  --plc-ease: var(--aui-ease, cubic-bezier(.22, 1, .36, 1));
  --plc-r: var(--aui-radius-sm, 6px);
  --plc-raise: var(--aui-shadow-card, 0 0 0 var(--hair) rgba(0, 0, 0, .06), 0 1px 1px -1px rgba(0, 0, 0, .1), 0 1px 2px rgba(0, 0, 0, .05));
  width: 100%;
  max-width: 440px;
  font-family: var(--aui-font, Inter, InterVariable, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: 13px;
  line-height: 20px;
  color: var(--plc-ink);
  -webkit-font-smoothing: antialiased;
}
.ui-plc *, .ui-plc *::before, .ui-plc *::after { box-sizing: border-box; }
.ui-plc svg { display: block; width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.1; stroke-linecap: round; stroke-linejoin: round; }
.ui-plc__sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }

.ui-plc__card { position: relative; background: var(--plc-surface); border-radius: var(--aui-radius-lg, 10px); box-shadow: var(--plc-raise); }

.ui-plc__head { display: grid; gap: 4px; padding: 16px 16px 10px; }
.ui-plc__meta { display: flex; align-items: center; gap: 10px; min-width: 0; font-size: 12px; line-height: 16px; color: var(--plc-muted); }
.ui-plc__state, .ui-plc__estimate { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.ui-plc__state-icon .ui-plc__dot { fill: currentColor; }
.ui-plc__estimate { margin-left: auto; }
.ui-plc__title { margin: 0; font-size: 15px; line-height: 24px; font-weight: 500; color: var(--plc-ink); overflow-wrap: anywhere; }

.ui-plc__list { position: relative; list-style: none; margin: 0; padding: 0 6px 6px; }
.ui-plc__step {
  position: relative; display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; column-gap: 10px; align-items: start;
  padding: 8px 10px 8px 30px; border-radius: 6px; outline: none;
  transition: transform .42s var(--plc-ease), padding .42s var(--plc-ease), height .26s var(--plc-ease), opacity .18s, background-color .14s, box-shadow .2s;
}
.ui-plc:not([data-status="draft"]) .ui-plc__step { padding-left: 10px; }
.ui-plc[data-status="draft"] .ui-plc__step:hover { background-color: var(--plc-hover); }
.ui-plc__step:focus-visible { outline: 2px solid var(--plc-focus); outline-offset: -2px; }
.ui-plc__step[data-dragging] {
  z-index: 2; cursor: grabbing; background-color: var(--plc-surface);
  box-shadow: var(--aui-shadow-popover, 0 0 0 var(--hair) rgba(0, 0, 0, .08), 0 12px 28px -10px rgba(0, 0, 0, .16), 0 1px 2px rgba(0, 0, 0, .05));
  transition: background-color .14s, box-shadow .2s;
}
.ui-plc[data-status="draft"] .ui-plc__step[data-dragging]:hover { background-color: var(--plc-surface); }
.ui-plc__step[data-removing] { height: 0 !important; padding-top: 0; padding-bottom: 0; opacity: 0; overflow: hidden; pointer-events: none; }
.ui-plc__step[data-enter] { animation: ui-plc-enter .38s var(--plc-ease) both; }

.ui-plc__grip {
  position: absolute; left: 6px; top: 8px; width: 18px; height: 20px; display: grid; place-items: center; border-radius: 5px;
  color: var(--plc-faint); opacity: 0; cursor: grab; touch-action: none; transition: opacity .14s, color .14s, background-color .14s;
}
.ui-plc__grip svg { fill: currentColor; stroke: none; }
.ui-plc__grip:hover { background-color: var(--plc-fill); color: var(--plc-muted); }
.ui-plc__step:hover .ui-plc__grip, .ui-plc__step:focus-visible .ui-plc__grip, .ui-plc__step[data-dragging] .ui-plc__grip { opacity: 1; }
.ui-plc__step[data-dragging] .ui-plc__grip { cursor: grabbing; background-color: var(--plc-fill); color: var(--plc-muted); }

.ui-plc__marker {
  position: relative; z-index: 1; width: 20px; height: 20px; display: grid; place-items: center; border-radius: 50%;
  background-color: var(--plc-surface); color: var(--plc-muted); box-shadow: inset 0 0 0 var(--hair) var(--plc-ring), 0 1px 1px -1px var(--plc-ring);
  font-size: 11px; line-height: 11px; font-weight: 500; font-variant-numeric: tabular-nums;
  transition: background-color .32s, color .32s, box-shadow .32s;
}
.ui-plc__step[data-step="active"] .ui-plc__marker { color: var(--plc-blue); box-shadow: none; }
.ui-plc__step[data-step="done"] .ui-plc__marker { background-color: var(--plc-blue); color: #fff; box-shadow: none; }
.ui-plc__step[data-step="failed"] .ui-plc__marker { background-color: var(--plc-red-soft); color: var(--plc-red); box-shadow: none; }
.ui-plc__spinner { animation: ui-plc-pop .36s var(--plc-ease) both; }
.ui-plc__marker .ui-plc__spinner { width: 14px; height: 14px; }
.ui-plc__spinner line { stroke-width: 1.4; animation: ui-plc-ray .8s linear infinite; }
.ui-plc .ui-plc__mark { width: 12px; height: 12px; animation: ui-plc-pop .36s var(--plc-ease) both; }
.ui-plc__mark path { stroke-width: 1.6; }
.ui-plc__draw { stroke-dasharray: 1; stroke-dashoffset: 1; animation: ui-plc-draw .42s var(--plc-ease) .08s forwards; }

.ui-plc__main { display: grid; row-gap: 2px; min-width: 0; }
.ui-plc__name { font-weight: 500; overflow-wrap: anywhere; transition: color .3s; }
.ui-plc[data-status="draft"] .ui-plc__name { cursor: text; }
.ui-plc__step[data-step="pending"] .ui-plc__name { color: var(--plc-soft); }
.ui-plc__sub { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; font-size: 12px; line-height: 16px; color: var(--plc-muted); }
.ui-plc__detail { white-space: pre-line; overflow-wrap: anywhere; }
.ui-plc__tool {
  max-width: 100%; padding: 0 5px; border-radius: 5px; background: var(--plc-fill); color: var(--plc-soft);
  font-family: var(--aui-font-mono, ui-monospace, "SF Mono", Menlo, monospace); font-size: 11px; line-height: 16px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.ui-plc__edit {
  display: block; width: calc(100% + 14px); height: 28px; margin: -4px -7px; padding: 0 6px; border: 0; outline: none;
  border-radius: 6px; background: var(--plc-surface); box-shadow: 0 0 0 var(--hair) var(--plc-faint);
  font: inherit; font-weight: 500; color: var(--plc-ink);
}

.ui-plc__aside { display: flex; align-items: center; height: 20px; font-size: 12px; line-height: 20px; color: var(--plc-muted); }
.ui-plc__remove {
  width: 28px; height: 28px; margin: -4px -6px -4px 0; display: grid; place-items: center; padding: 0; border: 0;
  border-radius: var(--plc-r); background: transparent; color: var(--plc-muted); opacity: 0; cursor: pointer;
  transition: opacity .14s, color .14s, background-color .14s;
}
.ui-plc__remove:hover { background-color: var(--plc-hover); color: var(--plc-ink); }
.ui-plc__remove:focus-visible { opacity: 1; outline: 2px solid var(--plc-focus); outline-offset: -2px; }
.ui-plc__step:hover .ui-plc__remove, .ui-plc__step:focus-visible .ui-plc__remove, .ui-plc__step[data-dragging] .ui-plc__remove { opacity: 1; }
.ui-plc__time { font-variant-numeric: tabular-nums; white-space: nowrap; animation: ui-plc-fade .3s var(--plc-ease) both; }
.ui-plc__time[data-live] { color: var(--plc-ink); }

.ui-plc__rail { position: absolute; left: 19.5px; top: 31px; bottom: -5px; width: 1px; background: var(--plc-line); opacity: 1; transition: opacity .3s .24s; }
.ui-plc[data-status="draft"] .ui-plc__rail { left: 39.5px; opacity: 0; transition: opacity .3s; }
.ui-plc__rail::after { content: ""; position: absolute; inset: 0; background: var(--plc-blue); transform: scaleY(0); transform-origin: top; transition: transform .56s var(--plc-ease); }
.ui-plc__step[data-step="done"] .ui-plc__rail::after { transform: scaleY(1); }

.ui-plc__fail { display: grid; justify-items: start; row-gap: 8px; margin-top: 4px; animation: ui-plc-fade .36s var(--plc-ease) both; }
.ui-plc__error { font-size: 12px; line-height: 16px; color: var(--plc-red); overflow-wrap: anywhere; }

.ui-plc__tail { display: grid; grid-template-rows: 1fr; transition: grid-template-rows .42s var(--plc-ease), opacity .26s; }
.ui-plc:not([data-status="draft"]) .ui-plc__tail { grid-template-rows: 0fr; opacity: 0; }
.ui-plc__tail-inner { min-height: 0; overflow: hidden; }
.ui-plc__add {
  display: grid; grid-template-columns: 20px minmax(0, 1fr); column-gap: 10px; align-items: center;
  margin: -4px 6px 8px; padding: 6px 10px 6px 30px; border-radius: 6px; cursor: text; transition: background-color .14s;
}
.ui-plc__add:hover { background-color: var(--plc-hover); }
.ui-plc__add-icon { display: grid; place-items: center; width: 20px; height: 20px; color: var(--plc-muted); }
.ui-plc__add input { width: 100%; min-width: 0; padding: 0; border: 0; outline: none; background: transparent; font: inherit; color: var(--plc-ink); }
.ui-plc__add input::placeholder { color: var(--plc-faint); opacity: 1; }

.ui-plc__foot {
  display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 0 10px 0 16px; border-top: 1px solid var(--plc-line);
  font-size: 12px; line-height: 16px; color: var(--plc-muted);
}
.ui-plc__actions { display: flex; gap: 8px; margin-left: auto; animation: ui-plc-fade .32s var(--plc-ease) both; }
.ui-plc__btn {
  display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border: 0; border-radius: var(--plc-r);
  font: inherit; font-size: 13px; line-height: 16px; font-weight: 500; white-space: nowrap; cursor: pointer;
  transition: background-color .14s, opacity .14s, transform .16s var(--plc-ease);
}
.ui-plc__btn:active { transform: scale(.97); }
.ui-plc__btn:focus-visible { outline: 2px solid var(--plc-focus); outline-offset: 2px; }
.ui-plc__btn--secondary { background: var(--plc-surface); color: var(--plc-ink); box-shadow: var(--plc-raise); }
.ui-plc__btn--secondary:hover { background: color-mix(in srgb, var(--plc-surface) 97%, var(--aui-ink, #000)); }
.ui-plc__btn--secondary svg { color: var(--plc-muted); }
.ui-plc__btn--primary { padding: 0 8px 0 10px; background: var(--aui-primary, rgba(0, 0, 0, .88)); color: var(--aui-on-primary, #fcfcfc); }
.ui-plc__btn--primary:hover { background: color-mix(in srgb, var(--aui-primary, rgba(0, 0, 0, .88)) 88%, transparent); }
.ui-plc__btn--primary svg { width: 14px; height: 14px; fill: currentColor; stroke: none; }
.ui-plc__retry, .ui-plc__again { padding: 0 10px 0 8px; }

.ui-plc__status { display: inline-flex; align-items: center; gap: 8px; min-width: 0; font-size: 13px; line-height: 20px; color: var(--plc-ink); animation: ui-plc-fade .32s var(--plc-ease) both; }
.ui-plc__status-icon { display: grid; place-items: center; width: 16px; height: 16px; color: var(--plc-blue); }
.ui-plc__status-label { position: relative; white-space: nowrap; }
.ui-plc__badge circle { fill: currentColor; stroke: none; }
.ui-plc__badge path { stroke: #fff; stroke-width: 1.6; }
.ui-plc__foot[data-phase="running"] .ui-plc__status-label { color: var(--plc-muted); }
.ui-plc__foot[data-phase="failed"] .ui-plc__status { color: var(--plc-red); }
.ui-plc__foot[data-phase="failed"] .ui-plc__status-icon { color: var(--plc-red-soft); }
.ui-plc__foot[data-phase="failed"] .ui-plc__badge path { stroke: var(--plc-red); }
.ui-plc__foot[data-phase="done"] .ui-plc__status-label { font-weight: 500; }
.ui-plc__shimmer::after {
  content: attr(data-text); position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(90deg, transparent 38%, rgba(255, 255, 255, .85) 50%, transparent 62%) 100% 0 / 300% 100%;
  -webkit-background-clip: text; background-clip: text; color: transparent; -webkit-text-fill-color: transparent;
  animation: ui-plc-sweep 1.6s linear infinite;
}
.ui-plc__elapsed { margin-left: auto; padding-right: 6px; color: var(--plc-faint); font-variant-numeric: tabular-nums; animation: ui-plc-fade .32s var(--plc-ease) both; }

@keyframes ui-plc-pop { from { transform: scale(.5); opacity: 0; } }
@keyframes ui-plc-draw { to { stroke-dashoffset: 0; } }
@keyframes ui-plc-fade { from { transform: translateY(3px); opacity: 0; } }
@keyframes ui-plc-enter { from { transform: translateY(6px); opacity: 0; } }
@keyframes ui-plc-ray { from { opacity: 1; } to { opacity: .18; } }
@keyframes ui-plc-sweep { from { background-position: 100% 0; } to { background-position: 0 0; } }

@media (prefers-reduced-motion: reduce) {
  .ui-plc *, .ui-plc *::before, .ui-plc *::after { animation: none !important; transition: none !important; }
  .ui-plc__draw { stroke-dashoffset: 0; }
  .ui-plc__shimmer::after { display: none; }
  .ui-plc__spinner line:nth-child(1) { opacity: 1; }
  .ui-plc__spinner line:nth-child(2) { opacity: .9; }
  .ui-plc__spinner line:nth-child(3) { opacity: .78; }
  .ui-plc__spinner line:nth-child(4) { opacity: .66; }
  .ui-plc__spinner line:nth-child(5) { opacity: .54; }
  .ui-plc__spinner line:nth-child(6) { opacity: .42; }
  .ui-plc__spinner line:nth-child(7) { opacity: .3; }
  .ui-plc__spinner line:nth-child(8) { opacity: .18; }
}
`;

export default AgentPlan;
