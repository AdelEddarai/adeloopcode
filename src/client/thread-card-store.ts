import { useSyncExternalStore } from "react";

/** Whether the thread card (ThreadCard.tsx) is open, peeking over a narrow chat, and whether the chat has room for it beside: kept apart from the card so the session screen reads it without loading the card. */

const OPEN_KEY = "friday.threadCard";
export const FOLD_KEY = "friday.threadCard.agents";
export const read = (k: string, dflt: boolean) => {
  try {
    const v = localStorage.getItem(k);
    return v === null ? dflt : v === "1";
  } catch {
    return dflt;
  }
};
export const write = (k: string, v: boolean) => {
  try {
    localStorage.setItem(k, v ? "1" : "0");
  } catch {
    // A preference: losing it costs nothing.
  }
};

/** Open (kept, where the chat has room for it beside), peeking (over a narrow chat, until a press elsewhere), and the room. */
let card = { open: read(OPEN_KEY, true), peek: false, wide: true };
const subs = new Set<() => void>();
const set = (next: Partial<typeof card>) => {
  card = { ...card, ...next };
  for (const f of subs) f();
};
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useThreadCard = () => useSyncExternalStore(subscribe, () => card);
/** Whether the card shows now. */
export const cardShown = (c: typeof card) => (c.wide ? c.open : c.peek);
/**
 * Whether the card shows docked beside the chat, alone: what the session screen draws by, so it is drawn again when the card comes
 * or goes there and not for the room crossing its line under a closed card, or the card peeking (Arun, 2026-12-06: "the whole app
 * is laggy when i close and open the side bar").
 */
export const useCardDocked = () => useSyncExternalStore(subscribe, () => card.wide && cardShown(card));
export function toggleThreadCard() {
  if (card.wide) {
    write(OPEN_KEY, !card.open);
    set({ open: !card.open, peek: false });
  } else set({ peek: !card.peek });
}
export const setCardWide = (wide: boolean) => card.wide !== wide && set({ wide, peek: false });
export const closePeek = () => card.peek && set({ peek: false });

