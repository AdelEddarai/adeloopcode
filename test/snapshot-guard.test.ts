import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { checkpoint, gitListCapped, notAProjectFolder, snapshotGuards, warmSnapshot } from "../src/runner/git.js";

/**
 * Friday ran out of memory minutes after every launch (2026-12-02): a ~/.git made by mistake had every lane under home
 * snapshot all of home at once, each holding git's whole list of untracked files. Snapshots now refuse the home folder and
 * a disk, run one at a time per repository, and stop listing untracked files past a cap.
 */

let dir = "";
let log = "";
const realHome = process.env.HOME;
// The git stand-in that counts listings is a shell script, which Node runs for "git" only off Windows: the tests that count
// listings skip there; the rest run on the real git.
const STAND_IN = process.platform !== "win32";
// Windows reads the home folder from USERPROFILE (os.homedir), not HOME.
const realProfile = process.env.USERPROFILE;
const setHome = (h: string | undefined, profile: string | undefined) => {
  for (const [k, v] of [["HOME", h], ["USERPROFILE", profile]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
};
const realPath = process.env.PATH;
const g = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

async function repo(name: string): Promise<string> {
  const r = path.join(dir, name);
  await mkdir(r, { recursive: true });
  g(r, "init", "-q");
  g(r, "config", "user.email", "t@example.com");
  g(r, "config", "user.name", "T");
  await writeFile(path.join(r, "a.txt"), "one\n");
  g(r, "add", "-A");
  g(r, "commit", "-qm", "init");
  return r;
}

/** Full untracked listings run in `cwd` (snapshotExcludes'; warmTree's names its own excludes file). */
async function listings(cwd: string): Promise<number> {
  const lines = (await readFile(log, "utf8").catch(() => "")).split("\n");
  return lines.filter((l) => l.startsWith(`${cwd}\t`) && l.includes("ls-files -z --others --exclude-standard") && !l.includes("core.excludesFile")).length;
}

before(async () => {
  dir = await realpath(await mkdtemp(path.join(tmpdir(), "friday-snapguard-")));
  // Every git Friday runs goes through this stand-in first, which notes where and how it was run.
  const bin = path.join(dir, "bin");
  await mkdir(bin);
  log = path.join(dir, "git.log");
  if (!STAND_IN) return;
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  await writeFile(path.join(bin, "git"), `#!/bin/sh\nprintf '%s\\t%s\\n' "$PWD" "$*" >> "${log}"\nexec "${real}" "$@"\n`);
  await chmod(path.join(bin, "git"), 0o755);
  process.env.PATH = `${bin}${path.delimiter}${realPath}`;
});
after(async () => {
  process.env.HOME = realHome;
  process.env.PATH = realPath;
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

test("the home folder, a disk and a folder straight under a disk are never project folders", () => {
  assert.equal(notAProjectFolder(homedir()), true);
  assert.equal(notAProjectFolder(path.parse(process.cwd()).root), true);
  assert.equal(notAProjectFolder(path.join(path.parse(process.cwd()).root, "Users")), true);
  assert.equal(notAProjectFolder(path.join(homedir(), "code", "app")), false);
});

test("a home folder that is a repository is never snapshotted: no checkpoint, no warm snapshot, no listing", async () => {
  const home = await repo("home");
  await writeFile(path.join(home, "untracked.txt"), "x\n");
  setHome(home, home);
  try {
    assert.equal(notAProjectFolder(home), true);
    assert.equal(await checkpoint(home, "run"), null);
    await warmSnapshot(home);
    // A lane in a folder under it finds the same repository top: still nothing.
    await mkdir(path.join(home, "Friday", "teammates", "Ivy"), { recursive: true });
    assert.equal(await checkpoint(path.join(home, "Friday", "teammates", "Ivy"), "run"), null);
    assert.equal(await listings(home), 0);
  } finally {
    setHome(realHome, realProfile);
  }
});

test("snapshots of one repository asked for at once run one listing, never side by side", { skip: !STAND_IN }, async () => {
  const r = await repo("busy");
  for (let i = 0; i < 20; i++) await writeFile(path.join(r, `new-${i}.txt`), `${i}\n`);
  const shas = await Promise.all([warmSnapshot(r), checkpoint(r, "a"), checkpoint(r, "b"), checkpoint(r, "c"), checkpoint(r, "d")]);
  const ids = shas.slice(1) as string[];
  assert.ok(ids.every((s) => typeof s === "string" && s.length === 40));
  // The ones asked for while the first ran shared the one after it, which started from its kept index: nothing new to list.
  assert.equal(await listings(r), 1);
  const trees = new Set(ids.map((s) => g(r, "rev-parse", `${s}^{tree}`)));
  assert.equal(trees.size, 1);
  // And it still sees the folder as it is when asked.
  await writeFile(path.join(r, "later.txt"), "later\n");
  const next = (await checkpoint(r, "e"))!;
  assert.match(g(r, "show", "--name-only", "--format=", `${next}`, "--", "later.txt"), /later\.txt/);
});

test("a folder with more untracked files than the cap isn't checkpointed, said once, and not listed again for a while", { skip: !STAND_IN }, async () => {
  const r = await repo("huge");
  for (let i = 0; i < 30; i++) await writeFile(path.join(r, `f-${i}.txt`), `${i}\n`);
  const cap = snapshotGuards.untrackedCap;
  const warn = console.warn;
  const said: string[] = [];
  console.warn = (...a: unknown[]) => void said.push(a.join(" "));
  snapshotGuards.untrackedCap = 5;
  try {
    assert.equal(await checkpoint(r, "run"), null);
    assert.equal(await checkpoint(r, "run"), null);
    await warmSnapshot(r);
    assert.equal(said.filter((s) => s.includes(r)).length, 1);
    assert.equal(await listings(r), 1);
  } finally {
    snapshotGuards.untrackedCap = cap;
    console.warn = warn;
  }
});

test("a capped listing stops at the cap instead of reading it all", async () => {
  const r = await repo("listing");
  for (let i = 0; i < 50; i++) await writeFile(path.join(r, `u-${i}.txt`), `${i}\n`);
  const args = ["ls-files", "-z", "--others", "--exclude-standard"];
  assert.equal((await gitListCapped(r, args, {}, 100))!.length, 50);
  assert.equal(await gitListCapped(r, args, {}, 10), null);
  assert.equal(await gitListCapped(r, args, {}, 0), null);
  await rm(path.join(r, "u-0.txt"));
  const empty = await repo("empty");
  assert.deepEqual(await gitListCapped(empty, args, {}, 0), []);
});
