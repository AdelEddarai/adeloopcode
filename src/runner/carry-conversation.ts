import { acodeHome } from "../home-dir.js";
import { mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { EngineTool } from "../types.js";
import { claudeRoots, codexRoots } from "./imports.js";

/**
 * The coding tool's own conversation carried with a move (spec 21, phase 2; Arun 2026-12-06: "BUILD NOW" on "Claude Code's own
 * conversation doesn't move with the session").
 *
 * Where the agent ran, the lane's conversation id is the one its runner remembers (runner.ts resumeKey, in runner-sessions.json),
 * and the conversation is the CLI's own file: Claude Code's `<id>.jsonl` in the folder it files the project under, Codex's rollout
 * file under the day it started. That file goes with the work, gzipped. On the other computer it is written where that CLI looks for
 * it from the new folder (the folder named in it changed to the new one), and the tool there resumes it: the same conversation,
 * its memory whole, not a fresh one told the history.
 *
 * Only Claude Code and Codex: the others keep theirs in stores this can't carry faithfully (Cursor's SQLite) or find by the folder.
 */

/** Past this the conversation stays behind and the tool there starts fresh with the history, as before. */
export const CARRY_MAX_BYTES = 40 * 1024 * 1024;

export interface Carried {
  tool: "claude" | "codex";
  id: string;
  /** Its file's name, and for Codex the folders under sessions/ it sits in (the day). */
  rel: string;
  /** The folder the conversation ran in, changed to the new one where it lands. */
  cwd: string;
  /** The file, gzipped, base64. */
  gz: string;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9-]{7,99}$/;
const stateFile = () => process.env.ACODE_RUNNER_STATE ?? path.join(acodeHome(), "runner-sessions.json");

/** Claude Code's name for a project folder: every character but a letter or digit made a dash, case kept. */
export const claudeProject = (p: string) => p.replace(/[^A-Za-z0-9]/g, "-");

/**
 * The conversation id the lane's runner remembers: keyed server|session|lane|tool|cwd. The server is whatever address this
 * computer reached the hub by, so it isn't matched; the folder is, falling back to the lane alone when only one entry is its.
 */
export async function laneConversation(o: { session: string; lane: string; tool: EngineTool; cwd: string }, file = stateFile()): Promise<string | null> {
  const all = JSON.parse(await readFile(file, "utf8").catch(() => "{}")) as Record<string, unknown>;
  const mine: { cwd: string; id: string }[] = [];
  for (const [k, v] of Object.entries(all)) {
    if (typeof v !== "string" || !ID.test(v) || k.endsWith("|from") || k.endsWith("|lost")) continue;
    const [, session, lane, tool, ...rest] = k.split("|");
    if (session === o.session && lane === o.lane && tool === o.tool) mine.push({ cwd: rest.join("|"), id: v });
  }
  return (mine.find((m) => m.cwd === o.cwd) ?? (mine.length === 1 ? mine[0] : undefined))?.id ?? null;
}

async function findFile(tool: "claude" | "codex", id: string, home: string, env: boolean): Promise<{ file: string; rel: string } | null> {
  const hit = (n: string) => n === `${id}.jsonl` || (tool === "codex" && n.endsWith(`-${id}.jsonl`));
  const seek = async (root: string, dir: string, depth: number): Promise<{ file: string; rel: string } | null> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const f = entries.find((e) => !e.isDirectory() && hit(e.name));
    if (f) {
      const file = path.join(dir, f.name);
      // Claude Code's is found again by the new folder's project, so only its name travels; Codex's keeps its day's folders.
      return { file, rel: tool === "claude" ? f.name : path.relative(root, file).split(path.sep).join("/") };
    }
    if (depth <= 0) return null;
    for (const d of entries.filter((e) => e.isDirectory())) {
      const r = await seek(root, path.join(dir, d.name), depth - 1);
      if (r) return r;
    }
    return null;
  };
  const roots = tool === "claude" ? claudeRoots(home, env) : codexRoots(home, env);
  for (const r of roots) {
    const got = await seek(r, r, tool === "claude" ? 1 : 4);
    if (got) return got;
  }
  return null;
}

/** The lane's conversation, ready to carry, or null with why (said in the log; the move goes on without it). */
export async function packConversation(o: { session: string; lane: string; tool: EngineTool; cwd: string; home?: string; state?: string }): Promise<{ carried: Carried | null; why?: string }> {
  if (o.tool !== "claude" && o.tool !== "codex") return { carried: null, why: "only Claude Code's and Codex's conversations are carried" };
  const id = await laneConversation(o, o.state);
  if (!id) return { carried: null, why: "the lane has no conversation of its own yet" };
  const at = await findFile(o.tool, id, o.home ?? homedir(), !o.home);
  if (!at) return { carried: null, why: `its conversation ${id} isn't on this computer` };
  const size = (await stat(at.file)).size;
  if (size > CARRY_MAX_BYTES) return { carried: null, why: `its conversation is ${Math.round(size / 1024 / 1024)} MB, more than a move carries` };
  return { carried: { tool: o.tool, id, rel: at.rel, cwd: o.cwd, gz: gzipSync(await readFile(at.file)).toString("base64") } };
}

/**
 * The carried conversation written where the CLI here looks for it from `cwd`, the folder it ran in changed to that one. Never over
 * a file of that name already here: that is this computer's own conversation, and it is resumed as it is.
 */
export async function placeConversation(c: Carried, cwd: string, home?: string): Promise<{ id: string; tool: "claude" | "codex" } | null> {
  if ((c.tool !== "claude" && c.tool !== "codex") || !ID.test(c.id)) return null;
  const rel = c.rel.split("/").filter((p) => p && p !== "." && p !== "..");
  if (!rel.length || !rel[rel.length - 1]!.endsWith(".jsonl") || !rel[rel.length - 1]!.includes(c.id)) return null;
  const real = await realpath(cwd).catch(() => cwd);
  let text = gunzipSync(Buffer.from(c.gz, "base64")).toString("utf8");
  // The folder as JSON writes it, so only the path itself is changed, never a longer one it starts.
  if (c.cwd && c.cwd !== real) text = text.split(JSON.stringify(c.cwd)).join(JSON.stringify(real));
  const h = home ?? homedir();
  const dirs =
    c.tool === "claude"
      ? [...new Set([real, cwd].map((p) => path.join(claudeRoots(h, !home)[0]!, claudeProject(p))))]
      : [path.join(codexRoots(h, !home)[0]!, ...rel.slice(0, -1))];
  for (const d of dirs) {
    const f = path.join(d, rel[rel.length - 1]!);
    if (await stat(f).then(() => true, () => false)) continue;
    await mkdir(d, { recursive: true });
    await writeFile(f, text);
  }
  return { id: c.id, tool: c.tool };
}
