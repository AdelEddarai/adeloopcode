import { useEffect } from "react";
import type { SessionState } from "../session/projection.js";
import type { Member, SessionEvent } from "../types.js";
import type { Send } from "./useSession.js";

/**
 * A thread drawn beside another (SessionView.tsx `beside`), as its own screen knows it, for the split (split-layout.tsx; Arun,
 * 2026-12-06: "4 threads in view ... clean and visible"): its state for its pane's header (how its run stands, its coding tools), and
 * what its side views need to show it (its events, the way to send to it), so they follow the pane with the keyboard. Only the
 * writing side, kept small: the session screen carries it (bundle budget); the reading side is in the split's own chunk.
 */
export interface PaneCtx {
  sid: string;
  invite: string;
  state: SessionState;
  events: SessionEvent[];
  me: Member;
  send: Send;
}

export const paneCtxs = new Map<string, PaneCtx>();
export const paneSubs = new Map<string, Set<() => void>>();
const tell = (sid: string) => paneSubs.get(sid)?.forEach((f) => f());

export function usePaneLink(sid: string, invite: string, state: SessionState | null | undefined, events: SessionEvent[], me: Member | null | undefined, send: Send, beside: boolean): void {
  useEffect(() => {
    if (!beside || !state || !me) return;
    paneCtxs.set(sid, { sid, invite, state, events, me, send });
    tell(sid);
  }, [sid, invite, state, events, me, send, beside]);
  // Let go only when it is no longer drawn beside (not on each change, where the views would flick to this thread and back).
  useEffect(() => (beside ? () => void (paneCtxs.delete(sid), tell(sid)) : undefined), [sid, beside]);
}
