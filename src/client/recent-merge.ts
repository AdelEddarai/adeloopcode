import type { RecentSession } from "./storage.js";
import { normFolder } from "./project-captain.js";

/**
 * A remembered thread's folders as a new report of it comes in. One an agent opened (RecentSession.openedFrom) stays filed in its
 * opener's project: that project first, the thread's own folders after it, so opening it never moves it to another card (Arun,
 * 2026-12-06: Forest sidecar, opened from edai300 CVE in edge). Where its own folder is that project's (a copy of it, the usual
 * case), its own report is kept as it is, since it says where the thread really edits. Any other thread takes what it reports, and
 * a report of none never wipes what it was filed under.
 */
export function homeFirst(old: RecentSession | undefined, entry: RecentSession): RecentSession["repos"] {
  // Filed by its opener (TeamCard OpenedThread): the opener's project, before what the thread said of itself so far.
  const filing = !!entry.openedFrom;
  const home = filing ? entry.repos?.[0] : old?.openedFrom ? old.repos?.[0] : undefined;
  const own = filing ? (old?.repos?.length ? old.repos : entry.repos) : entry.repos?.length ? entry.repos : old?.repos;
  if (!home || !own?.length) return own;
  // The same project is the same name in the same folder: two repos called web in two folders are two cards.
  const at = (u: { name: string; path?: string }) => u.name === home.name && (!u.path || !home.path || normFolder(u.path) === normFolder(home.path));
  const same = own.find(at);
  if (same) return [same, ...own.filter((u) => u !== same)];
  return [home, ...own.filter((u) => !at(u))];
}
