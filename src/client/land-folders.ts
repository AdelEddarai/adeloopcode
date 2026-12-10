import type { RecentSession } from "./storage.js";

const same = (a?: string, b?: string) => !!a && !!b && a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();

/** Two folder paths as the same folder, whatever the trailing slash or case (Windows). */
export const sameFolder = same;

/** The project folders the sidebar knows, most recently opened first: where Land it and Release can work (LandPage, ReleasePage). */
export function knownFolders(recents: readonly RecentSession[]): string[] {
  const out: string[] = [];
  for (const r of [...recents].sort((a, b) => b.openedAt - a.openedAt)) for (const u of r.repos ?? []) if (u.path && !u.made && !out.some((o) => same(o, u.path))) out.push(u.path);
  return out;
}
