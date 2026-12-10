import { randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Redis } from "ioredis";

/**
 * Moving the crew to an always-on computer of your own, over SSH, and back (spec 24, wave 1; Arun, 2026-12-08: "I WANT TO MAKE
 * CREW SO ADVANCED AND BASICALLY 24/7 READY AGENTS", the always-on home picked as "his own box over SSH").
 *
 * The crew sharing file (crew-bundle.ts) carries what makes a crew the crew to someone else and leaves this person's own things
 * behind. A move is the other way round: everything of this crew goes, so it carries on there as if nothing happened. Its mates,
 * their rooms and threads with what was said in them, their memory and knowledge (in each mate's own folder), routines, goals,
 * wakes, workflows, skills, budgets, Away and a room running on its own, the room plans and boards, and the crew's artifacts.
 * Never a sign-in: coding tools are signed in to on the other computer itself (account safety: a login stays where it was made).
 *
 * Kept as the store keeps it (the local Redis, local/kv.ts): every key of the crew's, read as it is and written back as it was,
 * so nothing has to know about a move. The home folder the paths name is changed to the other computer's on the way, and a folder
 * the person mapped or skipped (one that isn't there) changed or dropped.
 *
 * "Never both running" is the rule (crew-home.ts): this computer stops its crew before the other one starts it, and on the way
 * back the other one stops before this one starts.
 */

export const MOVE_KIND = "crew-move";
export const MOVE_VERSION = 1;

/** A key as the store holds it. */
export interface DumpRow {
  k: string;
  t: "string" | "list" | "hash" | "set" | "zset";
  v: unknown;
  /** Time to live left, in milliseconds. */
  px?: number;
}

/** A file of the crew's: under the home folder, under Friday's data folder, or anywhere else (by its full path). */
export interface MoveFile {
  root: "home" | "data" | "abs";
  path: string;
  /** Its bytes, base64. */
  data: string;
  mode?: number;
}

export interface MoveMate {
  name: string;
  tool: string;
  folder: string;
  projects: string[];
  backup?: string;
}

export interface MoveSummary {
  mates: MoveMate[];
  rooms: number;
  routines: number;
  goals: number;
  /** Folders rooms add for their mates (Room.folders). */
  roomFolders: string[];
}

export interface CrewSnapshot {
  friday: typeof MOVE_KIND;
  version: number;
  /** This move's id: the other computer keeps it, so a move whose answer was lost can be asked about. */
  id: string;
  from: { name: string; platform: string; home: string };
  made: number;
  keys: DumpRow[];
  files: MoveFile[];
  /** Files left behind, and why (too big, too many). */
  skipped: string[];
  summary: MoveSummary;
}

/** Keys that are a session's own but only this process's (a runner's lease, who is looking): never carried. */
const EPHEMERAL = /:(?:runner(?::.*)?|presence|bus)$/;
/** The crew's own keys, whatever session they are about. Where it lives (crew-home.ts) stays with each computer. */
const OWN = (p: string) => [`${p}teammates`, `${p}teammates:`, `${p}crew:`, `${p}wake:`, `${p}selfrun-nudge:`, `${p}selfrun-spent:`];
const HOME_KEY = (p: string) => `${p}crew:home`;

/** Whether a key is the crew's: one of its own, or about one of its sessions (`{sid}` or a `:sid` part). */
export function isCrewKey(key: string, prefix: string, sids: ReadonlySet<string>): boolean {
  if (!key.startsWith(prefix) || key === HOME_KEY(prefix)) return false;
  if (EPHEMERAL.test(key)) return false;
  if (OWN(prefix).some((o) => (o.endsWith(":") ? key.startsWith(o) : key === o))) return true;
  const rest = key.slice(prefix.length);
  for (const part of rest.split(":")) {
    const sid = part.startsWith("{") && part.endsWith("}") ? part.slice(1, -1) : part;
    if (sid && sids.has(sid)) return true;
  }
  return false;
}

export async function crewKeys(redis: Redis, prefix: string, sids: ReadonlySet<string>): Promise<string[]> {
  return (await redis.keys(`${prefix}*`)).filter((k) => isCrewKey(k, prefix, sids)).sort();
}

export async function dumpKeys(redis: Redis, keys: readonly string[]): Promise<DumpRow[]> {
  const out: DumpRow[] = [];
  for (const k of keys) {
    const t = (await redis.type(k)) as DumpRow["t"] | "none";
    let v: unknown;
    if (t === "string") v = await redis.get(k);
    else if (t === "list") v = await redis.lrange(k, 0, -1);
    else if (t === "hash") v = await redis.hgetall(k);
    else if (t === "set") v = await redis.smembers(k);
    else if (t === "zset") v = await redis.zrange(k, "0", "-1", "WITHSCORES");
    else continue;
    const px = await redis.pttl(k);
    out.push({ k, t, v, ...(px > 0 ? { px } : {}) });
  }
  return out;
}

export async function clearKeys(redis: Redis, keys: readonly string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 200) await redis.del(...keys.slice(i, i + 200));
}

/** Each row written as it was, over whatever was there. */
export async function writeRows(redis: Redis, rows: readonly DumpRow[]): Promise<void> {
  for (const r of rows) {
    await redis.del(r.k);
    if (r.t === "string") await redis.set(r.k, String(r.v));
    else if (r.t === "list") {
      const items = (r.v as unknown[]).map(String);
      for (let i = 0; i < items.length; i += 500) await redis.rpush(r.k, ...items.slice(i, i + 500));
    } else if (r.t === "hash") {
      const h = r.v as Record<string, string>;
      if (Object.keys(h).length) await redis.hset(r.k, h);
    } else if (r.t === "set") {
      const m = (r.v as unknown[]).map(String);
      if (m.length) await redis.sadd(r.k, ...m);
    } else if (r.t === "zset") {
      const flat = (r.v as unknown[]).map(String);
      const args: (string | number)[] = [];
      for (let i = 0; i + 1 < flat.length; i += 2) args.push(Number(flat[i + 1]), flat[i]!);
      if (args.length) await redis.zadd(r.k, ...args);
    }
    if (r.px && r.px > 0) await redis.pexpire(r.k, r.px);
  }
}

/** Folders never carried inside a mate's folder: what a build or a package manager makes, and git's own. */
const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build", ".venv", "__pycache__", ".cache", "target"]);
export const FILE_MAX = 25 * 1024 * 1024;
export const FILES_MAX = 400 * 1024 * 1024;

/** One folder's files, read for a move: links and the folders above left out, each file and the whole capped. */
export async function packFolder(dir: string, as: { root: MoveFile["root"]; base: string }, budget: { left: number; skipped: string[]; count: number }): Promise<MoveFile[]> {
  const out: MoveFile[] = [];
  const walk = async (d: string): Promise<void> => {
    const names = await readdir(d).catch(() => [] as string[]);
    for (const n of names.sort()) {
      if (n === ".DS_Store") continue;
      const full = path.join(d, n);
      const st = await lstat(full).catch(() => null);
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(n)) await walk(full);
        continue;
      }
      if (!st.isFile()) continue;
      const rel = path.relative(as.base, full).split(path.sep).join("/");
      if (st.size > FILE_MAX) {
        budget.skipped.push(`${full} (over ${Math.round(FILE_MAX / 1048576)} MB)`);
        continue;
      }
      if (st.size > budget.left || budget.count >= 20_000) {
        budget.skipped.push(`${full} (the move is full)`);
        continue;
      }
      const bytes = await readFile(full).catch(() => null);
      if (!bytes) continue;
      budget.left -= bytes.length;
      budget.count++;
      out.push({ root: as.root, path: rel, data: bytes.toString("base64"), mode: st.mode & 0o777 });
    }
  };
  await walk(dir);
  return out;
}

/** Where a file goes on this computer, or null when it would land outside its root (a crafted path). */
export function fileTarget(f: Pick<MoveFile, "root" | "path">, roots: { home: string; data: string }, map: (p: string) => string | null = (p) => p): string | null {
  if (f.root === "abs") {
    const to = map(f.path);
    return to && path.isAbsolute(to) && !to.split(/[\\/]/).includes("..") ? to : null;
  }
  const base = f.root === "home" ? roots.home : roots.data;
  const to = path.resolve(base, f.path);
  return to.startsWith(path.resolve(base) + path.sep) ? to : null;
}

export async function unpackFiles(files: readonly MoveFile[], roots: { home: string; data: string }, map?: (p: string) => string | null): Promise<number> {
  let n = 0;
  for (const f of files) {
    const to = fileTarget(f, roots, map);
    if (!to) continue;
    await mkdir(path.dirname(to), { recursive: true });
    await writeFile(to, Buffer.from(f.data, "base64"), { mode: f.mode && f.mode & 0o600 ? f.mode : 0o644 });
    n++;
  }
  return n;
}

/**
 * The paths a crew names, changed for the other computer: what the person mapped (an old folder to a new one there), what they
 * skipped (dropped from the mates' and rooms' folders), and the home folder to that computer's. Longest first, so a mapped folder
 * under the home folder wins over the home folder.
 */
export interface PathPlan {
  fromHome: string;
  toHome: string;
  /** A folder to where it is there, or null to leave it out. */
  map: Record<string, string | null>;
}

/** One path, changed by the plan: null when it was skipped. */
export function mapPath(p: string, plan: PathPlan): string | null {
  const keys = Object.keys(plan.map).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    if (p === k || p.startsWith(k + "/")) {
      const to = plan.map[k];
      return to === null || to === undefined ? null : to + p.slice(k.length);
    }
  }
  if (plan.fromHome && plan.fromHome !== plan.toHome && (p === plan.fromHome || p.startsWith(plan.fromHome + "/"))) return plan.toHome + p.slice(plan.fromHome.length);
  return p;
}

/** A path inside text (a log line, a note), changed by the plan; a skipped folder is left as it was said. */
function mapText(text: string, plan: PathPlan, pairs: [string, string][], re?: RegExp): string {
  if (!pairs.length || !text.includes("/")) return text;
  // One pass, longest first: a folder mapped to a place under the old home folder isn't then swapped again for the new one.
  const to = new Map(pairs);
  return text.replace(re ?? pairRegex(pairs), (m) => to.get(m) ?? m);
}

const pairRegex = (pairs: [string, string][]) => new RegExp(pairs.map(([f]) => f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");

/** The plan's swaps as text replacements, longest first; a home folder swap only when the two differ. */
function textPairs(plan: PathPlan): [string, string][] {
  const pairs: [string, string][] = [];
  for (const [from, to] of Object.entries(plan.map)) if (to && to !== from) pairs.push([from, to]);
  if (plan.fromHome && plan.toHome && plan.fromHome !== plan.toHome) pairs.push([plan.fromHome + "/", plan.toHome + "/"], [`"${plan.fromHome}"`, `"${plan.toHome}"`]);
  return pairs.sort((a, b) => b[0].length - a[0].length);
}

/**
 * The rows with their paths changed for where they are going: every value's home folder and mapped folders, then the mates' and
 * rooms' folder lists, which lose any folder the person skipped.
 */
export function remapRows(rows: readonly DumpRow[], prefix: string, plan: PathPlan): DumpRow[] {
  const pairs = textPairs(plan);
  const re = pairs.length ? pairRegex(pairs) : undefined;
  const txt = (s: string) => mapText(s, plan, pairs, re);
  const one = (r: DumpRow): DumpRow => {
    if (r.t === "string") return { ...r, v: txt(String(r.v)) };
    if (r.t === "list" || r.t === "set") return { ...r, v: (r.v as unknown[]).map((x) => txt(String(x))) };
    if (r.t === "hash") return { ...r, v: Object.fromEntries(Object.entries(r.v as Record<string, string>).map(([f, v]) => [f, txt(v)])) };
    if (r.t === "zset") return { ...r, v: (r.v as unknown[]).map((x, i) => (i % 2 ? x : txt(String(x)))) };
    return r;
  };
  return rows.map((r) => {
    const m = one(r);
    if ((r.k === `${prefix}teammates` || r.k === `${prefix}teammates:rooms`) && m.t === "hash") {
      const h = m.v as Record<string, string>;
      m.v = Object.fromEntries(
        Object.entries(h).map(([f, raw]) => {
          try {
            const x = JSON.parse(raw) as { folder?: string; projects?: string[]; project?: string; folders?: string[] };
            // Mapped already in the text; what was skipped comes off its list.
            if (Array.isArray(x.projects)) x.projects = x.projects.flatMap((p) => (skipped(p, plan) ? [] : [p]));
            if (typeof x.project === "string" && skipped(x.project, plan)) delete x.project;
            if (Array.isArray(x.folders)) x.folders = x.folders.flatMap((p) => (skipped(p, plan) ? [] : [p]));
            return [f, JSON.stringify(x)];
          } catch {
            return [f, raw];
          }
        }),
      );
    }
    return m;
  });
}

/** Whether a path (as it is after mapping, or before) is one the person said to leave out. */
function skipped(p: string, plan: PathPlan): boolean {
  const home = (k: string) => mapPath(k, { fromHome: plan.fromHome, toHome: plan.toHome, map: {} }) ?? k;
  return Object.entries(plan.map).some(([k, v]) => v === null && [k, home(k)].some((x) => p === x || p.startsWith(x + "/")));
}

/** A snapshot for the wire: gzipped JSON. */
export const packSnapshot = (s: CrewSnapshot): Buffer => gzipSync(Buffer.from(JSON.stringify(s)), { level: 6 });

export function unpackSnapshot(buf: Buffer): CrewSnapshot {
  const raw = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf, { maxOutputLength: 2 * 1024 * 1024 * 1024 }) : buf;
  const s = JSON.parse(raw.toString("utf8")) as CrewSnapshot;
  if (s?.friday !== MOVE_KIND || typeof s.version !== "number" || !Array.isArray(s.keys) || !Array.isArray(s.files)) throw new Error("That isn't a crew Friday sent.");
  if (s.version > MOVE_VERSION) throw new Error("That crew comes from a newer Friday. Update Friday here first.");
  return s;
}

export const moveId = () => randomBytes(8).toString("hex");

/** What a crew holds, said before a move and kept with it: who, and what they keep doing. */
export function summarize(mates: readonly { name: string; tool: string; folder: string; projects?: string[]; project?: string; backup?: string; checkins?: unknown[]; goals?: unknown[] }[], rooms: readonly { folders?: string[]; thread?: unknown }[]): MoveSummary {
  return {
    mates: mates.map((t) => ({ name: t.name, tool: t.tool, folder: t.folder, projects: [...new Set([...(t.projects ?? []), ...(t.project ? [t.project] : [])])], ...(t.backup ? { backup: t.backup } : {}) })),
    rooms: rooms.filter((r) => !r.thread).length,
    routines: mates.reduce((a, t) => a + (t.checkins?.length ?? 0), 0),
    goals: mates.reduce((a, t) => a + (t.goals?.length ?? 0), 0),
    roomFolders: [...new Set(rooms.flatMap((r) => r.folders ?? []))],
  };
}

/** What the other computer said of itself before a move (POST /api/crew/move/check there). */
export interface HostCheck {
  name: string;
  platform: string;
  home: string;
  version?: string;
  tools: { tool: string; name: string; installed: boolean; loggedIn: boolean | null; signIn?: string }[];
  /** Each folder asked about: whether it is there. */
  exists: Record<string, boolean>;
  /** A crew of its own there already (its mates), not one moved from here. */
  crew?: { mates: number; from?: string; where?: string };
}

export interface MovePlan {
  /** Coding tools the mates use that aren't ready there: the move waits for these. */
  tools: { tool: string; name: string; mates: string[]; problem: "missing" | "signed-out"; text: string; command?: string }[];
  /** Tools it couldn't tell about: said, not in the way. */
  unsure: string[];
  /** Folders the mates or rooms work in that aren't there, each with where it would be by the home folder alone. */
  folders: { path: string; mates: string[]; suggest: string }[];
  /** It has a crew of its own already, that the move replaces. */
  replaces: number;
  summary: MoveSummary;
}

/**
 * What stands in the way of a move, from what the other computer said: each coding tool the mates use (their own, not their
 * backups) installed and signed in there, said with the command to fix it; each folder they work in there, or one to map or skip.
 * Mates on their own model run on the model Friday is given there, so they need no tool.
 */
export function movePlan(s: MoveSummary, host: HostCheck, o: { ssh: string; fromHome: string }): MovePlan {
  const tools: MovePlan["tools"] = [];
  const unsure: string[] = [];
  const byTool = new Map<string, string[]>();
  for (const m of s.mates) if (m.tool && m.tool !== "friday") byTool.set(m.tool, [...(byTool.get(m.tool) ?? []), m.name]);
  for (const [tool, mates] of byTool) {
    const t = host.tools.find((x) => x.tool === tool);
    const name = t?.name ?? tool;
    if (!t || !t.installed) tools.push({ tool, name, mates, problem: "missing", text: `${name} isn't installed on ${host.name}: install it there first.` });
    else if (t.loggedIn === false) tools.push({ tool, name, mates, problem: "signed-out", text: `${name} isn't signed in on ${host.name}: sign in there first.`, ...(t.signIn ? { command: `ssh -t ${o.ssh} ${t.signIn}` } : {}) });
    else if (t.loggedIn === null) unsure.push(name);
  }
  const want = new Map<string, string[]>();
  const add = (p: string, who: string) => want.set(p, [...new Set([...(want.get(p) ?? []), who])]);
  for (const m of s.mates) for (const p of m.projects) add(p, m.name);
  for (const p of s.roomFolders) add(p, "a room");
  const folders: MovePlan["folders"] = [];
  for (const [p, mates] of want) {
    const there = mapPath(p, { fromHome: o.fromHome, toHome: host.home, map: {} }) ?? p;
    if (host.exists[there] === true) continue;
    folders.push({ path: p, mates, suggest: there });
  }
  const replaces = host.crew && host.crew.mates > 0 && host.crew.where !== "gone" ? host.crew.mates : 0;
  return { tools, unsure, folders, replaces, summary: s };
}

/**
 * Where the crew lives, as each computer keeps it (crew-home.ts), and the only moves between: this computer's crew runs only
 * while it is "here". Moving, it stops here first; it is "host" once the other computer has it running. Coming back, the other
 * computer stops it first ("gone" there) and only then is it "here" again. A move that fails on the way puts it back as it was.
 */
export type CrewHome =
  | { where: "here"; came?: { from: string; id: string; at: number; /** The folders the person mapped on the way here, undone on the way back. */ map?: Record<string, string | null> } }
  | { where: "moving"; host: HostRef; id: string; wasPaused: boolean; since: number }
  | { where: "host"; host: HostRef; id: string; wasPaused: boolean; since: number; crew?: { mates: number } }
  | { where: "back"; host: HostRef; id: string; wasPaused: boolean; since: number }
  | { where: "gone"; to: string; at: number };

export interface HostRef {
  id: string;
  label: string;
  ssh: string;
}

export type HomeEvent =
  | { type: "move"; host: HostRef; id: string; wasPaused: boolean; at: number }
  | { type: "moved"; at: number; mates?: number }
  | { type: "move-failed" }
  | { type: "back"; at: number }
  | { type: "back-done" }
  | { type: "back-failed" }
  | { type: "came"; from: string; id: string; at: number; map?: Record<string, string | null> }
  | { type: "left"; to: string; at: number };

/** The next place, or why that step can't be taken from here. */
export function nextHome(h: CrewHome, e: HomeEvent): CrewHome | { error: string } {
  switch (e.type) {
    case "move":
      if (h.where !== "here") return { error: h.where === "gone" ? "This crew moved to another computer." : "The crew isn't on this computer." };
      return { where: "moving", host: e.host, id: e.id, wasPaused: e.wasPaused, since: e.at };
    case "moved":
      if (h.where !== "moving") return { error: "No move is under way." };
      return { where: "host", host: h.host, id: h.id, wasPaused: h.wasPaused, since: e.at, ...(e.mates !== undefined ? { crew: { mates: e.mates } } : {}) };
    case "move-failed":
      if (h.where !== "moving") return { error: "No move is under way." };
      return { where: "here" };
    case "back":
      if (h.where !== "host") return { error: "The crew isn't on another computer." };
      return { where: "back", host: h.host, id: h.id, wasPaused: h.wasPaused, since: e.at };
    case "back-done":
      if (h.where !== "back") return { error: "The crew isn't on its way back." };
      return { where: "here" };
    case "back-failed":
      if (h.where !== "back") return { error: "The crew isn't on its way back." };
      return { where: "host", host: h.host, id: h.id, wasPaused: h.wasPaused, since: h.since };
    case "came":
      // A crew sent here: whatever this computer had is replaced (the person said so before the move).
      if (h.where === "moving" || h.where === "host" || h.where === "back") return { error: "This computer's own crew is on another computer. Bring it back first." };
      return { where: "here", came: { from: e.from, id: e.id, at: e.at, ...(e.map && Object.keys(e.map).length ? { map: e.map } : {}) } };
    case "left":
      if (h.where !== "here") return { error: "The crew isn't on this computer." };
      return { where: "gone", to: e.to, at: e.at };
  }
}

/** Whether the crew runs on this computer now. */
export const runsHere = (h: CrewHome): boolean => h.where === "here";
