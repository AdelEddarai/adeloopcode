import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { abortOf, commitStaged, continueOf, fetchOf, flowStatusOf, GitFlowError, pushOf, syncOf } from "../src/runner/git-flow.js";
import { midwayLabel, nextStep, type StepInput } from "../src/client/git-flow.js";

/** The Changes tab's git flow (Arun, 2026-12-05: "1-5", then "ok looks good"): the next step, a staged commit, push, sync, a clash. */
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

async function setup(t: test.TestContext): Promise<{ r: string; other: string; bare: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), "friday-gitflow-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const bare = path.join(dir, "remote.git");
  const r = path.join(dir, "soak");
  const other = path.join(dir, "other");
  git(dir, "init", "-q", "--bare", "-b", "main", bare);
  await mkdir(r);
  git(r, "init", "-q", "-b", "main");
  for (const c of [r]) {
    git(c, "config", "user.email", "demo@example.com");
    git(c, "config", "user.name", "Demo");
    git(c, "config", "core.autocrlf", "false");
  }
  await writeFile(path.join(r, "soak.py"), "def soak(x):\n    return round(x, 2)\n");
  git(r, "add", "-A");
  git(r, "commit", "-qm", "init");
  git(r, "remote", "add", "origin", bare);
  git(r, "push", "-q", "-u", "origin", "main");
  git(r, "switch", "-q", "-c", "friday/soak-rounding");
  git(dir, "clone", "-q", bare, other);
  git(other, "config", "user.email", "other@example.com");
  git(other, "config", "user.name", "Other");
  return { r, other, bare };
}

const base: StepInput = { staged: 0, agentFiles: 0, changed: 0, upstream: true, ahead: 0, behind: 0, origin: true, github: true, onDefault: false, prOpen: false, conflicted: 0 };

test("the one main button says the next step, in the order work goes up", () => {
  const label = (p: Partial<StepInput>) => nextStep({ ...base, ...p }).label;
  assert.equal(label({ staged: 2, agentFiles: 5, changed: 6 }), "Commit 2 staged");
  assert.equal(label({ agentFiles: 1, changed: 3 }), "Commit 1 file");
  assert.equal(label({ changed: 3 }), "Commit 3 files");
  assert.equal(label({ upstream: false }), "Publish branch");
  assert.equal(label({ ahead: 2, behind: 1 }), "Sync ↓1 ↑2");
  assert.equal(label({ ahead: 2 }), "Push 2");
  assert.equal(label({ behind: 3 }), "Pull 3");
  assert.equal(label({}), "Create pull request");
  assert.equal(nextStep({ ...base, prOpen: true }).kind, "none");
  assert.equal(nextStep({ ...base, onDefault: true }).kind, "none");
  assert.equal(nextStep({ ...base, github: false }).kind, "none");
  // Clashing files hold everything but a staged commit (finishing a merge).
  assert.equal(nextStep({ ...base, changed: 2, conflicted: 1, agentFiles: 1 }).kind, "none");
  assert.equal(nextStep({ ...base, staged: 1, conflicted: 1 }).kind, "commit-staged");
  assert.equal(nextStep({ ...base, origin: false, upstream: false }).kind, "none");
});

test("what git stopped halfway reads as the conflicts bar's badge", () => {
  assert.equal(midwayLabel({ kind: "merge", what: "main" }), "Merging main");
  assert.equal(midwayLabel({ kind: "rebase", what: "origin/main" }), "Rebasing onto origin/main");
  assert.equal(midwayLabel({ kind: "cherry-pick", what: "3f2a1c0" }), "Cherry-picking 3f2a1c0");
  assert.equal(midwayLabel({ kind: "revert", what: "" }), "Reverting");
});

test("only what is staged is committed; the rest stays as it was", async (t) => {
  const { r } = await setup(t);
  await writeFile(path.join(r, "soak.py"), "def soak(x):\n    return round(x, 4)\n");
  await writeFile(path.join(r, "notes.md"), "scratch\n");
  await assert.rejects(commitStaged(r, "Round to 4"), /Nothing is staged/);
  git(r, "add", "soak.py");
  let s = await flowStatusOf(r);
  assert.deepEqual(s.counts["staged:soak.py"], [1, 1]);
  assert.equal(s.origin, true);
  await assert.rejects(commitStaged(r, "  "), /Write a commit message/);
  const c = await commitStaged(r, "Round to 4");
  assert.equal(c.files, 1);
  assert.equal(c.branch, "friday/soak-rounding");
  s = await flowStatusOf(r);
  assert.deepEqual(s.untracked, ["notes.md"]);
  assert.equal(git(r, "log", "-1", "--format=%s"), "Round to 4");
});

test("a pre-commit hook that fails says which hook, and keeps all it printed", async (t) => {
  const { r } = await setup(t);
  const hook = path.join(r, ".git", "hooks", "pre-commit");
  await writeFile(hook, "#!/bin/sh\necho 'ruff: soak.py:2: E501 line too long'\necho 'lint failed' >&2\nexit 1\n");
  await chmod(hook, 0o755);
  await writeFile(path.join(r, "soak.py"), "x = 1\n");
  git(r, "add", "soak.py");
  const e = await commitStaged(r, "Lint me").catch((x: unknown) => x);
  assert.ok(e instanceof GitFlowError);
  assert.equal(e.stage, "pre-commit hook");
  assert.match(e.output, /E501/);
  assert.match(e.output, /lint failed/);
});

test("publish, push, fetch, then sync merges in the other side and pushes", async (t) => {
  const { r, other } = await setup(t);
  await writeFile(path.join(r, "a.txt"), "a\n");
  git(r, "add", "a.txt");
  await commitStaged(r, "Add a");
  let s = await flowStatusOf(r);
  assert.equal(s.upstream, null);
  await pushOf(r);
  s = await flowStatusOf(r);
  assert.ok(s.upstream);
  assert.equal(s.ahead, 0);
  // Someone else pushes to the same branch; we commit too: one behind, one ahead.
  git(other, "fetch", "-q");
  git(other, "switch", "-q", "friday/soak-rounding");
  await writeFile(path.join(other, "b.txt"), "b\n");
  git(other, "add", "b.txt");
  git(other, "commit", "-qm", "Add b");
  git(other, "push", "-q");
  await writeFile(path.join(r, "c.txt"), "c\n");
  git(r, "add", "c.txt");
  await commitStaged(r, "Add c");
  await fetchOf(r);
  s = await flowStatusOf(r);
  assert.deepEqual([s.ahead, s.behind], [1, 1]);
  const y = await syncOf(r);
  assert.equal(y.synced, true);
  s = await flowStatusOf(r);
  assert.deepEqual([s.ahead, s.behind], [0, 0]);
});

test("force push with lease never goes onto main", async (t) => {
  const { r } = await setup(t);
  git(r, "switch", "-q", "main");
  await assert.rejects(pushOf(r, true), /won't force push main/);
});

test("a sync that clashes stops with the files; Continue waits for them, Abort puts it back", async (t) => {
  const { r, other } = await setup(t);
  await pushOf(r);
  git(other, "fetch", "-q");
  git(other, "switch", "-q", "friday/soak-rounding");
  await writeFile(path.join(other, "soak.py"), "def soak(x):\n    return round(x, 3)\n");
  git(other, "commit", "-qam", "Round to 3");
  git(other, "push", "-q");
  await writeFile(path.join(r, "soak.py"), "def soak(x):\n    return round(x, 5)\n");
  git(r, "commit", "-qam", "Round to 5");
  const y = await syncOf(r);
  assert.equal(y.synced, false);
  assert.deepEqual(y.clashed, ["soak.py"]);
  let s = await flowStatusOf(r);
  assert.equal(s.clash["soak.py"], "both changed");
  assert.equal(s.midway?.kind, "merge");
  assert.match(s.midway?.what ?? "", /soak-rounding/);
  await assert.rejects(continueOf(r), /soak\.py still clashes/);
  await abortOf(r);
  s = await flowStatusOf(r);
  assert.equal(s.midway, null);
  assert.deepEqual(s.conflicted, []);
  // Again, settled by hand this time: Mark resolved is a stage; Continue finishes the merge.
  await syncOf(r);
  await writeFile(path.join(r, "soak.py"), "def soak(x):\n    return round(x, 4)\n");
  git(r, "add", "soak.py");
  const c = await continueOf(r);
  assert.equal(c.continued, "merge");
  assert.equal(c.midway, null);
  assert.equal(git(r, "rev-list", "--count", "HEAD^@").length > 0, true);
  await assert.rejects(abortOf(r), /Nothing is halfway/);
});
