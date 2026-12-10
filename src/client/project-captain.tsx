import type { RecentSession, RepoUse } from "./storage.js";

/**
 * Every project card can get a Captain, and each Captain belongs to one project (Arun, 2026-12-05: "Build it", projects + Captains
 * mock): a project you made by its id, a repo by its folder. Two repos called "web" in different folders are two projects, each
 * with its own card and its own Captain; their names then say which folder each is in.
 */

/** A folder as the page compares them: no trailing slash, any case (the server's folderKey resolves links too). */
// macOS's /var, /tmp and /etc are links into /private: a folder read through its link (the runner's real path) is the same one.
export const normFolder = (x: string) => x.replace(/[\\/]+$/, "").replace(/^\/private(?=\/(?:var|tmp|etc)\/)/, "").toLowerCase();
/** Friday's own copies of a project (~/.friday/…) and crew mates' homes (~/Friday/teammates/Ivy): never a project of yours. */
export const isCopyFolder = (x: string) => /[\\/]\.friday[\\/]|[\\/]teammates[\\/]/i.test(x);
/** The folder a folder is in, by its name: "acme" for ~/code/acme/web. */
export const parentWord = (folder: string) => folder.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean).slice(-2, -1)[0] ?? "";
/** A folder's own name: "web" for ~/code/acme/web. */
export const baseWord = (folder: string) => folder.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean).pop() ?? folder;

/** A project's own folder for its Captain, from its threads: never Friday's copy of it or a crew mate's home. A folder Friday made counts. */
export const capFolder = (chats: readonly RecentSession[]) => chats.map((c) => c.repos?.[0]).find((u) => !!u?.path && !isCopyFolder(u.path))?.path;

type Minded = { project: { folder: string; projectId?: string } };

/**
 * The Captain a project has: the one added from it, by its id, first; else the one in its folder, unless that one belongs to another
 * project you made (`live` is the ids of the projects there are now: one whose project was deleted is its folder's again). Never by
 * name alone: two "web"s would share one Captain.
 */
export function managerFor<M extends Minded>(managers: readonly M[], project: { projectId?: string; folder?: string }, live?: ReadonlySet<string>): M | null {
  if (project.projectId) {
    const own = managers.find((m) => m.project.projectId === project.projectId);
    if (own) return own;
  }
  const f = project.folder ? normFolder(project.folder) : "";
  if (!f) return null;
  const free = (m: M) => !m.project.projectId || m.project.projectId === project.projectId || (!!live && !live.has(m.project.projectId));
  return managers.find((m) => free(m) && normFolder(m.project.folder) === f) ?? null;
}

/** Between a repo's name and its folder in a card's key: never in a folder's name. */
const SEP = "@@";
/** The repo name a card key is for. */
export const keyName = (key: string) => key.split(SEP)[0]!;

/**
 * Which card a repo's threads go on: its name, as before, while one folder by that name is in use; with two or more, each folder its
 * own card, the busiest keeping the name alone (so its place and fold stay as they were) and the others the name and their folder.
 * Friday's copies and threads with no folder go with the busiest.
 */
export function repoKeyer(rows: readonly { repos?: RepoUse[] }[]): (u: RepoUse) => string {
  const by = new Map<string, Map<string, number>>();
  for (const r of rows)
    for (const u of r.repos ?? []) {
      if (!u.path || isCopyFolder(u.path)) continue;
      const m = by.get(u.name) ?? new Map<string, number>();
      m.set(normFolder(u.path), (m.get(normFolder(u.path)) ?? 0) + 1);
      by.set(u.name, m);
    }
  const top = new Map([...by].map(([n, m]) => [n, [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0]]));
  return (u) => {
    const m = by.get(u.name);
    if (!m || m.size < 2 || !u.path || isCopyFolder(u.path)) return u.name;
    const f = normFolder(u.path);
    return f === top.get(u.name) ? u.name : `${u.name}${SEP}${f}`;
  };
}

export interface RepoGroup {
  key: string;
  name: string;
  /** Its folder on this computer, the first of its threads' own (not a copy). */
  folder?: string;
  chats: RecentSession[];
}

/** Threads filed by their home repo's card, in the order given (Sidebar.tsx's repo cards; CaptainsPage's projects). */
export function repoGroupsOf(rows: readonly RecentSession[], keyOf: (u: RepoUse) => string = repoKeyer(rows)): RepoGroup[] {
  const by = new Map<string, RepoGroup>();
  for (const r of rows) {
    const u = r.repos?.[0];
    if (!u) continue;
    const key = keyOf(u);
    const g = by.get(key) ?? { key, name: u.name, chats: [] };
    if (!g.folder && u.path && !isCopyFolder(u.path)) g.folder = u.path;
    g.chats.push(r);
    by.set(key, g);
  }
  return [...by.values()];
}

/**
 * The faint word after a project's name when another one shown has the same name: its parent folder's ("web  acme"), only then,
 * never otherwise. `shown` is every project shown, by name and folder.
 */
export function sameNameWord(shown: readonly { name: string; folder?: string }[]): (p: { name: string; folder?: string }) => string {
  const folders = new Map<string, Set<string>>();
  for (const s of shown) {
    const k = s.name.toLowerCase();
    const set = folders.get(k) ?? new Set<string>();
    set.add(s.folder ? normFolder(s.folder) : `?${set.size}`);
    folders.set(k, set);
  }
  return (p) => ((folders.get(p.name.toLowerCase())?.size ?? 0) > 1 && p.folder ? parentWord(p.folder) : "");
}

/**
 * A project's tile hue: one of the kind colours (style.css --k-*), never a state's, keyed on its name as a person reads it (case and
 * punctuation aside), so the same project has the same tile in every place (2026-12-07 audit: a teammate hue made one project's
 * tile amber in the sidebar and coral in a menu, which read as needs-you and failed).
 */
const TILE_HUES = ["--k-blue", "--k-violet", "--k-teal", "--k-indigo", "--k-slate", "--k-rose"];
export const tileHue = (name: string) => `var(${TILE_HUES[[...name.toLowerCase().replace(/[^a-z0-9]+/g, "")].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 2166136261) % TILE_HUES.length]})`;

/** A folder's mark, as herdr's: its first letter on a tile in one of the kind hues, the same one each time. */
export function RepoTile({ name }: { name: string }) {
  return (
    <span className="sb-tile" style={{ background: tileHue(name) }} aria-hidden>
      {(name.replace(/^[^A-Za-z0-9]+/, "")[0] ?? "?").toUpperCase()}
    </span>
  );
}
