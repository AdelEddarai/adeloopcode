import { useEffect, useState, useSyncExternalStore } from "react";
import { MAIN_LANE } from "../types.js";

/**
 * The end of what a check Friday is running prints, as it runs (the check audit, 2026-12-06: "the checks side panel is dynamic"):
 * the server sends it every few seconds while the command runs (bus.ts check.out, app.ts runStepped), never logged. Kept per
 * session, lane, run and kind, the newest only, for the Check panel's running row; dropped once the session is left behind.
 */
export type CheckOut = { text: string; at: number };

const outs = new Map<string, CheckOut>();
const subs = new Set<() => void>();
const keyOf = (sid: string, lane: string, run: number, kind: string) => `${sid}|${lane}|${run}|${kind}`;

/** A check.out message, kept. At most 40 held: the oldest go first. */
export function putCheckOut(sid: string, m: { lane?: string; run: number; key: string; text: string; at: number }): void {
  if (typeof m.text !== "string" || !Number.isFinite(m.run)) return;
  const k = keyOf(sid, m.lane ?? MAIN_LANE, m.run, m.key);
  outs.delete(k);
  outs.set(k, { text: m.text.slice(-4000), at: m.at });
  while (outs.size > 40) outs.delete(outs.keys().next().value!);
  subs.forEach((f) => f());
}

/**
 * A redraw a minute while `on` (a check under way is on screen): a check cut short reads as stopped once STALE_MS has passed with no
 * word from it (verdict-read.ts settled), with or without anything new coming in.
 */
export function useMinuteTick(on: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setN((x) => x + 1), 60_000);
    return () => clearInterval(t);
  }, [on]);
  return n;
}

/** What the check of `kind` on that run printed last, while it runs; null before anything came. */
export function useCheckOut(sid: string, lane: string, run: number, kind: string): CheckOut | null {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => outs.get(keyOf(sid, lane, run, kind)) ?? null,
    () => null,
  );
}
