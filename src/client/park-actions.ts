import { parkOf, resumed, type Park } from "../park.js";
import type { RecentSession } from "./storage.js";

/**
 * Park and Resume (park.ts; spec 26 item 9), as the sidebar, Home and the ⌘⇧Space box do them: the chat's row changed through the
 * window that holds the list (App.tsx "friday:update-recent"), its draft kept with it. Nothing is stopped or sent.
 */
const draftOf = (sid: string) => {
  try {
    return localStorage.getItem(`mpa.draft.${sid}`) ?? sessionStorage.getItem(`mpa.draft.${sid}`) ?? "";
  } catch {
    return "";
  }
};
const patch = (sid: string, p: Partial<RecentSession>) => dispatchEvent(new CustomEvent("friday:update-recent", { detail: { sid, patch: p } }));

export function parkChat(r: RecentSession): Park {
  const park = parkOf(r, draftOf(r.sid));
  patch(r.sid, { park });
  return park;
}

/** Resume: back on the list as it was, the draft put back in its box when the box lost it, and the chat opened. */
export function resumeChat(r: RecentSession): void {
  const next = resumed(r);
  patch(r.sid, { park: undefined, back: next.back });
  try {
    if (r.park?.draft && !draftOf(r.sid)) localStorage.setItem(`mpa.draft.${r.sid}`, r.park.draft);
  } catch {}
  dispatchEvent(new CustomEvent("friday:open-session", { detail: { sid: r.sid, invite: r.invite } }));
}

/** The back line answered (Carry on, or ×). */
export const clearBack = (sid: string) => patch(sid, { back: undefined });
