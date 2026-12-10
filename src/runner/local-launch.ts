import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { childEnv } from "./adapters.js";
import { killTree } from "./background.js";
import { findModelFiles, linkTarget, modelDirs, partsOf, type ModelFile } from "./local-models.js";
import { contextWarning, failureReason, loadProgress, memoryBudget, memoryNeed, pickPort, serverArgs, suggestContext, type StartOptions } from "./local-plan.js";
import { downloads } from "./hf.js";
import { own } from "./owned.js";
import { launchedModel, listOwnModels, onLaunchNeeded, saveOwnModel, upsertLaunched } from "./own-models.js";

/**
 * Local models Friday starts itself (Arun, 2026-12-04: "I want to basically be able to spin up local models within Friday instead
 * doing it manually in terminal"): a model file run by llama-server (or a model Ollama has) as a child of Friday, its log kept,
 * its readiness watched, made one of your own models once it answers, and stopped when you stop it or Friday quits.
 *
 *  - One copy of a file at a time, each on its own port, listening on this computer only.
 *  - A server Friday didn't start (Arun's own llama-server on :8080) is shown as running, "started outside Friday", with Use it;
 *    Friday never stops it.
 *  - One that falls over after it was running is started again, twice, each time said in its log and on its row; one that never
 *    got going says why in plain words (local-plan.ts failureReason).
 *  - Quitting Friday ends them (owned.ts), as it ends the coding tools.
 */

export type Phase = "stopped" | "starting" | "running" | "failed";

interface Entry {
  id: string;
  kind: "llamacpp" | "ollama";
  name: string;
  /** For a file: the file. */
  file?: ModelFile;
  /** For Ollama: the model's name there. */
  ollama?: string;
  phase: Phase;
  progress: number;
  port: number | null;
  ctx: number | null;
  child: ChildProcess | null;
  pid: number | null;
  log: string[];
  /** The newest part of the log, for reading progress and failures from. */
  tail: string;
  startedAt: number | null;
  readyAt: number | null;
  note: string;
  opts: StartOptions;
  restarts: number;
  stoppedByUser: boolean;
  gen: number;
  ready: Promise<void> | null;
  settle: ((err?: Error) => void) | null;
}

const entries = new Map<string, Entry>();
const LOG_LINES = 600;
const RESTARTS = 2;

// ── What is kept: each model's start options, and the default ─────────────────

interface Prefs {
  opts: Record<string, StartOptions>;
  default?: string;
}
const PREFS = () => path.join(os.homedir(), ".friday", "local-models.json");
async function loadPrefs(): Promise<Prefs> {
  try {
    const j = JSON.parse(await readFile(PREFS(), "utf8")) as Partial<Prefs>;
    return { opts: j.opts && typeof j.opts === "object" ? j.opts : {}, ...(typeof j.default === "string" ? { default: j.default } : {}) };
  } catch {
    return { opts: {} };
  }
}
async function savePrefs(p: Prefs): Promise<void> {
  await mkdir(path.dirname(PREFS()), { recursive: true });
  const tmp = `${PREFS()}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(p, null, 2));
  await rename(tmp, PREFS());
}

/** Options as they come from the page, checked: anything out of range is dropped rather than passed to llama-server. */
export function cleanOptions(raw: unknown): StartOptions {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const int = (v: unknown, lo: number, hi: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : undefined);
  const o: StartOptions = {};
  const ctx = int(r.ctx, 512, 2_097_152);
  if (ctx) o.ctx = ctx;
  const gpu = int(r.gpuLayers, 0, 999);
  if (gpu !== undefined) o.gpuLayers = gpu;
  const port = int(r.port, 1024, 65_535);
  if (port) o.port = port;
  const threads = int(r.threads, 1, 512);
  if (threads) o.threads = threads;
  if (r.flash === "on" || r.flash === "off" || r.flash === "auto") o.flash = r.flash;
  if (typeof r.extra === "string" && r.extra.trim()) o.extra = r.extra.trim().slice(0, 1000);
  return o;
}

// ── Engines ─────────────────────────────────────────────────────────────────

const exe = (name: string) => (process.platform === "win32" ? `${name}.exe` : name);
const runnable = (p: string) => access(p, process.platform === "win32" ? constants.F_OK : constants.X_OK).then(() => true, () => false);

/** A program on PATH (Friday's fuller one, with Homebrew's folders) or in the usual places, or null. */
async function findProgram(name: string, env: string | undefined, extra: string[] = []): Promise<string | null> {
  if (env) return (await runnable(env)) ? env : null;
  const dirs = [...(childEnv().PATH ?? "").split(path.delimiter), ...extra].filter(Boolean);
  for (const d of dirs) {
    const p = path.join(d, exe(name));
    if (await runnable(p)) return p;
  }
  return null;
}
const home = () => os.homedir();
/** llama.cpp's server: FRIDAY_LLAMA_SERVER_BIN (the tests' stand-in), PATH, Homebrew, a build in ~/llama.cpp, or Friday's own copy. */
export const findLlamaServer = () => findProgram("llama-server", process.env.FRIDAY_LLAMA_SERVER_BIN, ["/opt/homebrew/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin", path.join(home(), ".local", "bin"), path.join(home(), "llama.cpp", "build", "bin"), path.join(home(), ".friday", "engines", "llama.cpp")]);
export const findOllama = () => findProgram("ollama", process.env.FRIDAY_OLLAMA_BIN, ["/opt/homebrew/bin", "/usr/local/bin", "/Applications/Ollama.app/Contents/Resources", path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Ollama")]);
export const findLms = () => findProgram("lms", process.env.FRIDAY_LMS_BIN, [path.join(home(), ".lmstudio", "bin"), path.join(home(), ".cache", "lm-studio", "bin")]);
export const findBrew = () => findProgram("brew", process.env.FRIDAY_BREW_BIN, ["/opt/homebrew/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin"]);

const run = (cmd: string, args: string[], timeout = 5000) => new Promise<{ ok: boolean; out: string }>((resolve) => execFile(cmd, args, { timeout, windowsHide: true, env: childEnv() }, (e, out, err) => resolve({ ok: !e, out: String(out || err || "") })));

/** Each engine here, with its version where it says one. Asked again at most every half minute. */
let engineCache: { at: number; v: Engines } | null = null;
export interface Engines {
  llama: { path: string; version: string } | null;
  ollama: { path: string } | null;
  lms: { path: string } | null;
  /** How llama.cpp would be installed here: Homebrew with one click, else a command to run or a page to go to. */
  install: { how: "brew"; command: string } | { how: "manual"; command?: string; url: string };
  installing: { phase: "running" | "done" | "failed"; log: string[] } | null;
}
let installing: Engines["installing"] = null;
export async function engines(fresh = false): Promise<Engines> {
  if (!fresh && engineCache && Date.now() - engineCache.at < 30_000) return { ...engineCache.v, installing };
  const [llama, ollama, lms, brew] = await Promise.all([findLlamaServer(), findOllama(), findLms(), findBrew()]);
  const version = llama ? /version:?\s*([^\n]+)/i.exec((await run(llama, ["--version"])).out)?.[1]?.trim() ?? "" : "";
  const install: Engines["install"] = brew && process.platform !== "win32" ? { how: "brew", command: "brew install llama.cpp" } : process.platform === "win32" ? { how: "manual", command: "winget install llama.cpp", url: "https://github.com/ggml-org/llama.cpp/releases" } : { how: "manual", url: "https://github.com/ggml-org/llama.cpp/releases" };
  const v: Engines = { llama: llama ? { path: llama, version } : null, ollama: ollama ? { path: ollama } : null, lms: lms ? { path: lms } : null, install, installing };
  engineCache = { at: Date.now(), v };
  return v;
}

/** llama.cpp installed with Homebrew, after the person said yes on the page. Its output is shown as it comes. */
export async function installLlama(): Promise<{ started: boolean }> {
  if (installing?.phase === "running") return { started: false };
  const brew = await findBrew();
  if (!brew || process.platform === "win32") throw new Error("Homebrew isn't on this computer. Install llama.cpp with the command shown, then come back.");
  installing = { phase: "running", log: [`$ brew install llama.cpp`] };
  const state = installing;
  const child = spawn(brew, ["install", "llama.cpp"], { env: { ...childEnv(), HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_INSTALL_CLEANUP: "1", NONINTERACTIVE: "1" }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const off = own({ alive: () => child.exitCode === null && child.signalCode === null, signal: (s) => child.kill(s) });
  const add = (d: Buffer) => {
    for (const l of d.toString("utf8").split(/\r?\n/)) if (l.trim()) state.log.push(l.slice(0, 400));
    if (state.log.length > 300) state.log.splice(0, state.log.length - 300);
  };
  child.stdout?.on("data", add);
  child.stderr?.on("data", add);
  child.on("error", (e) => (state.log.push(e.message), (state.phase = "failed")));
  child.on("close", (code) => {
    off();
    state.phase = code === 0 ? "done" : "failed";
    state.log.push(code === 0 ? "llama.cpp is installed." : `Homebrew stopped (exit ${code}).`);
    engineCache = null;
  });
  return { started: true };
}

// ── Servers Friday didn't start ───────────────────────────────────────────────

export interface Outside {
  port: number;
  kind: "llamacpp" | "ollama" | "lmstudio" | "server";
  models: string[];
  /** For llama.cpp: the file it runs, and its context. */
  modelPath?: string;
  ctx?: number;
}
const KNOWN_PORTS = [8080, 8000, 1234, 11434];
/** Ports a running llama-server was told to listen on, from this computer's processes (not on Windows). */
async function llamaPorts(): Promise<number[]> {
  if (process.platform === "win32") return [];
  const ps = await run("ps", ["-axo", "args="], 3000);
  const out: number[] = [];
  for (const line of ps.out.split("\n")) {
    if (!/llama-server/.test(line)) continue;
    const m = /--port[= ]+(\d+)/.exec(line);
    out.push(m ? Number(m[1]) : 8080);
  }
  return out;
}
const getJson = async (url: string, ms = 900) => {
  const r = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(ms) }).catch(() => null);
  return r?.ok ? ((await r.json().catch(() => null)) as Record<string, unknown> | null) : null;
};
/**
 * Model servers running here that Friday didn't start: the usual ports, and any llama-server's own. FRIDAY_LOCAL_PORTS (a comma
 * list) replaces both, which is what the tests use so a real server on this computer is never what they see.
 */
export async function outsideServers(): Promise<Outside[]> {
  const ours = new Set([...entries.values()].filter((e) => e.kind === "llamacpp" && e.port && e.phase !== "stopped" && e.phase !== "failed").map((e) => e.port!));
  const env = process.env.FRIDAY_LOCAL_PORTS;
  const ports = env !== undefined ? env.split(",").map(Number).filter((n) => n > 0) : [...new Set([...KNOWN_PORTS, ...(await llamaPorts())])];
  const found = await Promise.all(
    ports.filter((p) => !ours.has(p)).map(async (port): Promise<Outside | null> => {
      const base = `http://127.0.0.1:${port}`;
      const list = await getJson(`${base}/v1/models`);
      if (!list) return null;
      const models = ((list.data as { id?: string }[] | undefined) ?? []).map((m) => String(m.id ?? "")).filter(Boolean).slice(0, 50);
      const props = port === 11434 || port === 1234 ? null : await getJson(`${base}/props`);
      if (props && (props.model_path || props.default_generation_settings)) {
        const ctx = Number((props.default_generation_settings as { n_ctx?: number } | undefined)?.n_ctx ?? props.n_ctx) || undefined;
        return { port, kind: "llamacpp", models, ...(typeof props.model_path === "string" ? { modelPath: props.model_path } : {}), ...(ctx ? { ctx } : {}) };
      }
      return { port, kind: port === 11434 ? "ollama" : port === 1234 ? "lmstudio" : "server", models };
    }),
  );
  return found.filter((x): x is Outside => !!x);
}

// ── Ollama's models ───────────────────────────────────────────────────────────

const OLLAMA = () => process.env.FRIDAY_OLLAMA_URL || "http://127.0.0.1:11434";
interface OllamaModel {
  name: string;
  bytes: number;
  params?: string;
  quant?: string;
  loaded: boolean;
}
async function ollamaModels(): Promise<{ up: boolean; models: OllamaModel[] }> {
  const tags = await getJson(`${OLLAMA()}/api/tags`);
  if (tags) {
    const ps = await getJson(`${OLLAMA()}/api/ps`);
    const loaded = new Set(((ps?.models as { name?: string }[] | undefined) ?? []).map((m) => m.name));
    const models = ((tags.models as { name?: string; size?: number; details?: { parameter_size?: string; quantization_level?: string } }[] | undefined) ?? []).map((m) => ({ name: String(m.name ?? ""), bytes: m.size ?? 0, ...(m.details?.parameter_size ? { params: m.details.parameter_size } : {}), ...(m.details?.quantization_level ? { quant: m.details.quantization_level } : {}), loaded: loaded.has(m.name) }));
    return { up: true, models: models.filter((m) => m.name) };
  }
  const bin = await findOllama();
  if (!bin) return { up: false, models: [] };
  // Not serving: its own list, "NAME  ID  SIZE  MODIFIED".
  const r = await run(bin, ["list"], 5000);
  const models = r.out
    .split("\n")
    .slice(1)
    .map((l) => l.trim().split(/\s{2,}/))
    .filter((c) => c[0] && c.length >= 3)
    .map((c) => ({ name: c[0]!, bytes: sizeBytes(c[2] ?? ""), loaded: false }));
  return { up: false, models };
}
const sizeBytes = (s: string) => {
  const m = /([\d.]+)\s*([KMGT]?B)/i.exec(s);
  return m ? Math.round(Number(m[1]) * ({ B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }[m[2]!.toUpperCase() as "B"] ?? 1)) : 0;
};

// ── The list ──────────────────────────────────────────────────────────────────

export interface LocalRow {
  id: string;
  kind: "file" | "ollama" | "outside";
  name: string;
  from: string;
  source: string;
  path?: string;
  bytes?: number;
  quant?: string;
  params?: string;
  arch?: string;
  trained?: number;
  phase: Phase;
  progress?: number;
  port?: number;
  ctx?: number;
  /** About what it takes in memory, running or as it would start. */
  memory?: number;
  note?: string;
  /** Running, but not started by Friday: never stopped by it. */
  outside?: boolean;
  /** The own model it is, for the pickers. */
  ownId?: string;
  isDefault?: boolean;
  logLines: number;
  /** For a server Friday didn't start that runs no file found here: what it serves. */
  models?: string[];
}

let filesCache: { at: number; files: ModelFile[] } | null = null;
async function files(fresh = false): Promise<ModelFile[]> {
  if (!fresh && filesCache && Date.now() - filesCache.at < 15_000) return filesCache.files;
  filesCache = { at: Date.now(), files: await findModelFiles() };
  return filesCache.files;
}

const memOf = (f: ModelFile, ctx: number) => memoryNeed(f.bytes, ctx, f.kvPerToken);
/** What the models Friday is running take now, besides `except`. */
const taken = (except?: string) => [...entries.values()].filter((e) => e.id !== except && e.file && (e.phase === "running" || e.phase === "starting")).reduce((n, e) => n + memOf(e.file!, e.ctx ?? 8192), 0);

/** Half-done downloads from before Friday last quit, looked for once. */
let scanned = false;
export async function listLocal(p: { fresh?: boolean } = {}): Promise<{ rows: LocalRow[]; engines: Engines; memory: { total: number; budget: number; free: number; taken: number }; dirs: string[]; downloads: ReturnType<typeof downloads.list> }> {
  if (!scanned) {
    scanned = true;
    await downloads.scan().catch(() => {});
  }
  const [fs, outside, eng, prefs, ollama, owned] = await Promise.all([files(p.fresh), outsideServers(), engines(p.fresh), loadPrefs(), ollamaModels().catch(() => ({ up: false, models: [] as OllamaModel[] })), listOwnModels().catch(() => ({ models: [] }))]);
  const ownByLaunch = new Map(owned.models.filter((m) => m.launch).map((m) => [m.launch!, m.id]));
  const budget = memoryBudget();
  const rows: LocalRow[] = [];
  const reals = await Promise.all(fs.map((f) => realpath(f.path).catch(() => f.path)));
  const matched = new Set<Outside>();
  fs.forEach((f, i) => {
    const e = entries.get(f.id);
    const out = !e || e.phase === "stopped" || e.phase === "failed" ? outside.find((o) => o.modelPath && (o.modelPath === f.path || o.modelPath === reals[i])) : undefined;
    if (out) matched.add(out);
    const saved = prefs.opts[f.id] ?? {};
    const ctx = e && e.phase !== "stopped" && e.ctx ? e.ctx : out?.ctx ?? saved.ctx ?? suggestContext({ fileBytes: f.bytes, kvPerToken: f.kvPerToken, trained: f.trained, budget, taken: taken(f.id) });
    rows.push({
      id: f.id,
      kind: "file",
      name: f.name,
      from: f.from,
      source: f.source,
      path: f.path,
      bytes: f.bytes,
      ...(f.quant ? { quant: f.quant } : {}),
      ...(f.params ? { params: f.params } : {}),
      ...(f.arch ? { arch: f.arch } : {}),
      ...(f.trained ? { trained: f.trained } : {}),
      phase: out ? "running" : (e?.phase ?? "stopped"),
      ...(e?.phase === "starting" ? { progress: e.progress } : {}),
      ...(out ? { port: out.port, outside: true } : e?.port && e.phase !== "stopped" ? { port: e.port } : {}),
      ctx,
      memory: memOf(f, ctx),
      ...(e?.note ? { note: e.note } : {}),
      ...(ownByLaunch.get(f.id) ? { ownId: ownByLaunch.get(f.id) } : {}),
      ...(prefs.default === f.id ? { isDefault: true } : {}),
      logLines: e?.log.length ?? 0,
    });
  });
  for (const m of ollama.models) {
    const id = `ollama:${m.name}`;
    const e = entries.get(id);
    rows.push({
      id,
      kind: "ollama",
      name: m.name,
      from: "Ollama",
      source: "ollama",
      bytes: m.bytes,
      ...(m.quant ? { quant: m.quant } : {}),
      ...(m.params ? { params: m.params } : {}),
      phase: m.loaded ? "running" : (e?.phase === "starting" || e?.phase === "failed" ? e.phase : "stopped"),
      ...(e?.phase === "starting" ? { progress: e.progress } : {}),
      ...(m.loaded ? { port: 11434 } : {}),
      ...(e?.note ? { note: e.note } : {}),
      ...(ownByLaunch.get(id) ? { ownId: ownByLaunch.get(id) } : {}),
      ...(prefs.default === id ? { isDefault: true } : {}),
      logLines: e?.log.length ?? 0,
    });
  }
  for (const o of outside) {
    if (matched.has(o) || (o.kind === "ollama" && ollama.up)) continue;
    rows.push({ id: `outside:${o.port}`, kind: "outside", name: o.models[0] ? path.basename(o.models[0]).replace(/\.gguf$/i, "") : `Server on :${o.port}`, from: o.kind === "llamacpp" ? "llama.cpp" : o.kind === "lmstudio" ? "LM Studio" : o.kind === "ollama" ? "Ollama" : "Model server", source: o.kind, phase: "running", port: o.port, outside: true, ...(o.ctx ? { ctx: o.ctx } : {}), models: o.models, logLines: 0 });
  }
  const t = taken();
  return { rows, engines: eng, memory: { total: os.totalmem(), budget, free: os.freemem(), taken: t }, dirs: modelDirs().map((d) => d.dir), downloads: downloads.list() };
}

/** What the Start options show: what was kept for the model, what's suggested, and a warning for the size asked. */
export async function startOptions(p: { id: string; ctx?: number }): Promise<{ saved: StartOptions; suggested: { ctx: number; port: number; threads: number }; memory: number; budget: number; taken: number; trained?: number; warning?: string; most: number }> {
  const f = (await files()).find((x) => x.id === p.id);
  if (!f) throw new Error("That model file isn't here any more.");
  const saved = (await loadPrefs()).opts[f.id] ?? {};
  const budget = memoryBudget();
  const tk = taken(f.id);
  const ctx = suggestContext({ fileBytes: f.bytes, kvPerToken: f.kvPerToken, trained: f.trained, budget, taken: tk });
  const asked = p.ctx ?? saved.ctx ?? ctx;
  const warning = contextWarning({ fileBytes: f.bytes, kvPerToken: f.kvPerToken, ctx: asked, trained: f.trained, budget, taken: tk });
  const busy = [...entries.values()].map((e) => e.port).filter((x): x is number => !!x);
  return {
    saved,
    suggested: { ctx, port: await pickPort(8081, busy), threads: Math.max(1, Math.min(os.cpus().length - 2, 16)) },
    memory: memOf(f, asked),
    budget,
    taken: tk,
    ...(f.trained ? { trained: f.trained } : {}),
    ...(warning ? { warning } : {}),
    most: suggestContext({ fileBytes: f.bytes, kvPerToken: f.kvPerToken, trained: f.trained, budget, taken: tk, most: 1_048_576 }),
  };
}

export async function saveStartOptions(p: { id: string; opts: unknown }): Promise<{ saved: StartOptions }> {
  const prefs = await loadPrefs();
  const opts = cleanOptions(p.opts);
  // The flags are checked now, so a typo is said here rather than when it fails to start.
  serverArgs({ file: "x", alias: "x", port: 1, ctx: 1, opts });
  prefs.opts[p.id] = opts;
  await savePrefs(prefs);
  return { saved: opts };
}

export async function setDefault(p: { id: string }): Promise<{ ok: true }> {
  const prefs = await loadPrefs();
  if (p.id) prefs.default = p.id;
  else delete prefs.default;
  await savePrefs(prefs);
  return { ok: true };
}

// ── Starting and stopping ─────────────────────────────────────────────────────

function say(e: Entry, text: string) {
  for (const raw of text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/)) {
    if (!raw.trim()) continue;
    e.log.push(raw.length > 500 ? `${raw.slice(0, 500)}…` : raw);
  }
  if (e.log.length > LOG_LINES) e.log.splice(0, e.log.length - LOG_LINES);
}

function fresh(id: string, kind: Entry["kind"], name: string): Entry {
  return { id, kind, name, phase: "stopped", progress: 0, port: null, ctx: null, child: null, pid: null, log: [], tail: "", startedAt: null, readyAt: null, note: "", opts: {}, restarts: 0, stoppedByUser: false, gen: 0, ready: null, settle: null };
}

function waitable(e: Entry) {
  e.ready = new Promise<void>((resolve, reject) => {
    e.settle = (err) => (err ? reject(err) : resolve());
  });
  // Nobody may be waiting: a failure isn't an unhandled rejection.
  e.ready.catch(() => {});
}

/**
 * Start a model: a file with llama-server, or one of Ollama's. `force`: start a file another server is already running (a
 * second copy, on its own port). Returns once it has begun; `wait` returns once it answers, or says why it didn't.
 */
export async function startLocal(p: { id: string; opts?: unknown; force?: boolean; wait?: boolean; signal?: AbortSignal }): Promise<LocalRow | { id: string; phase: Phase }> {
  if (p.id.startsWith("ollama:")) return startOllama(p.id.slice(7), p.wait, p.signal);
  const f = (await files()).find((x) => x.id === p.id) ?? (await files(true)).find((x) => x.id === p.id);
  if (!f) throw new Error("That model file isn't here any more.");
  let e = entries.get(f.id);
  if (e && (e.phase === "starting" || e.phase === "running")) {
    if (p.wait) await waitFor(e, p.signal);
    return { id: e.id, phase: e.phase };
  }
  if (!p.force) {
    const real = await realpath(f.path).catch(() => f.path);
    const out = (await outsideServers()).find((o) => o.modelPath === f.path || o.modelPath === real);
    if (out) throw Object.assign(new Error(`It's already running on :${out.port}, started outside Friday. Use that one, or start a second copy.`), { code: "running-outside", port: out.port });
  }
  const bin = await findLlamaServer();
  if (!bin) throw Object.assign(new Error("llama.cpp isn't installed on this computer. Install it, then start the model."), { code: "no-engine" });
  const prefs = await loadPrefs();
  const opts = p.opts !== undefined ? cleanOptions(p.opts) : (prefs.opts[f.id] ?? {});
  if (p.opts !== undefined) {
    prefs.opts[f.id] = opts;
    await savePrefs(prefs);
  }
  e ??= fresh(f.id, "llamacpp", f.name);
  entries.set(f.id, e);
  e.file = f;
  e.opts = opts;
  e.restarts = 0;
  e.log = [];
  await launch(e, bin);
  if (p.wait) await waitFor(e, p.signal);
  return { id: e.id, phase: e.phase };
}

async function launch(e: Entry, bin: string): Promise<void> {
  const f = e.file!;
  const gen = ++e.gen;
  const busy = [...entries.values()].filter((x) => x !== e && x.port && (x.phase === "running" || x.phase === "starting")).map((x) => x.port!);
  const port = e.opts.port ?? (await pickPort(8081, busy));
  const ctx = e.opts.ctx ?? suggestContext({ fileBytes: f.bytes, kvPerToken: f.kvPerToken, trained: f.trained, budget: memoryBudget(), taken: taken(e.id) });
  const args = serverArgs({ file: f.path, alias: f.name, port, ctx, opts: e.opts, ...(f.mmproj ? { mmproj: f.mmproj } : {}) });
  Object.assign(e, { phase: "starting" as Phase, progress: 0, port, ctx, tail: "", startedAt: Date.now(), readyAt: null, stoppedByUser: false, child: null, pid: null });
  if (!e.note.startsWith("Restarted after")) e.note = "";
  waitable(e);
  say(e, `$ ${path.basename(bin)} ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ")}`);
  const win = process.platform === "win32";
  let child: ChildProcess;
  try {
    child = spawn(bin, args, { env: childEnv(), detached: !win, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  } catch (err) {
    return void exited(e, gen, null, (err as Error).message);
  }
  e.child = child;
  e.pid = child.pid ?? null;
  if (child.pid) {
    const pid = child.pid;
    const alive = () => {
      if (win) return child.exitCode === null && child.signalCode === null;
      try {
        return process.kill(-pid, 0);
      } catch {
        return false;
      }
    };
    const off = own({ alive, signal: (sig) => killTree(child, sig) });
    child.once("close", () => off());
  }
  // Whole lines into the log: llama.cpp prints its loading dots a few at a time, which would otherwise each be a line.
  let partial = "";
  const feed = (d: Buffer) => {
    if (e.gen !== gen) return;
    const s = d.toString("utf8");
    const lines = (partial + s).split(/\r?\n/);
    partial = lines.pop() ?? "";
    if (partial.length > 400) (lines.push(partial), (partial = ""));
    if (lines.length) say(e, lines.join("\n"));
    e.tail = (e.tail + s).slice(-64_000);
    if (e.phase === "starting") e.progress = Math.max(e.progress, loadProgress(e.tail));
  };
  child.stdout?.on("data", feed);
  child.stderr?.on("data", feed);
  child.once("error", (err) => exited(e, gen, null, err.message));
  child.once("close", (code, signal) => {
    if (partial && e.gen === gen) say(e, partial);
    exited(e, gen, code, signal ? `signal ${signal}` : undefined);
  });
  void watchReady(e, gen);
}

/** Its /health answered ok: running. Then it's made one of your own models at its address. */
async function watchReady(e: Entry, gen: number): Promise<void> {
  const base = `http://127.0.0.1:${e.port}`;
  while (e.gen === gen && e.phase === "starting") {
    await new Promise((r) => setTimeout(r, 400));
    if (e.gen !== gen || e.phase !== "starting") return;
    const r = await fetch(`${base}/health`, { signal: AbortSignal.timeout(1500) }).catch(() => null);
    if (r?.status === 200) break;
    // llama-server answers 503 while it loads; the log's dots say how far.
  }
  if (e.gen !== gen || e.phase !== "starting") return;
  const props = await getJson(`${base}/props`, 2000);
  const n = Number((props?.default_generation_settings as { n_ctx?: number } | undefined)?.n_ctx ?? props?.n_ctx);
  if (n > 0) e.ctx = n;
  const list = await getJson(`${base}/v1/models`, 2000);
  const model = String(((list?.data as { id?: string }[] | undefined) ?? [])[0]?.id ?? e.file!.name);
  try {
    await upsertLaunched({ launch: e.id, name: e.file!.name, baseUrl: `${base}/v1`, model, provider: "llamacpp" });
  } catch (err) {
    say(e, `Friday couldn't add it to your models: ${(err as Error).message}`);
  }
  if (e.gen !== gen) return;
  e.phase = "running";
  e.progress = 100;
  e.readyAt = Date.now();
  say(e, `Friday: ready on :${e.port}, ${e.ctx?.toLocaleString("en-US")} tokens of context.`);
  e.settle?.();
}

function exited(e: Entry, gen: number, code: number | null, why?: string): void {
  if (e.gen !== gen) return;
  e.child = null;
  e.pid = null;
  if (why) say(e, why);
  if (e.stoppedByUser) {
    e.phase = "stopped";
    e.progress = 0;
    e.settle?.(new Error("It was stopped."));
    return;
  }
  const reason = why && /ENOENT|EACCES/.test(why) ? "llama-server couldn't be run. Check that llama.cpp is installed." : failureReason(e.tail || e.log.join("\n"), code);
  // Fell over after it was answering: started again, twice, each said.
  if (e.readyAt && e.restarts < RESTARTS) {
    e.restarts++;
    // The row says it briefly; the log keeps why.
    say(e, `Friday: llama-server stopped unexpectedly: ${reason} Starting it again (${e.restarts} of ${RESTARTS}).`);
    e.note = `Restarted after it stopped unexpectedly (${e.restarts} of ${RESTARTS}). Its log says why.`;
    e.phase = "starting";
    e.progress = 0;
    setTimeout(() => {
      if (e.gen !== gen || e.stoppedByUser) return;
      void findLlamaServer().then((bin) => (bin ? launch(e, bin) : exited(e, gen, null, "ENOENT")));
    }, 1500);
    return;
  }
  e.phase = "failed";
  e.progress = 0;
  e.note = e.readyAt ? `llama-server kept stopping: ${reason}` : reason;
  say(e, `Friday: ${e.note}`);
  e.settle?.(new Error(e.note));
}

async function waitFor(e: Entry, signal?: AbortSignal): Promise<void> {
  if (e.phase === "running") return;
  if (!e.ready) throw new Error(e.note || "It isn't running.");
  if (!signal) return e.ready;
  await Promise.race([e.ready, new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("Stopped waiting for it.")), { once: true }))]);
}

/** Stop a model Friday started: asked to end, then ended. Never one Friday didn't start. */
export async function stopLocal(p: { id: string }): Promise<{ id: string; phase: Phase }> {
  if (p.id.startsWith("ollama:")) return stopOllama(p.id.slice(7));
  const e = entries.get(p.id);
  if (!e || (e.phase !== "running" && e.phase !== "starting")) {
    if (e?.phase === "failed") (e.phase = "stopped"), (e.note = "");
    return { id: p.id, phase: e?.phase ?? "stopped" };
  }
  e.stoppedByUser = true;
  e.gen++;
  const child = e.child;
  e.phase = "stopped";
  e.progress = 0;
  e.note = "";
  e.settle?.(new Error("It was stopped."));
  say(e, "Friday: stopped.");
  if (child && child.exitCode === null) {
    const gone = new Promise<void>((r) => child.once("close", () => r()));
    killTree(child, "SIGTERM");
    const t = setTimeout(() => child.exitCode === null && killTree(child, "SIGKILL"), 5000);
    await Promise.race([gone, new Promise((r) => setTimeout(r, 6000))]);
    clearTimeout(t);
  }
  e.child = null;
  e.pid = null;
  return { id: e.id, phase: "stopped" };
}

/** Just what Friday is running or starting now, for a picker: cheap, nothing on disk or the network is looked at. */
export function runningLocal(): { models: { id: string; phase: Phase; progress: number; port: number | null; note?: string }[] } {
  return { models: [...entries.values()].filter((e) => e.phase !== "stopped").map((e) => ({ id: e.id, phase: e.phase, progress: e.progress, port: e.port, ...(e.note ? { note: e.note } : {}) })) };
}

export function logOf(p: { id: string; after?: number }): { lines: string[]; total: number } {
  const e = entries.get(p.id);
  if (!e) return { lines: [], total: 0 };
  const after = Math.max(0, Math.min(p.after ?? 0, e.log.length));
  return { lines: e.log.slice(after), total: e.log.length };
}

// ── Ollama ────────────────────────────────────────────────────────────────────

let ollamaServe: ChildProcess | null = null;
async function ensureOllamaUp(e: Entry): Promise<void> {
  if (await getJson(`${OLLAMA()}/api/tags`)) return;
  const bin = await findOllama();
  if (!bin) throw new Error("Ollama isn't installed on this computer.");
  if (!ollamaServe || ollamaServe.exitCode !== null) {
    say(e, "$ ollama serve");
    const child = spawn(bin, ["serve"], { env: childEnv(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    ollamaServe = child;
    const off = own({ alive: () => child.exitCode === null && child.signalCode === null, signal: (s) => killTree(child, s) });
    child.once("close", () => (off(), (ollamaServe = null)));
    child.stderr?.on("data", (d: Buffer) => say(e, d.toString("utf8")));
  }
  for (let i = 0; i < 60; i++) {
    if (await getJson(`${OLLAMA()}/api/tags`)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Ollama didn't start answering.");
}

async function startOllama(name: string, wait?: boolean, signal?: AbortSignal): Promise<{ id: string; phase: Phase }> {
  const id = `ollama:${name}`;
  let e = entries.get(id);
  if (e?.phase === "starting") {
    if (wait) await waitFor(e, signal);
    return { id, phase: e.phase };
  }
  e ??= fresh(id, "ollama", name);
  entries.set(id, e);
  e.ollama = name;
  e.phase = "starting";
  e.progress = 5;
  e.note = "";
  e.port = 11434;
  const gen = ++e.gen;
  waitable(e);
  const go = async () => {
    await ensureOllamaUp(e);
    e.progress = 30;
    say(e, `Loading ${name} in Ollama…`);
    // Loaded and kept: an empty generate with a keep-alive.
    const r = await fetch(`${OLLAMA()}/api/generate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: name, prompt: "", keep_alive: "30m" }), signal: AbortSignal.timeout(10 * 60_000) });
    if (!r.ok) throw new Error(`Ollama couldn't load it: ${(await r.text().catch(() => "")).slice(0, 200) || r.status}`);
    await upsertLaunched({ launch: id, name, baseUrl: `${OLLAMA().replace("127.0.0.1", "localhost")}/v1`, model: name, provider: "ollama" });
  };
  const done = go().then(
    () => {
      if (e.gen !== gen) return;
      e.phase = "running";
      e.progress = 100;
      say(e, "Friday: ready in Ollama.");
      e.settle?.();
    },
    (err: Error) => {
      if (e.gen !== gen) return;
      e.phase = "failed";
      e.note = err.message;
      say(e, `Friday: ${err.message}`);
      e.settle?.(err);
    },
  );
  if (wait) await done.then(() => waitFor(e, signal));
  return { id, phase: e.phase };
}

async function stopOllama(name: string): Promise<{ id: string; phase: Phase }> {
  const id = `ollama:${name}`;
  await fetch(`${OLLAMA()}/api/generate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: name, keep_alive: 0 }), signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const e = entries.get(id);
  if (e) {
    e.gen++;
    e.phase = "stopped";
    e.settle?.(new Error("It was stopped."));
    say(e, "Friday: unloaded from Ollama.");
  }
  return { id, phase: "stopped" };
}

// ── Use it, show it, remove it ────────────────────────────────────────────────

/**
 * The own model to pick in a session for a row: one Friday runs (started first, and waited for, when `start`), or a server
 * Friday didn't start (added to your models as it is, once).
 */
export async function useLocal(p: { id: string; start?: boolean; signal?: AbortSignal }): Promise<{ ownId: string }> {
  if (p.id.startsWith("outside:")) {
    const port = Number(p.id.slice(8));
    const o = (await outsideServers()).find((x) => x.port === port);
    if (!o) throw new Error(`Nothing answers on :${port} any more.`);
    const baseUrl = o.kind === "ollama" ? "http://localhost:11434/v1" : `http://localhost:${port}/v1`;
    const model = o.models[0] ?? "default";
    const have = (await listOwnModels()).models.find((m) => m.baseUrl === baseUrl && m.model === model);
    if (have) return { ownId: have.id };
    const saved = await saveOwnModel({ baseUrl, model, name: path.basename(model).replace(/\.gguf$/i, ""), provider: o.kind === "server" ? "custom" : o.kind });
    return { ownId: saved.model.id };
  }
  // A file another server runs: that one.
  const row = (await listLocal()).rows.find((r) => r.id === p.id);
  if (row?.outside && row.port) {
    const o = (await outsideServers()).find((x) => x.port === row.port);
    const baseUrl = `http://localhost:${row.port}/v1`;
    const model = o?.models[0] ?? row.name;
    const have = (await listOwnModels()).models.find((m) => m.baseUrl === baseUrl && m.model === model);
    if (have) return { ownId: have.id };
    return { ownId: (await saveOwnModel({ baseUrl, model, name: row.name, provider: "llamacpp" })).model.id };
  }
  if (p.start !== false) await startLocal({ id: p.id, wait: true, ...(p.signal ? { signal: p.signal } : {}) });
  const m = await launchedModel(p.id);
  if (m) return { ownId: m.id };
  // Never started yet and not asked to: made one of your models now, at the port it will get, so it can be picked and started on use.
  const f = (await files()).find((x) => x.id === p.id);
  if (!f) throw new Error("That model file isn't here any more.");
  const made = await upsertLaunched({ launch: f.id, name: f.name, baseUrl: `http://127.0.0.1:${(await loadPrefs()).opts[f.id]?.port ?? 8081}/v1`, model: f.name, provider: "llamacpp" });
  return { ownId: made.id };
}

/** The file in Finder (or Explorer, or the file manager on Linux). */
export async function revealLocal(p: { id: string }): Promise<{ ok: true }> {
  const f = (await files()).find((x) => x.id === p.id);
  if (!f) throw new Error("That model file isn't here any more.");
  if (process.platform === "darwin") await run("open", ["-R", f.path]);
  else if (process.platform === "win32") await run("explorer", [`/select,${f.path}`]);
  else await run("xdg-open", [path.dirname(f.path)]);
  return { ok: true };
}

/**
 * The file deleted, after the person said yes on the page (it asks first, always): every part of a split model, and what a
 * Hugging Face snapshot link points at. Only a file in one of the places Friday looks, and never one that is running.
 */
export async function removeLocal(p: { id: string }): Promise<{ ok: true; freed: number }> {
  const f = (await files(true)).find((x) => x.id === p.id);
  if (!f) throw new Error("That model file isn't here any more.");
  const e = entries.get(f.id);
  if (e && (e.phase === "running" || e.phase === "starting")) throw new Error("Stop it first.");
  const real = await realpath(f.path).catch(() => f.path);
  if ((await outsideServers()).some((o) => o.modelPath === f.path || o.modelPath === real)) throw new Error("Another server is running it. Stop that server first.");
  const inside = modelDirs().some((d) => !path.relative(path.resolve(d.dir), path.resolve(f.path)).startsWith(".."));
  if (!inside) throw new Error("Friday only removes model files in the folders it looks in.");
  for (const part of await partsOf(f.path)) {
    const target = await linkTarget(part);
    await rm(part, { force: true });
    if (target) await rm(target, { force: true });
  }
  filesCache = null;
  entries.delete(f.id);
  return { ok: true, freed: f.bytes };
}

/** Files found again now: after a download, or the person's Refresh. */
export const refreshFiles = () => void (filesCache = null);

/** For the tests: everything Friday started here, stopped. */
export async function stopAllLocal(): Promise<void> {
  await Promise.all([...entries.values()].filter((e) => e.phase === "running" || e.phase === "starting").map((e) => stopLocal({ id: e.id })));
}

// A step sent to a model Friday runs while it's stopped starts it and waits (own-models.ts ownComplete).
onLaunchNeeded(async (launch, signal) => {
  const e = entries.get(launch);
  if (e?.phase === "running" && e.port) return launch.startsWith("ollama:") ? null : `http://127.0.0.1:${e.port}/v1`;
  await startLocal({ id: launch, wait: true, force: true, ...(signal ? { signal } : {}) });
  const now = entries.get(launch);
  return now?.port && !launch.startsWith("ollama:") ? `http://127.0.0.1:${now.port}/v1` : null;
});
