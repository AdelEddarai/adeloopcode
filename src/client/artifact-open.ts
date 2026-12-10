import { useSyncExternalStore } from "react";

/** Which artifact is open in each session's Work panel: its own small module, so the session screen needn't load the rest. */

// ── The artifact open in a session's Work panel ───────────────────────────────────────────────────────────────────────────────

const opened = new Map<string, string | null>();
const openSubs = new Set<() => void>();

/** Open an artifact in its session's Work panel (null goes back to the list). */
export function openArtifact(sid: string, id: string | null) {
  opened.set(sid, id);
  openSubs.forEach((f) => f());
}

/** Ask the session in view to open an artifact in its Work panel, opening the panel itself (SessionView listens). */
export function showArtifact(sid: string, id: string) {
  openArtifact(sid, id);
  dispatchEvent(new CustomEvent("friday:open-artifact", { detail: { sid, id } }));
}

export function useOpenArtifact(sid: string): string | null {
  return useSyncExternalStore(
    (cb) => (openSubs.add(cb), () => void openSubs.delete(cb)),
    () => opened.get(sid) ?? null,
  );
}

