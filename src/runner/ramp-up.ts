import { execFile } from "node:child_process";
import path from "node:path";
import { changersFrom, codeOwnersFor, type Changer } from "../ramp-up.js";
import { readWays } from "./repo-ways.js";
import { repoOf } from "./repo-rules.js";

/**
 * Who usually changes some files, from this computer's git history (src/ramp-up.ts; spec 26 item 11). Read-only: one `git log` over
 * the last year, at most 400 commits, and the repo's CODEOWNERS.
 */
export async function whoChanges(cwd: string, files: string[]): Promise<{ changers: Changer[]; owners: string[] }> {
  const root = repoOf(cwd);
  if (!root) return { changers: [], owners: [] };
  const rel = [...new Set(files.map((f) => f.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/:\d+(-\d+)?$/, "")).filter((f) => f && !f.startsWith("../") && !path.isAbsolute(f)))].slice(0, 40);
  const args = ["log", "--since=12.months", "-n", "400", "--no-merges", "--format=%x1e%an%x1f%ae%x1f%at", "--", ...(rel.length ? rel : ["."])];
  const log = await new Promise<string>((resolve) => execFile("git", args, { cwd: root, timeout: 10_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, out) => resolve(err ? "" : String(out))));
  const ways = await readWays(root).catch(() => null);
  return { changers: changersFrom(log), owners: codeOwnersFor(ways?.ways.codeowners?.rules, rel) };
}
