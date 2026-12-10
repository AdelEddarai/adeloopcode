import { useSyncExternalStore } from "react";
import type { UiCard } from "../gen-ui-model.js";

/**
 * What the side panel's Canvas shows, per session (spec 18; Arun, 2026-11-30: "letting the coding tools them self display whatever
 * they do on the chat"): a file or page an agent showed (gen-ui-visual.tsx), at its `at`th item, or a coding session's artifact.
 * Opened from a card in the chat; SessionView opens the panel on it.
 */
export type CanvasEntry = { kind: "visual"; card: UiCard; id: string; lane: string; at: number } | { kind: "artifact"; id: string } | { kind: "ade"; view: AdeView; id: string; label: string };

/**
 * An ADE card opened in the side panel from its Open (ade/AdeCards.tsx; Arun, 2026-12-06: the panel opens "only when clicked"): a long
 * output's whole log, a test run, a data card's pinboard, a code diagram, the session's shelf of everything made. Its tab says what it is.
 */
export type AdeView =
  | { type: "log"; call: string; lane: string; title: string; jump?: "error" }
  | { type: "test"; call: string; lane: string }
  | { type: "data"; call: string; lane: string; title: string }
  | { type: "graph"; seq: number; at: number; lane: string }
  | { type: "made"; pick?: string };

const opened = new Map<string, CanvasEntry>();
const subs = new Set<() => void>();
const ping = () => subs.forEach((f) => f());

/** Opens `entry` in session `sid`'s Canvas, and the side panel on it. */
export function showCanvas(sid: string, entry: CanvasEntry): void {
  opened.set(sid, entry);
  ping();
  dispatchEvent(new CustomEvent("friday:open-canvas", { detail: { sid } }));
}

/** Changes which item of what is open shows, without opening anything. */
export function canvasAt(sid: string, at: number): void {
  const e = opened.get(sid);
  if (e?.kind !== "visual" || e.at === at) return;
  opened.set(sid, { ...e, at });
  ping();
}

export function closeCanvas(sid: string): void {
  if (!opened.delete(sid)) return;
  ping();
}

export function useCanvas(sid: string): CanvasEntry | null {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => opened.get(sid) ?? null,
    () => null,
  );
}
