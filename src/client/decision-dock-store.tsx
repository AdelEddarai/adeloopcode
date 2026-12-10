import { useEffect, useState, useSyncExternalStore } from "react";
import type { DockKind } from "./DecisionDock.js";

/**
 * What the feed needs of the dock over the box (DecisionDock.tsx), loaded with the session screen while the dock itself waits for
 * its own chunk: whether this session's decisions are pinned now, and the thin line the feed keeps where each was.
 */

// ── which sessions have a dock on screen: their feed then draws a thin line where each pinned card was ──

const docked = new Map<string, number>();
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((w) => w());
export function useMountDock(sid: string) {
  useEffect(() => {
    docked.set(sid, (docked.get(sid) ?? 0) + 1);
    changed();
    return () => {
      const n = (docked.get(sid) ?? 1) - 1;
      if (n > 0) docked.set(sid, n);
      else docked.delete(sid);
      changed();
    };
  }, [sid]);
}
/** Whether this session's decisions are pinned over its box right now. */
export function useDocked(sid: string): boolean {
  return useSyncExternalStore(
    (w) => (watchers.add(w), () => void watchers.delete(w)),
    () => docked.has(sid),
    () => false,
  );
}

/** Bring an item to the front of the dock and give it focus, from its thin line in the feed. */
export const FOCUS_EVENT = "friday:decision-dock";
export const focusDockItem = (sid: string, key: string) => window.dispatchEvent(new CustomEvent(FOCUS_EVENT, { detail: { sid, key } }));

/** "now", "4 min", "2 h": how long it has waited. */
export function waited(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  return m < 1 ? "now" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h`;
}
export function useNow(every: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

/** The thin line the feed keeps where a pinned card was (the mock's frame 1): who asked what, pressed to bring it up in the dock. */
export function PinnedLine({ sid, kind, lane, seq, who, what }: { sid: string; kind: DockKind; lane: string; seq: number; who: string; what: string }) {
  return (
    <button type="button" className="dkd-line" data-pinned={`${kind}:${lane}:${seq}`} onClick={() => focusDockItem(sid, `${kind}:${lane}:${seq}`)} title="Show it over the message box">
      <span className="dkd-line-bar" aria-hidden="true" />
      <span className="dkd-line-text">
        <b>{who} asked you</b> {what}
      </span>
      <span className="dkd-line-where">· pinned below</span>
    </button>
  );
}

