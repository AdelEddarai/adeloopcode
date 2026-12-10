import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { addWorktree, gitCall, toplevel, workingTree } from "./git.js";

/**
 * A session's work packed on one of your computers and unpacked on another (spec 21, Arun 2026-12-06: "adding a continue work on
 * another machine").
 *
 * Pack, where the agent ran: the folder as it is now (untracked files too, what .gitignore hides left out) as a commit on top of
 * HEAD, made through an index that isn't the person's, so the folder, its index and its stash list stay exactly as they were; then a
 * git bundle of everything the remote doesn't already have: the unpushed commits and that snapshot. Unpack, on the other computer,
 * in its own clone: the bundle fetched, a worktree made at the snapshot on a branch of the same name (or one beside it when that
 * name is taken there), and HEAD stepped back to the real commit, so the changes are there uncommitted, as they were.
 */

/** Past this a move says so rather than pushing it through the link: a folder this full of new files wants committing first. */
export const MOVE_MAX_BYTES = 50 * 1024 * 1024;

const WHO = { GIT_AUTHOR_NAME: "Friday", GIT_AUTHOR_EMAIL: "friday@localhost", GIT_COMMITTER_NAME: "Friday", GIT_COMMITTER_EMAIL: "friday@localhost" };

function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv, timeout = 120_000): Promise<string> {
  const call = gitCall(args, env);
  return new Promise((resolve, reject) =>
    execFile("git", call.args, { cwd, env: call.env, timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (e, out, err) => (e ? reject(new Error(String(err).trim() || e.message)) : resolve(String(out)))),
  );
}

export interface Packed {
  /** The bundle, base64. */
  bundle: string;
  /** The ref inside it that names the snapshot. */
  ref: string;
  /** The commit the folder was on, and the snapshot made on top of it. */
  head: string;
  snapshot: string;
  /** Its branch ("" when detached). */
  branch: string;
  /** The remote it came from, so the other computer's clone is checked to be the same repo. */
  remote: string;
  /** Files changed and not committed, and commits not pushed: what the move carries, said in the session. */
  changed: number;
  unpushed: number;
  bytes: number;
}

export async function packWork(cwd: string): Promise<Packed> {
  const root = await toplevel(cwd);
  const head = (await git(root, ["rev-parse", "HEAD"])).trim();
  const branch = (await git(root, ["symbolic-ref", "-q", "--short", "HEAD"]).catch(() => "")).trim();
  const remote = (await git(root, ["remote", "get-url", "origin"]).catch(() => "")).trim();
  const { tree } = await workingTree(root);
  const snapshot = (await git(root, ["commit-tree", tree, "-p", head, "-m", `Moved by Friday from ${hostname()}`], WHO)).trim();
  const ref = `refs/friday/moving/${randomUUID().slice(0, 8)}`;
  const file = path.join(tmpdir(), `friday-move-${randomUUID().slice(0, 8)}.bundle`);
  await git(root, ["update-ref", ref, snapshot]);
  try {
    const hasRemote = !!(await git(root, ["for-each-ref", "--count=1", "refs/remotes"]).catch(() => "")).trim();
    await git(root, ["bundle", "create", "-q", file, ref, ...(hasRemote ? ["--not", "--remotes"] : [])]);
    const bytes = (await stat(file)).size;
    if (bytes > MOVE_MAX_BYTES) throw new Error(`The work to move is ${Math.round(bytes / 1024 / 1024)} MB, more than the ${MOVE_MAX_BYTES / 1024 / 1024} MB a move carries. Commit or ignore the big files, then move it again.`);
    const [diff, ahead] = await Promise.all([
      git(root, ["diff", "--name-only", head, tree]).catch(() => ""),
      hasRemote ? git(root, ["rev-list", "--count", head, "--not", "--remotes"]).catch(() => "0") : Promise.resolve("0"),
    ]);
    return { bundle: (await readFile(file)).toString("base64"), ref, head, snapshot, branch, remote, changed: diff.split("\n").filter(Boolean).length, unpushed: Number(ahead.trim()) || 0, bytes };
  } finally {
    await git(root, ["update-ref", "-d", ref]).catch(() => {});
    await rm(file, { force: true }).catch(() => {});
  }
}

/** Two remote URLs for the same repository, whatever the spelling (ssh or https, a trailing .git). */
export function sameRemote(a: string, b: string): boolean {
  const n = (u: string) =>
    u
      .trim()
      .toLowerCase()
      .replace(/^[a-z+]+:\/\/([^@/]+@)?/, "")
      .replace(/^[^@/]+@/, "")
      .replace(/:(?!\d)/, "/")
      .replace(/\/+$/, "")
      .replace(/\.git$/, "");
  // A folder's remote cloned from a file:// URL keeps its spaces encoded.
  const d = (u: string) => {
    try {
      return decodeURI(n(u));
    } catch {
      return n(u);
    }
  };
  return !!a && !!b && d(a) === d(b);
}

export interface Unpacked {
  path: string;
  branch: string;
}

export async function unpackWork(cwd: string, p: Pick<Packed, "bundle" | "ref" | "head" | "snapshot" | "branch" | "remote">, name: string): Promise<Unpacked> {
  const root = await toplevel(cwd);
  const remote = (await git(root, ["remote", "get-url", "origin"]).catch(() => "")).trim();
  if (p.remote && remote && !sameRemote(p.remote, remote)) throw new Error(`${root} is a clone of ${remote}, not ${p.remote}.`);
  // What the remote has now, so the bundle's base is there (it leaves out what the remote already had).
  await git(root, ["fetch", "-q", "origin"], undefined, 90_000).catch(() => {});
  const id = randomUUID().slice(0, 6);
  const file = path.join(tmpdir(), `friday-move-${id}.bundle`);
  const kept = `refs/friday/moved/${id}`;
  await writeFile(file, Buffer.from(p.bundle, "base64"));
  try {
    await git(root, ["fetch", "-q", file, `${p.ref}:${kept}`]).catch((e: Error) => {
      throw new Error(/prerequisite|missing/i.test(e.message) ? "This computer's clone is missing commits the work is built on. Push the branch there first, or fetch in that clone." : e.message);
    });
    const got = (await git(root, ["rev-parse", kept])).trim();
    if (got !== p.snapshot) throw new Error("The moved work didn't arrive whole.");
    const taken = async (b: string) => !!(await git(root, ["rev-parse", "-q", "--verify", `refs/heads/${b}`]).catch(() => "")).trim();
    const branch = p.branch && !(await taken(p.branch)) ? p.branch : `${p.branch || "friday/moved"}-moved-${id.slice(0, 4)}`;
    const made = await addWorktree(root, name, false, { branch, base: p.snapshot });
    // HEAD back on the real commit, the snapshot's changes left in the folder uncommitted, as they were.
    await git(made.path, ["reset", "-q", p.head]);
    return { path: made.path, branch };
  } finally {
    await git(root, ["update-ref", "-d", kept]).catch(() => {});
    await rm(file, { force: true }).catch(() => {});
  }
}
