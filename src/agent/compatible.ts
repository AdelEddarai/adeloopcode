import type { ToolCall } from "../types.js";
import { ProviderError, type ChatMessage, type Completion, type CompletionRequest, type LLM } from "./llm.js";
import { estimateTokens, SseReader, textToolCalls, ThinkSplitter, toolsAsText } from "./stream.js";

/**
 * Any server that speaks the OpenAI chat format: somebody's own key at OpenAI, Anthropic, Google, Groq…, or a model running
 * on their computer (Ollama, LM Studio, llama.cpp, vLLM). Your own models are called through this (runner/own-models.ts), and it
 * sends only what every such server takes: the model, the conversation, the tools, a stream. The key, when there is one, goes to
 * that server and nowhere else.
 *
 * Made to hold up against servers on somebody's own computer (Arun, 2026-12-04: "improve local model stability and performance"):
 *  - a server that goes quiet is given up on, not waited on for ten minutes: no first word within a time that grows with the
 *    prompt (a local model reads a long one slowly before it writes anything), or nothing more for a while once it has begun,
 *    and the step is sent again; after that the person is told the model didn't answer, in those words;
 *  - a dropped connection, a server restarting and a "busy, try later" are sent again with growing waits; Stop ends the request
 *    itself, not only the waiting for it;
 *  - the stream is read whatever way it was cut (stream.ts), and a server that answered with one JSON body instead is read too;
 *  - thinking written as <think>…</think> is passed on as thinking, and tool calls written into the text are read as calls;
 *  - a server that refuses tools as a field gets them in the instructions instead, and one that refuses stream_options doesn't
 *    get it again; both remembered for as long as Friday runs;
 *  - a server that sends no usage gets an estimate, marked as one.
 */
export interface CompatibleOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  /** Ollama: kept loaded this long between steps, so the next one doesn't wait for the model to load again. */
  keepAlive?: string;
  /** How long, in ms, the first word may take for a short prompt; more is allowed per token of a longer one. */
  firstWordMs?: number;
  /** How long, in ms, a stream that has begun may go quiet. */
  quietMs?: number;
  /** How many more times a server nothing answers at is tried (3): none for Test, which should say so at once. */
  unreachableRetries?: number;
}

/** What a server was found to refuse, by endpoint and model, for as long as Friday runs. */
const quirks = new Map<string, { noStreamOptions?: boolean; toolsInText?: boolean }>();
/** For tests: forget what servers were found to refuse. */
export const forgetQuirks = () => quirks.clear();

export class CompatibleLLM implements LLM {
  private readonly endpoint: string;
  constructor(private o: CompatibleOptions) {
    this.endpoint = `${o.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  }

  async complete(req: CompletionRequest): Promise<Completion> {
    const key = `${this.endpoint}|${this.o.model}`;
    const q = quirks.get(key) ?? {};
    quirks.set(key, q);
    const promptChars = req.system.length + JSON.stringify(req.messages).length + (req.tools.length ? JSON.stringify(req.tools).length : 0);
    const firstWord = envMs("FRIDAY_OWN_MODEL_FIRST_WORD_MS") ?? this.o.firstWordMs ?? FIRST_WORD_MS;
    // A local model reads its prompt before it writes: about 25 ms a token allowed on top (8k tokens, three and a half minutes),
    // up to nine minutes in all, inside the ten a call through the runner gets.
    const firstLimit = Math.min(firstWord + estimateTokens(promptChars) * (envMs("FRIDAY_OWN_MODEL_PER_TOKEN_MS") ?? 25), 9 * 60_000);
    const quietLimit = envMs("FRIDAY_OWN_MODEL_QUIET_MS") ?? this.o.quietMs ?? QUIET_MS;
    let stalls = 0;
    let unreachable = 0;
    let failed = 0;
    for (let attempt = 0; ; attempt++) {
      if (req.signal.aborted) throw new ProviderError(499, "Stopped.");
      const textMode = !!q.toolsInText && req.tools.length > 0;
      const body = JSON.stringify({
        model: this.o.model,
        messages: textMode ? [{ role: "system", content: `${req.system}\n\n${toolsAsText(req.tools)}` }, ...asTextCalls(req.messages)] : [{ role: "system", content: req.system }, ...req.messages],
        ...(req.tools.length && !textMode ? { tools: req.tools } : {}),
        stream: true,
        ...(q.noStreamOptions ? {} : { stream_options: { include_usage: true } }),
        ...(this.o.keepAlive ? { keep_alive: this.o.keepAlive } : {}),
      });
      // This attempt's own stop: the run's Stop, or a server gone quiet.
      const ctl = new AbortController();
      const stop = () => ctl.abort();
      req.signal.addEventListener("abort", stop, { once: true });
      let quiet = false;
      let timer = setTimeout(() => ((quiet = true), ctl.abort()), firstLimit);
      const heard = () => {
        clearTimeout(timer);
        timer = setTimeout(() => ((quiet = true), ctl.abort()), quietLimit);
      };
      try {
        let res: Response;
        try {
          res = await fetch(this.endpoint, { method: "POST", signal: ctl.signal, headers: { "Content-Type": "application/json", ...(this.o.apiKey ? { Authorization: `Bearer ${this.o.apiKey}` } : {}) }, body });
        } catch (e) {
          throw quiet ? new Quiet() : req.signal.aborted ? new ProviderError(499, "Stopped.") : new Unreachable(e);
        }
        if (!res.ok || !res.body) {
          const words = await errorText(res);
          // Refused for something it doesn't take: sent again at once without it, and not sent it again.
          if (res.status >= 400 && res.status < 500 && !q.noStreamOptions && /stream_options/i.test(words)) {
            q.noStreamOptions = true;
            attempt--;
            continue;
          }
          if (res.status >= 400 && res.status < 500 && req.tools.length && !q.toolsInText && TOOLS_REFUSED.test(words)) {
            q.toolsInText = true;
            attempt--;
            continue;
          }
          const err = new ProviderError(res.status, words);
          if (!RETRYABLE.has(res.status) || failed >= RETRIES) throw err;
          failed++;
          const after = Number(res.headers.get("retry-after"));
          await sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, MAX_WAIT_MS) : backoff(failed), req.signal);
          continue;
        }
        heard();
        const got = await this.read(res, req, heard).catch((e: unknown) => {
          throw quiet ? new Quiet() : req.signal.aborted ? new ProviderError(499, "Stopped.") : e;
        });
        if (!got.usage) got.usage = { prompt: estimateTokens(promptChars), completion: estimateTokens(got.text.length + JSON.stringify(got.toolCalls).length), total: 0, estimated: true };
        if (got.usage.estimated) got.usage.total = got.usage.prompt + got.usage.completion;
        return { ...got, model: req.model || this.o.model };
      } catch (e) {
        if (req.signal.aborted) throw new ProviderError(499, "Stopped.");
        if (e instanceof Quiet) {
          // Gone quiet: once more, then said plainly.
          if (++stalls > STALL_RETRIES) throw new ProviderError(504, `The model didn't answer for ${Math.round((attempt === 0 ? firstLimit : quietLimit) / 1000)} seconds, so Friday stopped waiting after ${stalls} tries. Check that its server is still running and isn't busy with another request, then try again.`);
          continue;
        }
        if (e instanceof Unreachable) {
          // Nothing answered: a server restarting, or one that isn't running. A few tries, then said.
          // Said with its cause kept, so the runner can name the server ("Is Ollama running?", runner/own-models.ts unreachable).
          if (++unreachable > (this.o.unreachableRetries ?? RETRIES)) throw Object.assign(new ProviderError(503, `Nothing answered at ${hostOf(this.endpoint)}${e.code ? ` (${e.code})` : ""}. Is the model's server running?`), { cause: { code: e.code ?? "ECONNREFUSED" } });
          await sleep(backoff(unreachable), req.signal);
          continue;
        }
        // A stream that broke after it had begun: an error event of the retryable kind, or the connection dropped.
        const transient = (e instanceof ProviderError && RETRYABLE.has(e.status)) || (e instanceof TypeError && /terminated|socket|network|fetch failed/i.test(e.message)) || (e as { code?: string }).code === "ECONNRESET";
        if (!transient || failed >= RETRIES) throw e instanceof ProviderError ? e : new ProviderError(502, `The model's server broke off its answer: ${(e as Error).message || String(e)}`);
        failed++;
        await sleep(backoff(failed), req.signal);
      } finally {
        clearTimeout(timer);
        req.signal.removeEventListener("abort", stop);
        // Whatever ended this attempt, its request ends with it: no answer left streaming to nobody.
        ctl.abort();
      }
    }
  }

  /** One response read to its end: a stream, or a whole JSON answer from a server that doesn't stream. */
  private async read(res: Response, req: CompletionRequest, heard: () => void): Promise<Omit<Completion, "model">> {
    let text = "";
    let finishReason = "";
    let usage: Completion["usage"];
    const calls = new Map<number, ToolCall>();
    const think = new ThinkSplitter(
      (t) => {
        text += t;
        req.onDelta?.(t);
      },
      (t) => req.onReasoning?.(t),
    );
    const take = (j: Record<string, unknown>) => {
      if (j.error) {
        const e = j.error as { code?: unknown; message?: unknown } | string;
        const status = typeof e === "object" ? Number(e.code) || 500 : 500;
        throw new ProviderError(status, typeof e === "object" ? String(e.message ?? JSON.stringify(e)) : String(e));
      }
      // The usage chunk has no choices, so it is read before those are skipped.
      const u = j.usage as Record<string, unknown> | undefined;
      if (u && (Number(u.prompt_tokens) || Number(u.completion_tokens)))
        usage = { prompt: Number(u.prompt_tokens) || 0, completion: Number(u.completion_tokens) || 0, total: Number(u.total_tokens) || 0, cached: Number((u.prompt_tokens_details as { cached_tokens?: unknown } | undefined)?.cached_tokens) || 0 };
      const choice = (j.choices as Record<string, unknown>[] | undefined)?.[0];
      if (!choice) return;
      const d = (choice.delta ?? choice.message ?? {}) as Record<string, unknown>;
      if (typeof d.content === "string" && d.content) think.push(d.content);
      // Local servers name a model's thinking differently: Ollama and LM Studio `reasoning_content`, others `reasoning`.
      const thought = typeof d.reasoning === "string" ? d.reasoning : typeof d.reasoning_content === "string" ? d.reasoning_content : "";
      if (thought) req.onReasoning?.(thought);
      for (const [n, tc] of ((d.tool_calls as Record<string, unknown>[] | undefined) ?? []).entries()) {
        const i = typeof tc.index === "number" ? tc.index : n;
        const fn = (tc.function ?? {}) as { name?: unknown; arguments?: unknown };
        const c = calls.get(i) ?? { id: "", name: "", arguments: "" };
        if (typeof tc.id === "string" && tc.id) c.id = tc.id;
        if (typeof fn.name === "string") c.name += fn.name;
        // Some servers send the arguments as an object rather than a string of JSON.
        if (typeof fn.arguments === "string") c.arguments += fn.arguments;
        else if (fn.arguments && typeof fn.arguments === "object") c.arguments += JSON.stringify(fn.arguments);
        calls.set(i, c);
      }
      if (typeof choice.finish_reason === "string" && choice.finish_reason) finishReason = choice.finish_reason;
    };

    if (/application\/json/i.test(res.headers.get("content-type") ?? "")) {
      const j = (await res.json()) as Record<string, unknown>;
      heard();
      take(j);
    } else {
      const sse = new SseReader();
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        heard();
        for (const ev of sse.push(chunk)) take(ev as Record<string, unknown>);
        if (sse.done) break;
      }
      for (const ev of sse.end()) take(ev as Record<string, unknown>);
    }
    think.end();
    let toolCalls = [...calls.entries()].sort(([a], [b]) => a - b).filter(([, c]) => c.name).map(([i, c]) => ({ ...c, arguments: c.arguments || "{}", id: c.id || `call_${i}_${Date.now().toString(36)}` }));
    // No calls in the field, but tools were offered: a model that writes them into its text instead.
    if (!toolCalls.length && req.tools.length) {
      const read = textToolCalls(text, req.tools.map((t) => t.function.name));
      if (read.calls.length) {
        text = read.text;
        toolCalls = read.calls;
        finishReason = "tool_calls";
      }
    }
    return { text, toolCalls, finishReason, ...(usage ? { usage } : {}) };
  }

  search(): Promise<string> {
    return Promise.reject(new ProviderError(400, "Searching the web isn't something this model's server does."));
  }
}

/** What a server says when it won't take tools as a field. */
const TOOLS_REFUSED = /(tools?|function).{0,40}(not supported|does not support|doesn't support|unsupported|requires --jinja|not enabled)|(does not support|doesn't support).{0,20}tools|--jinja/i;

/**
 * The conversation for a server with tools in its instructions: the calls the agent made as the <tool_call> text it was told to
 * write, and their results as messages, since such a server's template has no place for either.
 */
function asTextCalls(messages: ChatMessage[]): unknown[] {
  return messages.map((m) => {
    if (m.role === "assistant" && m.tool_calls?.length) {
      const said = m.tool_calls.map((c) => `<tool_call>{"name": ${JSON.stringify(c.function.name)}, "arguments": ${c.function.arguments || "{}"}}</tool_call>`).join("\n");
      return { role: "assistant", content: `${m.content ?? ""}${m.content ? "\n" : ""}${said}` };
    }
    if (m.role === "tool") return { role: "user", content: `[Tool result for ${m.tool_call_id}]\n${m.content}` };
    return m;
  });
}

class Quiet extends Error {}
class Unreachable extends Error {
  code?: string;
  constructor(e: unknown) {
    super(e instanceof Error ? e.message : String(e));
    this.code = (e as { cause?: { code?: string } })?.cause?.code;
  }
}

const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};
const envMs = (name: string) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : null;
};
const backoff = (n: number) => Math.min(FIRST_WAIT_MS * 2 ** (n - 1), MAX_WAIT_MS) * (envMs("FRIDAY_OWN_MODEL_BACKOFF_SCALE") ?? 1) + Math.random() * 250;

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const RETRIES = 3;
/** Sent again once after going quiet: a stuck slot often frees itself, a dead server doesn't. */
const STALL_RETRIES = 1;
const FIRST_WAIT_MS = 1_200;
const MAX_WAIT_MS = 20_000;
/** The first word, for a short prompt. */
const FIRST_WORD_MS = 45_000;
/** Quiet, once it has begun. */
const QUIET_MS = 90_000;

/** A wait that a cancelled call doesn't have to sit through. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

async function errorText(res: Response): Promise<string> {
  return errorWords(res.status, res.statusText, await res.text().catch(() => ""));
}

/**
 * A refusal in the server's own words, short: a JSON error's message, or an HTML error page's title, never the page itself. A
 * server answering a whole "<!DOCTYPE html>…" page showed it as red text in Your models › Test (Arun, 2026-10-28: "TEST
 * EVERYTHING… EVERY INTERACTION, EVERY VISUAL"); the model list already left HTML out (runner/own-models.ts).
 */
export function errorWords(status: number, statusText: string, body: string): string {
  const plain = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, 300);
  const fallback = `${status}${statusText ? ` ${statusText}` : ""}`;
  try {
    const j = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown; detail?: unknown };
    const said = typeof j.error === "object" && j.error ? j.error.message : (j.error ?? j.message ?? j.detail);
    return said ? plain(String(said)) : plain(body) || fallback;
  } catch {
    if (/^\s*</.test(body)) {
      const title = /<title[^>]*>([^<]*)<\/title>/i.exec(body)?.[1] ?? /<h1[^>]*>([^<]*)<\/h1>/i.exec(body)?.[1] ?? "";
      const t = plain(title.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"'));
      // A page titled only "Error response" says no more than its status does.
      if (!t || /^(an? )?error( response| occurred)?$/i.test(t)) return fallback;
      return t.startsWith(String(status)) ? t : `${fallback}: ${t}`;
    }
    return plain(body) || fallback;
  }
}
