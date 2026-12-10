import net from "node:net";
import os from "node:os";

/**
 * How a local model is started (Settings › Coding tools › Models, local-launch.ts): what it would take in memory at a context
 * size, the size suggested for this computer, the llama-server command, and a free port. Plain functions, tested on their own.
 */

export interface StartOptions {
  /** Context size in tokens; unset: suggested from memory and the model. */
  ctx?: number;
  /** Layers on the GPU; unset: all of them (llama.cpp takes 999 as all). */
  gpuLayers?: number;
  /** Port; unset: the first free one from 8081. */
  port?: number;
  /** CPU threads; unset: llama.cpp's own choice. */
  threads?: number;
  /** Flash attention: "auto" (llama.cpp's default), "on" or "off". */
  flash?: "auto" | "on" | "off";
  /** Anything else for llama-server, as typed: "--cache-type-k q8_0 --temp 0.6". */
  extra?: string;
}

/** Room besides the model and its cache: compute buffers, the server itself. */
export const OVERHEAD = 1.2e9;
/** KV cache bytes per token when the header doesn't say: a typical 7–8B model at f16 (32 layers × 8 heads × 128 × 2 × 2). */
export const KV_GUESS = 131_072;

/** What running a model of `fileBytes` at `ctx` tokens takes, in bytes. */
export const memoryNeed = (fileBytes: number, ctx: number, kvPerToken?: number) => Math.round(fileBytes + ctx * (kvPerToken || KV_GUESS) + OVERHEAD);

/** What this computer can give a model: on Apple silicon the GPU's share of memory (about three quarters), else all of it. */
export function memoryBudget(total = os.totalmem(), platform: NodeJS.Platform = process.platform, arch: string = process.arch): number {
  return platform === "darwin" && arch === "arm64" ? Math.round(total * 0.75) : total;
}

export type Fit = "ok" | "tight" | "no";
/** Whether `need` bytes fit in `budget`, less what is already taken by other models Friday runs (`taken`). */
export const fitOf = (need: number, budget: number, taken = 0): Fit => (need > budget - taken ? "no" : need > (budget - taken) * 0.85 ? "tight" : "ok");

export const CONTEXT_STEPS = [2048, 4096, 8192, 16_384, 32_768, 65_536, 131_072, 262_144];

/**
 * The context to start a model at: the biggest step that fits comfortably in what's left, never past what it was trained for,
 * never under 2,048. 32k is the most suggested unasked: a long window costs memory and speed, and a coding session rarely needs
 * more to begin with; the field takes any size.
 */
export function suggestContext(p: { fileBytes: number; kvPerToken?: number; trained?: number; budget: number; taken?: number; most?: number }): number {
  const most = Math.min(p.most ?? 32_768, p.trained || Infinity);
  let best = 2048;
  for (const c of CONTEXT_STEPS) if (c <= most && fitOf(memoryNeed(p.fileBytes, c, p.kvPerToken), p.budget, p.taken) === "ok") best = c;
  return best;
}

/** Plain words when a size is too big, or nothing. */
export function contextWarning(p: { fileBytes: number; kvPerToken?: number; ctx: number; trained?: number; budget: number; taken?: number }): string | undefined {
  const need = memoryNeed(p.fileBytes, p.ctx, p.kvPerToken);
  const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
  const left = p.budget - (p.taken ?? 0);
  if (p.trained && p.ctx > p.trained) return `This model was trained for ${p.trained.toLocaleString("en-US")} tokens; past that its answers get worse.`;
  if (need > left) return `That needs about ${gb(need)} and this computer has ${gb(left)} for models${p.taken ? " with the others running" : ""}. It may not load, or run very slowly. Try a smaller context.`;
  if (need > left * 0.85) return `That needs about ${gb(need)} of the ${gb(left)} this computer has for models: it should load, with little to spare.`;
  return undefined;
}

/** A line of flags split as a shell would: quotes keep spaces, a backslash keeps the next character. */
export function splitFlags(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q: '"' | "'" | null = null;
  let any = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) {
      if (c === q) q = null;
      else if (c === "\\" && q === '"' && i + 1 < line.length) cur += line[++i];
      else cur += c;
    } else if (c === '"' || c === "'") {
      q = c;
      any = true;
    } else if (c === "\\" && i + 1 < line.length) {
      cur += line[++i];
      any = true;
    } else if (/\s/.test(c)) {
      if (cur || any) out.push(cur);
      cur = "";
      any = false;
    } else cur += c;
  }
  if (q) throw new Error("A quote in the extra flags isn't closed.");
  if (cur || any) out.push(cur);
  return out;
}

/** Flags Friday sets itself: given again in the extra flags they'd fight Friday's, so they're refused with the field to use. */
const OWN_FLAGS: Record<string, string> = { "-m": "the model", "--model": "the model", "--port": "Port", "--host": "", "-c": "Context", "--ctx-size": "Context", "--alias": "", "-a": "" };

/** llama-server's arguments for a model, with what the person chose. Listens on this computer only. */
export function serverArgs(p: { file: string; alias: string; port: number; ctx: number; opts: StartOptions; mmproj?: string }): string[] {
  const extra = splitFlags(p.opts.extra ?? "");
  for (const f of extra) {
    const name = f.split("=")[0]!;
    if (name in OWN_FLAGS) throw new Error(OWN_FLAGS[name] ? `Set ${OWN_FLAGS[name]} in its own field, not in the extra flags (${name}).` : `Friday sets ${name} itself; take it out of the extra flags.`);
  }
  const has = (...names: string[]) => extra.some((f) => names.includes(f.split("=")[0]!));
  const args = ["-m", p.file, "--alias", p.alias, "--host", "127.0.0.1", "--port", String(p.port), "-c", String(p.ctx)];
  if (!has("-ngl", "--gpu-layers", "--n-gpu-layers")) args.push("-ngl", String(p.opts.gpuLayers ?? 999));
  if (p.opts.threads && !has("-t", "--threads")) args.push("-t", String(p.opts.threads));
  if (p.opts.flash && p.opts.flash !== "auto" && !has("-fa", "--flash-attn")) args.push("-fa", p.opts.flash);
  // One conversation at a time gets the whole window (newer llama.cpp splits it four ways by default), and tool calls need the
  // model's own chat template.
  if (!has("-np", "--parallel")) args.push("-np", "1");
  if (!has("--jinja", "--no-jinja")) args.push("--jinja");
  if (p.mmproj && !has("--mmproj", "-mm", "--no-mmproj")) args.push("--mmproj", p.mmproj);
  return [...args, ...extra];
}

/** Whether a port on this computer is free to listen on. */
export const portFree = (port: number, host = "127.0.0.1") =>
  new Promise<boolean>((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", () => resolve(false));
    srv.listen(port, host, () => srv.close(() => resolve(true)));
  });

/** The first free port from `from`, skipping `taken` (ports Friday's own models hold, even mid-start). */
export async function pickPort(from = 8081, taken: Iterable<number> = [], free = portFree): Promise<number> {
  const skip = new Set(taken);
  for (let p = from; p < from + 200; p++) if (!skip.has(p) && (await free(p))) return p;
  throw new Error(`No free port between ${from} and ${from + 199}.`);
}

/** How far a llama-server's start has got, from what it printed: its loading dots are percents of the weights read. */
export function loadProgress(log: string): number {
  if (/server is listening|all slots are idle|main: model loaded/i.test(log)) return 99;
  if (/warming up|warmup/i.test(log)) return 95;
  if (/llama_context|llama_kv_cache|KV self size|kv_cache/i.test(log)) return 90;
  const load = log.indexOf("load_tensors");
  if (load >= 0) {
    const dots = (log.slice(load).match(/\.(?=\.|\s|$)/g) ?? []).length;
    return Math.min(88, 10 + Math.round(Math.min(dots, 100) * 0.78));
  }
  if (/llama_model_loader|loading model|load_model/i.test(log)) return 5;
  return 0;
}

/** Why a llama-server didn't start or stopped, in plain words, from the end of its log. */
export function failureReason(log: string, code: number | null): string {
  const t = log.slice(-6000);
  if (/address already in use|couldn't bind|bind.*failed/i.test(t)) return "Its port was taken by something else. Start it again: Friday picks another.";
  if (/unknown (model )?architecture[: ]+'?([\w.-]+)/i.test(t)) return `This llama.cpp doesn't know the model's architecture (${/unknown (?:model )?architecture[: ]+'?([\w.-]+)/i.exec(t)![1]}). Update llama.cpp, then start it again.`;
  // A newer model than this llama.cpp knows: its tokenizer (Qwen4's 'qwen4' on llama.cpp 1.1.0; Arun, 2026-12-06: "i donwload this too but wont start").
  if (/unknown pre-tokenizer type[: ]+'?([\w.-]+)/i.test(t)) return `This llama.cpp doesn't know the model's tokenizer (${/unknown pre-tokenizer type[: ]+'?([\w.-]+)/i.exec(t)![1]}) yet: it needs a newer llama.cpp than the one installed.`;
  if (/failed to allocate|out of memory|cudaMalloc failed|insufficient memory|ggml_metal.*(?:error|failed).*buffer|unable to allocate/i.test(t)) return "Not enough memory for it at this context size. Start it with a smaller context, or fewer GPU layers.";
  if (/invalid magic|not a gguf|failed to read magic|gguf_init.*failed/i.test(t)) return "The model file isn't a complete GGUF. It may still be downloading, or be damaged.";
  if (/error: invalid argument|unknown argument|error while handling argument/i.test(t)) return `llama-server didn't take one of its flags: ${(/(?:invalid|unknown) argument:?\s*(\S+)/i.exec(t)?.[1] ?? "check the extra flags")}.`;
  if (/failed to load model|error loading model|unable to load model/i.test(t)) return "llama-server couldn't load the model file. Its log says why.";
  if (/GGML_ASSERT|segmentation fault|SIGSEGV|abort trap|signal SIGABRT/i.test(t)) return "llama-server crashed (an internal error in llama.cpp).";
  if (code === null) return "llama-server was stopped from outside Friday.";
  return `llama-server stopped (exit ${code}). Its log says why.`;
}
