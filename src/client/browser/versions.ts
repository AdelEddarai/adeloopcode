/**
 * A page's versions, as pictures (the browser side panel, frame 5: "v3 of 3 · Seat stepper", Compare). One is taken each time a
 * save reloads the page (the dev server's hot update or a full reload), so the versions are the build's milestones, not every
 * keystroke: two within MIN_GAP_MS are one (the later picture kept), an identical picture is none, and a page keeps MAX_VERSIONS.
 * The newest is the live page; older ones are pictures to compare with it. Live older versions (a second dev server on that turn's
 * copy) are for later.
 *
 * In this window only, per session and page, so a panel drawn again (another tab group, the session left and come back to) finds
 * them. Never sent anywhere.
 */

export interface PageVersion {
  /** Counted from 1 for the page, never reused: "v3". */
  n: number;
  at: number;
  name: string;
  /** A JPEG data URL. */
  shot: string;
  url: string;
  w: number;
  h: number;
}

export const MAX_VERSIONS = 12;
export const MIN_GAP_MS = 8_000;
/** The largest picture kept (wider ones are scaled down when taken). */
export const SHOT_MAX_W = 1280;

/** `list` with `v` added: merged into the last when they came close together on the same address, dropped when nothing changed. */
export function addVersion(list: readonly PageVersion[], v: Omit<PageVersion, "n">): PageVersion[] {
  const last = list.at(-1);
  if (last && last.shot === v.shot && last.url === v.url) return list as PageVersion[];
  if (last && v.at - last.at < MIN_GAP_MS && last.url === v.url && list.length > 1) return [...list.slice(0, -1), { ...v, n: last.n }];
  const next = [...list, { ...v, n: (last?.n ?? 0) + 1 }];
  return next.length > MAX_VERSIONS ? next.slice(next.length - MAX_VERSIONS) : next;
}

/** "v3 of 3": a version's place, counted as the page counts them. */
export const versionLabel = (v: PageVersion, list: readonly PageVersion[]): string => `v${v.n} of ${list.at(-1)?.n ?? v.n}`;

const store = new Map<string, PageVersion[]>();
const subs = new Set<() => void>();

const NONE: readonly PageVersion[] = [];
/** A page's versions: the same array until they change (useSyncExternalStore reads it each render). */
export function versionsOf(key: string): readonly PageVersion[] {
  return store.get(key) ?? NONE;
}

export function keepVersion(key: string, v: Omit<PageVersion, "n">): void {
  const was = store.get(key) ?? [];
  const next = addVersion(was, v);
  if (next === was) return;
  store.set(key, next);
  for (const f of subs) f();
}

export function onVersions(f: () => void): () => void {
  subs.add(f);
  return () => void subs.delete(f);
}

/** For tests: everything forgotten. */
export function clearVersions(): void {
  store.clear();
}
