/**
 * The computer woke (or was unlocked): told to whatever draws something that sleep leaves stale (Arun, 2026-11-30: "build the ...
 * wake recovery", after Orca's use-terminal-window-wake-recovery). A session's own socket is checked by useSession itself; this is
 * for the rest: a terminal's grid refitted and repainted, so the screen isn't the size and picture it had before the lid closed.
 *
 * Heard from the desktop app (preload.ts onResume) and, in a browser, from a clock that jumped (a timer that comes back late by
 * as long as the computer slept, as useSession's own watch reads it). Once per wake, however many say it.
 */
import { sleptBetween, WAKE_TICK_MS } from "./useSession.js";

const subs = new Set<() => void>();
let stop: (() => void) | null = null;
let lastWake = 0;

function woke(): void {
  // The desktop app and the clock both say it, and an unlock follows a wake: once is enough.
  if (Date.now() - lastWake < 5_000) return;
  lastWake = Date.now();
  for (const f of [...subs]) {
    try {
      f();
    } catch {
      // One that can't redraw leaves the rest to.
    }
  }
}

function start(): () => void {
  const desk = (window as { fridayDesktop?: { onResume?: (fn: () => void) => () => void } }).fridayDesktop?.onResume?.(woke);
  let last = Date.now();
  const tick = window.setInterval(() => {
    const now = Date.now();
    if (sleptBetween(last, now) && document.visibilityState === "visible") woke();
    last = now;
  }, WAKE_TICK_MS);
  return () => (desk?.(), clearInterval(tick));
}

/** Told on each wake; what it returns stops it. The watch runs only while something listens. */
export function onWoke(fn: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  subs.add(fn);
  stop ??= start();
  return () => {
    subs.delete(fn);
    if (!subs.size && stop) (stop(), (stop = null));
  };
}
