import { ownersOf, type OwnerRule } from "./repo-ways.js";


/**
 * Ramping up on unfamiliar code (spec 26 item 11; Arun, 2026-12-09: "make this built and designed for… people in teams"): Deep Dive
 * says how a part of the repo works and where things live; this says who usually changes it, from git history, and who owns it by
 * CODEOWNERS, so the person knows whom to ask. Pure: the runner runs `git log` (runner/ramp-up.ts) and hands the text in.
 */

export interface Changer {
  name: string;
  email: string;
  /** Commits touching the files, in the window read. */
  commits: number;
  /** Their newest such commit (ms). */
  last: number;
}

/** Bots and merge tooling are not people to ask. */
const BOT = /\[bot\]|^dependabot|^renovate|^github-actions|^greenkeeper|^snyk-bot|noreply@github\.com$/i;

/**
 * `git log --format=%x1e%an%x1f%ae%x1f%at --name-only` read into who changed the given files most, newest breaking ties. One
 * person under two spellings of their name but one email is one person.
 */
export function changersFrom(log: string, top = 3): Changer[] {
  const by = new Map<string, Changer>();
  for (const rec of log.split("\x1e")) {
    const head = rec.split("\n")[0] ?? "";
    const [name = "", email = "", at = ""] = head.split("\x1f");
    if (!name.trim() || BOT.test(name) || BOT.test(email)) continue;
    const key = (email.trim() || name.trim()).toLowerCase();
    const t = Number(at) * 1000 || 0;
    const c = by.get(key) ?? { name: name.trim(), email: email.trim(), commits: 0, last: 0 };
    c.commits += 1;
    if (t > c.last) (c.last = t), (c.name = name.trim());
    by.set(key, c);
  }
  return [...by.values()].sort((a, b) => b.commits - a.commits || b.last - a.last).slice(0, top);
}

/** The owners CODEOWNERS names for the files, each once, the most files first. */
export function codeOwnersFor(rules: OwnerRule[] | undefined, files: string[]): string[] {
  if (!rules?.length) return [];
  const n = new Map<string, number>();
  for (const f of files) for (const o of ownersOf(rules, f)) n.set(o, (n.get(o) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([o]) => o).slice(0, 4);
}

const ago = (ms: number, now: number) => {
  const d = Math.floor((now - ms) / 86_400_000);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 45 ? `${d} days ago` : d < 540 ? `${Math.round(d / 30)} months ago` : `${Math.round(d / 365)} years ago`;
};

/** One person's line: "Ann Lee · 23 changes · last 3 days ago". */
export const changerLine = (c: Changer, now = Date.now()): string => [c.name, `${c.commits} ${c.commits === 1 ? "change" : "changes"}`, c.last ? `last ${ago(c.last, now)}` : ""].filter(Boolean).join(" · ");

/** The few words for an agent's answer: who to ask about these files. */
export function whoToAsk(changers: Changer[], owners: string[]): string {
  const parts: string[] = [];
  if (owners.length) parts.push(`owned by ${owners.join(", ")} (CODEOWNERS)`);
  if (changers.length) parts.push(`usually changed by ${changers.map((c) => c.name).join(", ")}`);
  return parts.length ? `Who to ask: ${parts.join("; ")}.` : "";
}

/** The files an answer cites as `path:line` or `path:start-end` in backticks (deep-dive.ts citationsIn's shape), each once. */
export function citedFiles(md: string): string[] {
  const out: string[] = [];
  for (const m of md.replace(/```[\s\S]*?(```|$)/g, "").matchAll(/`([^`\s:]+\/[^`\s:]*|[\w.-]+\.\w{1,6}):\d+(?:-\d+)?`/g)) {
    const f = m[1]!.replace(/\\/g, "/").replace(/^\.\//, "");
    if (!f.startsWith("/") && !out.includes(f)) out.push(f);
  }
  return out.slice(0, 40);
}
