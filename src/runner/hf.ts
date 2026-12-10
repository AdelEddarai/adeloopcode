import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { displayName, isProjector, quantFromName, shardOf } from "./local-models.js";
import { memoryBudget, memoryNeed } from "./local-plan.js";

/**
 * Get a model (Settings › Coding tools › Models): Hugging Face's GGUF repositories searched by name through its public API, no
 * account; a quantisation picked, with its size and whether it fits this computer; downloaded on the person's click into
 * ~/models/<org>/<repo>/, with progress, cancel and resume (a `.part` file beside where it goes, and a note of what it is).
 * Nothing is ever sent but the search words and the file asked for. FRIDAY_HF_URL points it at the tests' stand-in.
 */

const HF = () => (process.env.FRIDAY_HF_URL || "https://huggingface.co").replace(/\/+$/, "");
/** org/name, with neither part a dot path: the repository becomes two folders under ~/models. */
const REPO = /^(?!\.{1,2}\/)[\w.-]{1,96}\/(?!\.{1,2}$)[\w.-]{1,96}$/;
const FILE = /^[\w./ ()+-]{1,300}\.gguf$/i;

export interface HfRepo {
  id: string;
  downloads: number;
  likes: number;
  updated?: string;
}
export async function hfSearch(p: { q: string }): Promise<{ repos: HfRepo[] }> {
  const q = p.q.trim().slice(0, 100);
  if (!q) return { repos: [] };
  const url = `${HF()}/api/models?search=${encodeURIComponent(q)}&filter=gguf&sort=downloads&direction=-1&limit=24`;
  const r = await fetch(url, { signal: AbortSignal.timeout(12_000), headers: { accept: "application/json" } }).catch((e: Error) => {
    throw new Error(`Couldn't reach Hugging Face (${e.message}).`);
  });
  if (!r.ok) throw new Error(`Hugging Face answered ${r.status} for the search.`);
  const j = (await r.json()) as { id?: string; modelId?: string; downloads?: number; likes?: number; lastModified?: string }[];
  return { repos: j.map((m) => ({ id: String(m.id ?? m.modelId ?? ""), downloads: m.downloads ?? 0, likes: m.likes ?? 0, ...(m.lastModified ? { updated: m.lastModified } : {}) })).filter((m) => REPO.test(m.id)) };
}

export interface HfQuant {
  /** The first part's path in the repository. */
  file: string;
  /** Every part's path, for a split model. */
  parts: string[];
  name: string;
  quant?: string;
  bytes: number;
  /** Whether it fits this computer at 8k of context: ok, tight, or no. */
  fit: "ok" | "tight" | "no";
  /** Already in ~/models. */
  have: boolean;
}

/** A repository's GGUF files, one row per model (split ones together), smallest first, each with whether it fits here. */
export async function hfFiles(p: { repo: string }): Promise<{ repo: string; quants: HfQuant[] }> {
  if (!REPO.test(p.repo)) throw new Error("That isn't a Hugging Face repository name (org/name).");
  const r = await fetch(`${HF()}/api/models/${p.repo}/tree/main?recursive=true`, { signal: AbortSignal.timeout(15_000) }).catch((e: Error) => {
    throw new Error(`Couldn't reach Hugging Face (${e.message}).`);
  });
  if (r.status === 401 || r.status === 403) throw new Error("That repository needs a Hugging Face account (it's gated). Friday downloads only public models.");
  if (!r.ok) throw new Error(`Hugging Face answered ${r.status} for its files.`);
  const tree = (await r.json()) as { type?: string; path?: string; size?: number; lfs?: { size?: number } }[];
  const files = tree.filter((t) => t.type === "file" && t.path && /\.gguf$/i.test(t.path) && !isProjector(t.path));
  const groups = new Map<string, { path: string; bytes: number }[]>();
  for (const t of files) {
    const k = path.posix.join(path.posix.dirname(t.path!), displayName(t.path!));
    groups.set(k, [...(groups.get(k) ?? []), { path: t.path!, bytes: t.lfs?.size ?? t.size ?? 0 }]);
  }
  const budget = memoryBudget();
  const quants: HfQuant[] = [];
  for (const parts of groups.values()) {
    parts.sort((a, b) => a.path.localeCompare(b.path));
    const first = parts.find((x) => (shardOf(x.path)?.part ?? 1) === 1) ?? parts[0]!;
    const bytes = parts.reduce((n, x) => n + x.bytes, 0);
    const need = memoryNeed(bytes, 8192);
    const quant = quantFromName(first.path);
    quants.push({ file: first.path, parts: parts.map((x) => x.path), name: displayName(first.path), ...(quant ? { quant } : {}), bytes, fit: need > budget ? "no" : need > budget * 0.85 ? "tight" : "ok", have: await exists(path.join(target(p.repo), path.basename(first.path))) });
  }
  return { repo: p.repo, quants: quants.sort((a, b) => a.bytes - b.bytes) };
}

const exists = (p: string) => stat(p).then(() => true, () => false);
/** Where a repository's files go: ~/models/<org>/<repo>/. */
export const target = (repo: string) => path.join(os.homedir(), "models", ...repo.split("/"));

/** Coding models worth trying, with a typical Q4 size: the ones that fit this computer are offered under Get a model. */
export const RECOMMENDED: { repo: string; name: string; bytes: number; blurb: string }[] = [
  { repo: "Qwen/Qwen2.5-Coder-7B-Instruct-GGUF", name: "Qwen2.5 Coder 7B", bytes: 4.7e9, blurb: "Small and quick, good at everyday code" },
  { repo: "Qwen/Qwen2.5-Coder-14B-Instruct-GGUF", name: "Qwen2.5 Coder 14B", bytes: 9.0e9, blurb: "Stronger, still light" },
  { repo: "ggml-org/gpt-oss-20b-GGUF", name: "gpt-oss 20B", bytes: 12.1e9, blurb: "OpenAI's open model, tool calls built in" },
  { repo: "unsloth/Devstral-Small-2507-GGUF", name: "Devstral Small 24B", bytes: 14.3e9, blurb: "Made for coding agents" },
  { repo: "unsloth/Qwen3-Coder-30B-A3B-Instruct-GGUF", name: "Qwen3 Coder 30B A3B", bytes: 18.6e9, blurb: "Fast for its size: 3B active" },
  { repo: "Qwen/Qwen2.5-Coder-32B-Instruct-GGUF", name: "Qwen2.5 Coder 32B", bytes: 19.9e9, blurb: "The strongest of these, needs room" },
];
export function recommended(): { models: (typeof RECOMMENDED[number] & { fit: "ok" | "tight" | "no" })[] } {
  const budget = memoryBudget();
  return { models: RECOMMENDED.map((m) => ({ ...m, fit: (memoryNeed(m.bytes, 16_384) > budget ? "no" : memoryNeed(m.bytes, 16_384) > budget * 0.85 ? "tight" : "ok") as "ok" | "tight" | "no" })).filter((m) => m.fit !== "no") };
}

// ── Downloads ────────────────────────────────────────────────────────────────

export interface Download {
  id: string;
  repo: string;
  file: string;
  name: string;
  /** Where it ends up. */
  dest: string;
  total: number;
  done: number;
  phase: "downloading" | "paused" | "failed" | "done";
  /** Bytes a second, lately. */
  speed: number;
  error?: string;
  /** Which part of a split model, of how many. */
  part?: number;
  parts?: number;
}

const live = new Map<string, Download & { ctrl?: AbortController; files: string[] }>();
const idOf = (repo: string, file: string) => `${repo}/${file}`.replace(/[^\w.-]+/g, "_").slice(0, 200);
/** The note beside a .part file: what it is, so a download left half done is offered again after Friday restarts. */
const noteOf = (dest: string) => `${dest}.part.json`;

/** Downloads now and those left half done in ~/models (found from their notes). */
export const downloads = {
  list(): Download[] {
    return [...live.values()].map(({ ctrl: _c, files: _f, ...d }) => d);
  },
  /** Half-done downloads Friday finds on disk from before it last quit, offered to resume. */
  async scan(): Promise<void> {
    const root = path.join(os.homedir(), "models");
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (depth > 3) return;
      for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const p = path.join(dir, e.name);
        if (e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("models--") && e.name !== "blobs") await walk(p, depth + 1);
        else if (e.name.endsWith(".gguf.part.json")) {
          try {
            const n = JSON.parse(await readFile(p, "utf8")) as { repo: string; files: string[]; total: number };
            const id = idOf(n.repo, n.files[0]!);
            if (live.has(id) || !REPO.test(n.repo)) continue;
            const dest = path.join(target(n.repo), path.basename(n.files[0]!));
            live.set(id, { id, repo: n.repo, file: n.files[0]!, name: displayName(n.files[0]!), dest, total: n.total, done: await partBytes(n.repo, n.files), phase: "paused", speed: 0, files: n.files });
          } catch {
            // Not one of Friday's notes.
          }
        }
      }
    };
    await walk(root, 0);
  },
};
const partBytes = async (repo: string, files: string[]) => {
  let n = 0;
  for (const f of files) {
    const dest = path.join(target(repo), path.basename(f));
    n += (await stat(dest).catch(() => null))?.size ?? (await stat(`${dest}.part`).catch(() => null))?.size ?? 0;
  }
  return n;
};

/** Start (or resume) a download the person clicked: every part of the model, one after another. */
export async function hfDownload(p: { repo: string; file: string }, onDone?: () => void): Promise<Download> {
  if (!REPO.test(p.repo) || !FILE.test(p.file) || p.file.includes("..")) throw new Error("That isn't a file Friday can download.");
  const id = idOf(p.repo, p.file);
  const had = live.get(id);
  if (had?.phase === "downloading") return downloads.list().find((d) => d.id === id)!;
  const { quants } = await hfFiles({ repo: p.repo });
  const q = quants.find((x) => x.file === p.file || x.parts.includes(p.file));
  if (!q) throw new Error("That file isn't in the repository any more.");
  const dir = target(p.repo);
  await mkdir(dir, { recursive: true });
  const dest = path.join(dir, path.basename(q.file));
  const ctrl = new AbortController();
  const d: Download & { ctrl?: AbortController; files: string[] } = { id, repo: p.repo, file: q.file, name: q.name, dest, total: q.bytes, done: await partBytes(p.repo, q.parts), phase: "downloading", speed: 0, files: q.parts, ctrl, ...(q.parts.length > 1 ? { parts: q.parts.length, part: 1 } : {}) };
  live.set(id, d);
  await writeFile(noteOf(dest), JSON.stringify({ repo: p.repo, files: q.parts, total: q.bytes }));
  void (async () => {
    try {
      for (let i = 0; i < q.parts.length; i++) {
        if (q.parts.length > 1) d.part = i + 1;
        await fetchPart(d, q.parts[i]!, ctrl.signal);
      }
      await rm(noteOf(dest), { force: true });
      d.phase = "done";
      d.done = d.total;
      d.speed = 0;
      onDone?.();
    } catch (e) {
      d.speed = 0;
      if (ctrl.signal.aborted) d.phase = d.phase === "failed" ? "failed" : "paused";
      else {
        d.phase = "failed";
        d.error = (e as Error).message;
      }
    } finally {
      delete d.ctrl;
    }
  })();
  return downloads.list().find((x) => x.id === id)!;
}

/** One file, from where the .part left off (a Range request), then put in place. */
async function fetchPart(d: Download, file: string, signal: AbortSignal): Promise<void> {
  const dest = path.join(path.dirname(d.dest), path.basename(file));
  if (await exists(dest)) return;
  const part = `${dest}.part`;
  const have = (await stat(part).catch(() => null))?.size ?? 0;
  const url = `${HF()}/${d.repo}/resolve/main/${file.split("/").map(encodeURIComponent).join("/")}?download=true`;
  const r = await fetch(url, { signal, headers: have ? { range: `bytes=${have}-` } : {} });
  if (r.status === 416) {
    // Already whole.
    await rename(part, dest);
    return;
  }
  if (!r.ok || !r.body) throw new Error(r.status === 401 || r.status === 403 ? "Hugging Face wants an account for this file (it's gated)." : `Hugging Face answered ${r.status}.`);
  const resumed = r.status === 206;
  // What's on disk is counted already; a server that ignored the range sends it all again, so that part starts over.
  const before = d.done - (resumed ? 0 : have);
  d.done = before;
  let got = 0;
  let last = { at: Date.now(), bytes: d.done };
  const body = Readable.fromWeb(r.body as import("node:stream/web").ReadableStream<Uint8Array>);
  body.on("data", (c: Buffer) => {
    got += c.length;
    d.done = before + got;
    const now = Date.now();
    if (now - last.at >= 700) {
      d.speed = Math.round(((d.done - last.bytes) * 1000) / (now - last.at));
      last = { at: now, bytes: d.done };
    }
  });
  await pipeline(body, createWriteStream(part, { flags: resumed ? "a" : "w" }), { signal });
  const size = (await stat(part)).size;
  const want = Number(r.headers.get("content-range")?.split("/")[1] ?? (resumed ? 0 : r.headers.get("content-length"))) || 0;
  if (want && size !== want) throw new Error(`The download stopped short (${size} of ${want} bytes). Resume it.`);
  await rename(part, dest);
}

/** Stop a download; what came is kept, to resume. */
export function hfCancel(p: { id: string }): { ok: true } {
  const d = live.get(p.id);
  if (d?.ctrl) d.ctrl.abort();
  return { ok: true };
}

/** A stopped download's half file thrown away. */
export async function hfDiscard(p: { id: string }): Promise<{ ok: true }> {
  const d = live.get(p.id);
  if (!d) return { ok: true };
  if (d.ctrl) {
    d.ctrl.abort();
    await new Promise((r) => setTimeout(r, 200));
  }
  for (const f of d.files) await rm(`${path.join(path.dirname(d.dest), path.basename(f))}.part`, { force: true });
  await rm(noteOf(d.dest), { force: true });
  live.delete(p.id);
  return { ok: true };
}

/** A finished download's line taken off the list. */
export const hfDismiss = (p: { id: string }) => (live.get(p.id)?.phase === "done" && live.delete(p.id), { ok: true as const });
