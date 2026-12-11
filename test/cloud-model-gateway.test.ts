// ACode hosted model gateway (src/cloud/model-gateway.ts, M6): signed-in
// users get Friday's own model lane from the deployment's key — OpenAI-
// compatible, model clamped to the deployment's choice, streaming tool
// calls assembled, provider errors surfaced without the key.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderError, type LLM } from "../src/agent/llm.js";
import { ModelGateway, modelGatewayFromEnv } from "../src/cloud/model-gateway.js";

const CFG = { apiKey: "KEY-SECRET", baseUrl: "https://gw.example/v1", model: "test-model" };

type FetchCall = { url: string; init: RequestInit };

function fakeFetch(handler: (call: FetchCall) => unknown) {
  const calls: FetchCall[] = [];
  const fn = (async (url: unknown, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;
  return { calls, fn };
}

const jsonRes = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const streamRes = (chunks: string[]) => {
  const enc = new TextEncoder();
  let i = 0;
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () =>
          i < chunks.length ? { done: false, value: enc.encode(chunks[i++]!) } : { done: true, value: undefined },
      }),
    },
    text: async () => "",
    json: async () => ({}),
  };
};

test("env: no key means no hosted model; a key turns it on with defaults", async () => {
  assert.equal(modelGatewayFromEnv({}), null);
  assert.equal(modelGatewayFromEnv({ ACODE_MODEL_API_KEY: "  " }), null);
  const gw = modelGatewayFromEnv({ ACODE_MODEL_API_KEY: "k" });
  assert.ok(gw);
  assert.deepEqual(await gw!.info!(), { model: "gemini-2.5-flash", free: true, configured: true, creditsRemaining: null });
  const custom = modelGatewayFromEnv({ ACODE_MODEL_API_KEY: "k", ACODE_MODEL_NAME: "deepseek/x", ACODE_MODEL_BASE_URL: "https://gw.example/v1/" });
  assert.equal((await custom!.info!()).model, "deepseek/x");
});

test("complete (non-streaming): clamped model, tools passed through, usage mapped", async () => {
  const { calls, fn } = fakeFetch(() =>
    jsonRes({
      model: "test-model-x",
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            content: null,
            tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"a.ts"}' } }],
          },
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }),
  );
  const gw = new ModelGateway(CFG, fn);
  const out = await gw.complete({
    system: "SYS",
    messages: [{ role: "user", content: "hi" }],
    tools: [{ type: "function", function: { name: "read_file", description: "d", parameters: { type: "object" } } }],
    signal: AbortSignal.timeout(5_000),
    model: "evil-model",
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://gw.example/v1/chat/completions");
  const sent = JSON.parse(String(calls[0]!.init.body)) as { model: string; stream: boolean; messages: unknown[]; tools: unknown[] };
  assert.equal(sent.model, "test-model", "per-session model override never repoints the key");
  assert.equal(sent.stream, false);
  assert.deepEqual(sent.messages[0], { role: "system", content: "SYS" });
  assert.equal(sent.tools.length, 1);
  assert.equal((calls[0]!.init.headers as Record<string, string>).Authorization, "Bearer KEY-SECRET");

  assert.equal(out.text, "");
  assert.deepEqual(out.toolCalls, [{ id: "c1", name: "read_file", arguments: '{"path":"a.ts"}' }]);
  assert.equal(out.finishReason, "tool_calls");
  assert.deepEqual(out.usage, { prompt: 10, completion: 5, total: 15 });
  assert.equal(out.model, "test-model-x");
});

test("complete (streaming): deltas arrive live, tool calls assemble by index", async () => {
  const { calls, fn } = fakeFetch(() =>
    streamRes([
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n',
      'data: {"choices":[{"delta":{"content":"lo","tool_calls":[{"index":0,"id":"c1","function":{"name":"read","arguments":"{\\"p\\""}}]}}]}\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":":1}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":3,"completion_tokens":4,"total_tokens":7}}\n',
      "data: [DONE]\n",
    ]),
  );
  const gw = new ModelGateway(CFG, fn);
  const deltas: string[] = [];
  const out = await gw.complete({
    system: "S",
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    signal: AbortSignal.timeout(5_000),
    onDelta: (t) => deltas.push(t),
  });

  const sent = JSON.parse(String(calls[0]!.init.body)) as { stream: boolean };
  assert.equal(sent.stream, true);
  assert.deepEqual(deltas, ["Hel", "lo"]);
  assert.equal(out.text, "Hello");
  assert.deepEqual(out.toolCalls, [{ id: "c1", name: "read", arguments: '{"p":1}' }]);
  assert.equal(out.finishReason, "tool_calls");
  assert.deepEqual(out.usage, { prompt: 3, completion: 4, total: 7 });
});

test("provider failure surfaces its status and words — never the key", async () => {
  const { fn } = fakeFetch(() => ({ ok: false, status: 429, text: async () => "quota exceeded for KEY-SECRET trial" }));
  const gw = new ModelGateway(CFG, fn);
  await assert.rejects(
    () => gw.complete({ system: "S", messages: [], tools: [], signal: AbortSignal.timeout(5_000) }),
    (e: unknown) => {
      assert.ok(e instanceof ProviderError);
      assert.equal((e as ProviderError).status, 429);
      assert.match((e as Error).message, /quota exceeded/);
      return true;
    },
  );

  const net = new ModelGateway(CFG, (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch);
  await assert.rejects(
    () => net.complete({ system: "S", messages: [], tools: [], signal: AbortSignal.timeout(5_000) }),
    (e: unknown) => e instanceof ProviderError && (e as ProviderError).status === 0,
  );
});

test("search says so honestly instead of pretending", async () => {
  const { calls, fn } = fakeFetch(() => jsonRes({}));
  const gw: LLM = new ModelGateway(CFG, fn);
  const note = await gw.search("anything", AbortSignal.timeout(1_000));
  assert.match(note, /isn't configured/);
  assert.equal(calls.length, 0, "no provider call made");
});
