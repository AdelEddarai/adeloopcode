import { branchName } from "./Branches.js";
import type { RecentSession } from "./storage.js";

/**
 * The quick start's guesses (QuickStart.tsx; Arun, 2026-12-08, of the mock: "I like 5"): one key from anywhere, a line typed, and
 * the work starts with nothing asked. Where it starts is guessed from what you did last, and each guess is a chip you can change.
 */

/** Words that say nothing about the change, left out of its branch's name. */
const FILLER = new Set("a an the to of in on at for and or but so is are be it its this that these those should would could can will please make let lets we our my me i you your from with into as by not than then them they just also".split(" "));
/** Words that say it is a fix rather than something new. */
const FIXISH = /\b(fix|fixes|bug|bugs|broken|break|breaks|wrong|error|errors|crash|crashes|fail|fails|failing|issue|regression|typo|should|shouldn't|doesn't|isn't|won't|can't)\b/i;

/** A branch for the change, named from its words: "The cart total should round to cents" is fix/cart-total-round-cents. */
export function guessBranch(text: string): string {
  const words = text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9\s'-]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, "").replace(/'/g, ""))
    .filter((w) => w && !FILLER.has(w) && !FIXISH.test(w));
  const slug = words.slice(0, 4).join("-").slice(0, 40).replace(/-+$/, "");
  if (!slug) return "";
  return branchName(`${FIXISH.test(text) ? "fix" : "feat"}/${slug}`);
}

export interface QuickProject {
  name: string;
  path: string;
  /** The branch its last thread here was on, when known: what a new branch starts from. */
  branch?: string;
}

/** Your projects, the one you were last in first: from the threads this browser keeps, then folders you picked. */
export function quickProjects(recents: RecentSession[], folders: string[], nameOf: (repo: { name: string; path: string }) => string): QuickProject[] {
  const by = new Map<string, QuickProject>();
  for (const r of [...recents].sort((x, y) => y.openedAt - x.openedAt)) {
    const repo = r.repos?.[0];
    if (repo?.path && !by.has(repo.path)) by.set(repo.path, { name: nameOf({ name: repo.name || baseName(repo.path), path: repo.path }), path: repo.path });
  }
  for (const p of folders) if (p && !by.has(p)) by.set(p, { name: nameOf({ name: baseName(p), path: p }), path: p });
  return [...by.values()].slice(0, 12);
}

/** A path's last part, on any computer: "/Users/a/shop" and "C:\\code\\shop\\" are both "shop". */
const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
