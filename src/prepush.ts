import { hideSecrets } from "./secrets.js";
import { protectedIn } from "./repo-ways.js";

/**
 * Never caught out (spec 26, item 7; Arun, 2026-12-09: "I got a reputation to uphold"): before a push, what is about to go up is read
 * for what an engineer would be embarrassed to have a teammate find: a key or password, a debug line left in, a conflict marker, a
 * file that isn't part of the task, a lockfile that churned with no dependency changed, a path that waits for a person, and another
 * open pull request changing the same files.
 *
 * Quiet by rule (Arun, 2026-12-09: "it should be a subtle hint or suggestion we don't want users to be annoyed with us"): only a real
 * secret or a conflict marker stops a push, with one line and an override; everything else is a hint beside the button that can be
 * ignored, said only when the signal is strong. Pure: the runner hands over the diff and the open pull requests (runner/eng.ts).
 */

export type FindingKind = "secret" | "conflict" | "debug" | "unrelated" | "lockfile" | "protected" | "overlap";

export interface PushFinding {
  kind: FindingKind;
  /** stop: the push waits for an override. hint: said quietly beside the button. */
  level: "stop" | "hint";
  path: string;
  line?: number;
  text: string;
}

export interface DiffFile {
  path: string;
  status: "added" | "modified" | "deleted" | "renamed";
  /** Added lines with their line number in the new file. */
  added: { n: number; text: string }[];
  removed: number;
}

/** `git diff -U0` read into files and their added lines. */
export function parseDiff(diff: string): DiffFile[] {
  const out: DiffFile[] = [];
  let cur: DiffFile | null = null;
  let n = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      cur = { path: m?.[2] ?? "", status: "modified", added: [], removed: 0 };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    if (line.startsWith("new file mode")) cur.status = "added";
    else if (line.startsWith("deleted file mode")) cur.status = "deleted";
    else if (line.startsWith("rename to ")) (cur.status = "renamed"), (cur.path = line.slice(10));
    else if (line.startsWith("+++ ")) {
      const p = line.slice(4);
      if (p.startsWith("b/")) cur.path = p.slice(2);
    } else if (line.startsWith("--- ")) continue;
    else if (line.startsWith("@@")) n = Number(/\+(\d+)/.exec(line)?.[1] ?? 0);
    else if (line.startsWith("+")) cur.added.push({ n: n++, text: line.slice(1) });
    else if (line.startsWith("-")) cur.removed++;
    else if (line.startsWith(" ")) n++;
  }
  return out.filter((f) => f.path);
}

/** Folders where printing is the point: a script, a command line, an example. */
const PRINTS_OK = /(^|\/)(scripts?|bin|cli|examples?|tools|e2e|benchmarks?)\/|(^|\/)cli\.[a-z]+$/i;
const TEST_FILE = /(^|\/)(test|tests|__tests__|spec)\/|\.(test|spec)\.[a-z]+$/i;

/** Debug leftovers by language, each as sure as it can be: a line that is only the call. */
const DEBUG: { ext: RegExp; rx: RegExp; what: string; tests?: boolean }[] = [
  { ext: /\.(m?[jt]sx?|cjs|vue|svelte)$/i, rx: /^\s*console\.(log|debug|trace|dir)\(/, what: "console.log" },
  { ext: /\.(m?[jt]sx?|cjs|vue|svelte)$/i, rx: /^\s*debugger;?\s*$/, what: "debugger" },
  { ext: /\.(m?[jt]sx?|cjs)$/i, rx: /\b(it|test|describe)\.only\(|^\s*f(it|describe)\(/, what: "a focused test (.only)", tests: true },
  { ext: /\.py$/i, rx: /^\s*(breakpoint\(\)|import i?pdb|i?pdb\.set_trace\(\))/, what: "a breakpoint" },
  { ext: /\.rb$/i, rx: /^\s*(binding\.pry|byebug|binding\.irb)\b/, what: "a breakpoint" },
  { ext: /\.(go)$/i, rx: /^\s*(fmt\.Println\("DEBUG|spew\.Dump\()/, what: "a debug print" },
  { ext: /\.(rs)$/i, rx: /^\s*dbg!\(/, what: "dbg!" },
  { ext: /\.(php)$/i, rx: /^\s*(var_dump|dd|dump)\(/, what: "a dump" },
];

/** Files nobody means to push: an editor's, an OS's, a log. */
const STRAY = /(^|\/)(\.DS_Store|Thumbs\.db|\.idea\/|.*\.swp|.*\.orig|.*\.rej|npm-debug\.log.*|yarn-error\.log|.*\.log)$/i;
const ENV_FILE = /(^|\/)\.env(\.(?!example|sample|template)[\w-]+)?$/i;

const LOCKS: [RegExp, RegExp][] = [
  [/(^|\/)package-lock\.json$|(^|\/)yarn\.lock$|(^|\/)pnpm-lock\.yaml$|(^|\/)bun\.lockb?$/, /(^|\/)package\.json$/],
  [/(^|\/)Cargo\.lock$/, /(^|\/)Cargo\.toml$/],
  [/(^|\/)poetry\.lock$|(^|\/)uv\.lock$/, /(^|\/)pyproject\.toml$/],
  [/(^|\/)Gemfile\.lock$/, /(^|\/)Gemfile$/],
  [/(^|\/)go\.sum$/, /(^|\/)go\.mod$/],
];

export interface OpenPr {
  number: number;
  title: string;
  url: string;
  author: string;
  files: string[];
}

export interface PrepushInput {
  files: DiffFile[];
  /** The files the session's agent changed for its task, when it is a session's push: anything else is a hint. */
  task?: string[];
  /** Open pull requests in the repo, the person's own left out. */
  openPrs?: OpenPr[];
  /** Patterns that wait for a person (repo-ways.ts protectedOf). */
  protected?: string[];
  /** Hint kinds the person put away (dismissed twice): not said again. */
  quiet?: FindingKind[];
}

const top = (p: string) => p.split("/").slice(0, -1).join("/");

export function prepushFindings(i: PrepushInput): PushFinding[] {
  const out: PushFinding[] = [];
  const live = i.files.filter((f) => f.status !== "deleted");
  for (const f of live) {
    // A secret: the shield's own patterns on each added line; a .env file pushed is one too.
    if (ENV_FILE.test(f.path) && f.added.some((a) => /=\s*\S{6,}/.test(a.text))) out.push({ kind: "secret", level: "stop", path: f.path, text: `${f.path} holds keys and is about to be pushed` });
    else
      for (const a of f.added) {
        if (hideSecrets(a.text).hidden) {
          out.push({ kind: "secret", level: "stop", path: f.path, line: a.n, text: `What looks like a key in ${f.path}:${a.n}` });
          break;
        }
      }
    const conflict = f.added.find((a) => /^(<{7}|>{7}) /.test(a.text) || /^={7}$/.test(a.text));
    if (conflict) out.push({ kind: "conflict", level: "stop", path: f.path, line: conflict.n, text: `A conflict marker left in ${f.path}:${conflict.n}` });
    if (!PRINTS_OK.test(f.path))
      for (const d of DEBUG) {
        if (!d.ext.test(f.path) || (d.tests ? !TEST_FILE.test(f.path) : TEST_FILE.test(f.path))) continue;
        const hit = f.added.find((a) => d.rx.test(a.text));
        if (hit) {
          out.push({ kind: "debug", level: "hint", path: f.path, line: hit.n, text: `${d.what} left in ${f.path}:${hit.n}` });
          break;
        }
      }
    if (STRAY.test(f.path)) out.push({ kind: "unrelated", level: "hint", path: f.path, text: `${f.path} looks like it got in by accident` });
  }
  // Not part of the task: only when the session's own files are known and the file is nowhere near them.
  if (i.task?.length) {
    const own = new Set(i.task);
    const dirs = new Set(i.task.map(top));
    const near = (p: string) => own.has(p) || dirs.has(top(p)) || [...own].some((t) => t.endsWith(`/${p}`) || p.endsWith(`/${t}`));
    const lockOrManifest = (p: string) => LOCKS.some(([l, m]) => l.test(p) || m.test(p));
    const stray = live.filter((f) => !near(f.path) && !lockOrManifest(f.path) && !out.some((o) => o.path === f.path));
    // Many outside the task is a different change, not an accident: said once, as a count.
    if (stray.length === 1) out.push({ kind: "unrelated", level: "hint", path: stray[0]!.path, text: `${stray[0]!.path} isn't part of this task` });
    else if (stray.length > 1 && stray.length <= 5) out.push({ kind: "unrelated", level: "hint", path: stray[0]!.path, text: `${stray.length} files aren't part of this task (${stray.map((s) => s.path.split("/").pop()).join(", ")})` });
  }
  // A lockfile changed with no manifest beside it: churn from a different install, not a dependency change.
  const paths = new Set(i.files.map((f) => f.path));
  for (const f of i.files) {
    const pair = LOCKS.find(([l]) => l.test(f.path));
    if (!pair) continue;
    const dir = top(f.path);
    const manifest = [...paths].some((p) => pair[1].test(p) && top(p) === dir);
    if (!manifest && f.added.length + f.removed >= 20) out.push({ kind: "lockfile", level: "hint", path: f.path, text: `${f.path.split("/").pop()} changed ${f.added.length + f.removed} lines with no dependency change` });
  }
  if (i.protected?.length)
    for (const p of protectedIn(i.files.map((f) => f.path), i.protected).slice(0, 3)) out.push({ kind: "protected", level: "hint", path: p.path, text: `${p.path} is a protected path: worth a second look` });
  // Another open pull request on the same files: the one with most in common, once.
  const mine = [...paths];
  const overlaps = (i.openPrs ?? []).map((pr) => ({ pr, both: pr.files.filter((x) => paths.has(x)) })).filter((o) => o.both.length).sort((a, b) => b.both.length - a.both.length);
  if (overlaps.length && mine.length) {
    const o = overlaps[0]!;
    const more = overlaps.length > 1 ? ` (and ${overlaps.length - 1} more open PR${overlaps.length > 2 ? "s" : ""})` : "";
    out.push({ kind: "overlap", level: "hint", path: o.both[0]!, text: `#${o.pr.number} by ${o.pr.author} also changes ${o.both.length === 1 ? o.both[0] : `${o.both.length} of these files`}${more}` });
  }
  const quiet = new Set(i.quiet ?? []);
  return out.filter((f) => f.level === "stop" || !quiet.has(f.kind));
}

/** Whether the push may go on its own: anything at stop level waits for the person's override. */
export const pushStops = (f: PushFinding[]): PushFinding[] => f.filter((x) => x.level === "stop");

/** A hint kind put away this many times is not said again (Arun, 2026-12-09: "we don't want users to be annoyed with us"). */
export const QUIET_AFTER = 2;

/** Kinds put away often enough to go quiet, from how often each was dismissed. */
export function quietKinds(dismissed: Partial<Record<FindingKind, number>>): FindingKind[] {
  return (Object.entries(dismissed) as [FindingKind, number][]).filter(([k, n]) => k !== "secret" && k !== "conflict" && n >= QUIET_AFTER).map(([k]) => k);
}
