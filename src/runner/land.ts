import { acodeHome } from "../home-dir.js";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, lstat, readFile, realpath, stat, symlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import {
  budgetFailures,
  isTestFile,
  landedLine,
  lockfileOf,
  parseConflicts,
  raiseBudget,
  raisedTo,
  settleFile,
  SETTLE_WORDS,
  shortBranch,
  smallMargin,
  type LandBranch,
  type LandJob,
  type LandSettings,
  type LandStep,
  type SettleWhy,
  type StepKey,
} from "../land-plan.js";
import { testCounts } from "../test-proof.js";
import { worktreeRoot } from "./git.js";
import { runStep, type StepRun } from "./step-run.js";

/**
 * Land it, carried out (land-plan.ts holds what is pure; client/LandPage.tsx is the page). The person's own checkout is never
 * switched or touched while a landing is made: the branches merge one by one in a fresh worktree off the target, its checks run
 * there, and only a "Land" moves the target, by a fast-forward in the folder that has it checked out (git refuses if that would
 * overwrite anything there) or by moving the branch where no folder has it. Nothing is ever pushed. The only commits are the
 * merges and, when the person asks, a raised size budget.
 *
 * What a project's landings run (its e2e specs, its install command) is kept in the repository's own git folder
 * (friday-land.json), beside friday-stacks.json, so it follows the repository and never shows in anybody's changes.
 */

const QUICK = 30_000;
const SLOW = 5 * 60_000;
const STATE = "friday-land.json";

function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_MESSAGES: "C", GIT_EDITOR: "true", GIT_MERGE_AUTOEDIT: "no" };
  delete env.LANGUAGE;
  return env;
}

/** One git call, never through a shell: stdout, or an Error with git's own last words. */
export function git(cwd: string, args: string[], o: { ok?: number[]; timeout?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, timeout: o.timeout ?? QUICK, maxBuffer: 64 * 1024 * 1024, env: gitEnv(), windowsHide: true, encoding: "utf8" }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      const e = err as NodeJS.ErrnoException & { code?: number | string };
      if (typeof e.code === "number" && o.ok?.includes(e.code)) return resolve(stdout);
      if (e.code === "ENOENT") return reject(new Error("Git isn't installed on this computer."));
      reject(Object.assign(new Error(`${stderr}\n${stdout}`.trim().split("\n").filter(Boolean).slice(-4).join(" ") || e.message), { code: e.code }));
    });
  });
}
const line = (cwd: string, args: string[]) => git(cwd, args).then((s) => s.trim());

/** At most `n` at once. */
async function mapLimit<T, R>(items: readonly T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]!);
    }
  }));
  return out;
}

const str = (v: unknown, max = 600) => (typeof v === "string" ? v.slice(0, max) : "");
const exists = (p: string) => access(p).then(() => true, () => false);

/** ACode's session copies live in these folders: a branch checked out in one is a session's. */
function sessionRoots(): string[] {
  return [worktreeRoot(), path.join(acodeHome(), "worktrees"), path.join(homedir(), ".friday-worktrees")].map((p) => path.resolve(p));
}
const under = (dir: string, roots: string[]) => roots.some((r) => path.resolve(dir).toLowerCase().startsWith(r.toLowerCase() + path.sep));

interface Worktree {
  path: string;
  branch: string;
}
export async function worktreesOf(top: string): Promise<Worktree[]> {
  const raw = await git(top, ["worktree", "list", "--porcelain"]);
  const out: Worktree[] = [];
  let cur: Partial<Worktree> = {};
  for (const l of raw.split(/\r?\n/)) {
    if (l.startsWith("worktree ")) cur = { path: l.slice(9), branch: "" };
    else if (l.startsWith("branch ")) cur.branch = l.slice(7).replace(/^refs\/heads\//, "");
    else if (!l.trim() && cur.path) {
      out.push({ path: cur.path, branch: cur.branch ?? "" });
      cur = {};
    }
  }
  if (cur.path) out.push({ path: cur.path, branch: cur.branch ?? "" });
  return out;
}

async function stateFile(top: string): Promise<string> {
  return path.resolve(top, await line(top, ["rev-parse", "--git-common-dir"]), STATE);
}
export async function readSettings(top: string): Promise<LandSettings & { target?: string }> {
  try {
    const o = JSON.parse(await readFile(await stateFile(top), "utf8")) as Record<string, unknown>;
    return {
      e2e: Array.isArray(o.e2e) ? (o.e2e as unknown[]).map((x) => str(x, 300)).filter(Boolean).slice(0, 40) : [],
      ...(str(o.install, 400) ? { install: str(o.install, 400) } : {}),
      ...(str(o.target, 200) ? { target: str(o.target, 200) } : {}),
    };
  } catch {
    return { e2e: [] };
  }
}
async function saveSettings(top: string, s: LandSettings & { target?: string }): Promise<void> {
  await writeFile(await stateFile(top), `${JSON.stringify(s, null, 2)}\n`, "utf8");
}

async function packageScripts(dir: string): Promise<Record<string, string>> {
  try {
    return ((JSON.parse(await readFile(path.join(dir, "package.json"), "utf8")) as { scripts?: Record<string, string> }).scripts ?? {}) as Record<string, string>;
  } catch {
    return {};
  }
}

/** What a landing in this repository can run: types when it has a tsconfig.json, tests when it has a test script, an install it offers. */
async function offers(top: string): Promise<{ types: boolean; unit: boolean; install?: string }> {
  const scripts = await packageScripts(top);
  return { types: await exists(path.join(top, "tsconfig.json")), unit: !!scripts.test, ...(scripts.mine ? { install: "npm run mine" } : {}) };
}

/** The worktree a build was last made from (its .mine-out, newest), when one was. */
async function builtFrom(trees: readonly Worktree[]): Promise<Worktree | null> {
  const stamped = await Promise.all(trees.filter((t) => t.branch).map(async (t) => ({ t, at: await stat(path.join(t.path, ".mine-out", "package.json")).then((x) => x.mtimeMs, () => 0) })));
  const best = stamped.filter((x) => x.at > 0).sort((a, b) => b.at - a.at)[0];
  return best?.t ?? null;
}

/** Every branch with commits the target hasn't, newest first, with its files and where it is checked out. */
async function listBranches(top: string, target: string): Promise<LandBranch[]> {
  const [trees, refs] = await Promise.all([worktreesOf(top), git(top, ["for-each-ref", "--sort=-committerdate", "--count=80", "--format=%(refname:short)%09%(committerdate:unix)%09%(subject)", "refs/heads"])]);
  const roots = sessionRoots();
  const rows = refs
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split("\t"))
    .filter(([name]) => name && name !== target && !name.startsWith("friday/land-"));
  const found = await mapLimit(rows, 6, async ([name = "", at = "0", subject = ""]): Promise<LandBranch | null> => {
    const ahead = Number(await line(top, ["rev-list", "--count", `${target}..${name}`]).catch(() => "0"));
    if (!ahead) return null;
    const files = (await git(top, ["diff", "--name-only", `${target}...${name}`]).catch(() => "")).split("\n").filter(Boolean).slice(0, 400);
    const tree = trees.find((t) => t.branch === name)?.path;
    const dirty = tree ? (await git(tree, ["status", "--porcelain", "--untracked-files=no"]).catch(() => "")).split("\n").filter(Boolean).length : 0;
    return { name, ahead, files, subject, at: Number(at) * 1000, ...(tree ? { worktree: tree, ...(under(tree, roots) ? { session: true } : {}) } : {}), ...(dirty ? { dirty } : {}) };
  });
  return found.filter((b): b is LandBranch => !!b).slice(0, 40);
}

// ── Jobs ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Job extends LandJob {
  top: string;
  titles: Record<string, string>;
  run: { types: boolean; unit: boolean; e2e: string[]; install: string };
  base: string;
  settledWhy: (SettleWhy | "lockfile")[];
  landedTests?: { passed?: number; failed?: number };
  current?: StepRun;
  /** Where the next stretch of work starts. */
  at: StepKey;
}
const jobs = new Map<string, Job>();
const latest = new Map<string, string>();

/** The job as the page reads it: without what only the runner needs. */
function view(j: Job): LandJob {
  const { top: _t, titles: _ti, run: _r, base: _b, settledWhy: _s, current: _c, at: _a, landedTests: _l, ...rest } = j;
  return structuredClone({ ...rest, steps: rest.steps.map((s) => (s.state === "run" && j.current ? { ...s, out: j.current.tail().slice(-6000) } : s)) });
}

const step = (j: Job, key: StepKey) => j.steps.find((s) => s.key === key)!;
function begin(j: Job, key: StepKey, command?: string): LandStep {
  const s = step(j, key);
  s.state = "run";
  s.startedAt = Date.now();
  delete s.endedAt;
  delete s.out;
  if (command) s.command = command;
  return s;
}
function end(s: LandStep, state: LandStep["state"], detail?: string, out?: string): void {
  s.state = state;
  s.endedAt = Date.now();
  if (detail !== undefined) s.detail = detail;
  if (out !== undefined) s.out = out.slice(-12_000);
}
function finish(j: Job, ok: boolean, said: string): void {
  j.done = true;
  j.ok = ok;
  j.said = said;
  j.endedAt = Date.now();
  delete j.current;
}

/** Who the merges are by, when the repository says nobody: ACode, so a merge never fails on a missing name. */
async function who(dir: string): Promise<string[]> {
  const email = (await git(dir, ["config", "user.email"], { ok: [1] }).catch(() => "")).trim();
  return email ? [] : ["-c", "user.name=ACode", "-c", "user.email=friday@localhost"];
}

/** A step's command, run in the landing's folder and followed live. */
async function command(j: Job, key: StepKey, cmd: string, cwd = j.dir): Promise<{ code: number; out: string; ms: number; stopped: boolean }> {
  begin(j, key, cmd);
  const r = runStep(cwd, cmd, { ACODE_NO_TELEMETRY: "1" });
  j.current = r;
  const res = await r.done;
  delete j.current;
  return res;
}

const unmerged = async (dir: string) => (await git(dir, ["diff", "--name-only", "--diff-filter=U"]).catch(() => "")).split("\n").filter(Boolean);

/** The lockfile made again after a merge, from the merged package.json: npm, yarn or pnpm, never installing anything. */
async function remakeLock(j: Job, file: string): Promise<boolean> {
  const kind = lockfileOf(file)!;
  const dir = path.join(j.dir, path.dirname(file));
  await git(j.dir, ["checkout", "--ours", "--", file]).catch(() => {});
  const cmd = kind === "npm" ? "npm install --package-lock-only --ignore-scripts --no-audit --no-fund" : kind === "yarn" ? "yarn install --mode update-lockfile" : "pnpm install --lockfile-only --ignore-scripts";
  const r = await runStep(dir, cmd).done;
  if (r.code !== 0) return false;
  await git(j.dir, ["add", "--", file]);
  return true;
}

/** Merge the next branches; stops on a conflict ACode can't settle, which then waits on the person. */
async function mergeAll(j: Job): Promise<boolean> {
  const s = step(j, "merge");
  if (s.state !== "run") begin(j, "merge");
  const id = await who(j.dir);
  for (const b of j.order.slice(j.merged.length)) {
    s.detail = `Merging ${shortBranch(b)}`;
    const title = j.titles[b] ? `: ${j.titles[b]}` : "";
    const msg = `Land ${b}${title}\n\nLanded by ACode onto ${j.target} (${j.order.length} branch${j.order.length === 1 ? "" : "es"}, none pushed).`;
    try {
      await git(j.dir, [...id, "-c", "merge.conflictStyle=diff3", "merge", "--no-ff", "--no-edit", "-m", msg, b], { timeout: SLOW });
      j.merged.push(b);
      continue;
    } catch (e) {
      const files = await unmerged(j.dir);
      if (!files.length) {
        end(s, "fail", `Merging ${shortBranch(b)} failed: ${(e as Error).message}`);
        return false;
      }
      if (!(await settle(j, b, files))) return false;
      await git(j.dir, [...id, "commit", "--no-edit", "--no-verify"]);
      j.merged.push(b);
    }
  }
  const settled = j.settledWhy.length;
  s.title = `Merged ${j.merged.length} branch${j.merged.length === 1 ? "" : "es"}`;
  end(s, "pass", settled ? `${settled} conflict${settled === 1 ? "" : "s"} settled: ${[...new Set(j.settledWhy)].map((w) => SETTLE_WORDS[w]).join(", ")}` : "No conflicts");
  return true;
}

/** Settle what ACode can; what it can't is put to the person (the job waits). True when nothing is left. */
async function settle(j: Job, branch: string, files: string[]): Promise<boolean> {
  const s = step(j, "merge");
  const left: string[] = [];
  const locks: string[] = [];
  for (const f of files) {
    if (lockfileOf(f)) {
      locks.push(f);
      continue;
    }
    const text = await readFile(path.join(j.dir, f), "utf8").catch(() => null);
    const done = text === null ? null : settleFile(text, f);
    if (!done) {
      left.push(f);
      continue;
    }
    await writeFile(path.join(j.dir, f), done.text, "utf8");
    await git(j.dir, ["add", "--", f]);
    j.settledWhy.push(...done.why);
    s.diff = { minus: [...(s.diff?.minus ?? []), ...done.shown.minus], plus: [...(s.diff?.plus ?? []), ...done.shown.plus] };
  }
  // A lockfile is made again only once package.json itself is settled.
  if (!left.some((f) => path.basename(f) === "package.json"))
    for (const f of locks) {
      if (await remakeLock(j, f)) j.settledWhy.push("lockfile");
      else left.push(f);
    }
  else left.push(...locks);
  if (!left.length) return true;
  const shown = await Promise.all(
    left.map(async (f) => {
      const c = parseConflicts(await readFile(path.join(j.dir, f), "utf8").catch(() => ""));
      return { path: f, hunks: (c?.hunks ?? []).slice(0, 6).map((h) => ({ ours: h.ours.slice(0, 40), theirs: h.theirs.slice(0, 40) })) };
    }),
  );
  j.conflict = { branch, files: shown };
  s.state = "ask";
  s.detail = `${shortBranch(branch)} conflicts in ${left.length === 1 ? left[0] : `${left.length} files`}`;
  return false;
}

/** The size budgets a failed test run went over by a little, each with the test file and constant that hold it, when one does. */
async function findBudgets(j: Job, out: string): Promise<NonNullable<LandJob["budgets"]>> {
  const over = budgetFailures(out).filter(smallMargin);
  if (!over.length) return [];
  const files = (await git(j.dir, ["ls-files"]).catch(() => "")).split("\n").filter((f) => isTestFile(f) && /\.[cm]?[jt]sx?$/.test(f));
  const texts = await mapLimit(files, 8, async (f) => ({ f, t: await readFile(path.join(j.dir, f), "utf8").catch(() => "") }));
  return over.map((b) => {
    const hits = texts.filter(({ t }) => /budget/i.test(t) && raiseBudget(t, b.budget, b.budget + 1, "x", b.measured, b.unit));
    if (hits.length !== 1) return b;
    return { ...b, file: hits[0]!.f, name: raiseBudget(hits[0]!.t, b.budget, b.budget + 1, "x", b.measured, b.unit)!.name };
  });
}

/** Move the target to the landing: fast-forward in the folder that has it, or the branch itself where none does. */
async function moveTarget(j: Job): Promise<string | null> {
  const head = await line(j.dir, ["rev-parse", "HEAD"]);
  const now = await line(j.top, ["rev-parse", `refs/heads/${j.target}`]);
  if (now !== j.base && !(await git(j.top, ["merge-base", "--is-ancestor", now, head]).then(() => true, () => false)))
    return `${j.target} moved on while this landed. The landing is left on ${j.branch}.`;
  const tree = (await worktreesOf(j.top)).find((t) => t.branch === j.target);
  try {
    if (tree) await git(tree.path, ["merge", "--ff-only", "--no-edit", head], { timeout: SLOW });
    else await git(j.top, ["update-ref", `refs/heads/${j.target}`, head, now]);
  } catch (e) {
    return `${j.target} couldn't move: ${(e as Error).message}. The landing is left on ${j.branch}.`;
  }
  return null;
}

async function dropLanding(j: Job, branchToo: boolean): Promise<void> {
  await git(j.top, ["worktree", "remove", "--force", j.dir], { timeout: SLOW }).catch(() => {});
  await git(j.top, ["worktree", "prune"]).catch(() => {});
  if (branchToo) await git(j.top, ["branch", "-D", j.branch]).catch(() => {});
}

/** Carry the job on from where it stands until it ends or waits on the person. */
async function drive(j: Job): Promise<void> {
  try {
    if (j.at === "merge") {
      if (!(await mergeAll(j))) {
        if (!j.conflict) finish(j, false, `The merge stopped: nothing moved. The landing is in ${j.dir}.`);
        return;
      }
      j.at = "types";
    }
    if (j.at === "types") {
      if (j.run.types) {
        const r = await command(j, "types", "npx tsc --noEmit -p .");
        if (r.stopped) return void (end(step(j, "types"), "stop", "Stopped"), finish(j, false, "Stopped: nothing moved."));
        const errs = (r.out.match(/error TS\d+/g) ?? []).length;
        end(step(j, "types"), r.code === 0 ? "pass" : "fail", r.code === 0 ? "No type errors" : `${errs || "Some"} type error${errs === 1 ? "" : "s"}`, r.out);
        if (r.code !== 0) return finish(j, false, `Types failed on the landing: nothing moved. It's in ${j.dir}.`);
      } else end(step(j, "types"), "skip", "Not run");
      j.at = "unit";
    }
    if (j.at === "unit") {
      if (j.run.unit) {
        const r = await command(j, "unit", "npm test");
        if (r.stopped) return void (end(step(j, "unit"), "stop", "Stopped"), finish(j, false, "Stopped: nothing moved."));
        const c = testCounts(r.out);
        const counts = [c.passed !== undefined ? `${c.passed.toLocaleString("en-US")} passed` : "", c.failed ? `${c.failed} failed` : ""].filter(Boolean).join(" · ");
        j.landedTests = c;
        if (r.code !== 0) {
          j.budgets = await findBudgets(j, r.out);
          const b = j.budgets.find((x) => x.file);
          end(step(j, "unit"), b ? "ask" : "fail", b ? `Over the ${b.name} size budget by ${b.over.toFixed(1)} ${b.unit}: ${b.measured.toFixed(1)} measured, ${b.budget} allowed` : counts || `Exit ${r.code}`, r.out);
          if (b) return void (j.said = `Over the size budget by a little. Raise it to the measured size, or leave it.`);
          return finish(j, false, `Unit tests failed on the landing: nothing moved. It's in ${j.dir}.`);
        }
        end(step(j, "unit"), "pass", counts || "Passed", r.out);
      } else end(step(j, "unit"), "skip", "Not run");
      j.at = "e2e";
    }
    if (j.at === "e2e") {
      if (j.run.e2e.length) {
        const r = await command(j, "e2e", `npm run e2e -- ${j.run.e2e.join(" ")}`);
        if (r.stopped) return void (end(step(j, "e2e"), "stop", "Stopped"), finish(j, false, "Stopped: nothing moved."));
        const c = testCounts(r.out);
        end(step(j, "e2e"), r.code === 0 ? "pass" : "fail", [c.passed !== undefined ? `${c.passed} passed` : "", c.failed ? `${c.failed} failed` : ""].filter(Boolean).join(" · ") || (r.code === 0 ? "Passed" : `Exit ${r.code}`), r.out);
        if (r.code !== 0) return finish(j, false, `End-to-end walks failed on the landing: nothing moved. It's in ${j.dir}.`);
      } else end(step(j, "e2e"), "skip", "None set for this project");
      j.at = "land";
    }
    const head = await line(j.dir, ["rev-parse", "HEAD"]);
    const commits = Number(await line(j.dir, ["rev-list", "--count", `${j.base}..HEAD`]).catch(() => "0"));
    j.landed = { branches: [...j.merged], commits, ...(j.landedTests ? { tests: j.landedTests } : {}) };
    if (j.at === "land") {
      const s = begin(j, "land");
      if (j.mode === "land") {
        const why = await moveTarget(j);
        if (why) return void (end(s, "fail", why), finish(j, false, why));
        end(s, "pass", `${j.target} is at ${head.slice(0, 8)}`);
      } else end(s, "skip", `Left on ${j.branch}`);
      j.at = "install";
    }
    if (j.at === "install") {
      if (j.run.install) {
        // On the build itself: the folder that has the target checked out, once it has moved; else the landing's own folder.
        const tree = j.mode === "land" ? (await worktreesOf(j.top)).find((t) => t.branch === j.target)?.path : undefined;
        const r = await command(j, "install", j.run.install, tree ?? j.dir);
        if (r.stopped) return void (end(step(j, "install"), "stop", "Stopped"), finish(j, false, `${landedLine(j)} The install was stopped.`));
        end(step(j, "install"), r.code === 0 ? "pass" : "fail", r.code === 0 ? `Ran ${j.run.install}` : `${j.run.install} failed (exit ${r.code})`, r.out);
        if (r.code !== 0) return finish(j, false, `${landedLine(j)} The install failed.`);
      } else end(step(j, "install"), "skip", "Not ticked");
    }
    if (j.mode === "land") await dropLanding(j, true);
    finish(j, true, landedLine(j));
  } catch (e) {
    const s = j.steps.find((x) => x.state === "run");
    if (s) end(s, "fail", (e as Error).message);
    finish(j, false, (e as Error).message);
  }
}

const STEP_TITLES: Record<StepKey, string> = { merge: "Merge", types: "Types check", unit: "Unit tests", e2e: "End-to-end walks", land: "Move your build", install: "Install" };

async function start(p: Record<string, unknown>): Promise<LandJob> {
  const top = await line(path.resolve(str(p.root)), ["rev-parse", "--show-toplevel"]);
  const was = latest.get(top);
  if (was && !jobs.get(was)?.done) throw new Error("A landing is already going in this project.");
  const target = str(p.target, 200);
  const order = (Array.isArray(p.branches) ? (p.branches as unknown[]) : []).map((b) => str(b, 200)).filter(Boolean);
  if (!target) throw new Error("Which branch should this land onto?");
  if (!order.length) throw new Error("Pick at least one branch to land.");
  const base = await line(top, ["rev-parse", `refs/heads/${target}`]).catch(() => {
    throw new Error(`There's no branch ${target} here.`);
  });
  for (const b of order) await line(top, ["rev-parse", "--verify", `refs/heads/${b}`]).catch(() => {
    throw new Error(`There's no branch ${b} here.`);
  });
  const settings = await readSettings(top);
  const r = (p.run ?? {}) as Record<string, unknown>;
  const id = randomBytes(4).toString("hex");
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
  const branch = `friday/land-${stamp}-${id}`;
  const dir = path.join(worktreeRoot(), `land-${path.basename(top).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24) || "repo"}-${id}`);
  await git(top, ["worktree", "add", "-q", "-b", branch, dir, base], { timeout: SLOW });
  // Its dependencies are the project's own, linked as a session's copy links them (git.ts addWorktree), so its checks can run.
  const modules = path.join(top, "node_modules");
  if (await exists(modules)) await symlink(await realpath(modules).catch(() => modules), path.join(dir, "node_modules"), "junction").catch(() => {});
  await lstat(dir);
  // What it can run, read from the landing itself: the target's own tsconfig and scripts.
  const off = await offers(dir);
  const install = r.install === true ? str(settings.install, 400) || off.install || "" : "";
  const titles: Record<string, string> = {};
  const t = (p.titles ?? {}) as Record<string, unknown>;
  for (const b of order) if (str(t[b], 200)) titles[b] = str(t[b], 200).replace(/\s+/g, " ");
  const mode = p.mode === "merge" ? "merge" : "land";
  const job: Job = {
    id,
    root: str(p.root),
    top,
    target,
    mode,
    dir,
    branch,
    order,
    merged: [],
    steps: (Object.keys(STEP_TITLES) as StepKey[]).map((key) => ({ key, title: key === "install" && install ? `Install: ${install}` : key === "land" ? (mode === "land" ? `Move ${target}` : "Leave it to look at") : STEP_TITLES[key], state: "wait" })),
    done: false,
    ok: false,
    startedAt: Date.now(),
    titles,
    run: { types: r.types !== false && off.types, unit: r.unit !== false && off.unit, e2e: r.e2e === false ? [] : settings.e2e, install },
    base,
    settledWhy: [],
    at: "merge",
  };
  if (str(p.target, 200) !== settings.target) await saveSettings(top, { ...settings, target }).catch(() => {});
  jobs.set(id, job);
  latest.set(top, id);
  void drive(job);
  return view(job);
}

function jobOf(p: Record<string, unknown>): Job {
  const j = jobs.get(str(p.id, 40));
  if (!j) throw new Error("That landing isn't going any more.");
  return j;
}

/** Take one side of every file still in conflict, or of one, then carry on merging. */
async function choose(p: Record<string, unknown>): Promise<LandJob> {
  const j = jobOf(p);
  if (!j.conflict) throw new Error("Nothing is waiting to be settled.");
  const side = p.take === "ours" ? "--ours" : "--theirs";
  const only = str(p.file, 600);
  const files = only ? [only] : await unmerged(j.dir);
  for (const f of files) {
    await git(j.dir, ["checkout", side, "--", f]);
    await git(j.dir, ["add", "--", f]);
  }
  return carryOn(j);
}

/** After a person or an agent settled the conflict in the landing's folder: finish that merge and carry on. */
async function carryOn(j: Job): Promise<LandJob> {
  if (!j.conflict) throw new Error("Nothing is waiting to be settled.");
  const left = await unmerged(j.dir);
  const marked: string[] = [];
  for (const f of [...new Set([...left, ...j.conflict.files.map((x) => x.path)])]) {
    const text = await readFile(path.join(j.dir, f), "utf8").catch(() => "");
    if (/^<{7}( |$)/m.test(text) && /^>{7}( |$)/m.test(text)) marked.push(f);
  }
  if (marked.length) throw new Error(`Conflict markers are still in ${marked.join(", ")}.`);
  if (left.length) await git(j.dir, ["add", "--", ...left]);
  await git(j.dir, [...(await who(j.dir)), "commit", "--no-edit", "--no-verify"]);
  j.merged.push(j.conflict.branch);
  delete j.conflict;
  step(j, "merge").state = "run";
  step(j, "merge").detail = "Carrying on";
  void drive(j);
  return view(j);
}

/** Raise the budgets the unit tests went over by a little to what they measured, commit that, and run the tests again. */
async function raise(p: Record<string, unknown>): Promise<LandJob> {
  const j = jobOf(p);
  const list = (j.budgets ?? []).filter((b) => b.file);
  if (!list.length) throw new Error("No size budget is waiting to be raised.");
  const why = `landing ${j.merged.map(shortBranch).join(", ")}`;
  const said: string[] = [];
  for (const b of list) {
    const file = path.join(j.dir, b.file!);
    const to = raisedTo(b.measured);
    const done = raiseBudget(await readFile(file, "utf8"), b.budget, to, why, b.measured, b.unit);
    if (!done) throw new Error(`${b.file} no longer has a budget of ${b.budget}.`);
    await writeFile(file, done.text, "utf8");
    await git(j.dir, ["add", "--", b.file!]);
    said.push(`${done.name} to ${to} ${b.unit} (${b.measured.toFixed(1)} measured)`);
  }
  await git(j.dir, [...(await who(j.dir)), "commit", "--no-verify", "-m", `Raise the size budget${said.length === 1 ? "" : "s"}: ${said.join(", ")}\n\nThe build ${why} measured just over ${said.length === 1 ? "its budget" : "their budgets"}; raised on the person's go from Land it, with a dated note beside it.`]);
  delete j.budgets;
  delete j.said;
  j.done = false;
  j.at = "unit";
  void drive(j);
  return view(j);
}

async function stop(p: Record<string, unknown>): Promise<LandJob> {
  const j = jobOf(p);
  if (j.current) j.current.stop();
  else if (!j.done) {
    const s = j.steps.find((x) => x.state === "run" || x.state === "ask");
    if (s) end(s, "stop", "Stopped");
    if (j.conflict) await git(j.dir, ["merge", "--abort"]).catch(() => {});
    delete j.conflict;
    delete j.budgets;
    finish(j, false, "Stopped: nothing moved.");
  }
  return view(j);
}

async function discard(p: Record<string, unknown>): Promise<{ ok: true }> {
  const j = jobOf(p);
  if (j.current) j.current.stop();
  await dropLanding(j, true);
  jobs.delete(j.id);
  if (latest.get(j.top) === j.id) latest.delete(j.top);
  return { ok: true };
}

/** `land.<name>` from the page (local-api.ts callHost). */
export async function landOp(method: string, p: Record<string, unknown>): Promise<unknown> {
  switch (method) {
    case "land.list": {
      const top = await line(path.resolve(str(p.root)), ["rev-parse", "--show-toplevel"]).catch(() => {
        throw new Error("This folder isn't a git repository.");
      });
      const [trees, settings] = await Promise.all([worktreesOf(top), readSettings(top)]);
      const current = await line(top, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "");
      // Where a landing goes by default: the branch the person's build is made from. That is the folder whose `npm run mine` ran
      // last (its .mine-out, Arun's own build: often a worktree, not the repository's main folder, which can sit on an old
      // branch), else the main folder's branch, else this folder's.
      const made = await builtFrom(trees);
      const build = made?.branch || trees[0]?.branch || (current === "HEAD" ? "" : current);
      const off = await offers(made?.path ?? top);
      const all = (await git(top, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"])).split("\n").filter((b) => b && !b.startsWith("friday/land-"));
      const asked = str(p.target, 200);
      const target = [asked, settings.target, build, current].find((b) => b && all.includes(b)) ?? all[0] ?? "";
      const branches = target ? await listBranches(top, target) : [];
      const last = latest.get(top);
      return { top, name: path.basename(top), build, target, refs: all.slice(0, 200), branches, settings, offers: off, ...(last && jobs.get(last) ? { job: view(jobs.get(last)!) } : {}) };
    }
    case "land.settings": {
      const top = await line(path.resolve(str(p.root)), ["rev-parse", "--show-toplevel"]);
      const was = await readSettings(top);
      const e2e = Array.isArray(p.e2e) ? (p.e2e as unknown[]).map((x) => str(x, 300).trim()).filter(Boolean).slice(0, 40) : was.e2e;
      const install = typeof p.install === "string" ? str(p.install, 400).trim() : was.install;
      const next = { ...was, e2e, ...(install ? { install } : {}) };
      if (!install) delete next.install;
      await saveSettings(top, next);
      return next;
    }
    case "land.start":
      return start(p);
    case "land.status":
      return view(jobOf(p));
    case "land.choose":
      return choose(p);
    case "land.carry":
      return carryOn(jobOf(p));
    case "land.budget":
      return raise(p);
    case "land.stop":
      return stop(p);
    case "land.discard":
      return discard(p);
    default:
      throw new Error(`Unknown: ${method}`);
  }
}
