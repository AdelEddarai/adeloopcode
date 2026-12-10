/**
 * Land it (Arun, 2026-12-02, workflow boost frame 2: "Finished branches from every session, landed as one build: merged, conflicts
 * settled or asked, tested, installed, and what landed said back"). What is pure about it, so it is tested without a repository:
 * the order the branches merge in and the files they share, which conflicts Friday settles by itself (a size budget both raised,
 * import lines both added, a lockfile), a size budget a merge went over by a little and the edit that raises it, and the job's
 * shape the page draws. The runner carries it out (runner/land.ts); the page is client/LandPage.tsx.
 */

/** A proof verdict as the audit log names it (verdict.ts VerdictPhase), or none. */
export type Verdict = "verified" | "unproven" | "failed" | "checking" | "needs" | null;

/** A branch that could land, as the runner finds it and the page adds what the sessions know. */
export interface LandBranch {
  name: string;
  /** Commits on it that the target hasn't. */
  ahead: number;
  /** Files it changes since it left the target (three-dot), at most 400. */
  files: string[];
  /** Its latest commit's subject and time. */
  subject: string;
  at: number;
  /** The folder it is checked out in, when it is one of the project's worktrees. */
  worktree?: string;
  /** That folder is one of Friday's session copies (~/.friday/worktrees, ~/.friday-worktrees). */
  session?: boolean;
  /** Uncommitted changes in that folder: not all of its work would land. */
  dirty?: number;
}

/** What the order of a landing goes by: each picked branch, its files and its verdict. */
export interface OrderItem {
  name: string;
  files: readonly string[];
  verdict?: Verdict;
}

const VERDICT_RANK: Record<string, number> = { verified: 0, none: 1, checking: 2, needs: 3, unproven: 3, failed: 4 };
const rankOf = (v: Verdict | undefined) => VERDICT_RANK[v ?? "none"] ?? 1;

/** Files two of the picked branches both change, each pair once, most shared first. */
export function overlaps(items: readonly OrderItem[]): { a: string; b: string; files: string[] }[] {
  const out: { a: string; b: string; files: string[] }[] = [];
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      const theirs = new Set(items[j]!.files);
      const files = items[i]!.files.filter((f) => theirs.has(f));
      if (files.length) out.push({ a: items[i]!.name, b: items[j]!.name, files: [...files].sort() });
    }
  return out.sort((x, y) => y.files.length - x.files.length || x.a.localeCompare(y.a));
}

/**
 * The order Friday merges the picked branches in: verified first, then the ones that share the fewest files with the others (each
 * merge then meets as little as it can), then the smaller change, then by name so the order never wavers.
 */
export function mergeOrder(items: readonly OrderItem[]): string[] {
  const shared = new Map(items.map((it) => [it.name, 0]));
  for (const o of overlaps(items)) {
    shared.set(o.a, shared.get(o.a)! + o.files.length);
    shared.set(o.b, shared.get(o.b)! + o.files.length);
  }
  return [...items]
    .sort((x, y) => rankOf(x.verdict) - rankOf(y.verdict) || shared.get(x.name)! - shared.get(y.name)! || x.files.length - y.files.length || x.name.localeCompare(y.name))
    .map((x) => x.name);
}

/** "proof and decisions both change Activity.tsx and the bundle budget": the overlap line's words, from the branches' short names. */
export function overlapLine(o: readonly { a: string; b: string; files: string[] }[], short: (branch: string) => string = shortBranch): string {
  if (!o.length) return "";
  const names = (f: string) => f.split("/").pop() ?? f;
  const first = o[0]!;
  const shown = first.files.slice(0, 2).map(names);
  const more = first.files.length - shown.length;
  const files = more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(" and ");
  const rest = o.length > 1 ? `; ${o.length - 1} more pair${o.length === 2 ? "" : "s"} share files too` : "";
  return `${short(first.a)} and ${short(first.b)} both change ${files}${rest}.`;
}

/** A branch as it reads in a sentence: "friday/proof-everywhere-1a2b3c4d" → "proof-everywhere". */
export function shortBranch(b: string): string {
  const last = b.split("/").pop() ?? b;
  return last.replace(/-[0-9a-f]{8}$/, "") || last;
}

// ── Conflicts ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One conflict in a file, as git leaves it with merge.conflictStyle=diff3: ours (the landing so far), the base, theirs (the branch). */
export interface Hunk {
  ours: string[];
  base: string[] | null;
  theirs: string[];
}
/** A file with conflicts, as plain text around its hunks. */
export interface Conflicted {
  /** Text between hunks: parts.length === hunks.length + 1. */
  parts: string[][];
  hunks: Hunk[];
  /** The file's line ending. */
  eol: "\n" | "\r\n";
}

/** A file's text read into the text around its conflicts and the conflicts themselves; null when it has none or they don't parse. */
export function parseConflicts(text: string): Conflicted | null {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const parts: string[][] = [[]];
  const hunks: Hunk[] = [];
  let mode: "text" | "ours" | "base" | "theirs" = "text";
  let h: Hunk | null = null;
  for (const line of lines) {
    if (mode === "text" && line.startsWith("<<<<<<<")) {
      h = { ours: [], base: null, theirs: [] };
      mode = "ours";
    } else if (mode === "ours" && line.startsWith("|||||||")) {
      h!.base = [];
      mode = "base";
    } else if ((mode === "ours" || mode === "base") && line.startsWith("=======")) mode = "theirs";
    else if (mode === "theirs" && line.startsWith(">>>>>>>")) {
      hunks.push(h!);
      parts.push([]);
      mode = "text";
    } else if (mode === "text") parts[parts.length - 1]!.push(line);
    else if (mode === "ours") h!.ours.push(line);
    else if (mode === "base") h!.base!.push(line);
    else h!.theirs.push(line);
  }
  if (mode !== "text" || !hunks.length) return null;
  return { parts, hunks, eol };
}

/** The text back together, each hunk replaced by what settled it. */
export function joinSettled(c: Conflicted, settled: readonly string[][]): string {
  const out: string[] = [];
  c.parts.forEach((p, i) => {
    out.push(...p);
    if (i < settled.length) out.push(...settled[i]!);
  });
  return out.join(c.eol);
}

/** How a hunk was settled, for the step's line: "both raised the size budget", "both added imports". */
export type SettleWhy = "budget" | "imports";
export const SETTLE_WORDS: Record<SettleWhy | "lockfile", string> = { budget: "both raised the size budget", imports: "both added imports", lockfile: "the lockfile made again" };

const COMMENT = /^\s*(\/\/|\/\*|\*|#)/;
const BUDGET = /^(\s*)(?:export\s+)?(?:const|let|var)\s+([A-Z][A-Z0-9_]*)\s*=\s*(\d+(?:\.\d+)?)\s*;?\s*(\/\/.*)?$/;
const IMPORT = /^\s*import\s[^;]*\bfrom\s+["'][^"']+["'];?\s*$|^\s*import\s+["'][^"']+["'];?\s*$/;

/** A test file of the kind a size budget lives in (test/client-bundle.test.ts and the like). */
export const isTestFile = (path: string) => /(^|\/)(test|tests|__tests__|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
/** A lockfile Friday makes again rather than merging by hand. */
export const lockfileOf = (path: string): "npm" | "yarn" | "pnpm" | null => {
  const base = path.split("/").pop();
  return base === "package-lock.json" || base === "npm-shrinkwrap.json" ? "npm" : base === "yarn.lock" ? "yarn" : base === "pnpm-lock.yaml" ? "pnpm" : null;
};

/** The one budget constant a side of a hunk changes, with the comment lines it adds: null when it is anything else. */
function budgetSide(lines: readonly string[]): { comments: string[]; line: string; name: string; value: number; indent: string } | null {
  const consts = lines.filter((l) => l.trim() && !COMMENT.test(l));
  if (consts.length !== 1) return null;
  const m = BUDGET.exec(consts[0]!);
  if (!m) return null;
  return { comments: lines.filter((l) => l !== consts[0]), line: consts[0]!, name: m[2]!, value: Number(m[3]), indent: m[1]! };
}

/**
 * A hunk Friday settles by itself, or null when a person has to choose. Only two kinds, both where nothing can be lost:
 * - a size budget both sides raised (one `const NAME = 979;` each, the same name, in a test file): the larger of the two, with
 *   both sides' notes above it. The landing's own tests then say whether the build fits it; the page offers to raise it to the
 *   measured size if not (budgetFailures, raiseBudget).
 * - import lines both sides only added: every one of them, once.
 */
export function settleHunk(h: Hunk, path: string): { lines: string[]; why: SettleWhy } | null {
  const base = h.base ?? [];
  if (isTestFile(path)) {
    const o = budgetSide(h.ours);
    const t = budgetSide(h.theirs);
    const b = h.base ? budgetSide(base) : null;
    if (o && t && o.name === t.name && (!h.base || (b && b.name === o.name))) {
      const keep = o.value >= t.value ? o : t;
      // Both sides' notes, each once (a note the base had is on both sides, so it stays once too).
      const notes = [...o.comments, ...t.comments.filter((c) => !o.comments.includes(c))];
      return { lines: [...notes, keep.line], why: "budget" };
    }
  }
  // Imports: both sides kept every line the base had and added only imports.
  const added = (side: string[]) => side.filter((l) => !base.includes(l));
  const keepsBase = (side: string[]) => base.every((l) => side.includes(l));
  const onlyImports = (ls: string[]) => ls.length > 0 && ls.every((l) => IMPORT.test(l) || !l.trim());
  if (keepsBase(h.ours) && keepsBase(h.theirs) && onlyImports([...added(h.ours), ...added(h.theirs)].filter((l) => l.trim()))) {
    const lines: string[] = [];
    for (const l of [...h.ours, ...added(h.theirs)]) if (!l.trim() || !lines.includes(l)) lines.push(l);
    return { lines, why: "imports" };
  }
  return null;
}

/** A file's conflicts settled by Friday, every one of them, or null (and the file is the person's to settle). */
export function settleFile(text: string, path: string): { text: string; why: SettleWhy[]; shown: { minus: string[]; plus: string[] } } | null {
  const c = parseConflicts(text);
  if (!c) return null;
  const settled: string[][] = [];
  const why: SettleWhy[] = [];
  const minus: string[] = [];
  const plus: string[] = [];
  for (const h of c.hunks) {
    const s = settleHunk(h, path);
    if (!s) return null;
    settled.push(s.lines);
    why.push(s.why);
    // What the step shows: for a budget, the two numbers and the one kept; for imports, the lines added.
    if (s.why === "budget") {
      minus.push(...[h.ours, h.theirs].map((side) => budgetSide(side)!.line.trim()));
      plus.push(s.lines[s.lines.length - 1]!.trim());
    } else plus.push(...s.lines.filter((l) => l.trim() && !h.ours.includes(l)).map((l) => l.trim()));
  }
  return { text: joinSettled(c, settled), why: [...new Set(why)], shown: { minus, plus } };
}

// ── Size budgets ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A size budget the landing's tests went over: what it measured, the budget, by how much, in the unit the test said. */
export interface BudgetOver {
  measured: number;
  budget: number;
  over: number;
  unit: string;
}

/**
 * The budgets a test run says it went over, from lines like "downloads 980.2 KB brotli …, 1.2 KB over its 979 KB budget". Each
 * budget once; the order the output says them in.
 */
export function budgetFailures(output: string): BudgetOver[] {
  const t = output.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
  const out: BudgetOver[] = [];
  const re = /(\d+(?:\.\d+)?) ?(KB|kB|MB|B|ms)\b[^\n]*?(\d+(?:\.\d+)?) ?\2 over its (\d+(?:\.\d+)?) ?\2 budget/g;
  for (const m of t.matchAll(re)) {
    const b = { measured: Number(m[1]), over: Number(m[3]), budget: Number(m[4]), unit: m[2]! };
    if (!out.some((x) => x.budget === b.budget && x.measured === b.measured)) out.push(b);
  }
  return out;
}

/** Over by little enough that raising it is the person's call, not a sign something big crept in: 1% of the budget, or 3 units. */
export const smallMargin = (b: BudgetOver) => b.over > 0 && (b.over <= 3 || b.over <= b.budget * 0.01);

/** The budget a measured size is raised to: the next whole number above it, as Arun raises them (978.0 → 979). */
export const raisedTo = (measured: number) => Math.floor(measured) + 1;

/** "Dec 2 2026", as the budget notes say their dates. */
export function noteDate(at: Date): string {
  return `${at.toLocaleString("en-US", { month: "short", timeZone: "UTC" })} ${at.getUTCDate()} ${at.getUTCFullYear()}`;
}

/**
 * The constant in a test file's text holding `budget`, raised to `to` with a dated note above it in the file's own words
 * ("To 980 on Dec 2 2026 for landing …: 979.3 measured."). Null when the file has no such constant, or more than one.
 */
export function raiseBudget(text: string, budget: number, to: number, why: string, measured: number, unit: string, at = new Date()): { text: string; name: string } | null {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const hits = lines.flatMap((l, i) => {
    const m = BUDGET.exec(l);
    return m && Number(m[3]) === budget ? [{ i, m }] : [];
  });
  if (hits.length !== 1) return null;
  const { i, m } = hits[0]!;
  const note = `${m[1]}// To ${to} on ${noteDate(at)} for ${why.replace(/\s+/g, " ").trim()}: ${measured.toFixed(1)} ${unit} measured.`;
  const line = lines[i]!.replace(new RegExp(`(=\\s*)${String(budget).replace(".", "\\.")}`), `$1${to}`);
  lines.splice(i, 1, note, line);
  return { text: lines.join(eol), name: m[2]! };
}

// ── The job ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type StepKey = "merge" | "types" | "unit" | "e2e" | "land" | "install";
/** `ask`: held on the person (a conflict to settle, a budget to raise). */
export type StepState = "wait" | "run" | "pass" | "fail" | "skip" | "stop" | "ask";

export interface LandStep {
  key: StepKey;
  title: string;
  state: StepState;
  startedAt?: number;
  endedAt?: number;
  /** The quiet line under it: "4,537 passed", "1 conflict settled: both raised the size budget". */
  detail?: string;
  /** Lines to show under it as a small diff (a settled budget). */
  diff?: { minus: string[]; plus: string[] };
  /** The end of what it printed. */
  out?: string;
  /** The command it ran. */
  command?: string;
}

/** A conflict waiting on the person: which branch met it, in which files, and each hunk's two sides. */
export interface LandConflict {
  branch: string;
  files: { path: string; hunks: { ours: string[]; theirs: string[] }[] }[];
}

export interface LandSettings {
  /** e2e spec files (or globs) the project's landings run; none by default. */
  e2e: string[];
  /** A command run once everything passed, when ticked: an install (Arun's `npm run mine`). */
  install?: string;
}

export interface LandJob {
  id: string;
  root: string;
  target: string;
  mode: "land" | "merge";
  /** The temporary worktree the landing is made in, and its branch. */
  dir: string;
  branch: string;
  order: string[];
  merged: string[];
  steps: LandStep[];
  conflict?: LandConflict;
  /** Size budgets the unit tests went over by a little, each with the constant and file that hold it when found. */
  budgets?: (BudgetOver & { file?: string; name?: string })[];
  done: boolean;
  ok: boolean;
  /** Said once it ends: what landed, or why not. */
  said?: string;
  landed?: { branches: string[]; commits: number; tests?: { passed?: number; failed?: number } };
  startedAt: number;
  endedAt?: number;
}

/** "Land 3 branches", "Merge 1 branch": the button's words. */
export const landWords = (mode: "land" | "merge", n: number) => (n ? `${mode === "land" ? "Land" : "Merge"} ${n} branch${n === 1 ? "" : "es"}` : mode === "land" ? "Land" : "Merge");

/** "0:08", "4:51", "1:02:10": a step's time as the mock reads it. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** What landed, in one line: "Landed 3 branches onto customize: 11 commits, 4,537 tests passed." */
export function landedLine(j: Pick<LandJob, "mode" | "target" | "branch" | "landed">): string {
  const l = j.landed;
  if (!l) return "";
  const n = l.branches.length;
  const tests = l.tests?.passed !== undefined ? `, ${l.tests.passed.toLocaleString("en-US")} tests passed` : "";
  const where = j.mode === "land" ? `onto ${j.target}` : `on ${j.branch}, ${j.target} left as it was`;
  return `${j.mode === "land" ? "Landed" : "Merged"} ${n} branch${n === 1 ? "" : "es"} ${where}: ${l.commits} commit${l.commits === 1 ? "" : "s"}${tests}.`;
}

/** The brief an agent gets for a conflict it is asked to settle in the landing's worktree. */
export function conflictBrief(c: LandConflict, target: string): string {
  const files = c.files.map((f) => `- ${f.path} (${f.hunks.length} conflict${f.hunks.length === 1 ? "" : "s"})`).join("\n");
  return `Settle a merge conflict\n\nThis folder is a temporary worktree where Friday is landing branches onto ${target}. Merging ${c.branch} stopped on conflicts in:\n${files}\n\nResolve every conflict marker in those files, keeping what both sides meant, then stage them with git add. Don't commit and don't push: Friday finishes the merge and carries on with the landing once you're done.`;
}
