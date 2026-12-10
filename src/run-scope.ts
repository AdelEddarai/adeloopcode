import type { DiffFile } from "./types.js";

/**
 * What one run changed, as its check scopes it (Arun's check, 2026-12-06: "commit 252354f + 580 changed files", mostly
 * `.claude/skills/...`, and "5 areas past the ask", for a run that changed none of them). A session's change set names every file
 * changed since the session first looked, so a run's check counted what earlier runs, installs and tools had changed too. Here the
 * change set as the run left it is read against the one logged before it started: a file the same in both was there before the
 * run and isn't its work. What it did change is split into what it wrote and what tools and installs churn (skills folders,
 * lockfiles beside an unchanged manifest), which is shown folded and never counted as the change.
 */

/** Folders and files coding tools and their installers write for themselves: skills, settings, caches. */
const TOOL_PATH = /(^|\/)(?:\.claude|\.agents|\.cursor|\.codex|\.gemini|\.windsurf|\.kiro|\.continue|\.aider[^/]*|\.friday[^/]*|node_modules|__pycache__|\.venv|\.pytest_cache|\.mypy_cache|\.ruff_cache)\/|(^|\/)(?:skills-lock\.json|\.DS_Store|\.aider[^/]*)$/;
/** A lockfile, and the manifest whose change makes its change part of the work. */
const LOCKS: [RegExp, string[]][] = [
  [/(^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/, ["package.json"]],
  [/(^|\/)Cargo\.lock$/, ["Cargo.toml"]],
  [/(^|\/)(?:poetry\.lock|uv\.lock|pdm\.lock)$/, ["pyproject.toml"]],
  [/(^|\/)Pipfile\.lock$/, ["Pipfile"]],
  [/(^|\/)Gemfile\.lock$/, ["Gemfile"]],
  [/(^|\/)go\.sum$/, ["go.mod"]],
  [/(^|\/)composer\.lock$/, ["composer.json"]],
  [/(^|\/)Podfile\.lock$/, ["Podfile"]],
];

/** Whether a changed file is tool or install churn rather than the work, given every path the same run changed. */
export function isToolChurn(path: string, changed: ReadonlySet<string>): boolean {
  if (TOOL_PATH.test(path)) return true;
  for (const [lock, manifests] of LOCKS) {
    if (!lock.test(path)) continue;
    const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
    return !manifests.some((m) => changed.has(`${dir}${m}`));
  }
  return false;
}

/** Whether a reviewer's "past the ask" line is only about tool churn: every path it names is (verdict.ts extraParts' paths). */
export const churnOnly = (paths: readonly string[]): boolean => paths.length > 0 && paths.every((p) => TOOL_PATH.test(p.endsWith("/") ? `${p}x` : p));

type Diff = { files: readonly DiffFile[]; more?: readonly string[] | undefined };

export interface RunScope {
  /** What the run wrote. */
  own: DiffFile[];
  /** Named past the change set's listed files: new since the run started, so the run's, but with no counts. */
  ownMore: string[];
  /** Tool and install churn the run left (skills folders, a lockfile beside an unchanged manifest): shown folded, not counted. */
  tools: DiffFile[];
  toolsMore: string[];
  /** Files already changed before the run, the same after it: not its work. */
  earlier: number;
}

const same = (a: DiffFile, b: DiffFile) => a.status === b.status && a.additions === b.additions && a.deletions === b.deletions && (a.patch === b.patch || !a.patch || !b.patch) && (a.repo ?? "") === (b.repo ?? "");

/**
 * One run's own change: `after`, the change set as it ended, less what `before` (the last one logged before it started; null when
 * there was none, the session's first run) already had the same. A name only listed past the files (`more`) counts as the run's
 * only when it is new.
 */
export function runScope(before: Diff | null, after: Diff): RunScope {
  const key = (f: DiffFile) => `${f.repo ?? ""}\u0000${f.path}`;
  const was = new Map((before?.files ?? []).map((f) => [key(f), f]));
  const wasNamed = new Set([...(before?.files ?? []).map((f) => f.path), ...(before?.more ?? [])]);
  const changed = after.files.filter((f) => {
    const w = was.get(key(f));
    return !w || !same(w, f);
  });
  const changedMore = (after.more ?? []).filter((p) => !before || !wasNamed.has(p));
  const paths = new Set([...changed.map((f) => f.path), ...changedMore]);
  const earlier = after.files.length - changed.length + (after.more ?? []).length - changedMore.length;
  return {
    own: changed.filter((f) => !isToolChurn(f.path, paths)),
    ownMore: changedMore.filter((p) => !isToolChurn(p, paths)),
    tools: changed.filter((f) => isToolChurn(f.path, paths)),
    toolsMore: changedMore.filter((p) => isToolChurn(p, paths)),
    earlier,
  };
}

/**
 * A try sent back, scoped: what it changed itself and what its tries changed together since the first started (`chain`), each file
 * once. A fix that puts a file back as it was before the first try is still this try's change: its page is walked again.
 */
export function chainScope(chain: Diff | null, run: Diff | null, after: Diff): RunScope {
  const a = runScope(chain, after);
  const b = runScope(run, after);
  const union = (x: DiffFile[], y: DiffFile[]) => [...x, ...y.filter((f) => !x.some((g) => g.path === f.path && (g.repo ?? "") === (f.repo ?? "")))];
  const names = (x: string[], y: string[]) => [...new Set([...x, ...y])];
  const own = union(a.own, b.own);
  const tools = union(a.tools, b.tools);
  return { own, ownMore: names(a.ownMore, b.ownMore), tools, toolsMore: names(a.toolsMore, b.toolsMore), earlier: Math.max(0, after.files.length + (after.more?.length ?? 0) - own.length - tools.length - names(a.ownMore, b.ownMore).length - names(a.toolsMore, b.toolsMore).length) };
}
