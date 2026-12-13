import { acodeHome } from "../home-dir.js";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { CODEOWNERS_PATHS, CONTRIBUTING_PATHS, WAYS_TEMPLATE_PATHS, waysFrom, waysNote, type RepoWays, type WaysRaw } from "../repo-ways.js";
import { repoOf } from "./repo-rules.js";

/**
 * A repo's way of working, read on this computer (spec 26 item 3; src/repo-ways.ts says what it means). Read-only: a few small
 * files at the repo's root, and `git log` for the last subjects. Kept for ten minutes in memory and on disk under
 * ~/.acode/repo-ways (ACODE_HOME honoured), so the first session in a repo is known as the first and its ways are said once.
 */

const KEEP_MS = 10 * 60_000;
const memo = new Map<string, { at: number; ways: Promise<RepoWays> }>();
const store = () => path.join(process.env.ACODE_HOME || path.join(acodeHome()), "repo-ways");
/** One file per repo however its path is spelled: a worktree names its repo by the real path (/private/var on a Mac), a person by theirs. */
const real = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};
const fileFor = (root: string) => path.join(store(), `${createHash("sha1").update(real(root)).digest("hex").slice(0, 16)}.json`);

const small = (f: string, cap = 64_000) => readFile(f, "utf8").then((t) => t.slice(0, cap), () => undefined);

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => execFile("git", args, { cwd, timeout: 8000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, out) => resolve(err ? "" : String(out))));
}

/** The repo's own facts, as repo-ways.ts reads them. */
export async function readRaw(root: string): Promise<WaysRaw> {
  const top = await readdir(root).catch(() => [] as string[]);
  const nested = [...WAYS_TEMPLATE_PATHS, ...CODEOWNERS_PATHS, ...CONTRIBUTING_PATHS].filter((p) => p.includes("/") && existsSync(path.join(root, p)));
  const files = [...top, ...nested];
  const first = async (list: readonly string[]) => {
    for (const p of list) {
      const text = existsSync(path.join(root, p)) ? await small(path.join(root, p)) : undefined;
      if (text !== undefined) return { path: p, text };
    }
    return undefined;
  };
  // A subject, and whether the commit had a body: %x1f between, %x1e after each.
  const log = await git(root, ["log", "-40", "--no-merges", "--format=%s%x1f%b%x1e"]);
  const commits = log
    .split("\x1e")
    .map((c) => c.replace(/^\s+/, ""))
    .filter(Boolean)
    .map((c) => {
      const [subject = "", body = ""] = c.split("\x1f");
      return { subject: subject.trim(), body: !!body.trim() };
    });
  const head = (await git(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])).trim().replace(/^origin\//, "");
  const has = (f: string) => top.includes(f);
  return {
    pkg: has("package.json") ? ((await small(path.join(root, "package.json"))) ?? null) : null,
    files,
    ...(has("Makefile") ? { makefile: await small(path.join(root, "Makefile")) } : {}),
    ...(has("justfile") || has("Justfile") ? { justfile: await small(path.join(root, has("justfile") ? "justfile" : "Justfile")) } : {}),
    ...(has("pyproject.toml") ? { pyproject: await small(path.join(root, "pyproject.toml")) } : {}),
    template: await first(WAYS_TEMPLATE_PATHS),
    codeowners: await first(CODEOWNERS_PATHS),
    contributing: CONTRIBUTING_PATHS.find((p) => existsSync(path.join(root, p))),
    commits,
    ...(head ? { defaultBranch: head } : {}),
  };
}

/**
 * The ways of the repo `cwd` is in (its main folder, for a worktree), and whether this is the first time ACode has read them.
 * `fresh` reads again now.
 */
export async function readWays(cwd: string, fresh = false): Promise<{ root: string; ways: RepoWays; first: boolean } | null> {
  const root = repoOf(cwd) ?? (existsSync(cwd) ? path.resolve(cwd) : null);
  if (!root || root === path.resolve(homedir()) || root === path.parse(root).root) return null;
  const kept = memo.get(real(root));
  const file = fileFor(root);
  const first = !existsSync(file);
  if (kept && !fresh && Date.now() - kept.at < KEEP_MS) return { root, ways: await kept.ways, first: false };
  const ways = readRaw(root).then((raw) => waysFrom(raw));
  memo.set(real(root), { at: Date.now(), ways });
  const w = await ways;
  await mkdir(store(), { recursive: true }).catch(() => {});
  await writeFile(file, JSON.stringify({ root, ...w })).catch(() => {});
  return { root, ways: w, first };
}

/** What every coding tool in this folder is told about how the repo works: empty when nothing was found. */
export async function waysNoteFor(cwd: string | undefined): Promise<string> {
  if (!cwd) return "";
  const r = await readWays(cwd).catch(() => null);
  return r ? waysNote(r.ways) : "";
}
