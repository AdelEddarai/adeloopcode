/**
 * The data cards pinned in a session (ADE frame 3), on this computer, per session: the query, its lane, and how long it last took,
 * which decides whether it runs again by itself on a save (ade.ts rerunPolicy: read-only and under ten seconds) or says "Out of date".
 * The shelf's pins (frame 7) live here too.
 */
export interface DataPin {
  call: string;
  lane: string;
  title: string;
  command: string;
  ms: number;
  /** Its latest output when it ran again, and when. */
  output?: string;
  at?: number;
  /** Its last run again didn't give a table back: why, in a line. */
  failed?: string | undefined;
}

const KEY = (sid: string) => `friday.ade.pins.${sid}`;
const SHELF = (sid: string) => `friday.ade.shelf.${sid}`;
const subs = new Set<() => void>();

export function pinned(sid: string): DataPin[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY(sid)) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as DataPin[]).filter((x) => x && typeof x.call === "string" && typeof x.command === "string") : [];
  } catch {
    return [];
  }
}
export function setPinned(sid: string, pins: DataPin[]): void {
  try {
    // A query's output can be large: only the last 50 KB of each is kept with its pin.
    localStorage.setItem(KEY(sid), JSON.stringify(pins.slice(-20).map((p) => (p.output && p.output.length > 50_000 ? { ...p, output: p.output.slice(-50_000) } : p))));
  } catch {
    // Storage full or off: the pin lasts until the page goes.
  }
  subs.forEach((f) => f());
}
export function onPins(f: () => void): () => void {
  subs.add(f);
  return () => void subs.delete(f);
}

/** Shelf items pinned, by id. */
export function shelfPins(sid: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(SHELF(sid)) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export function toggleShelfPin(sid: string, id: string): string[] {
  const had = shelfPins(sid);
  const next = had.includes(id) ? had.filter((x) => x !== id) : [...had, id];
  try {
    localStorage.setItem(SHELF(sid), JSON.stringify(next.slice(-100)));
  } catch {
    // As above.
  }
  return next;
}
