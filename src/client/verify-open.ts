import { useSyncExternalStore } from "react";

/**
 * Which run's check the side panel shows, per session (VerifyPane.tsx; Arun, 2026-12-02: "Press “Checking” anywhere and the check
 * opens live"). Opened from the reply's evidence card, a "Checking" word in the sidebar or the thread card; SessionView opens the panel.
 */
export type VerifyEntry = { lane: string; run: number; /** The session's Checks list, not one run's check (check-panel v2: the list opened from the panel menu, or All checks). */ view?: "list"; /** The stage to show first ("+2 more" under the card's issues opens the review). */ stage?: import("../verdict.js").StageKey; /** When it was asked for: the same stage asked again picks it again. */ at?: number };

const opened = new Map<string, VerifyEntry>();
const subs = new Set<() => void>();
const ping = () => subs.forEach((f) => f());

/** Opens the check of run `run` (its run.ended) on `lane`, and the side panel on it. */
export function showVerify(sid: string, entry: VerifyEntry): void {
  opened.set(sid, { ...entry, at: Date.now() });
  ping();
  dispatchEvent(new CustomEvent("friday:open-verify", { detail: { sid } }));
}

/** The same, picked without opening the side panel: a Check tab in a tab group shows it (TabGroups.tsx, 2026-12-05). */
export function pickVerify(sid: string, entry: VerifyEntry): void {
  opened.set(sid, { ...entry, at: Date.now() });
  ping();
}

export function closeVerify(sid: string): void {
  if (!opened.delete(sid)) return;
  ping();
}

export function useVerify(sid: string): VerifyEntry | null {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => opened.get(sid) ?? null,
    () => null,
  );
}
