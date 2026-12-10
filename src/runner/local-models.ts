import { createHash } from "node:crypto";
import { open, readdir, readlink, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * The model files on this computer, for Settings › Coding tools › Models › On this computer (Arun, 2026-12-04: "I want to basically
 * be able to spin up local models within Friday instead doing it manually in terminal").
 *
 * Where people keep GGUFs: ~/models (Arun's own), the Hugging Face cache (models--org--name/snapshots/<rev>/file.gguf, a link into
 * blobs), LM Studio's models folder and llama.cpp's own download cache. Each file's header is read for what it is (name,
 * architecture, parameters, quantisation, trained context) without loading the model: a few megabytes from the front of the file.
 * A model split in parts is one row, its size all of them together; a vision projector (mmproj) belongs to the model beside it.
 */

export interface ModelFile {
  /** Stable for the file: a hash of its real path. */
  id: string;
  /** The path as found (a snapshot link in the Hugging Face cache), which llama-server is given. */
  path: string;
  /** What to call it: the file's name without .gguf or its part number. */
  name: string;
  /** Where it came from, in words: "org/repo" for a Hugging Face download, else its folder under the place it was found. */
  from: string;
  /** The place it was found: "models", "huggingface", "lmstudio", "llamacpp", or a folder given in FRIDAY_MODEL_DIRS. */
  source: string;
  bytes: number;
  parts: number;
  quant?: string;
  /** Its size as its maker labels it: "8B", "128x1.8B". */
  params?: string;
  arch?: string;
  /** The longest context it was trained for. */
  trained?: number;
  /** A vision projector beside it, given to llama-server with --mmproj. */
  mmproj?: string;
  /** For the memory estimate: KV cache bytes per token at f16, when the header says enough. */
  kvPerToken?: number;
}

/** The places to look, each with what it is. FRIDAY_MODEL_DIRS (path-list) adds more, and is what the tests point at. */
export function modelDirs(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = os.homedir()): { dir: string; source: string }[] {
  const out: { dir: string; source: string }[] = [];
  const add = (dir: string | undefined, source: string) => {
    if (dir && !out.some((d) => path.resolve(d.dir) === path.resolve(dir))) out.push({ dir, source });
  };
  add(path.join(home, "models"), "models");
  const hfHome = env.HF_HOME || path.join(env.XDG_CACHE_HOME || path.join(home, ".cache"), "huggingface");
  add(env.HF_HUB_CACHE || env.HUGGINGFACE_HUB_CACHE || path.join(hfHome, "hub"), "huggingface");
  add(path.join(home, ".lmstudio", "models"), "lmstudio");
  add(path.join(home, ".cache", "lm-studio", "models"), "lmstudio");
  const llamaCache = env.LLAMA_CACHE || (platform === "darwin" ? path.join(home, "Library", "Caches", "llama.cpp") : platform === "win32" ? path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "llama.cpp") : path.join(env.XDG_CACHE_HOME || path.join(home, ".cache"), "llama.cpp"));
  add(llamaCache, "llamacpp");
  for (const d of (env.FRIDAY_MODEL_DIRS ?? "").split(path.delimiter).filter(Boolean)) add(d, "models");
  return out;
}

/** "-00001-of-00003" in a split model's name: which part, of how many. */
export const shardOf = (file: string): { part: number; of: number } | null => {
  const m = /-(\d{5})-of-(\d{5})\.gguf$/i.exec(file);
  return m ? { part: Number(m[1]), of: Number(m[2]) } : null;
};
export const isProjector = (file: string) => /(^|[-_.])mmproj([-_.]|$)/i.test(path.basename(file));
/** What to call a file: its name without .gguf and without its part number. */
export const displayName = (file: string) => path.basename(file).replace(/-(\d{5})-of-(\d{5})(?=\.gguf$)/i, "").replace(/\.gguf$/i, "");

/** llama.cpp's file types (llama_ftype), for a header that names no quantisation in the file's name. */
const FTYPE: Record<number, string> = { 0: "F32", 1: "F16", 2: "Q4_0", 3: "Q4_1", 7: "Q8_0", 8: "Q5_0", 9: "Q5_1", 10: "Q2_K", 11: "Q3_K_S", 12: "Q3_K_M", 13: "Q3_K_L", 14: "Q4_K_S", 15: "Q4_K_M", 16: "Q5_K_S", 17: "Q5_K_M", 18: "Q6_K", 19: "IQ2_XXS", 20: "IQ2_XS", 21: "Q2_K_S", 22: "IQ3_XS", 23: "IQ3_XXS", 24: "IQ1_S", 25: "IQ4_NL", 26: "IQ3_S", 27: "IQ3_M", 28: "IQ2_S", 29: "IQ2_M", 30: "IQ4_XS", 31: "IQ1_M", 32: "BF16", 36: "TQ1_0", 37: "TQ2_0", 38: "MXFP4" };
/** The quantisation a file's name says: "Q4_K_M", "IQ4_XS", "Q8_0", "BF16", "UD-Q4_K_XL". */
export function quantFromName(file: string): string | undefined {
  const m = /(?:^|[-_.])((?:UD-)?(?:I?Q\d(?:_[0-9A-Z]+)*|F16|F32|BF16|MXFP4))(?=[-_.]|$)/i.exec(displayName(file));
  return m?.[1]?.toUpperCase();
}

const T = { U8: 0, I8: 1, U16: 2, I16: 3, U32: 4, I32: 5, F32: 6, BOOL: 7, STRING: 8, ARRAY: 9, U64: 10, I64: 11, F64: 12 } as const;
const SIZE: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

/**
 * The front of a GGUF header: as many of its key-values as the first `bytes` hold. The model's own facts (general.*, then the
 * architecture's) come before the tokenizer's long lists in every converter, so a few megabytes are enough, and whatever was read
 * before the window ran out is kept rather than the whole thrown away. Null for a file that isn't GGUF.
 */
export async function readGgufHead(file: string, bytes = 4 * 1024 * 1024): Promise<Record<string, unknown> | null> {
  const fh = await open(file, "r").catch(() => null);
  if (!fh) return null;
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return parseGgufHead(buf.subarray(0, bytesRead));
  } finally {
    await fh.close();
  }
}

/** The key-values in a GGUF header's first bytes (see readGgufHead). Long arrays are stepped over; short number arrays kept. */
export function parseGgufHead(b: Buffer): Record<string, unknown> | null {
  if (b.length < 24 || b.toString("latin1", 0, 4) !== "GGUF") return null;
  const out: Record<string, unknown> = {};
  let at = 8;
  const need = (n: number) => {
    if (at + n > b.length) throw new RangeError("end");
  };
  const u64 = () => {
    need(8);
    const v = Number(b.readBigUInt64LE(at));
    at += 8;
    return v;
  };
  const str = () => {
    const n = u64();
    need(n);
    const s = b.toString("utf8", at, at + n);
    at += n;
    return s;
  };
  const value = (type: number): unknown => {
    if (type === T.STRING) return str();
    if (type === T.ARRAY) {
      need(4);
      const inner = b.readUInt32LE(at);
      at += 4;
      const n = u64();
      if (inner !== T.STRING && inner !== T.ARRAY && SIZE[inner]) {
        if (n > 512) {
          need(n * SIZE[inner]!);
          at += n * SIZE[inner]!;
          return null;
        }
        return Array.from({ length: n }, () => value(inner));
      }
      for (let i = 0; i < n; i++) value(inner);
      return null;
    }
    const size = SIZE[type];
    if (!size) throw new Error(`gguf type ${type}`);
    need(size);
    const v =
      type === T.U8 ? b.readUInt8(at) : type === T.I8 ? b.readInt8(at) : type === T.U16 ? b.readUInt16LE(at) : type === T.I16 ? b.readInt16LE(at) : type === T.U32 ? b.readUInt32LE(at) : type === T.I32 ? b.readInt32LE(at) : type === T.F32 ? b.readFloatLE(at) : type === T.BOOL ? b.readUInt8(at) !== 0 : type === T.U64 ? Number(b.readBigUInt64LE(at)) : type === T.I64 ? Number(b.readBigInt64LE(at)) : b.readDoubleLE(at);
    at += size;
    return v;
  };
  try {
    u64(); // tensor count
    const count = u64();
    for (let i = 0; i < count; i++) {
      const key = str();
      need(4);
      const type = b.readUInt32LE(at);
      at += 4;
      out[key] = value(type);
    }
  } catch {
    // The window ran out (or a type this doesn't know): what was read is kept.
  }
  return out;
}

/** What a header says about the model, for its row. */
export function ggufFacts(meta: Record<string, unknown> | null, file: string): Pick<ModelFile, "quant" | "params" | "arch" | "trained" | "kvPerToken"> {
  const quant = quantFromName(file) ?? (typeof meta?.["general.file_type"] === "number" ? FTYPE[meta["general.file_type"] as number] : undefined);
  if (!meta) return quant ? { quant } : {};
  const arch = typeof meta["general.architecture"] === "string" ? (meta["general.architecture"] as string) : undefined;
  const num = (k: string) => {
    const v = arch ? meta[`${arch}.${k}`] : undefined;
    return typeof v === "number" ? v : Array.isArray(v) && typeof v[0] === "number" ? Math.max(...(v as number[])) : undefined;
  };
  const params = typeof meta["general.size_label"] === "string" && meta["general.size_label"] ? (meta["general.size_label"] as string) : paramsFromName(file);
  const trained = num("context_length");
  const layers = num("block_count") ?? 0;
  const heads = num("attention.head_count") ?? 0;
  const kvHeads = num("attention.head_count_kv") ?? heads;
  const keyLen = num("attention.key_length") ?? (heads ? Math.round((num("embedding_length") ?? 0) / heads) : 0);
  const valLen = num("attention.value_length") ?? keyLen;
  const interval = num("full_attention_interval");
  const full = interval && interval > 1 ? Math.ceil(layers / interval) : layers;
  const kvPerToken = full && kvHeads && keyLen ? full * kvHeads * (keyLen + valLen) * 2 : undefined;
  return { ...(quant ? { quant } : {}), ...(params ? { params } : {}), ...(arch ? { arch } : {}), ...(trained ? { trained } : {}), ...(kvPerToken ? { kvPerToken } : {}) };
}
const paramsFromName = (file: string) => /(?:^|[-_.])((?:\d+x)?\d+(?:\.\d+)?[BM])(?=[-_.]|$)/i.exec(displayName(file))?.[1]?.toUpperCase();

/** "org/repo" for a file in a Hugging Face cache (…/models--org--repo/snapshots/<rev>/file). */
export function hfRepoOf(file: string): string | undefined {
  const m = /[\\/]models--([^\\/]+?)--([^\\/]+)[\\/]snapshots[\\/]/.exec(file);
  return m ? `${m[1]}/${m[2]}` : undefined;
}

export const fileId = (real: string) => createHash("sha1").update(process.platform === "win32" ? real.toLowerCase() : real).digest("hex").slice(0, 12);

/** Folders never walked into: the cache's raw blobs (reached through snapshots), datasets, and the usual heavy ones. */
const SKIP = /^(\.|node_modules$|blobs$|datasets--|\.git$|__pycache__$)/;
const MAX_FILES = 400;
const MAX_DEPTH = 6;

/** Header facts already read, by real path, size and time: a list asked every few seconds reads each file once. */
const facts = new Map<string, { key: string; f: ReturnType<typeof ggufFacts> }>();

/** Every model file in the places given (modelDirs), newest first. */
export async function findModelFiles(dirs = modelDirs()): Promise<ModelFile[]> {
  type Hit = { path: string; real: string; bytes: number; mtime: number; source: string; base: string };
  const hits: Hit[] = [];
  const seen = new Set<string>();
  const walk = async (dir: string, depth: number, source: string, base: string) => {
    if (depth > MAX_DEPTH || hits.length >= MAX_FILES * 2) return;
    const ents = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP.test(e.name)) await walk(p, depth + 1, source, base);
        continue;
      }
      if (!/\.gguf$/i.test(e.name)) continue;
      // A file, or a link to one (the Hugging Face cache's snapshots).
      const st = await stat(p).catch(() => null);
      if (!st?.isFile()) continue;
      const real = await realpath(p).catch(() => p);
      if (seen.has(real)) continue;
      seen.add(real);
      hits.push({ path: p, real, bytes: st.size, mtime: st.mtimeMs, source, base });
    }
  };
  for (const d of dirs) await walk(d.dir, 0, d.source, d.dir);

  const projectors = hits.filter((h) => isProjector(h.path));
  const byShard = new Map<string, Hit[]>();
  for (const h of hits) {
    const s = shardOf(h.path);
    if (s) {
      const k = path.join(path.dirname(h.path), displayName(h.path));
      byShard.set(k, [...(byShard.get(k) ?? []), h]);
    }
  }
  const out: (ModelFile & { mtime: number })[] = [];
  for (const h of hits) {
    if (isProjector(h.path)) continue;
    const s = shardOf(h.path);
    if (s && s.part !== 1) continue;
    const parts = s ? (byShard.get(path.join(path.dirname(h.path), displayName(h.path))) ?? [h]) : [h];
    const key = `${h.bytes}|${h.mtime}`;
    let f = facts.get(h.real);
    if (f?.key !== key) {
      f = { key, f: ggufFacts(await readGgufHead(h.real), h.path) };
      facts.set(h.real, f);
    }
    const repo = hfRepoOf(h.path);
    const rel = path.relative(h.base, path.dirname(h.path)).split(path.sep).filter(Boolean);
    const proj = projectors.find((p) => path.dirname(p.path) === path.dirname(h.path));
    out.push({
      id: fileId(h.real),
      path: h.path,
      name: displayName(h.path),
      from: repo ?? (rel.length ? rel.join("/") : h.source === "models" ? "~/models" : h.source),
      source: repo ? "huggingface" : h.source,
      bytes: parts.reduce((n, p) => n + p.bytes, 0),
      parts: s ? s.of : 1,
      ...f.f,
      ...(proj ? { mmproj: proj.path } : {}),
      mtime: h.mtime,
    });
  }
  return out
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, MAX_FILES)
    .map(({ mtime: _m, ...m }) => m);
}

/** A file's every part (a split model's others beside it), for removing it. */
export async function partsOf(file: string): Promise<string[]> {
  const s = shardOf(file);
  if (!s) return [file];
  const dir = path.dirname(file);
  const stem = displayName(file);
  const ents = await readdir(dir).catch(() => [] as string[]);
  return ents.filter((e) => shardOf(e) && displayName(e) === stem).map((e) => path.join(dir, e));
}

/** For a link (a Hugging Face snapshot), where it points, so removing the model frees its room too. */
export async function linkTarget(file: string): Promise<string | null> {
  const to = await readlink(file).catch(() => null);
  return to ? path.resolve(path.dirname(file), to) : null;
}
