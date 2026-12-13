import { acodeHome } from "../home-dir.js";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { isIPv4 } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import type { Completion, CompletionRequest } from "../agent/llm.js";
import { CompatibleLLM } from "../agent/compatible.js";
import { seesByName } from "../own-vision.js";

/**
 * Your own models: a key at OpenAI, Anthropic, Google, Groq or anywhere else that speaks the OpenAI chat format, or a model running on this computer (Ollama, LM Studio, llama.cpp, vLLM).
 *
 * They live here, on this computer, in a file only this user can read, and ACode's agent reaches them through this
 * computer when somebody picks one: the key goes to the model's own server and nowhere else, ACode's server never holds
 * it, and a local model works because the call starts next to it.
 */

export interface OwnModel {
  id: string;
  name: string;
  /** The server's OpenAI-compatible base, ending before /chat/completions: https://api.openai.com/v1, http://localhost:11434/v1. */
  baseUrl: string;
  /** The model's name at that server: gpt-6.1-sol, claude-sonnet-5-5, llama3.1:8b. */
  model: string;
  apiKey?: string;
  /** Which preset it was made from, for its mark. */
  provider?: string;
  /** It can see pictures, as its owner set it. Unset: guessed from its name (see seesImages). */
  vision?: boolean;
  /**
   * What its owner set for its context (Settings › Your models › Context, runner/own-context.ts): what happens when it fills, the
   * room kept for its reply, and which of their models writes its summaries ("" or absent: the same one).
   */
  ctx?: { whenFull?: "compact" | "ask" | "drop"; reply?: number; summarizer?: string; /** The window ACode fits it to, set by its owner: over what its server says, and for one that says nothing. */ window?: number };
  /**
   * A model file ACode starts itself (Settings › Coding tools › Models › On this computer, local-launch.ts): its file's id. Its
   * address follows the port it was last started on, and a step sent to it while it is stopped starts it first.
   */
  launch?: string;
}
/** What leaves this computer about a model: everything but the key. `sees`: whether it is sent pictures, set or guessed. */
export type OwnModelView = Omit<OwnModel, "apiKey"> & { hasKey: boolean; local: boolean; sees: boolean };

/** Whether an own model is sent pictures (Arun, 2026-10-18: your own models as capable as the tools behind them). */
export const seesImages = (m: Pick<OwnModel, "model" | "vision">): boolean => m.vision ?? seesByName(m.model);

const FILE = () => path.join(acodeHome(), "models.json");

export const isLocalUrl = (u: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(u);
/** This computer, or another on the person's own network by its numbers (a box running Ollama for the house): asked for its window. */
export const isOwnNetwork = (u: string) => isLocalUrl(u) || /^https?:\/\/(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+(:\d+)?(\/|$)/.test(u);

/**
 * The key a saved model may send to `base`: its own, only when `base` is the very address it was saved for (both cleaned the same
 * way). These calls can come over the link from the hosted page; a saved id with another address would otherwise hand the key to
 * whatever that address is, and a gateway that tells accounts apart by path shares its host with other people's.
 */
const keyFor = (had: OwnModel | undefined, base: string) => (had?.apiKey && had.baseUrl === base ? had.apiKey : undefined);

/**
 * A key as a header can carry it: one line of printable characters. One pasted across two lines would be echoed back whole by a
 * failed request. No shortest: a server people run themselves takes whatever key it was started with (LiteLLM's own example is
 * "sk-1234", seven characters), and the server says when a key is wrong. Each refusal says its own reason: a short key was told
 * it had spaces in it (audit e2e, Arun 2026-11-04).
 */
const KEY = /^[\x21-\x7e]+$/;
function checkKey(key: string | undefined): void {
  if (key && /\s/.test(key)) throw new Error("That key has spaces or line breaks in it. Paste it again as one line.");
  if (key && key.length > 500) throw new Error("That's longer than any API key. Paste the key alone.");
  if (key && !KEY.test(key)) throw new Error("That key has characters an API key doesn't. Paste it again as plain text.");
  // What `claude setup-token` prints is a sign-in for Claude Code only; Anthropic refuses it anywhere else, with a 400 that says
  // nothing a person can act on.
  if (key && /^sk-ant-oat/i.test(key)) throw new Error("That's a Claude Code sign-in token, not an API key: it only works inside Claude Code. Create an API key at console.anthropic.com/settings/keys and paste that.");
}
/** An error with any key in it taken out: errors travel to the session and its log, and a key must never go with them. */
function redacted(e: unknown, ...keys: (string | undefined)[]): Error {
  let msg = e instanceof Error ? e.message : String(e);
  // Any key long enough to be one: a three-letter one would take every word it is part of with it, and guards nothing.
  for (const k of keys) if (k && k.length >= 4) msg = msg.split(k).join("[key]");
  return Object.assign(new Error(msg), e instanceof Error && "status" in e ? { status: (e as { status: unknown }).status } : {});
}
const MOVED = "Enter the key again: a saved key only goes to the address it was saved for.";
const view = (m: OwnModel): OwnModelView => ({ id: m.id, name: m.name, baseUrl: m.baseUrl, model: m.model, ...(m.provider ? { provider: m.provider } : {}), ...(m.vision !== undefined ? { vision: m.vision } : {}), ...(m.launch ? { launch: m.launch } : {}), hasKey: !!m.apiKey, local: isLocalUrl(m.baseUrl), sees: seesImages(m) });

async function load(): Promise<OwnModel[]> {
  let raw: string;
  try {
    raw = await readFile(FILE(), "utf8");
  } catch {
    return [];
  }
  // A file that is there but won't read is never taken for an empty one: the next save would wipe every model and key in it.
  let j: { models?: OwnModel[] };
  try {
    j = JSON.parse(raw) as { models?: OwnModel[] };
  } catch {
    throw new Error(`Your models file (${FILE()}) couldn't be read, so nothing was changed. Fix or remove it, then try again.`);
  }
  return Array.isArray(j.models) ? j.models.filter((m) => m && m.id && m.baseUrl && m.model) : [];
}
/** Written whole and then put in place, so a crash or a second save mid-write never leaves half a file. */
async function store(models: OwnModel[]): Promise<void> {
  await mkdir(path.dirname(FILE()), { recursive: true });
  const tmp = `${FILE()}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify({ models }, null, 2), { mode: 0o600 });
  await rename(tmp, FILE());
  await chmod(FILE(), 0o600).catch(() => {});
}


export async function listOwnModels(): Promise<{ models: OwnModelView[] }> {
  return { models: (await load()).map(view) };
}

function cleanUrl(u: string): string {
  const s = u.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    throw new Error("That address doesn't look like a URL. It starts with https:// (or http://localhost for a model on this computer).");
  }
  // Only an address: a name and password in it, or a query, would travel in every error and choose another path for the calls.
  if (url.username || url.password || url.search || url.hash) throw new Error("Give the address alone, with no name, password or ?query in it: the key goes in its own field.");
  // Your own network by its numbers: 10.evil.com is a name on the internet, not a machine on your network.
  const privateIp = isIPv4(url.hostname) && /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && (isLocalUrl(s) || privateIp))) throw new Error("Use https:// for a model on the internet; http:// is only for one on this computer or your own network.");
  return s;
}

/** Add one, or change one: a change that leaves the key out keeps the key it had. */
export async function saveOwnModel(p: { id?: string; name?: string; baseUrl?: string; model?: string; apiKey?: string; provider?: string; vision?: boolean }): Promise<{ model: OwnModelView }> {
  const models = await load();
  const had = p.id ? models.find((m) => m.id === p.id) : undefined;
  if (p.id && !had) throw new Error("That model isn't on this computer any more.");
  const model = (p.model ?? had?.model ?? "").trim().slice(0, 200);
  if (!model) throw new Error("Which model? Its name at that server, like gpt-6.1-sol or llama3.1:8b.");
  const baseUrl = cleanUrl(p.baseUrl ?? had?.baseUrl ?? "");
  checkKey(p.apiKey?.trim());
  // A model moved to another server takes its key along only when that key is given again.
  const kept = p.apiKey?.trim() ? undefined : keyFor(had, baseUrl);
  if (!p.apiKey?.trim() && had?.apiKey && !kept) throw new Error(MOVED);
  const next: OwnModel = {
    id: had?.id ?? randomBytes(4).toString("hex"),
    name: (p.name ?? had?.name ?? "").trim().slice(0, 60) || model,
    baseUrl,
    model,
    ...(p.apiKey?.trim() ? { apiKey: p.apiKey.trim() } : kept ? { apiKey: kept } : {}),
    ...((p.provider ?? had?.provider) ? { provider: (p.provider ?? had?.provider)!.slice(0, 30) } : {}),
    ...((p.vision ?? had?.vision) !== undefined ? { vision: (p.vision ?? had?.vision)! } : {}),
    // A model ACode starts stays one when it is renamed.
    ...(had?.launch ? { launch: had.launch } : {}),
  };
  await store(had ? models.map((m) => (m.id === had.id ? next : m)) : [...models, next].slice(-MAX_OWN_MODELS));
  return { model: view(next) };
}

/** The most kept here: more would be a list nobody picks from. */
export const MAX_OWN_MODELS = 40;

/**
 * Several models of one server at once, ticked from its list (issue #17: a router's couple of hundred, of which someone uses a
 * handful): each saved as Add would, with the same provider, address and key, named after itself, and seen as able to read
 * pictures or not from its name. One already saved for that address is left as it is. Refused whole, never cut short, when they
 * would take the list past its most: past it, the oldest would go without a word.
 */
export async function addOwnModels(p: { baseUrl: string; models: string[]; apiKey?: string; provider?: string; id?: string }): Promise<{ added: OwnModelView[]; skipped: string[] }> {
  const models = await load();
  const baseUrl = cleanUrl(p.baseUrl);
  checkKey(p.apiKey?.trim());
  // More from a server already in use: the key a saved model there has, unless another is given (issue #17's follow-up). Only to
  // the very address it was saved for, as everywhere here.
  const had = p.id ? models.find((m) => m.id === p.id) : undefined;
  if (p.id && !had) throw new Error("That model isn't on this computer any more.");
  const apiKey = p.apiKey?.trim() || keyFor(had, baseUrl);
  if (!p.apiKey?.trim() && had?.apiKey && !apiKey) throw new Error(MOVED);
  const picked = [...new Set(p.models.map((m) => m.trim().slice(0, 200)).filter(Boolean))];
  if (!picked.length) throw new Error("Tick the models to add.");
  const saved = new Set(models.filter((m) => m.baseUrl === baseUrl).map((m) => m.model));
  const fresh = picked.filter((m) => !saved.has(m));
  const room = Math.max(0, MAX_OWN_MODELS - models.length);
  if (fresh.length > room) {
    throw new Error(
      room === 0
        ? `You have ${MAX_OWN_MODELS} models saved, the most ACode keeps. Remove some to add others.`
        : `That's ${fresh.length} new models, and there's room for ${room} more (ACode keeps ${MAX_OWN_MODELS}). Untick ${fresh.length - room}, or remove some saved ones first.`,
    );
  }
  const added: OwnModel[] = fresh.map((model) => ({
    id: randomBytes(4).toString("hex"),
    name: model.slice(0, 60),
    baseUrl,
    model,
    ...(apiKey ? { apiKey } : {}),
    ...(p.provider ? { provider: p.provider.slice(0, 30) } : {}),
  }));
  if (added.length) await store([...models, ...added]);
  return { added: added.map(view), skipped: picked.filter((m) => saved.has(m)) };
}

/**
 * A model ACode started (local-launch.ts), made one of your own models, or brought up to date where it already is: the same id
 * each time it starts, so sessions picked on it keep it, at the address of the port it runs on now.
 */
export async function upsertLaunched(p: { launch: string; name: string; baseUrl: string; model: string; provider?: string; window?: number }): Promise<OwnModelView> {
  const models = await load();
  const had = models.find((m) => m.launch === p.launch);
  const next: OwnModel = {
    ...(had ?? {}),
    id: had?.id ?? randomBytes(4).toString("hex"),
    name: had?.name ?? p.name.slice(0, 60),
    baseUrl: p.baseUrl,
    model: p.model.slice(0, 200),
    provider: p.provider ?? "llamacpp",
    launch: p.launch,
  };
  await store(had ? models.map((m) => (m === had ? next : m)) : [...models, next].slice(-MAX_OWN_MODELS));
  return view(next);
}
/** The own model a started file is, if it has been made one. */
export const launchedModel = async (launch: string): Promise<OwnModelView | undefined> => {
  const m = (await load()).find((x) => x.launch === launch);
  return m ? view(m) : undefined;
};

/**
 * Starts a model ACode runs itself before a step is sent to it (local-launch.ts sets it): a session picked on a model that has
 * since been stopped starts it again and waits for it, rather than failing with nothing at its address.
 */
let ensureLaunched: ((launch: string, signal?: AbortSignal) => Promise<string | null>) | null = null;
export const onLaunchNeeded = (f: typeof ensureLaunched) => void (ensureLaunched = f);

export async function removeOwnModel(p: { id: string }): Promise<{ ok: true }> {
  await store((await load()).filter((m) => m.id !== p.id));
  return { ok: true };
}

/** The models a server offers, from its /models list: what to pick from instead of typing a name. */
/** A server that didn't answer at all, said as List models says it, never Node's bare "fetch failed". */
function unreachable(base: string, e: Error & { cause?: { code?: string } }): Error {
  if (!isLocalUrl(base)) return new Error(`Couldn't reach ${base}${e.cause?.code ? ` (${e.cause.code})` : ""}.`);
  // "Nothing answered at localhost:11434. Is Ollama running?": the server by name where its address is one of the known ones
  // (audit REST-15).
  const name = LOCAL.find((s) => cleanUrl(s.baseUrl) === base)?.name;
  let at = base;
  try {
    at = new URL(base).host;
  } catch {
    // As given.
  }
  return new Error(`Nothing answered at ${at}. Is ${name ?? "the model server"} running?`);
}
/** Whether a call failed before any server answered: refused, not found, timed out on the way. */
export const noAnswer = (e: unknown): e is Error & { cause?: { code?: string } } => e instanceof Error && (/^fetch failed$/i.test(e.message) || /^Nothing answered at /.test(e.message) || /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|UND_ERR_\w+)$/.test(String((e as { cause?: { code?: string } }).cause?.code ?? "")));

/**
 * The server's own words for why it refused, as ": “…”" (or nothing), so a refusal can be acted on ("invalid x-api-key", "credit
 * balance is too low") rather than guessed at from a number. Never with a key in them: the callers redact, as a careless server
 * says it back.
 */
async function reasonOf(r: Response): Promise<string> {
  const said = await r.text().catch(() => "");
  let why = "";
  try {
    const j = JSON.parse(said) as { error?: { message?: string } | string; message?: string; detail?: string };
    why = String((typeof j.error === "object" ? j.error?.message : j.error) ?? j.message ?? j.detail ?? "");
  } catch {
    why = /^\s*</.test(said) ? "" : said;
  }
  why = why.replace(/\s+/g, " ").trim().slice(0, 200);
  return why ? `: “${why}”` : "";
}

export async function discoverModels(p: { baseUrl: string; apiKey?: string; id?: string }): Promise<{ models: string[] }> {
  const had = p.id ? (await load()).find((m) => m.id === p.id) : undefined;
  const base = cleanUrl(p.baseUrl || had?.baseUrl || "");
  checkKey(p.apiKey?.trim());
  const key = p.apiKey?.trim() || keyFor(had, base);
  if (!p.apiKey?.trim() && had?.apiKey && !key) throw new Error(MOVED);
  // Anthropic's list wants its own headers; everyone else's the OpenAI one.
  const anthropic = /(^|\.)anthropic\.com$/i.test(new URL(base).hostname);
  const headers: Record<string, string> = !key ? {} : anthropic ? { "x-api-key": key, "anthropic-version": "2023-06-01" } : { Authorization: `Bearer ${key}` };
  // Never followed elsewhere: a redirect to another host would carry the key there (Anthropic's header isn't dropped on the way).
  const r = await fetch(`${base}/models`, { headers, redirect: "error", signal: AbortSignal.timeout(8000) }).catch((e: Error & { cause?: { code?: string } }) => {
    throw redacted(unreachable(base, e), key);
  });
  if (!r.ok) {
    const reason = await reasonOf(r);
    if (r.status === 401 || r.status === 403) throw redacted(new Error(`That server didn't accept the key${reason}.`), key);
    throw redacted(new Error(`That server answered ${r.status} for its model list${reason}. You can still type the model's name.`), key);
  }
  const j = (await r.json().catch(() => ({}))) as { data?: { id?: string }[]; models?: { id?: string; name?: string }[] };
  // Google's ids come as "models/gemini-…", which its chat endpoint takes without the prefix.
  const ids = [...(j.data ?? []), ...(j.models ?? [])].map((m) => String(m.id ?? (m as { name?: string }).name ?? "").replace(/^models\//, "")).filter(Boolean);
  return { models: [...new Set(ids)].sort().slice(0, 400) };
}

/** The model servers people run on their own computer, at the addresses they listen on unless told otherwise. */
const LOCAL = [
  { provider: "ollama", name: "Ollama", baseUrl: "http://localhost:11434/v1" },
  { provider: "lmstudio", name: "LM Studio", baseUrl: "http://localhost:1234/v1" },
  { provider: "llamacpp", name: "llama.cpp", baseUrl: "http://localhost:8080/v1" },
  { provider: "vllm", name: "vLLM", baseUrl: "http://localhost:8000/v1" },
];
/** Which of those are running here now, and what models each has. Quick: a server that isn't there doesn't answer at all. */
export async function detectLocal(): Promise<{ servers: { provider: string; name: string; baseUrl: string; models: string[] }[] }> {
  const found = await Promise.all(
    LOCAL.map(async (s) => {
      try {
        const r = await fetch(`${s.baseUrl}/models`, { signal: AbortSignal.timeout(900) });
        if (!r.ok) return null;
        const j = (await r.json()) as { data?: { id?: string }[] };
        return { ...s, models: (j.data ?? []).map((m) => String(m.id ?? "")).filter(Boolean).slice(0, 200) };
      } catch {
        return null;
      }
    }),
  );
  return { servers: found.filter((s): s is NonNullable<typeof s> => !!s) };
}

/**
 * The client for a saved model: the same in every edition (agent/compatible.ts), so a local server is read, timed and retried one
 * way wherever ACode runs. Ollama is asked to keep the model loaded between steps: unloaded after its default five minutes, the
 * next step waited for the whole model to load again.
 */
const clientFor = (m: OwnModel, quick = false) => new CompatibleLLM({ baseUrl: m.baseUrl, model: m.model, ...(m.apiKey ? { apiKey: m.apiKey } : {}), ...(isOllama(m) ? { keepAlive: "30m" } : {}), ...(quick ? { unreachableRetries: 0 } : {}) });
const isOllama = (m: OwnModel) => m.provider === "ollama" || (isLocalUrl(m.baseUrl) && /:11434(\/|$)/.test(m.baseUrl));
async function find(id: string): Promise<OwnModel> {
  const m = (await load()).find((x) => x.id === id);
  if (!m) throw new Error("That model isn't set up on this computer any more. Pick another, or add it again in Settings › Your models.");
  return m;
}

/** One call to an own model: what ACode's agent asks of it, step by step, from wherever the session is. */
export async function ownComplete(
  p: { id: string; system: string; messages: CompletionRequest["messages"]; tools: CompletionRequest["tools"]; reasoningEffort?: string; timeoutMs?: number; signal?: AbortSignal; /** Test: nothing at the address is said at once, not tried again. */ quick?: boolean },
  on: { delta?: (t: string) => void; reasoning?: (t: string) => void } = {},
): Promise<Completion> {
  let m = await find(p.id);
  // One ACode starts itself: started first when it isn't running, at the port it gets.
  if (m.launch && ensureLaunched) {
    const base = await ensureLaunched(m.launch, p.signal);
    if (base && base !== m.baseUrl) m = { ...m, baseUrl: base };
  }
  // Stopped by the session when it runs on this computer (`signal`, from local-api's llm.complete); through the link from elsewhere
  // only the overall limit ends it. A model that goes quiet is given up on long before that (compatible.ts).
  const limit = AbortSignal.timeout(p.timeoutMs ?? 10 * 60_000);
  return clientFor(m, p.quick)
    .complete({
    system: p.system,
    messages: p.messages,
    tools: p.tools ?? [],
    signal: p.signal ? AbortSignal.any([p.signal, limit]) : limit,
    ...(p.reasoningEffort ? { reasoningEffort: p.reasoningEffort } : {}),
      onDelta: on.delta,
      onReasoning: on.reasoning,
    })
    // What goes back to the session, and into its log, never carries the key; nothing at its address is said by the server's name.
    .catch((e: unknown) => {
      throw redacted(noAnswer(e) ? Object.assign(unreachable(cleanUrl(m.baseUrl), e), { status: 503 }) : e, m.apiKey);
    });
}

/**
 * How many tokens an own model's server keeps for one request (its context window), asked of the server itself (agent/window.ts,
 * handoff HANDOFF-local-models-2026-11-28): llama.cpp's /props (per model in router mode), Ollama's /api/show (num_ctx when set,
 * else the model's own length), LM Studio's /api/v0/models (the length it's loaded with). Only for a server on this computer;
 * a hosted key answers null, and its window is read from an overflow error instead. Never more than a couple of seconds.
 */
export async function ownWindow(p: { id: string }): Promise<{ window: number | null; server: string | null; whenFull?: string; reply?: number; summarizer?: string }> {
  const m = (await load()).find((x) => x.id === p.id);
  const prefs = { ...(m?.ctx?.whenFull ? { whenFull: m.ctx.whenFull } : {}), ...(m?.ctx?.reply ? { reply: m.ctx.reply } : {}), ...(m?.ctx?.summarizer ? { summarizer: m.ctx.summarizer } : {}) };
  const asked = await windowOf(m);
  // The owner's own figure wins: a hosted key's window nobody can ask, or a server that says more than it really keeps.
  return { ...asked, ...(m?.ctx?.window ? { window: m.ctx.window } : {}), ...prefs };
}

/** The server's own figure for a saved model's window, and which kind of server said it. */
export async function windowOf(m: OwnModel | undefined): Promise<{ window: number | null; server: string | null }> {
  if (!m || !isOwnNetwork(m.baseUrl)) return { window: null, server: null };
  const origin = cleanUrl(m.baseUrl).replace(/\/v1$/, "");
  const get = async (url: string, init?: RequestInit) => {
    const r = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(2_000) }).catch(() => null);
    return r?.ok ? ((await r.json().catch(() => null)) as Record<string, unknown> | null) : null;
  };
  const n = (v: unknown) => (typeof v === "number" && v > 0 ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);
  // Only the server it was saved as, or the one its usual port says: a server of another kind is never sent requests it doesn't
  // know (its window comes from an overflow error instead, agent/window.ts).
  const port = new URL(origin).port;
  const kind = m.provider === "llamacpp" || m.provider === "ollama" || m.provider === "lmstudio" ? m.provider : port === "8080" ? "llamacpp" : port === "11434" ? "ollama" : port === "1234" ? "lmstudio" : null;
  for (const kind_ of kind ? [kind] : []) {
    const kind = kind_;
    if (kind === "llamacpp") {
      // Router mode answers per model; a single server ignores the parameter.
      const j = await get(`${origin}/props?model=${encodeURIComponent(m.model)}`);
      const w = n(j?.n_ctx) ?? n((j?.default_generation_settings as Record<string, unknown> | undefined)?.n_ctx);
      if (w) return { window: w, server: "llamacpp" };
    } else if (kind === "lmstudio") {
      const j = await get(`${origin}/api/v0/models/${encodeURIComponent(m.model)}`);
      const w = n(j?.loaded_context_length) ?? n(j?.max_context_length);
      if (w) return { window: w, server: "lmstudio" };
    } else {
      // Loaded, it runs at the context Ollama gave it, OLLAMA_CONTEXT_LENGTH included, which /api/show can't see (ACode's own advice
      // is to set it, and it kept assuming 4096 after): /api/ps says it.
      const ps = await get(`${origin}/api/ps`);
      const loaded = (Array.isArray(ps?.models) ? (ps.models as Record<string, unknown>[]) : []).find((x) => x.name === m.model || x.model === m.model || String(x.name ?? "").replace(/:latest$/, "") === m.model.replace(/:latest$/, ""));
      if (loaded && n(loaded.context_length)) return { window: n(loaded.context_length)!, server: "ollama" };
      const j = await get(`${origin}/api/show`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: m.model }) });
      if (!j) continue;
      const set = /\bnum_ctx\s+(\d+)/.exec(typeof j.parameters === "string" ? j.parameters : "");
      const info = (j.model_info ?? {}) as Record<string, unknown>;
      const own = Object.entries(info).find(([k]) => k.endsWith(".context_length"))?.[1];
      // Ollama runs a model at its num_ctx, 2048 to 4096 by default whatever the model takes, so that one is the window.
      const w = (set ? Number(set[1]) : null) ?? (n(own) ? Math.min(n(own)!, 4096) : null);
      if (w) return { window: w, server: "ollama" };
    }
  }
  // Any other server, or one of those on a port of its own: its model list, which most say the window in. llama.cpp's meta.n_ctx (the
  // size it runs at, verified against llama-server b12774), vLLM's max_model_len, LM Studio's loaded or max context length, and the
  // context_length others use. A server whose kind is known isn't asked again here when it already answered above.
  const list = await get(`${cleanUrl(m.baseUrl)}/models`);
  const entry = ((Array.isArray(list?.data) ? list.data : []) as Record<string, unknown>[]).find((x) => x.id === m.model || (Array.isArray(x.aliases) && x.aliases.includes(m.model)));
  if (entry) {
    const meta = (entry.meta ?? {}) as Record<string, unknown>;
    const w = n(meta.n_ctx) ?? n(entry.max_model_len) ?? n(entry.loaded_context_length) ?? n(entry.context_length) ?? n(entry.max_context_length);
    if (w) return { window: w, server: n(meta.n_ctx) ? "llamacpp" : kind };
  }
  return { window: null, server: null };
}

/** One saved model, or undefined (runner/own-context.ts). */
export const ownModelById = async (id: string): Promise<OwnModel | undefined> => (await load()).find((x) => x.id === id);
/** One saved model's context choices, changed and kept (runner/own-context.ts). */
export async function setOwnContext(id: string, ctx: NonNullable<OwnModel["ctx"]>): Promise<void> {
  const all = await load();
  const m = all.find((x) => x.id === id);
  if (!m) throw new Error("That model isn't set up on this computer any more.");
  m.ctx = { ...m.ctx, ...ctx };
  await store(all);
}
/** Its server's address without the trailing /v1. */
export const serverOrigin = (m: OwnModel) => cleanUrl(m.baseUrl).replace(/\/v1$/, "");

/** Whether ACode's agent may send this model the pictures attached to a step. An unknown id is no. */
export async function ownVision(p: { id: string }): Promise<{ vision: boolean }> {
  const m = (await load()).find((x) => x.id === p.id);
  return { vision: !!m && seesImages(m) };
}

/**
 * Speech made into words on one of your own servers (voice input's "With your own key", client/voice.ts): the recording, sent to
 * the OpenAI-compatible /audio/transcriptions of the server a saved model is on, with that model's key, and the text back.
 * OpenAI, Groq and the servers people run themselves all answer it. The key goes to that server only and never to the page; the
 * audio goes nowhere else.
 */
export async function ownTranscribe(p: { id: string; model: string; audio: Uint8Array; type: string; language?: string; prompt?: string }): Promise<{ text: string }> {
  const m = await find(p.id);
  const base = cleanUrl(m.baseUrl);
  const model = p.model.trim().slice(0, 200);
  if (!model) throw new Error("Pick the speech model in Settings › General › Voice.");
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(p.audio)], { type: p.type || "audio/wav" }), p.type === "audio/webm" ? "speech.webm" : "speech.wav");
  form.set("model", model);
  form.set("response_format", "json");
  if (p.language && /^[a-z]{2,3}$/.test(p.language)) form.set("language", p.language);
  // What came before, for the words a coding session uses (Whisper reads a prompt as the text before this): its last part.
  if (p.prompt?.trim()) form.set("prompt", p.prompt.trim().slice(-800));
  // Never followed elsewhere: a redirect to another host would carry the key there.
  const r = await fetch(`${base}/audio/transcriptions`, { method: "POST", headers: m.apiKey ? { Authorization: `Bearer ${m.apiKey}` } : {}, body: form, redirect: "error", signal: AbortSignal.timeout(120_000) }).catch((e: Error & { cause?: { code?: string } }) => {
    throw redacted(noAnswer(e) ? unreachable(base, e) : e, m.apiKey);
  });
  if (!r.ok) {
    const reason = await reasonOf(r);
    if (r.status === 401 || r.status === 403) throw redacted(new Error(`${m.name}'s server didn't accept the key${reason}.`), m.apiKey);
    if (r.status === 404) throw redacted(new Error(`${m.name}'s server has no speech-to-text${reason}. Pick another in Settings › General › Voice.`), m.apiKey);
    throw redacted(new Error(`${m.name}'s server answered ${r.status}${reason}.`), m.apiKey);
  }
  const j = (await r.json().catch(() => ({}))) as { text?: unknown };
  return { text: typeof j.text === "string" ? j.text.trim() : "" };
}

/** Does it answer? A short question, with how long it took. */
export async function testOwnModel(p: { id: string }): Promise<{ ok: true; ms: number; reply: string }> {
  const start = Date.now();
  const m = await find(p.id);
  // Nothing at its address: the words List models uses, not "fetch failed" (audit REST-7, Arun 2026-11-04).
  const r = await ownComplete({ id: p.id, system: "Answer in one word.", messages: [{ role: "user", content: "Say OK." }], tools: [], timeoutMs: 60_000, quick: true }).catch((e: unknown) => {
    throw noAnswer(e) ? unreachable(cleanUrl(m.baseUrl), e) : e;
  });
  return { ok: true, ms: Date.now() - start, reply: r.text.trim().slice(0, 80) };
}
