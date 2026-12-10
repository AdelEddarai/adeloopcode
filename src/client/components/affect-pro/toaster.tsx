// Toaster (affectUI Pro, rebuilt by hand from its public preview, clean style): calm toasts from anywhere, in a stack that fans out
// on hover, with promise toasts that morph from spinner to check and swipe to dismiss.
"use client";

import {
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

/*
 * One <Toaster /> near the root; toast() from anywhere. The newest toast sits in front, the next two peek out behind it (10px down,
 * 5% smaller each, their text hidden). Hover or keyboard focus fans the stack into a list with every toast at its own measured
 * height. New toasts lift in from the edge (.44s), closed ones fade and sink 10px toward the edge (.38s) while the rest move up.
 * A promise toast's arc spins until it settles, then closes into a faint ring while a check (or cross) draws in, the text
 * crossfades with a little blur and the card resizes. Drag sideways to dismiss: past 45px (or a quick flick) it flies out, short
 * drags spring back. A 1px hairline runs down with the timer and stops whenever the timer pauses (pointer or focus in the stack,
 * hidden tab, waiting behind the visible three). The styles are injected below, so no extra files are needed.
 */

export type ToastId = string | number;
export type ToastType = "default" | "success" | "error" | "info" | "loading";
export type ToastAction = {
  label: ReactNode;
  /** Closes the toast afterwards unless it calls event.preventDefault() */
  onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
};
export type ToastOptions = {
  /** Pass an existing id to update that toast in place (the timer restarts, the text crossfades) */
  id?: ToastId;
  description?: ReactNode;
  action?: ToastAction;
  /** ms on screen; Infinity keeps it open. Defaults to the Toaster's duration */
  duration?: number;
  icon?: ReactNode;
  /** Sends the toast to <Toaster id="…" /> instead of the default stack */
  toaster?: string;
  onDismiss?: (id: ToastId) => void;
  /** Friday addition (not in the kit's docs): a press anywhere on the toast that isn't a button, or Enter on it */
  onClick?: () => void;
};
export type ToastMessage = ReactNode | { title: ReactNode; description?: ReactNode };
export type ToastPromiseMessages<T> = {
  loading: ToastMessage;
  success: ToastMessage | ((value: T) => ToastMessage);
  error: ToastMessage | ((error: unknown) => ToastMessage);
};
export type ToasterPosition = "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right";
export type ToasterProps = {
  position?: ToasterPosition;
  /** Positions the stack inside the nearest positioned ancestor instead of the viewport */
  inline?: boolean;
  /** Only shows toasts sent with { toaster: id } */
  id?: string;
  duration?: number;
  visibleToasts?: number;
  /** Always fanned out instead of on hover and focus */
  expand?: boolean;
  /** px from the edges; 24 (20 inline). Phones always use 12px gutters */
  offset?: number;
  gap?: number;
  /** KeyboardEvent.key or .code that moves focus to the newest toast; null turns it off */
  hotkey?: string | null;
  hairline?: boolean;
  closeButton?: boolean;
  label?: string;
  className?: string;
};

/* ── The store: module level, so toast() needs no hook or context ── */

type ToastRecord = {
  key: string;
  id: ToastId;
  type: ToastType;
  title: ReactNode;
  description?: ReactNode;
  action?: ToastAction;
  duration?: number;
  icon?: ReactNode;
  toaster?: string;
  onDismiss?: (id: ToastId) => void;
  onClick?: () => void;
  /** Bumped on every in-place update: restarts the timer and crossfades the text */
  version: number;
  prev?: { title: ReactNode; description?: ReactNode };
  removing: boolean;
};

const EMPTY: ToastRecord[] = [];
let records: ToastRecord[] = EMPTY; // oldest first
let seq = 0;
const listeners = new Set<() => void>();
const commit = (next: ToastRecord[]) => {
  records = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
const snapshot = () => records;
const serverSnapshot = () => EMPTY;

const EXIT_MS = 420;

function upsert(type: ToastType, title: ReactNode, opts: ToastOptions = {}): ToastId {
  const live = opts.id !== undefined ? records.find((t) => t.id === opts.id && !t.removing) : undefined;
  if (live) {
    commit(
      records.map((t) =>
        t === live
          ? {
              ...t,
              type,
              title,
              description: opts.description,
              action: opts.action,
              duration: opts.duration,
              icon: opts.icon,
              onDismiss: opts.onDismiss ?? t.onDismiss,
              onClick: opts.onClick ?? t.onClick,
              version: t.version + 1,
              prev: { title: t.title, description: t.description },
            }
          : t,
      ),
    );
    return live.id;
  }
  const n = ++seq;
  const id = opts.id ?? `toast-${n}`;
  commit([
    ...records,
    {
      key: `${String(id)}#${n}`,
      id,
      type,
      title,
      description: opts.description,
      action: opts.action,
      duration: opts.duration,
      icon: opts.icon,
      toaster: opts.toaster,
      onDismiss: opts.onDismiss,
      onClick: opts.onClick,
      version: 0,
      removing: false,
    },
  ]);
  return id;
}

function close(match: (t: ToastRecord) => boolean) {
  const going = records.filter((t) => !t.removing && match(t));
  if (!going.length) return;
  const keys = new Set(going.map((t) => t.key));
  commit(records.map((t) => (keys.has(t.key) ? { ...t, removing: true } : t)));
  going.forEach((t) => t.onDismiss?.(t.id));
  setTimeout(() => commit(records.filter((t) => !keys.has(t.key))), EXIT_MS);
}
const closeKey = (key: string) => close((t) => t.key === key);

function norm(m: ToastMessage): { title: ReactNode; description?: ReactNode } {
  if (m && typeof m === "object" && !isValidElement(m) && "title" in (m as object)) return m as { title: ReactNode; description?: ReactNode };
  return { title: m as ReactNode };
}

type ToastFn = ((title: ReactNode, options?: ToastOptions) => ToastId) & {
  success: (title: ReactNode, options?: ToastOptions) => ToastId;
  error: (title: ReactNode, options?: ToastOptions) => ToastId;
  info: (title: ReactNode, options?: ToastOptions) => ToastId;
  loading: (title: ReactNode, options?: ToastOptions) => ToastId;
  promise: <T>(promise: Promise<T> | (() => Promise<T>), messages: ToastPromiseMessages<T>, options?: ToastOptions) => Promise<T>;
  dismiss: (id?: ToastId) => void;
};

export const toast: ToastFn = Object.assign((title: ReactNode, options?: ToastOptions) => upsert("default", title, options), {
  success: (title: ReactNode, options?: ToastOptions) => upsert("success", title, options),
  error: (title: ReactNode, options?: ToastOptions) => upsert("error", title, options),
  info: (title: ReactNode, options?: ToastOptions) => upsert("info", title, options),
  loading: (title: ReactNode, options?: ToastOptions) => upsert("loading", title, options),
  promise: <T,>(promise: Promise<T> | (() => Promise<T>), messages: ToastPromiseMessages<T>, options: ToastOptions = {}) => {
    const p = typeof promise === "function" ? promise() : promise;
    const first = norm(messages.loading);
    const id = upsert("loading", first.title, { ...options, description: first.description ?? options.description });
    // Closed while it was still loading: the result isn't pushed back in front of anyone.
    const settle = (type: ToastType, m: ToastMessage) => {
      if (!records.some((t) => t.id === id && !t.removing)) return;
      const { title, description } = norm(m);
      upsert(type, title, { ...options, id, description });
    };
    p.then(
      (v) => settle("success", typeof messages.success === "function" ? (messages.success as (v: T) => ToastMessage)(v) : messages.success),
      (e) => settle("error", typeof messages.error === "function" ? (messages.error as (e: unknown) => ToastMessage)(e) : messages.error),
    );
    return p;
  },
  dismiss: (id?: ToastId) => close((t) => id === undefined || t.id === id),
});

/* ── The stack ── */

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

type Slot = { y: number; s: number; h: number; z: number; shown: boolean; front: boolean };

export function Toaster({
  position = "bottom-right",
  inline = false,
  id,
  duration = 4000,
  visibleToasts = 3,
  expand = false,
  offset,
  gap = 10,
  hotkey = "F8",
  hairline = true,
  closeButton = true,
  label = "Notifications",
  className,
}: ToasterProps) {
  const all = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const mine = useMemo(() => all.filter((t) => t.toaster === id).reverse(), [all, id]); // newest first
  const live = useMemo(() => mine.filter((t) => !t.removing), [mine]);
  const [edge, side] = position.split("-") as ["top" | "bottom", "left" | "center" | "right"];
  const dir = edge === "top" ? 1 : -1;

  const sectionRef = useRef<HTMLElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [swiping, setSwiping] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const [heights, setHeights] = useState<Record<string, number>>({});

  const expanded = expand || hovered || focused || swiping;
  const paused = hovered || focused || swiping || tabHidden;

  useEffect(() => {
    const on = () => setTabHidden(document.visibilityState === "hidden");
    on();
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  // The last toast can leave from under the pointer without a pointerleave.
  useEffect(() => {
    if (live.length) return;
    setHovered(false);
    setFocused(false);
    setSwiping(false);
  }, [live.length]);

  // Drop the heights of toasts that are gone.
  useEffect(() => {
    setHeights((h) => {
      const keys = new Set(mine.map((t) => t.key));
      const stale = Object.keys(h).filter((k) => !keys.has(k));
      if (!stale.length) return h;
      const next = { ...h };
      stale.forEach((k) => delete next[k]);
      return next;
    });
  }, [mine]);

  const onHeight = useCallback((key: string, h: number) => setHeights((cur) => (cur[key] === h ? cur : { ...cur, [key]: h })), []);

  // Every slot from the measured heights: collapsed, the front height for all and a 10px / 5% step back; fanned out, a list.
  const frontH = live[0] ? (heights[live[0].key] ?? 64) : 0;
  const slots = new Map<string, Slot>();
  let acc = 0;
  live.forEach((t, i) => {
    const own = heights[t.key] ?? frontH;
    const shown = i < visibleToasts;
    const k = Math.min(i, visibleToasts - 1);
    slots.set(t.key, {
      y: dir * (expanded ? acc : k * 10),
      s: expanded ? 1 : 1 - k * 0.05,
      h: expanded ? own : frontH,
      z: live.length - i,
      shown,
      front: i === 0,
    });
    if (shown) acc += own + gap;
  });
  const listH = expanded ? Math.max(0, acc - gap) : frontH;
  const lastSlots = useRef(new Map<string, Slot>());
  useLayoutEffect(() => {
    slots.forEach((v, k) => lastSlots.current.set(k, v));
    const keys = new Set(mine.map((t) => t.key));
    for (const k of lastSlots.current.keys()) if (!keys.has(k)) lastSlots.current.delete(k);
  });

  // Screen readers: new and updated toasts in a polite status region, errors in an alert region.
  const seen = useRef(new Map<string, number>());
  const [said, setSaid] = useState<{ polite?: ToastRecord; alert?: ToastRecord }>({});
  useEffect(() => {
    let polite: ToastRecord | undefined;
    let alert: ToastRecord | undefined;
    for (const t of live) {
      if (seen.current.get(t.key) === t.version) continue;
      seen.current.set(t.key, t.version);
      if (t.type === "error") alert ??= t;
      else polite ??= t;
    }
    if (polite || alert) setSaid((s) => ({ polite: polite ?? s.polite, alert: alert ?? s.alert }));
  }, [live]);

  const focusKey = (key: string | undefined) => {
    const el = key ? sectionRef.current?.querySelector<HTMLElement>(`li[data-key="${CSS.escape(key)}"]`) : null;
    el?.focus();
    return !!el;
  };

  useEffect(() => {
    if (!hotkey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== hotkey && e.code !== hotkey) return;
      const front = sectionRef.current?.querySelector<HTMLElement>("li[data-front]");
      if (!front) return;
      e.preventDefault();
      const active = document.activeElement as HTMLElement | null;
      if (active && !sectionRef.current?.contains(active)) returnFocus.current = active;
      front.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hotkey]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || !live.length) return;
    const li = (e.target as HTMLElement).closest<HTMLElement>("li[data-key]");
    const key = li?.dataset.key ?? live[0].key;
    const order = live.map((t) => t.key);
    const at = order.indexOf(key);
    if (at < 0) return;
    e.preventDefault();
    e.stopPropagation();
    closeKey(key);
    if (!focusKey(order[at + 1] ?? order[at - 1])) {
      const back = returnFocus.current;
      returnFocus.current = null;
      setFocused(false);
      if (back?.isConnected) back.focus();
    }
  };

  const onFocus = (e: ReactFocusEvent<HTMLElement>) => {
    const from = e.relatedTarget as HTMLElement | null;
    if (from && !sectionRef.current?.contains(from)) returnFocus.current = from;
    // A click on Undo shouldn't hold the stack open after the pointer leaves; keyboard focus does.
    if ((e.target as HTMLElement).matches(":focus-visible")) setFocused(true);
  };
  const onBlur = (e: ReactFocusEvent<HTMLElement>) => {
    if (!sectionRef.current?.contains(e.relatedTarget as Node | null)) setFocused(false);
  };

  const vars = { "--tsc-offset": `${offset ?? (inline ? 20 : 24)}px` } as CSSProperties;

  return (
    <>
      <style href="ui-toaster-clean" precedence="default">
        {CSS_TEXT}
      </style>
      <section
        ref={sectionRef}
        className={className ? `ui-tsc ${className}` : "ui-tsc"}
        data-y={edge}
        data-x={side}
        data-inline={inline || undefined}
        data-expanded={expanded || undefined}
        aria-label={hotkey ? `${label} (${hotkey})` : label}
        tabIndex={-1}
        style={vars}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        <ol className="ui-tsc__list" style={{ height: listH }} onPointerEnter={(e) => e.pointerType === "mouse" && setHovered(true)} onPointerLeave={(e) => e.pointerType === "mouse" && setHovered(false)}>
          {mine.map((t) => {
            const slot = slots.get(t.key) ?? lastSlots.current.get(t.key) ?? { y: 0, s: 1, h: frontH || 64, z: 0, shown: false, front: false };
            return (
              <ToastItem
                key={t.key}
                t={t}
                slot={slot}
                dir={dir}
                expanded={expanded}
                paused={paused || !slot.shown || t.removing}
                defaultDuration={duration}
                hairline={hairline}
                closeButton={closeButton}
                onHeight={onHeight}
                onSwiping={setSwiping}
              />
            );
          })}
        </ol>
        <div className="ui-tsc__sr" role="status" aria-live="polite">
          {said.polite ? <>{said.polite.title} {said.polite.description}</> : null}
        </div>
        <div className="ui-tsc__sr" role="alert">
          {said.alert ? <>{said.alert.title} {said.alert.description}</> : null}
        </div>
      </section>
    </>
  );
}

/* ── One toast ── */

function ToastItem({
  t,
  slot,
  dir,
  expanded,
  paused,
  defaultDuration,
  hairline,
  closeButton,
  onHeight,
  onSwiping,
}: {
  t: ToastRecord;
  slot: Slot;
  dir: 1 | -1;
  expanded: boolean;
  paused: boolean;
  defaultDuration: number;
  hairline: boolean;
  closeButton: boolean;
  onHeight: (key: string, h: number) => void;
  onSwiping: (on: boolean) => void;
}) {
  const liRef = useRef<HTMLLIElement>(null);
  const swipeRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<SVGSVGElement>(null);
  const [entered, setEntered] = useState(false);
  const dur = t.type === "loading" ? Infinity : (t.duration ?? defaultDuration);
  const timed = Number.isFinite(dur) && dur > 0;

  // Lift in from the edge: paint the off-screen start once, then move to the slot.
  useLayoutEffect(() => {
    liRef.current?.getBoundingClientRect();
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    onHeight(t.key, el.offsetHeight);
    const ro = new ResizeObserver(() => onHeight(t.key, el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [t.key, onHeight]);

  // The timer: restarts on every update, keeps what was left across pauses.
  const timer = useRef({ version: -1, left: 0 });
  useEffect(() => {
    if (!timed || t.removing) return;
    if (timer.current.version !== t.version) timer.current = { version: t.version, left: dur };
    if (paused) return;
    const start = performance.now();
    const h = setTimeout(() => closeKey(t.key), Math.max(0, timer.current.left));
    return () => {
      clearTimeout(h);
      timer.current.left -= performance.now() - start;
    };
  }, [timed, dur, paused, t.version, t.removing, t.key]);

  // The icon pops again when a promise settles.
  const lastType = useRef(t.type);
  useEffect(() => {
    if (lastType.current === t.type) return;
    lastType.current = t.type;
    if (reduced()) return;
    const e = "cubic-bezier(.34, 1.56, .64, 1)";
    statusRef.current?.animate(
      [
        { transform: "scale(.82)", easing: e },
        { transform: "scale(1.08)", offset: 0.55, easing: e },
        { transform: "scale(1)" },
      ],
      { duration: 460 },
    );
  }, [t.type]);

  // The old text leaves as a ghost while the new text comes in.
  const [ghost, setGhost] = useState<{ title: ReactNode; description?: ReactNode; v: number } | null>(null);
  useLayoutEffect(() => {
    if (!t.version || !t.prev || reduced()) return;
    setGhost({ ...t.prev, v: t.version });
    const h = setTimeout(() => setGhost(null), 240);
    return () => clearTimeout(h);
  }, [t.version]); // eslint-disable-line react-hooks/exhaustive-deps

  // Swipe sideways to dismiss.
  const drag = useRef<{ x: number; y: number; t: number; dx: number; on: boolean; pid: number } | null>(null);
  const justSwiped = useRef(false);
  const onPointerDown = (e: ReactPointerEvent<HTMLLIElement>) => {
    if (t.removing || (e.pointerType === "mouse" && e.button !== 0)) return;
    if ((e.target as HTMLElement).closest("button, a, input, textarea, select")) return;
    drag.current = { x: e.clientX, y: e.clientY, t: performance.now(), dx: 0, on: false, pid: e.pointerId };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLLIElement>) => {
    const d = drag.current;
    const sw = swipeRef.current;
    if (!d || !sw || d.pid !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.on) {
      if (Math.abs(dx) < 5 || Math.abs(dx) < Math.abs(dy)) {
        if (Math.abs(dy) > 10) drag.current = null;
        return;
      }
      d.on = true;
      liRef.current?.setPointerCapture(e.pointerId);
      liRef.current?.setAttribute("data-swiping", "");
      onSwiping(true);
    }
    d.dx = dx;
    const w = liRef.current?.offsetWidth || 356;
    sw.style.transition = "none";
    sw.style.transform = `translateX(${dx}px)`;
    sw.style.opacity = String(Math.max(0, 1 - Math.abs(dx) / w));
  };
  const endDrag = (e: ReactPointerEvent<HTMLLIElement>) => {
    const d = drag.current;
    drag.current = null;
    const sw = swipeRef.current;
    if (!d?.on || !sw) return;
    liRef.current?.removeAttribute("data-swiping");
    if (liRef.current?.hasPointerCapture(e.pointerId)) liRef.current.releasePointerCapture(e.pointerId);
    onSwiping(false);
    justSwiped.current = true;
    setTimeout(() => (justSwiped.current = false), 0);
    const v = Math.abs(d.dx) / Math.max(1, performance.now() - d.t);
    if (Math.abs(d.dx) >= 45 || (v > 0.5 && Math.abs(d.dx) > 12)) {
      const w = liRef.current?.offsetWidth || 356;
      if (!reduced()) {
        sw.style.transition = "transform 300ms cubic-bezier(.22, 1, .36, 1), opacity 240ms";
        sw.style.transform = `translateX(${Math.sign(d.dx) * (w + 48)}px)`;
        sw.style.opacity = "0";
      }
      closeKey(t.key);
    } else {
      // Back to the CSS spring (.46s, a little overshoot).
      sw.style.transition = "";
      sw.style.transform = "";
      sw.style.opacity = "";
    }
  };

  const onClick = (e: ReactMouseEvent<HTMLLIElement>) => {
    if (!t.onClick || justSwiped.current || (e.target as HTMLElement).closest("button")) return;
    t.onClick();
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLLIElement>) => {
    if (e.key === "Enter" && t.onClick && e.target === e.currentTarget) {
      e.preventDefault();
      t.onClick();
    }
  };

  const style: CSSProperties = !entered
    ? { transform: `translateY(${dir === 1 ? "-100%" : "100%"}) scale(1)`, opacity: 0 }
    : t.removing
      ? { transform: `translateY(${slot.y - dir * 10}px) scale(${slot.s * 0.96})`, opacity: 0 }
      : { transform: `translateY(${slot.y}px) scale(${slot.s})`, opacity: slot.shown ? 1 : 0 };
  style.zIndex = slot.z;
  style.height = slot.h;

  const behind = !slot.front && !expanded;
  const status = t.icon ? null : t.type === "default" ? null : t.type;

  return (
    <li
      ref={liRef}
      className="ui-tsc__toast"
      data-key={t.key}
      data-type={t.type}
      data-front={slot.front && !t.removing ? "" : undefined}
      data-behind={behind || undefined}
      data-removing={t.removing || undefined}
      data-clickable={t.onClick ? "" : undefined}
      inert={t.removing || !slot.shown}
      tabIndex={0}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      <div className="ui-tsc__swipe" ref={swipeRef}>
        <div className="ui-tsc__card">
          <div className="ui-tsc__content" ref={contentRef}>
            {t.icon ? (
              <span className="ui-tsc__icon" data-type="custom">
                {t.icon}
              </span>
            ) : status ? (
              <span className="ui-tsc__icon" data-type={status}>
                <svg viewBox="0 0 24 24" className="ui-tsc__status" aria-hidden="true" ref={statusRef}>
                  <g className="ui-tsc__spin">
                    <circle className="ui-tsc__ring" cx="12" cy="12" r="9.25" pathLength={1} />
                  </g>
                  <path className="ui-tsc__mark ui-tsc__check" d="M8.3 12.4l2.5 2.5 4.9-5.3" pathLength={1} />
                  <path className="ui-tsc__mark ui-tsc__x1" d="M9.5 9.5l5 5" pathLength={1} />
                  <path className="ui-tsc__mark ui-tsc__x2" d="M14.5 9.5l-5 5" pathLength={1} />
                  <path className="ui-tsc__info" d="M12 11.2v4.6M12 8.2h.01" />
                </svg>
              </span>
            ) : null}
            <div className="ui-tsc__text">
              {ghost ? (
                <div className="ui-tsc__copy ui-tsc__ghost" key={`g${ghost.v}`} aria-hidden="true">
                  <div className="ui-tsc__title" dir="auto">
                    {ghost.title}
                  </div>
                  {ghost.description ? (
                    <div className="ui-tsc__desc" dir="auto">
                      {ghost.description}
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div className="ui-tsc__copy" key={t.version} data-in={t.version ? "" : undefined}>
                <div className="ui-tsc__title" dir="auto">
                  {t.title}
                </div>
                {t.description ? (
                  <div className="ui-tsc__desc" dir="auto">
                    {t.description}
                  </div>
                ) : null}
              </div>
            </div>
            {t.action ? (
              <button
                type="button"
                className="ui-tsc__action"
                onClick={(e) => {
                  t.action!.onClick(e);
                  if (!e.defaultPrevented) closeKey(t.key);
                }}
              >
                <span dir="auto">{t.action.label}</span>
              </button>
            ) : null}
          </div>
          {hairline && timed ? (
            <span
              className="ui-tsc__timer"
              key={t.version}
              aria-hidden="true"
              style={{ animationDuration: `${dur}ms`, animationPlayState: paused ? "paused" : "running" }}
            />
          ) : null}
        </div>
        {closeButton ? (
          <button type="button" className="ui-tsc__close" aria-label="Dismiss notification" onClick={() => closeKey(t.key)}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M7.5 7.5l9 9M16.5 7.5l-9 9" />
            </svg>
          </button>
        ) : null}
      </div>
    </li>
  );
}

/* ── Styles (clean) ── */

const CSS_TEXT = `
.ui-tsc {
  --tsc-ease: cubic-bezier(.22, 1, .36, 1);
  --tsc-card: var(--aui-overlay, #fff);
  --tsc-ink: var(--aui-ink, #000);
  --tsc-muted: var(--aui-muted, rgba(0, 0, 0, .61));
  --tsc-faint: color-mix(in srgb, var(--aui-muted, rgba(0, 0, 0, .61)) 75%, transparent);
  --tsc-chip: light-dark(var(--aui-overlay, #fff), color-mix(in srgb, var(--aui-ink, #fff) 6.5%, var(--aui-overlay, #1c1c1e)));
  --tsc-chip-hover: light-dark(var(--aui-overlay, #fff), color-mix(in srgb, var(--aui-ink, #fff) 10%, var(--aui-overlay, #1c1c1e)));
  --tsc-chip-shadow: 0 0 0 var(--hair) var(--aui-border-strong, rgba(0, 0, 0, .08)), 0 1px 2px rgb(0 0 0 / .08);
  position: fixed; z-index: 999; box-sizing: border-box;
  width: min(356px, calc(100vw - 2 * var(--tsc-offset, 24px)));
  font-family: var(--aui-font, Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: 13px; line-height: 20px; color: var(--tsc-muted);
  outline: none; -webkit-font-smoothing: antialiased;
}
.ui-tsc[data-inline] { position: absolute; z-index: 20; width: min(356px, calc(100% - 2 * var(--tsc-offset, 20px))); }
.ui-tsc[data-y="top"] { top: var(--tsc-offset, 24px); }
.ui-tsc[data-y="bottom"] { bottom: var(--tsc-offset, 24px); }
.ui-tsc[data-x="left"] { left: var(--tsc-offset, 24px); }
.ui-tsc[data-x="right"] { right: var(--tsc-offset, 24px); }
.ui-tsc[data-x="center"] { left: 50%; transform: translateX(-50%); }
@media (max-width: 600px) {
  .ui-tsc:not([data-inline]) { left: 12px; right: 12px; width: auto; transform: none; }
  .ui-tsc:not([data-inline])[data-y="top"] { top: 12px; }
  .ui-tsc:not([data-inline])[data-y="bottom"] { bottom: 12px; }
}
.ui-tsc__list { position: relative; margin: 0; padding: 0; list-style: none; }
.ui-tsc__toast {
  position: absolute; left: 0; right: 0; box-sizing: border-box; outline: none; touch-action: pan-y;
  transition: transform .44s var(--tsc-ease), opacity .32s, height .38s var(--tsc-ease);
}
.ui-tsc[data-y="top"] .ui-tsc__toast { top: 0; transform-origin: center bottom; }
.ui-tsc[data-y="bottom"] .ui-tsc__toast { bottom: 0; transform-origin: center top; }
.ui-tsc__toast[data-removing] { transition: transform .38s var(--tsc-ease), opacity .26s, height .38s var(--tsc-ease); pointer-events: none; }
.ui-tsc__toast[data-clickable] { cursor: pointer; }
.ui-tsc__toast[data-swiping] { cursor: grabbing; user-select: none; }
.ui-tsc__swipe { position: relative; height: 100%; transition: transform .46s cubic-bezier(.34, 1.3, .64, 1), opacity .26s; }
.ui-tsc__card {
  position: relative; height: 100%; overflow: hidden; box-sizing: border-box;
  border-radius: var(--aui-radius-lg, 10px); background: var(--tsc-card);
  box-shadow: var(--aui-shadow-popover, 0 0 0 var(--hair) rgba(0, 0, 0, .08), 0 1px 1px -1px rgba(0, 0, 0, .1), 0 1px 2px rgba(0, 0, 0, .05), 0 10px 24px -10px rgba(0, 0, 0, .14));
}
.ui-tsc__toast:focus-visible .ui-tsc__card { outline: 2px solid var(--aui-focus, rgba(0, 96, 226, .7)); outline-offset: 2px; }
.ui-tsc__content { display: flex; align-items: flex-start; gap: 8px; padding: 12px 14px 12px 12px; transition: opacity .26s; }
.ui-tsc__toast[data-behind] .ui-tsc__content, .ui-tsc__toast[data-behind] .ui-tsc__timer { opacity: 0; }
.ui-tsc__icon { display: grid; place-items: center; flex: none; width: 16px; height: 20px; color: var(--tsc-faint); transition: color .3s; }
.ui-tsc__icon[data-type="success"] { color: var(--aui-green, #1e8a4f); }
.ui-tsc__icon[data-type="error"] { color: var(--aui-red, #f04438); }
.ui-tsc__icon svg { display: block; width: 16px; height: 16px; overflow: visible; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.ui-tsc__status { animation: ui-tsc-pop .46s cubic-bezier(.34, 1.56, .64, 1) both; }
.ui-tsc__spin { transform-box: fill-box; transform-origin: center; animation: ui-tsc-spin .76s linear infinite paused; }
.ui-tsc__icon[data-type="loading"] .ui-tsc__spin { animation-play-state: running; }
.ui-tsc__ring { stroke-dasharray: 1 0; stroke-opacity: .24; transition: stroke-dasharray .56s var(--tsc-ease), stroke-opacity .36s; }
.ui-tsc__icon[data-type="loading"] .ui-tsc__ring { stroke-dasharray: .28 .72; stroke-opacity: 1; }
.ui-tsc__mark { stroke-dasharray: 1; stroke-dashoffset: 1; opacity: 0; }
.ui-tsc__icon[data-type="success"] .ui-tsc__check,
.ui-tsc__icon[data-type="error"] .ui-tsc__x1,
.ui-tsc__icon[data-type="error"] .ui-tsc__x2 { opacity: 1; stroke-dashoffset: 0; animation: ui-tsc-draw .34s var(--tsc-ease) .16s both; }
.ui-tsc__icon[data-type="error"] .ui-tsc__x2 { animation-delay: .26s; }
.ui-tsc__info { opacity: 0; transition: opacity .24s; }
.ui-tsc__icon[data-type="info"] .ui-tsc__info { opacity: 1; }
.ui-tsc__text { position: relative; flex: 1; min-width: 0; }
.ui-tsc__copy[data-in] { animation: ui-tsc-text-in .3s var(--tsc-ease) both; }
.ui-tsc__ghost { position: absolute; top: 0; left: 0; right: 0; pointer-events: none; animation: ui-tsc-text-out .22s ease both; }
.ui-tsc__title { color: var(--tsc-ink); font-weight: 500; overflow-wrap: anywhere; }
.ui-tsc__desc { color: var(--tsc-muted); overflow-wrap: anywhere; }
.ui-tsc__action {
  flex: none; align-self: center; height: 28px; padding: 0 10px; border: 0; margin: 0;
  border-radius: var(--aui-radius-sm, 6px); background: var(--tsc-chip); box-shadow: var(--tsc-chip-shadow);
  color: var(--tsc-ink); font: inherit; font-weight: 500; white-space: nowrap; cursor: pointer;
  transition: background-color .14s, box-shadow .14s, transform .16s var(--tsc-ease);
}
.ui-tsc__action:hover { background: var(--tsc-chip-hover); box-shadow: 0 0 0 var(--hair) var(--aui-border-strong, rgba(0, 0, 0, .1)), 0 1px 3px rgb(0 0 0 / .1); }
.ui-tsc__action:active { transform: scale(.975); }
.ui-tsc__action:focus-visible, .ui-tsc__close:focus-visible { outline: 2px solid var(--aui-focus, rgba(0, 96, 226, .7)); outline-offset: 2px; }
.ui-tsc__timer {
  position: absolute; left: 12px; right: 12px; bottom: 0; height: 1px; pointer-events: none;
  background: color-mix(in srgb, var(--aui-ink, #000) 12%, transparent);
  transform-origin: left center; animation: ui-tsc-timer linear both; transition: opacity .26s;
}
.ui-tsc__close {
  position: absolute; top: -7px; left: -7px; z-index: 1; display: grid; place-items: center;
  width: 20px; height: 20px; padding: 0; border: 0; margin: 0; border-radius: var(--aui-radius-sm, 6px);
  background: var(--tsc-chip); box-shadow: var(--tsc-chip-shadow); color: var(--tsc-faint); cursor: pointer;
  opacity: 0; transform: scale(.8); pointer-events: none;
  transition: opacity .16s, transform .2s var(--tsc-ease), color .16s, box-shadow .16s;
}
.ui-tsc__close svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; }
.ui-tsc__toast:not([data-behind]):hover .ui-tsc__close,
.ui-tsc__toast:not([data-behind]):focus-within .ui-tsc__close { opacity: 1; transform: none; pointer-events: auto; }
.ui-tsc__close:hover { color: var(--tsc-ink); box-shadow: 0 0 0 var(--hair) var(--aui-border-strong, rgba(0, 0, 0, .1)), 0 1px 3px rgb(0 0 0 / .1); }
@media (hover: none) {
  .ui-tsc__toast:not([data-behind]) .ui-tsc__close { opacity: 1; transform: none; pointer-events: auto; }
}
.ui-tsc__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@keyframes ui-tsc-pop { 0% { transform: scale(.82); } 55% { transform: scale(1.08); } 100% { transform: scale(1); } }
@keyframes ui-tsc-spin { to { transform: rotate(360deg); } }
@keyframes ui-tsc-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
@keyframes ui-tsc-timer { from { transform: scaleX(1); } to { transform: scaleX(0); } }
@keyframes ui-tsc-text-in { from { opacity: 0; transform: translateY(4px); filter: blur(3px); } to { opacity: 1; transform: none; filter: none; } }
@keyframes ui-tsc-text-out { from { opacity: 1; transform: none; filter: none; } to { opacity: 0; transform: translateY(-4px); filter: blur(3px); } }
@media (prefers-reduced-motion: reduce) {
  .ui-tsc__toast, .ui-tsc__swipe, .ui-tsc__content, .ui-tsc__icon, .ui-tsc__ring, .ui-tsc__info, .ui-tsc__close, .ui-tsc__action, .ui-tsc__timer { transition: none !important; }
  .ui-tsc__status, .ui-tsc__mark, .ui-tsc__copy, .ui-tsc__ghost { animation: none !important; }
}
`;
