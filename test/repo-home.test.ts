// The runner says a git worktree's repository folder (RepoInfo.home), so its threads are filed under the repository's project,
// whatever the worktree is called (Arun, 2026-12-06: threads in ~/Friday/edge-wt/host filed as "host").
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { repoInfo } from "../src/runner/git.js";

test("a repository's home is itself; a worktree's, a subfolder's and a worktree subfolder's is the main checkout", async () => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "repo-home-")));
  const edge = path.join(base, "edge");
  await mkdir(path.join(edge, "sidecar"), { recursive: true });
  await writeFile(path.join(edge, "sidecar", "a.txt"), "a\n");
  const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, stdio: "pipe" }).toString().trim();
  git(edge, "init", "-q", "-b", "main");
  git(edge, "add", ".");
  git(edge, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "start");
  const host = path.join(base, "edge-wt", "host");
  git(edge, "worktree", "add", "-q", "-b", "host", host);
  const at = async (dir: string) => (await realpath((await repoInfo(dir))!.home));
  assert.equal(await at(edge), edge, "the repository itself");
  assert.equal(await at(path.join(edge, "sidecar")), edge, "a subfolder of it");
  assert.equal(await at(host), edge, "a worktree of it called host");
  assert.equal(await at(path.join(host, "sidecar")), edge, "a subfolder of that worktree");
  assert.equal((await repoInfo(host))!.root, host, "its root stays the worktree, where it writes");
  assert.equal(await repoInfo(base), null, "outside a repository: none");
});

test("a worktree's home keeps the subfolder picked, and the person's own spelling of the folder it was copied from", async () => {
  const { homeFolder } = await import("../src/runner/runner.js");
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "repo-home-sub-")));
  const mono = path.join(base, "mono");
  await mkdir(path.join(mono, "apps", "web"), { recursive: true });
  await writeFile(path.join(mono, "apps", "web", "a.txt"), "a\n");
  const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, stdio: "pipe" }).toString().trim();
  git(mono, "init", "-q", "-b", "main");
  git(mono, "add", ".");
  git(mono, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "start");
  const copy = path.join(base, "mono-1234abcd");
  git(mono, "worktree", "add", "-q", "-b", "c", copy);
  const cwd = path.join(copy, "apps", "web");
  const repo = await repoInfo(cwd);
  assert.equal(homeFolder(repo, cwd), path.join(mono, "apps", "web"), "the subfolder, not the repo's top");
  assert.equal(homeFolder(repo, copy), mono, "the copy's top: the repo's");
  // A link to the project: the copy was made from it as the person spells it, and the home says so.
  const link = path.join(base, "link-web");
  execFileSync("ln", ["-s", path.join(mono, "apps", "web"), link]);
  assert.equal(homeFolder(repo, cwd, link), link, "the person's spelling kept");
  assert.equal(homeFolder(await repoInfo(mono), mono), undefined, "not a worktree: none");
});
