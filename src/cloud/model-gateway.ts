import { ProviderError, type Completion, type CompletionRequest, type LLM } from "../agent/llm.js";
import type { ToolCall } from "../types.js";

/**
 * The hosted model lane for signed-in cloud users (M6): a catalogue of
 * ready-to-pick models behind the brain, each on the deployment's key for
 * its provider — so a person who signs in on the web gets working models
 * immediately, no CLI installs and no key of their own. There are no user
 * quotas or payments in the MVP (pacing/billing arrives with the paid
 * phase); each entry's provider free tier is the only ceiling.
 *
 * Catalogue (an entry exists only when its key env is set):
 *   gemini        ACODE_MODEL_API_KEY   Gemini free tier (default endpoint)
 *   ernie         OPENROUTER_API_KEY    Baidu ERNIE 5.5 Flash, free on OpenRouter
 *   nemotron      OPENROUTER_API_KEY    NVIDIA Nemotron 3.5 Super, free on OpenRouter
 *   deepseek-flash OPENROUTER_API_KEY   DeepSeek V4 Flash, free on OpenRouter
 *   free-router   OPENROUTER_API_KEY    OpenRouter auto-pick among free models
 *   deepseek-v41-flash / glm-53-flash / kimi-k31 / nemotron-ultra
 *                 NUMES_API_KEY         free models on Numes (`:free` routing only)
 *   deepseek      DEEPSEEK_API_KEY      DeepSeek direct API (cheap pay-per-use)
 *   ernie-direct  ERNIE_API_KEY         Baidu Qianfan ERNIE Speed, permanently free
 * Amazon Nova is deliberately absent: it only exists behind an AWS account.
 * Every entry speaks the OpenAI-compatible chat-completions shape.
 */
export interface GatewayModel {
  id: string;
  label: string;
  free: boolean;
  baseUrl: string;
  apiKey: string;
  upstream: string;
}

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
const OPENROUTER_BASE = "https://openrouter.ai/api/v1";
const NUMES_BASE = "https://api.numes.ai/api/v1";
const DEEPSEEK_BASE = "https://api.deepseek.com";
const ERNIE_BASE = "https://qianfan.baidubce.com/v2";

/** One finished hosted-model call, for the usage ledger (main.ts writes it to model_usage). */
export interface ModelUsageRecord {
  caller?: string;
  model: string;
  upstream: string;
  prompt: number;
  completion: number;
  total: number;
}

/**
 * The account a call belongs to, from its caller: the runtime passes the
 * workspace id, which in the cloud is `u:<userId>` (app.ts context()).
 * Anything else (a bare session id from an imported local session) has no
 * account to charge and records nothing.
 */
export function usageUserId(caller: string | undefined): string | null {
  const m = caller ? /^u:(.+)$/.exec(caller.trim()) : null;
  return m ? m[1]! : null;
}

/** The configured catalogue, in display order (first configured is the default). */
export function modelCatalogueFromEnv(env: NodeJS.ProcessEnv = process.env): GatewayModel[] {
  const out: GatewayModel[] = [];
  const geminiKey = env.ACODE_MODEL_API_KEY?.trim();
  if (geminiKey) {
    out.push({
      id: "gemini",
      label: "Gemini 2.5 Flash (free)",
      free: true,
      baseUrl: (env.ACODE_MODEL_BASE_URL?.trim() || GEMINI_BASE).replace(/\/+$/, ""),
      apiKey: geminiKey,
      upstream: env.ACODE_MODEL_NAME?.trim() || "gemini-2.5-flash",
    });
  }
  const routerKey = env.OPENROUTER_API_KEY?.trim();
  if (routerKey) {
    out.push(
      { id: "ernie", label: "ERNIE 5.5 Flash (free)", free: true, baseUrl: OPENROUTER_BASE, apiKey: routerKey, upstream: "baidu/ernie-5.5-flash-preview:free" },
      { id: "nemotron", label: "Nemotron 3.5 Super (free)", free: true, baseUrl: OPENROUTER_BASE, apiKey: routerKey, upstream: "nvidia/nemotron-3.5-super-vl:free" },
      { id: "deepseek-flash", label: "DeepSeek V4 Flash (free)", free: true, baseUrl: OPENROUTER_BASE, apiKey: routerKey, upstream: "deepseek/deepseek-v4-flash:free" },
      { id: "free-router", label: "Free router — auto-pick (free)", free: true, baseUrl: OPENROUTER_BASE, apiKey: routerKey, upstream: "openrouter/free" },
    );
  }
  const numesKey = env.NUMES_API_KEY?.trim();
  if (numesKey) {
    // Numes free endpoints: `:free` routes only to zero-priced providers (never a paid fallback).
    out.push(
      { id: "deepseek-v41-flash", label: "DeepSeek V4.1 Flash (free, Numes)", free: true, baseUrl: NUMES_BASE, apiKey: numesKey, upstream: "deepseek/deepseek-v4.1-flash:free" },
      { id: "glm-53-flash", label: "GLM 5.3 Flash (free, Numes)", free: true, baseUrl: NUMES_BASE, apiKey: numesKey, upstream: "z-ai/glm-5.3-flash:free" },
      { id: "kimi-k31", label: "Kimi K3.1 Pro (free, Numes)", free: true, baseUrl: NUMES_BASE, apiKey: numesKey, upstream: "moonshotai/kimi-k3.1-pro:free" },
      { id: "nemotron-ultra", label: "Nemotron 3 Ultra (free, Numes)", free: true, baseUrl: NUMES_BASE, apiKey: numesKey, upstream: "nvidia/nemotron-3-ultra-550b-a55b:free" },
    );
  }
  const deepseekKey = env.DEEPSEEK_API_KEY?.trim();
  if (deepseekKey) {
    out.push({
      id: "deepseek",
      label: "DeepSeek Chat",
      free: false,
      baseUrl: DEEPSEEK_BASE,
      apiKey: deepseekKey,
      upstream: env.DEEPSEEK_MODEL?.trim() || "deepseek-chat",
    });
  }
  const ernieKey = env.ERNIE_API_KEY?.trim();
  if (ernieKey) {
    out.push({
      id: "ernie-direct",
      label: "ERNIE Speed (free, direct)",
      free: true,
      baseUrl: ERNIE_BASE,
      apiKey: ernieKey,
      upstream: env.ERNIE_MODEL?.trim() || "ernie-speed-pro-128k",
    });
  }
  return out;
}

/** The gateway from env, or null when no provider key is configured (models stay off). */
export function modelGatewayFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  onUsage?: (rec: ModelUsageRecord) => Promise<void> | void,
): LLM | null {
  const models = modelCatalogueFromEnv(env);
  return models.length ? new ModelGateway(models, fetch, onUsage) : null;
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
    private catalogue: GatewayModel[],
    private fetchFn: typeof fetch = fetch,
    private onUsage?: (rec: ModelUsageRecord) => Promise<void> | void,
  ) {}

  models(): { id: string; label: string; free: boolean }[] {
    return this.catalogue.map(({ id, label, free }) => ({ id, label, free }));
  }

  private entryFor(model: string | undefined): GatewayModel {
    return (
      this.catalogue.find((m) => m.id === model) ??
      this.catalogue.find((m) => m.upstream === model) ??
      this.catalogue[0]!
    );
  }

  info(): Promise<{ model: string; free: boolean; configured: boolean; creditsRemaining: number | null }> {
    const d = this.catalogue[0]!;
    return Promise.resolve({ model: d.upstream, free: d.free, configured: true, creditsRemaining: null });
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
    const entry = this.entryFor(req.model);
    const streaming = typeof req.onDelta === "function" || typeof req.onReasoning === "function";
    const body: Record<string, unknown> = {
      // The chosen catalogue entry's upstream model: a per-session override can
      // pick among the deployment's ready models, never repoint the owners' keys.
      model: entry.upstream,
      messages: [{ role: "system", content: req.system }, ...req.messages],
      ...(req.tools?.length ? { tools: req.tools } : {}),
      stream: streaming,
      ...(streaming ? { stream_options: { include_usage: true } } : {}),
    };

    let res: Response;
    try {
      res = await this.fetchFn(`${entry.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${entry.apiKey}` },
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
    const out = streaming ? await this.readStream(res, req, entry) : await this.readOnce(res, entry);
    if (out.usage) {
      try {
        await this.onUsage?.({
          caller: req.caller,
          model: entry.id,
          upstream: entry.upstream,
          prompt: out.usage.prompt,
          completion: out.usage.completion,
          total: out.usage.total,
        });
      } catch {
        /* the ledger never breaks a finished answer */
      }
    }
    return out;
  }

  private async readOnce(res: Response, entry: GatewayModel): Promise<Completion> {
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
      model: typeof json?.model === "string" ? json.model : entry.upstream,
    };
  }

  private async readStream(res: Response, req: CompletionRequest, entry: GatewayModel): Promise<Completion> {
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
    return { text, toolCalls, finishReason, usage, model: model ?? entry.upstream };
  }
}
