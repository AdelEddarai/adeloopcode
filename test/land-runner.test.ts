// Land it against real repositories made for the test: branches listed, merged in a worktree of their own, a size budget both
// raised settled by itself, a real conflict put to the person, a budget gone over by a little raised on their go, and the target
// moved only by Land, never pushed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { LandBranch, LandJob } from "../src/land-plan.js";

const scratch = await mkdtemp(path.join(tmpdir(), "friday-land-test-"));
process.env.FRIDAY_WORKTREES = path.join(scratch, "worktrees");
const { landOp } = await import("../src/runner/land.js");
after(() => rm(scratch, { recursive: true, force: true, maxRetries: 5 }));

const g = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@x" } }).trim();
let n = 0;
async function repo(check: string): Promise<string> {
  const dir = path.join(scratch, `repo-${++n}`);
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  g(dir, "config", "user.email", "t@x");
  g(dir, "config", "user.name", "T");
  // Files read back as written: Windows runners check out with CRLF (core.autocrlf), git's doing, not the landing's.
  g(dir, "config", "core.autocrlf", "false");
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "x", private: true, scripts: { test: "node check.mjs" } }, null, 2));
  await writeFile(path.join(dir, "check.mjs"), check);
  await writeFile(path.join(dir, "app.txt"), "one\ntwo\nthree\n");
  await writeFile(path.join(dir, "bundle.test.ts"), "// The budget.\nconst SESSION = 973;\nexport {};\n");
  g(dir, "add", "-A");
  g(dir, "commit", "-qm", "start");
  return dir;
}
async function branch(dir: string, name: string, edit: () => Promise<void>, msg = name): Promise<void> {
  g(dir, "checkout", "-qb", name, "main");
  await edit();
  g(dir, "add", "-A");
  g(dir, "commit", "-qm", msg);
  g(dir, "checkout", "-q", "main");
}
const budget = (dir: string, v: number, note: string, eol = "\n") => async () => writeFile(path.join(dir, "bundle.test.ts"), `// The budget.\n// ${note}\nconst SESSION = ${v};\nexport {};\n`.replace(/\n/g, eol));
async function until(id: string, done: (j: LandJob) => boolean): Promise<LandJob> {
  for (let i = 0; i < 600; i++) {
    const j = (await landOp("land.status", { id })) as LandJob;
    if (done(j)) return j;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("the landing never got there");
}
const PASS = "console.log('ℹ pass 7'); console.log('ℹ fail 0');\n";

test("branches ready to land are listed with their commits and files; Land merges them, settles the budget, tests, and moves the build", async () => {
  const dir = await repo(PASS);
  await branch(dir, "proof", budget(dir, 975, "To 975 for proof."), "Proof everywhere");
  await branch(dir, "decisions", budget(dir, 979, "To 979 for decisions."), "Decisions pinned");
  await branch(dir, "docs", () => writeFile(path.join(dir, "README.md"), "# Docs\n"), "Docs");
  const list = (await landOp("land.list", { root: dir })) as { target: string; build: string; branches: LandBranch[]; offers: { unit: boolean; types: boolean } };
  assert.equal(list.target, "main");
  assert.equal(list.build, "main");
  assert.deepEqual(list.branches.map((b) => b.name).sort(), ["decisions", "docs", "proof"]);
  const proof = list.branches.find((b) => b.name === "proof")!;
  assert.equal(proof.ahead, 1);
  assert.deepEqual(proof.files, ["bundle.test.ts"]);
  assert.equal(proof.subject, "Proof everywhere");
  assert.deepEqual(list.offers, { types: false, unit: true });

  const before = g(dir, "rev-parse", "main");
  const started = (await landOp("land.start", { root: dir, target: "main", branches: ["docs", "proof", "decisions"], mode: "land", run: { unit: true }, titles: { proof: "Proof everywhere" } })) as LandJob;
  const j = await until(started.id, (x) => x.done);
  assert.equal(j.ok, true, j.said);
  const merge = j.steps.find((s) => s.key === "merge")!;
  assert.equal(merge.title, "Merged 3 branches");
  assert.equal(merge.detail, "1 conflict settled: both raised the size budget");
  assert.deepEqual(merge.diff, { minus: ["const SESSION = 975;", "const SESSION = 979;"], plus: ["const SESSION = 979;"] });
  assert.equal(j.steps.find((s) => s.key === "unit")!.detail, "7 passed");
  assert.equal(j.said, "Landed 3 branches onto main: 6 commits, 7 tests passed.");
  // main moved, in its own folder (a fast-forward there), with both notes and the larger budget; nothing else was touched.
  assert.notEqual(g(dir, "rev-parse", "main"), before);
  assert.equal(await readFile(path.join(dir, "bundle.test.ts"), "utf8"), "// The budget.\n// To 975 for proof.\n// To 979 for decisions.\nconst SESSION = 979;\nexport {};\n");
  assert.match(g(dir, "log", "-1", "--format=%s", "HEAD^2"), /^Decisions pinned$/);
  assert.match(g(dir, "log", "--format=%s", "-6"), /Land proof: Proof everywhere/);
  assert.equal(g(dir, "status", "--porcelain"), "");
  // The landing's worktree and branch are gone again.
  assert.ok(!existsSync(j.dir));
  assert.equal(g(dir, "branch", "--list", "friday/land-*"), "");
  // And there is nothing left to land.
  assert.deepEqual(((await landOp("land.list", { root: dir })) as { branches: LandBranch[] }).branches, []);
});

test("a conflict Friday can't settle waits on the person: Take theirs carries the landing on; Merge only leaves the build where it was", async () => {
  const dir = await repo(PASS);
  await branch(dir, "a", () => writeFile(path.join(dir, "app.txt"), "one\nTWO from a\nthree\n"));
  await branch(dir, "b", () => writeFile(path.join(dir, "app.txt"), "one\nTWO from b\nthree\n"));
  const before = g(dir, "rev-parse", "main");
  const started = (await landOp("land.start", { root: dir, target: "main", branches: ["a", "b"], mode: "merge", run: { unit: false } })) as LandJob;
  let j = await until(started.id, (x) => !!x.conflict || x.done);
  assert.ok(j.conflict, j.said);
  assert.equal(j.conflict!.branch, "b");
  assert.deepEqual(j.conflict!.files, [{ path: "app.txt", hunks: [{ ours: ["TWO from a"], theirs: ["TWO from b"] }] }]);
  assert.equal(j.steps.find((s) => s.key === "merge")!.state, "ask");
  // Carry on with the markers still there is refused, saying where.
  await assert.rejects(landOp("land.carry", { id: j.id }), /Conflict markers are still in app\.txt/);
  await landOp("land.choose", { id: j.id, take: "theirs" });
  j = await until(started.id, (x) => x.done);
  assert.equal(j.ok, true, j.said);
  assert.equal(await readFile(path.join(j.dir, "app.txt"), "utf8"), "one\nTWO from b\nthree\n");
  assert.equal(j.steps.find((s) => s.key === "land")!.state, "skip");
  assert.match(j.said!, /^Merged 2 branches on friday\/land-.*, main left as it was: 4 commits\.$/);
  // Merge only: main didn't move, the landing is there to look at, until discarded.
  assert.equal(g(dir, "rev-parse", "main"), before);
  assert.ok(existsSync(j.dir));
  await landOp("land.discard", { id: j.id });
  assert.ok(!existsSync(j.dir));
  assert.equal(g(dir, "branch", "--list", "friday/land-*"), "");
});

test("over the size budget by a little: Raise the budget edits the constant with a dated note, commits it, and the tests pass", async () => {
  // A stand-in for the bundle test: over unless the budget is at least 981.
  const check = `import { readFileSync } from "node:fs";
const b = Number(/const SESSION = (\\d+)/.exec(readFileSync("bundle.test.ts", "utf8"))[1]);
if (b < 981) { console.log("A session link downloads 980.2 KB brotli before it can draw, " + (980.2 - b).toFixed(1) + " KB over its " + b + " KB budget: something."); console.log("ℹ pass 6"); console.log("ℹ fail 1"); process.exit(1); }
console.log("ℹ pass 7"); console.log("ℹ fail 0");
`;
  const dir = await repo(check);
  // Its budget file in CRLF, as a project made on Windows keeps it: the raise writes its two lines the same way.
  await branch(dir, "big", budget(dir, 979, "To 979 for big.", "\r\n"));
  const started = (await landOp("land.start", { root: dir, target: "main", branches: ["big"], mode: "land", run: { unit: true } })) as LandJob;
  let j = await until(started.id, (x) => x.done || x.steps.some((s) => s.state === "ask"));
  const unit = j.steps.find((s) => s.key === "unit")!;
  assert.equal(unit.state, "ask");
  assert.equal(unit.detail, "Over the SESSION size budget by 1.2 KB: 980.2 measured, 979 allowed");
  assert.deepEqual(j.budgets, [{ measured: 980.2, over: 1.2, budget: 979, unit: "KB", file: "bundle.test.ts", name: "SESSION" }]);
  await landOp("land.budget", { id: j.id });
  j = await until(started.id, (x) => x.done);
  assert.equal(j.ok, true, j.said);
  const text = await readFile(path.join(dir, "bundle.test.ts"), "utf8");
  assert.match(text, /\/\/ To 981 on \w{3} \d{1,2} \d{4} for landing big: 980\.2 KB measured\.\r\nconst SESSION = 981;\r\n/);
  assert.doesNotMatch(text, /[^\r]\n/, "no line of it ends in a bare LF");
  assert.match(g(dir, "log", "-1", "--format=%s"), /^Raise the size budget: SESSION to 981 KB \(980\.2 measured\)$/);
});

test("the project's e2e specs and install command are kept in its git folder, never in its files", async () => {
  const dir = await repo(PASS);
  await landOp("land.settings", { root: dir, e2e: ["e2e/local-land.spec.ts", " "], install: "npm run mine" });
  const list = (await landOp("land.list", { root: dir })) as { settings: { e2e: string[]; install?: string } };
  assert.deepEqual(list.settings, { e2e: ["e2e/local-land.spec.ts"], install: "npm run mine" });
  assert.equal(g(dir, "status", "--porcelain"), "");
  assert.ok(existsSync(path.join(dir, ".git", "friday-land.json")));
  await assert.rejects(landOp("land.list", { root: scratch }), /isn't a git repository/);
});

test("the build's branch is the default target: the worktree whose npm run mine ran last, not an old main folder", async () => {
  const dir = await repo(PASS);
  g(dir, "branch", "customize");
  const wt = path.join(scratch, `wt-${n}`);
  g(dir, "worktree", "add", "-q", wt, "customize");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(path.join(wt, ".mine-out"));
  await writeFile(path.join(wt, ".mine-out", "package.json"), "{}");
  const list = (await landOp("land.list", { root: dir })) as { build: string; target: string };
  assert.deepEqual([list.build, list.target], ["customize", "customize"]);
  // A target asked for wins.
  assert.equal(((await landOp("land.list", { root: dir, target: "main" })) as { target: string }).target, "main");
});
