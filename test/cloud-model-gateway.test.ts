// ACode hosted model gateway (src/cloud/model-gateway.ts, M6): signed-in
// users pick a ready model from the deployment's catalogue (Gemini free
// tier, ERNIE/Nemotron free via OpenRouter, DeepSeek direct, ERNIE Speed
// direct); each routes to its own endpoint+key, unknown picks fall back to
// the default entry, streaming tool calls assemble, errors never leak keys.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderError, type LLM } from "../src/agent/llm.js";
import { ModelGateway, modelCatalogueFromEnv, modelGatewayFromEnv, usageUserId, type GatewayModel } from "../src/cloud/model-gateway.js";

const ENTRIES: GatewayModel[] = [
  { id: "gemini", label: "Gemini 2.5 Flash (free)", free: true, baseUrl: "https://gw.example/v1", apiKey: "KEY-SECRET", upstream: "test-model" },
  { id: "ernie", label: "ERNIE 5.5 Flash (free)", free: true, baseUrl: "https://openrouter.ai/api/v1", apiKey: "OR-KEY", upstream: "baidu/ernie-5.5-flash-preview:free" },
];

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

const sentBody = (call: FetchCall) => JSON.parse(String(call.init.body)) as { model: string; stream: boolean; messages: unknown[]; tools: unknown[] };

test("catalogue from env: only configured keys appear, Gemini first when set", async () => {
  assert.deepEqual(modelCatalogueFromEnv({}), []);
  assert.equal(modelGatewayFromEnv({}), null);
  assert.equal(modelGatewayFromEnv({ ACODE_MODEL_API_KEY: "  " }), null);

  const geminiOnly = modelGatewayFromEnv({ ACODE_MODEL_API_KEY: "k" });
  assert.ok(geminiOnly);
  assert.deepEqual(await geminiOnly!.info!(), { model: "gemini-2.5-flash", free: true, configured: true, creditsRemaining: null });
  assert.deepEqual(geminiOnly!.models!(), [{ id: "gemini", label: "Gemini 2.5 Flash (free)", free: true }]);

  const routerOnly = modelGatewayFromEnv({ OPENROUTER_API_KEY: "rk" });
  assert.deepEqual(routerOnly!.models!().map((m) => m.id), ["ernie", "nemotron", "deepseek-flash", "free-router"]);
  assert.equal((await routerOnly!.info!()).model, "baidu/ernie-5.5-flash-preview:free", "first configured entry is the default");

  const both = modelCatalogueFromEnv({ ACODE_MODEL_API_KEY: "k", OPENROUTER_API_KEY: "rk", DEEPSEEK_API_KEY: "dk", ERNIE_API_KEY: "ek" });
  assert.deepEqual(both.map((m) => m.id), ["gemini", "ernie", "nemotron", "deepseek-flash", "free-router", "deepseek", "ernie-direct"]);
  assert.equal(both.find((m) => m.id === "deepseek")?.free, false, "DeepSeek direct is usage-billed, said honestly");

  const numesOnly = modelCatalogueFromEnv({ NUMES_API_KEY: "nk" });
  assert.deepEqual(numesOnly.map((m) => m.id), ["deepseek-v41-flash", "glm-53-flash", "kimi-k31", "nemotron-ultra"]);
  assert.equal(numesOnly[0]?.baseUrl, "https://api.numes.ai/api/v1");
  assert.equal(numesOnly[0]?.upstream, "deepseek/deepseek-v4.1-flash:free", ":free routing never falls back to a paid endpoint");
  assert.ok(numesOnly.every((m) => m.free), "every Numes entry is a free endpoint");
});

test("complete (non-streaming): clamped to an entry, tools passed through, usage mapped", async () => {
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
  const gw = new ModelGateway(ENTRIES, fn);
  const out = await gw.complete({
    system: "SYS",
    messages: [{ role: "user", content: "hi" }],
    tools: [{ type: "function", function: { name: "read_file", description: "d", parameters: { type: "object" } } }],
    signal: AbortSignal.timeout(5_000),
    model: "evil-model",
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://gw.example/v1/chat/completions");
  const sent = sentBody(calls[0]!);
  assert.equal(sent.model, "test-model", "unknown picks fall back to the default entry");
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

test("catalogue routing: a chosen model goes to its own endpoint with its own key", async () => {
  const { calls, fn } = fakeFetch(() => jsonRes({ choices: [{ message: { content: "你好" }, finish_reason: "stop" }] }));
  const gw = new ModelGateway(ENTRIES, fn);
  const out = await gw.complete({
    system: "S",
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    signal: AbortSignal.timeout(5_000),
    model: "ernie",
  });

  assert.equal(calls[0]!.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(sentBody(calls[0]!).model, "baidu/ernie-5.5-flash-preview:free");
  assert.equal((calls[0]!.init.headers as Record<string, string>).Authorization, "Bearer OR-KEY");
  assert.equal(out.text, "你好");
  assert.equal(out.model, "baidu/ernie-5.5-flash-preview:free", "no model field in reply: the upstream name stands");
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
  const gw = new ModelGateway(ENTRIES, fn);
  const deltas: string[] = [];
  const out = await gw.complete({
    system: "S",
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    signal: AbortSignal.timeout(5_000),
    onDelta: (t) => deltas.push(t),
  });

  assert.equal(sentBody(calls[0]!).stream, true);
  assert.deepEqual(deltas, ["Hel", "lo"]);
  assert.equal(out.text, "Hello");
  assert.deepEqual(out.toolCalls, [{ id: "c1", name: "read", arguments: '{"p":1}' }]);
  assert.equal(out.finishReason, "tool_calls");
  assert.deepEqual(out.usage, { prompt: 3, completion: 4, total: 7 });
});

test("provider failure surfaces its status and words — never a key", async () => {
  const { fn } = fakeFetch(() => ({ ok: false, status: 429, text: async () => "quota exceeded for KEY-SECRET trial" }));
  const gw = new ModelGateway(ENTRIES, fn);
  await assert.rejects(
    () => gw.complete({ system: "S", messages: [], tools: [], signal: AbortSignal.timeout(5_000) }),
    (e: unknown) => {
      assert.ok(e instanceof ProviderError);
      assert.equal((e as ProviderError).status, 429);
      assert.match((e as Error).message, /quota exceeded/);
      return true;
    },
  );

  const net = new ModelGateway(ENTRIES, (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch);
  await assert.rejects(
    () => net.complete({ system: "S", messages: [], tools: [], signal: AbortSignal.timeout(5_000) }),
    (e: unknown) => e instanceof ProviderError && (e as ProviderError).status === 0,
  );
});

test("search says so honestly instead of pretending", async () => {
  const { calls, fn } = fakeFetch(() => jsonRes({}));
  const gw: LLM = new ModelGateway(ENTRIES, fn);
  const note = await gw.search("anything", AbortSignal.timeout(1_000));
  assert.match(note, /isn't configured/);
  assert.equal(calls.length, 0, "no provider call made");
});

test("usage is recorded per finished call (caller, entry, tokens), never on failure", async () => {
  const { fn } = fakeFetch(() =>
    jsonRes({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 } }),
  );
  const seen: unknown[] = [];
  const gw = new ModelGateway(ENTRIES, fn, async (rec) => {
    seen.push(rec);
  });
  await gw.complete({
    system: "S",
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    signal: AbortSignal.timeout(5_000),
    caller: "u:user-9",
    model: "ernie",
  });
  assert.deepEqual(seen, [
    { caller: "u:user-9", model: "ernie", upstream: "baidu/ernie-5.5-flash-preview:free", prompt: 7, completion: 3, total: 10 },
  ]);

  const bad = new ModelGateway(ENTRIES, (async () => {
    throw new TypeError("down");
  }) as unknown as typeof fetch, async (rec) => {
    seen.push(rec);
  });
  await assert.rejects(() =>
    bad.complete({ system: "S", messages: [], tools: [], signal: AbortSignal.timeout(5_000), caller: "u:user-9" }),
  );
  assert.equal(seen.length, 1, "failed calls aren't ledgered");
});

test("usageUserId reads only the cloud workspace caller form", () => {
  assert.equal(usageUserId("u:abc123"), "abc123");
  assert.equal(usageUserId("some-session-id"), null);
  assert.equal(usageUserId(undefined), null);
  assert.equal(usageUserId("u:"), null);
});
