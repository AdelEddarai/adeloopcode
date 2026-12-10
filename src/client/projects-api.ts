/**
 * Small page-side helpers for starting work from outside a session's page (Point at it's card, point-it.tsx): who is at this
 * computer, the projects worked in lately, the coding tool a session starts on, and opening a session in the main window.
 */
import { ENGINE_TOOLS, type EngineTool } from "../types.js";
import { loadRecentFolders, loadRecentFolderTimes, loadRecents, type Identity } from "./storage.js";
import { folderName } from "./Workspace.js";

/** A project worked in lately: its name, folder, and when (ms). */
export interface RecentProject {
  name: string;
  path: string;
  at?: number;
}

/** Who is at this computer (the local edition has one person), for the page's own calls. */
export async function whoAmI(): Promise<Identity | null> {
  const b = (await fetch("/api/me", { credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)) as { user?: { id: string; name: string } } | null;
  return b?.user ? { id: b.user.id, name: b.user.name } : null;
}

/**
 * The projects worked in lately, newest first: each session's first folder, as the sidebar and the menu bar's panel list them, and
 * the folders picked lately on the new-session page.
 */
export function recentProjects(max = 16): RecentProject[] {
  const by = new Map<string, RecentProject>();
  for (const r of [...loadRecents()].sort((x, y) => y.openedAt - x.openedAt)) {
    const repo = r.repos?.[0];
    if (repo?.path && !by.has(repo.path)) by.set(repo.path, { name: folderName({ name: repo.name, path: repo.path }), path: repo.path, at: r.openedAt });
  }
  const times = loadRecentFolderTimes();
  for (const p of loadRecentFolders()) {
    if (by.has(p) || !/^([a-zA-Z]:)?[\\/]/.test(p)) continue;
    const name = p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
    by.set(p, { name: folderName({ name, path: p }), path: p, at: times[p] ?? 0 });
  }
  return [...by.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, max);
}

/** The coding tool a session starts on when none is picked: the first signed in, else the first installed (Code.tsx's own rule). */
export function readyTool(tools: readonly { tool: string; path?: string | null; loggedIn?: boolean | null; unavailable?: unknown }[]): EngineTool | "" {
  const has = (ok: (x: (typeof tools)[number]) => boolean) => ENGINE_TOOLS.find((t) => tools.some((x) => x.tool === t && x.path && !x.unavailable && ok(x)));
  return has((x) => x.loggedIn === true) ?? has((x) => x.loggedIn !== false) ?? "";
}

/** A session opened in the main window, as the menu bar's panel opens one. */
export function openSession(sid: string, invite: string): void {
  dispatchEvent(new CustomEvent("friday:open-session", { detail: { sid, invite } }));
}
