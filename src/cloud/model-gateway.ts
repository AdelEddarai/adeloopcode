import { ProviderError, type Completion, type CompletionRequest, type LLM } from "../agent/llm.js";
import type { ToolCall } from "../types.js";

/**
 * The hosted model lane for signed-in cloud users (M6): one OpenAI-compatible
 * endpoint behind the brain, on the deployment's key. Signed-in users get
 * Friday's own model without bringing a key of their own; there are no
 * user quotas or payments in the MVP (pacing/billing arrives with the paid
 * phase) — the deployment's provider free tier is the only ceiling.
 *
 * Default endpoint: Google Gemini's OpenAI-compatible API (free tier, no
 * card). Any OpenAI-compatible base works via env (OpenRouter free models,
 * a local Ollama/LM Studio, ...). Off unless ACODE_MODEL_API_KEY is set —
 * main.ts falls back to NO_MODELS, whose message says exactly that.
 */
export interface ModelGatewayConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

const DEFAULT_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
const DEFAULT_MODEL = "gemini-2.5-flash";

/** The gateway from env, or null when no key is configured (models stay off). */
export function modelGatewayFromEnv(env: NodeJS.ProcessEnv = process.env): LLM | null {
  const apiKey = env.ACODE_MODEL_API_KEY?.trim();
  if (!apiKey) return null;
  return new ModelGateway({
    apiKey,
    baseUrl: (env.ACODE_MODEL_BASE_URL?.trim() || DEFAULT_BASE).replace(/\/+$/, ""),
    model: env.ACODE_MODEL_NAME?.trim() || DEFAULT_MODEL,
  });
}

interface WireToolCall {
  id?: unknown;
  function?: { name?: unknown; arguments?: unknown };
}

const asText = (v: unknown): string => (typeof v === "string" ? v : "");

function toToolCalls(list: unknown): ToolCall[] {
  if (!Array.isArray(list)) return [];
  const out: ToolCall[] = [];
  for (const tc of list as WireToolCall[]) {
    const name = typeof tc?.function?.name === "string" ? tc.function.name : "";
    if (!name) continue;
    out.push({
      id: typeof tc.id === "string" && tc.id ? tc.id : `call_${out.length}`,
      name,
      arguments: typeof tc.function?.arguments === "string" ? tc.function.arguments : "",
    });
  }
  return out;
}

function toUsage(u: unknown): Completion["usage"] {
  if (!u || typeof u !== "object") return undefined;
  const o = u as { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown };
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const prompt = num(o.prompt_tokens);
  const completion = num(o.completion_tokens);
  return { prompt, completion, total: num(o.total_tokens) || prompt + completion };
}

export class ModelGateway implements LLM {
  constructor(
    private cfg: ModelGatewayConfig,
    private fetchFn: typeof fetch = fetch,
  ) {}

  info(): Promise<{ model: string; free: boolean; configured: boolean; creditsRemaining: number | null }> {
    return Promise.resolve({ model: this.cfg.model, free: true, configured: true, creditsRemaining: null });
  }

  supportsImages(): Promise<boolean> {
    return Promise.resolve(false);
  }

  search(_query: string, _signal: AbortSignal): Promise<string> {
    void _query;
    void _signal;
    return Promise.resolve("Web search isn't configured on this deployment yet. Answer from the code and context you have.");
  }

  async complete(req: CompletionRequest): Promise<Completion> {
    const streaming = typeof req.onDelta === "function" || typeof req.onReasoning === "function";
    const body: Record<string, unknown> = {
      // Clamped to the deployment's model: a per-session override never repoints the owner's key.
      model: this.cfg.model,
      messages: [{ role: "system", content: req.system }, ...req.messages],
      ...(req.tools?.length ? { tools: req.tools } : {}),
      stream: streaming,
      ...(streaming ? { stream_options: { include_usage: true } } : {}),
    };

    let res: Response;
    try {
      res = await this.fetchFn(`${this.cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.cfg.apiKey}` },
        body: JSON.stringify(body),
        signal: req.signal,
      });
    } catch (e) {
      if ((e as Error)?.name === "AbortError") throw e;
      throw new ProviderError(0, `Couldn't reach the model provider: ${(e as Error).message}`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new ProviderError(res.status, `Model provider refused (${res.status}): ${text.slice(0, 300)}`);
    }
    return streaming ? this.readStream(res, req) : this.readOnce(res);
  }

  private async readOnce(res: Response): Promise<Completion> {
    const json = (await res.json().catch(() => null)) as {
      choices?: { message?: { content?: unknown; tool_calls?: unknown }; finish_reason?: unknown }[];
      usage?: unknown;
      model?: unknown;
    } | null;
    const choice = json?.choices?.[0];
    return {
      text: asText(choice?.message?.content),
      toolCalls: toToolCalls(choice?.message?.tool_calls),
      finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : "stop",
      usage: toUsage(json?.usage),
      model: typeof json?.model === "string" ? json.model : this.cfg.model,
    };
  }

  private async readStream(res: Response, req: CompletionRequest): Promise<Completion> {
    if (!res.body) throw new ProviderError(0, "Model provider sent no stream.");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let text = "";
    let finishReason = "stop";
    let usage: Completion["usage"];
    let model: string | undefined;
    const calls = new Map<number, { id: string; name: string; args: string }>();

    const handleChunk = (chunk: {
      choices?: { delta?: { content?: unknown; reasoning_content?: unknown; tool_calls?: WireToolCall[] }; finish_reason?: unknown }[];
      usage?: unknown;
      model?: unknown;
    }): void => {
      if (typeof chunk.model === "string") model = chunk.model;
      const u = toUsage(chunk.usage);
      if (u) usage = u;
      const choice = chunk.choices?.[0];
      if (!choice) return;
      if (typeof choice.finish_reason === "string" && choice.finish_reason) finishReason = choice.finish_reason;
      const delta = choice.delta;
      if (!delta) return;
      const piece = asText(delta.content);
      if (piece) {
        text += piece;
        req.onDelta?.(piece);
      }
      const reasoning = asText(delta.reasoning_content);
      if (reasoning) req.onReasoning?.(reasoning);
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = typeof (tc as { index?: unknown }).index === "number" ? ((tc as { index: number }).index as number) : calls.size;
          const cur = calls.get(idx) ?? { id: "", name: "", args: "" };
          if (typeof tc.id === "string" && tc.id) cur.id = tc.id;
          if (typeof tc.function?.name === "string") cur.name += tc.function.name;
          if (typeof tc.function?.arguments === "string") cur.args += tc.function.arguments;
          calls.set(idx, cur);
        }
      }
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") break;
        try {
          handleChunk(JSON.parse(data));
        } catch {
          /* a split line: the rest arrives with the next read */
        }
      }
    }

    const toolCalls: ToolCall[] = [...calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, c], i) => ({ id: c.id || `call_${i}`, name: c.name, arguments: c.args }))
      .filter((c) => c.name);
    return { text, toolCalls, finishReason, usage, model: model ?? this.cfg.model };
  }
}
