import assert from "node:assert/strict";
import http from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { CompatibleLLM, forgetQuirks } from "../src/agent/compatible.js";
import { cutFor, KEEP_TURNS } from "../src/agent/compact.js";
import { ProviderError, type ToolSchema } from "../src/agent/llm.js";
import { estimateTokens, SseReader, textToolCalls, ThinkSplitter, toolsAsText } from "../src/agent/stream.js";
import { fitInstructions, fixedChars, leanSchemas, leanSystem, LEAN_AT } from "../src/agent/window.js";
import type { SessionEvent } from "../src/types.js";

/**
 * Your own model, held steady (Arun, 2026-12-04: "improve local model stability and performance and make the context and compacting
 * actually functional"): the stream read however a server cuts it, a server gone quiet given up on and asked again, tool calls
 * written into text read as calls, a small window's instructions made shorter, and compaction keeping fewer big turns.
 */

const chunk = (d: Record<string, unknown>, finish: string | null = null) => ({ choices: [{ index: 0, delta: d, finish_reason: finish }] });

test("the stream reader: chunks cut mid-JSON, CRLF and CR endings, multi-line data, stray lines, [DONE], and a last event with no newline", () => {
  const events = [chunk({ content: "Hel" }), chunk({ content: "lo" }), { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } }];
  const wire = `: keep-alive\r\n\r\ndata: ${JSON.stringify(events[0])}\r\n\r\ndata: not json at all\r\ndata: ${JSON.stringify(events[1])}\r\rdata: ${JSON.stringify(events[2])}\n\ndata: [DONE]\n\ndata: ${JSON.stringify(chunk({ content: "after done" }))}\n\n`;
  // Every way of cutting it into two, and into single characters.
  for (let cut = 1; cut < wire.length; cut += 7) {
    const r = new SseReader();
    const got = [...r.push(wire.slice(0, cut)), ...r.push(wire.slice(cut)), ...r.end()];
    assert.deepEqual(got, events, `cut at ${cut}`);
  }
  const r = new SseReader();
  const got = [...[...wire].flatMap((c) => r.push(c)), ...r.end()];
  assert.deepEqual(got, events, "a character at a time");
  assert.equal(r.skipped, 1, "the stray line was skipped, not fatal");
  assert.ok(r.done);

  // One event's JSON over two data lines (the SSE spec's way), and a last event with no newline after it.
  const split = new SseReader();
  assert.deepEqual([...split.push('data: {"choices":\ndata: []}\n\ndata: {"a":1}'), ...split.end()], [{ choices: [] }, { a: 1 }]);
  // Bytes, with a multi-byte character cut in half.
  const bytes = new TextEncoder().encode(`data: ${JSON.stringify(chunk({ content: "héllo ✓" }))}\n\n`);
  const b = new SseReader();
  assert.deepEqual([...b.push(bytes.slice(0, 22)), ...b.push(bytes.slice(22)), ...b.end()], [chunk({ content: "héllo ✓" })]);
});

test("thinking written as <think>…</think> is passed on as thinking, even with its tags cut across chunks", () => {
  const text: string[] = [];
  const thought: string[] = [];
  const s = new ThinkSplitter((t) => text.push(t), (t) => thought.push(t));
  for (const piece of ["<thi", "nk>Let me ", "see.</th", "ink>\n\nThe answer", " is 4. a<b"]) s.push(piece);
  s.end();
  assert.equal(thought.join(""), "Let me see.");
  assert.equal(text.join(""), "The answer is 4. a<b");
  assert.ok(s.thought);
});

test("tool calls written into text: Qwen/Hermes tags, Mistral, Llama's python tag, a fenced block; only offered tools, never prose", () => {
  const offered = ["read_file", "run_command"];
  const q = textToolCalls('Let me look.\n<tool_call>\n{"name": "read_file", "arguments": {"path": "a.md"}}\n</tool_call>\n<tool_call>{"name":"run_command","arguments":{"command":"ls",}}</tool_call>', offered);
  assert.equal(q.text, "Let me look.");
  assert.deepEqual(q.calls.map((c) => [c.name, JSON.parse(c.arguments)]), [["read_file", { path: "a.md" }], ["run_command", { command: "ls" }]]);
  assert.ok(q.calls.every((c) => c.id), "each call has an id");
  assert.deepEqual(textToolCalls('[TOOL_CALLS][{"name": "read_file", "arguments": {"path": "b"}}]', offered).calls.map((c) => c.name), ["read_file"]);
  const llama = textToolCalls('<|python_tag|>{"name": "run_command", "parameters": {"command": "pwd"}}<|eom_id|>', offered);
  assert.deepEqual(JSON.parse(llama.calls[0]!.arguments), { command: "pwd" });
  assert.equal(textToolCalls('Here:\n```json\n{"name": "read_file", "arguments": {"path": "c"}}\n```', offered).calls.length, 1);
  assert.equal(textToolCalls('{"name": "read_file", "arguments": {"path": "d"}}', offered).calls.length, 1, "the bare object as the whole answer");
  // Not calls: a tool that wasn't offered, a JSON example inside prose, plain text.
  assert.equal(textToolCalls('<tool_call>{"name": "delete_everything", "arguments": {}}</tool_call>', offered).calls.length, 0);
  assert.equal(textToolCalls('Call read_file like {"name": "read_file"} when you need it, then carry on.', offered).calls.length, 0);
  assert.equal(textToolCalls("Just an answer.", offered).calls.length, 0);
  assert.equal(textToolCalls('<tool_call>{"name":"read_file"}</tool_call>', []).calls.length, 0, "no tools offered, nothing read");
  assert.match(toolsAsText([{ function: { name: "read_file", description: "Read one file.", parameters: { type: "object" } } }]), /<tool_call>[\s\S]*- read_file: Read one file\./);
});

/** A model server that can misbehave the ways real ones do. */
async function server(handle: (j: Record<string, unknown>, res: http.ServerResponse, n: number) => void) {
  const bodies: Record<string, unknown>[] = [];
  let closed = 0;
  const s = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = JSON.parse(body || "{}") as Record<string, unknown>;
      bodies.push(j);
      res.on("close", () => closed++);
      handle(j, res, bodies.length);
    });
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(s.address() as { port: number }).port}/v1`, bodies, get closed() { return closed; }, close: () => new Promise<void>((r) => (s.closeAllConnections(), s.close(() => r()))) };
}
const sse = (res: http.ServerResponse, events: unknown[], o: { done?: boolean; crlf?: boolean } = {}) => {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const nl = o.crlf ? "\r\n" : "\n";
  // Written in odd pieces: each event split in three.
  for (const e of events) {
    const line = `data: ${JSON.stringify(e)}${nl}${nl}`;
    const a = Math.floor(line.length / 3);
    res.write(line.slice(0, a));
    res.write(line.slice(a, a * 2));
    res.write(line.slice(a * 2));
  }
  res.end(o.done === false ? "" : `data: [DONE]${nl}${nl}`);
};
const ask = (c: CompatibleLLM, o: { tools?: ToolSchema[]; signal?: AbortSignal; onDelta?: (t: string) => void } = {}) =>
  c.complete({ system: "Be brief.", messages: [{ role: "user", content: "Hi" }], tools: o.tools ?? [], signal: o.signal ?? AbortSignal.timeout(20_000), ...(o.onDelta ? { onDelta: o.onDelta } : {}) });
const READ: ToolSchema = { type: "function", function: { name: "read_file", description: "Read one file.", parameters: { type: "object", properties: { path: { type: "string" } } } } };

test("a server with odd chunking and CRLF and no usage: the answer whole, tool calls whose arguments come as an object, usage estimated and marked", async (t) => {
  forgetQuirks();
  const s = await server((_j, res) =>
    sse(res, [chunk({ role: "assistant", content: "Rea" }), chunk({ content: "ding it." }), chunk({ tool_calls: [{ index: 0, id: "t1", function: { name: "read_file", arguments: { path: "a.md" } } }] }), chunk({}, "tool_calls")], { crlf: true, done: false }),
  );
  t.after(s.close);
  const said: string[] = [];
  const r = await ask(new CompatibleLLM({ baseUrl: s.url, model: "m" }), { tools: [READ], onDelta: (d) => said.push(d) });
  assert.equal(r.text, "Reading it.");
  assert.equal(said.join(""), "Reading it.");
  assert.deepEqual(r.toolCalls, [{ id: "t1", name: "read_file", arguments: '{"path":"a.md"}' }]);
  assert.equal(r.finishReason, "tool_calls");
  assert.ok(r.usage?.estimated && r.usage.prompt > 0 && r.usage.total === r.usage.prompt + r.usage.completion, `estimated: ${JSON.stringify(r.usage)}`);
});

test("a server that goes quiet: given up on, asked again, and answered; quiet twice, said plainly; Stop ends the request itself", async (t) => {
  forgetQuirks();
  process.env.FRIDAY_OWN_MODEL_QUIET_MS = "300";
  process.env.FRIDAY_OWN_MODEL_FIRST_WORD_MS = "400";
  process.env.FRIDAY_OWN_MODEL_PER_TOKEN_MS = "0.01";
  t.after(() => {
    delete process.env.FRIDAY_OWN_MODEL_QUIET_MS;
    delete process.env.FRIDAY_OWN_MODEL_FIRST_WORD_MS;
    delete process.env.FRIDAY_OWN_MODEL_PER_TOKEN_MS;
  });
  // First request: begins, then stalls mid-stream. Second: answers.
  const s = await server((_j, res, n) => {
    if (n === 1) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify(chunk({ content: "Wor" }))}\n\n`);
      return;
    }
    sse(res, [chunk({ content: "Working." }), chunk({}, "stop"), { choices: [], usage: { prompt_tokens: 9, completion_tokens: 2, total_tokens: 11 } }]);
  });
  t.after(s.close);
  const r = await ask(new CompatibleLLM({ baseUrl: s.url, model: "m" }));
  assert.equal(r.text, "Working.");
  assert.equal(s.bodies.length, 2, "asked again once");
  assert.deepEqual(r.usage, { prompt: 9, completion: 2, total: 11, cached: 0 });

  // Never a first word: two tries, then the plain message.
  const mute = await server(() => {});
  t.after(mute.close);
  const err = await ask(new CompatibleLLM({ baseUrl: mute.url, model: "m" })).catch((e: unknown) => e);
  assert.ok(err instanceof ProviderError && err.status === 504, String(err));
  assert.match((err as Error).message, /didn't answer for \d+ seconds, so Friday stopped waiting after 2 tries/);
  assert.equal(mute.bodies.length, 2);

  // Stop: the request to the server is closed, not left running.
  process.env.FRIDAY_OWN_MODEL_FIRST_WORD_MS = "60000";
  const slow = await server(() => {});
  t.after(slow.close);
  const stop = new AbortController();
  const going = ask(new CompatibleLLM({ baseUrl: slow.url, model: "m" }), { signal: stop.signal }).catch((e: unknown) => e);
  for (let i = 0; i < 50 && !slow.bodies.length; i++) await new Promise((r) => setTimeout(r, 20));
  stop.abort();
  const stopped = await going;
  assert.ok(stopped instanceof ProviderError && stopped.status === 499);
  for (let i = 0; i < 50 && !slow.closed; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(slow.closed, 1, "the server saw the request end");
});

test("a dropped connection mid-stream and a busy server are asked again; nothing answering is said by its address", async (t) => {
  forgetQuirks();
  process.env.FRIDAY_OWN_MODEL_BACKOFF_SCALE = "0.01";
  t.after(() => delete process.env.FRIDAY_OWN_MODEL_BACKOFF_SCALE);
  const s = await server((_j, res, n) => {
    if (n === 1) return void (res.writeHead(503, { "content-type": "application/json" }), res.end(JSON.stringify({ error: { message: "Loading model" } })));
    if (n === 2) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify(chunk({ content: "half" }))}\n\n`);
      return void res.socket?.destroy();
    }
    sse(res, [chunk({ content: "Whole." }), chunk({}, "stop")]);
  });
  t.after(s.close);
  const r = await ask(new CompatibleLLM({ baseUrl: s.url, model: "m" }));
  assert.equal(r.text, "Whole.");
  assert.equal(s.bodies.length, 3);
  // A port nothing listens on.
  const gone = await server(() => {});
  const url = gone.url;
  await gone.close();
  const err = await ask(new CompatibleLLM({ baseUrl: url, model: "m" })).catch((e: unknown) => e);
  assert.ok(err instanceof ProviderError && err.status === 503);
  assert.match((err as Error).message, /^Nothing answered at 127\.0\.0\.1:\d+ \(ECONNREFUSED\)\. Is the model's server running\?$/);
});

test("a server that refuses tools gets them in the instructions and its text calls are read; one that refuses stream_options isn't sent it again; a JSON answer is read too", async (t) => {
  forgetQuirks();
  const s = await server((j, res) => {
    if (j.tools) return void (res.writeHead(400, { "content-type": "application/json" }), res.end(JSON.stringify({ error: { message: "tools param requires --jinja flag" } })));
    if (j.stream_options) return void (res.writeHead(400, { "content-type": "application/json" }), res.end(JSON.stringify({ error: { message: "Unrecognized request argument supplied: stream_options" } })));
    // Not streaming at all: one JSON body.
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: 'Sure.\n<tool_call>{"name": "read_file", "arguments": {"path": "x"}}</tool_call>' }, finish_reason: "stop" }], usage: { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 } }));
  });
  t.after(s.close);
  const c = new CompatibleLLM({ baseUrl: s.url, model: "m" });
  const r = await ask(c, { tools: [READ] });
  assert.equal(r.text, "Sure.");
  assert.deepEqual(r.toolCalls.map((x) => [x.name, x.arguments]), [["read_file", '{"path":"x"}']]);
  assert.equal(r.usage?.total, 42);
  const last = s.bodies.at(-1)!;
  assert.equal(last.tools, undefined);
  assert.match(String((last.messages as { content: string }[])[0]!.content), /# Tools[\s\S]*read_file/);
  const before = s.bodies.length;
  await ask(c, { tools: [READ] });
  assert.equal(s.bodies.length, before + 1, "remembered: one request, with neither");
});

const schema = (name: string, words: number): ToolSchema => ({
  type: "function",
  function: { name, description: `Does ${name}. ${"It explains at length why and when. ".repeat(words)}`, parameters: { type: "object", properties: { path: { type: "string", description: `The path. ${"More detail here. ".repeat(words)}` } }, required: ["path"] } },
});

test("a small window's instructions and tools are sent shorter, in steps; a roomy one gets them whole", () => {
  const tools = Array.from({ length: 17 }, (_, i) => schema(`tool_${i}`, 12));
  const system = ["You are the coding agent.", "", "How it works:", `- ${"A rule that goes on for a while. ".repeat(10)}`, "", `${"A long paragraph of guidance. ".repeat(30)}`, "", "The tools you have: a, b, c."].join("\n");
  const ratio = 3.5;
  const roomy = fitInstructions(system, tools, 200_000, ratio);
  assert.equal(roomy.lean, 0);
  assert.equal(roomy.system, system);
  assert.equal(roomy.schemas, tools);
  const small = fitInstructions(system, tools, 8192, ratio);
  assert.ok(small.lean > 0);
  assert.ok(fixedChars(small.system, small.schemas) < fixedChars(system, tools) * 0.6, "much shorter");
  assert.deepEqual(small.schemas.map((s) => s.function.name), tools.map((s) => s.function.name), "every tool still offered, by name");
  assert.deepEqual(small.schemas[0]!.function.parameters.required, ["path"], "argument names and what is required stay");
  assert.equal(leanSchemas(tools)[0]!.function.description, "Does tool_0.");
  const lean = leanSystem(system);
  assert.match(lean, /^- A rule that goes on for a while\.$/m, "a list item to its first sentence, its bullet kept");
  assert.match(lean, /^The tools you have: a, b, c\.$/m, "short lines stay");
  assert.ok(LEAN_AT > 0 && LEAN_AT < 0.5);
});

test("compaction keeps fewer of the newest turns when they are big, at least one, never splitting a call from its result", () => {
  const ev = (seq: number, body: unknown): SessionEvent => ({ seq, ts: seq, actor: { kind: "agent", id: "friday", name: "Friday" }, body }) as SessionEvent;
  const out: SessionEvent[] = [ev(1, { type: "instruction", text: "Go." }), ev(2, { type: "instructions.delivered", seqs: [1] })];
  let seq = 3;
  for (let i = 0; i < 8; i++) {
    out.push(ev(seq++, { type: "agent.message", text: `Step ${i}`, toolCalls: [{ id: `c${i}`, name: "read_file", arguments: "{}" }] }));
    out.push(ev(seq++, { type: "tool.result", callId: `c${i}`, name: "read_file", output: "x".repeat(i >= 6 ? 6_000 : 200) }));
  }
  const kept = (cut: { upTo: number }) => out.filter((e) => e.seq > cut.upTo && e.body.type === "agent.message").length;
  assert.equal(kept(cutFor(out, "main")!), KEEP_TURNS, "by count, as before");
  assert.equal(kept(cutFor(out, "main", KEEP_TURNS, 7_000)!), 1, "two 6k turns don't both fit in 7k: one kept");
  assert.equal(kept(cutFor(out, "main", KEEP_TURNS, 12_500)!), 2);
  assert.equal(kept(cutFor(out, "main", KEEP_TURNS, 100)!), 1, "at least one, however big");
  const cut = cutFor(out, "main", KEEP_TURNS, 7_000)!;
  assert.equal(out.find((e) => e.seq === cut.upTo + 1)!.body.type, "agent.message", "the cut lands before an agent turn");
  assert.equal(estimateTokens(3500), 1000);
});

test("a server's window from its model list: llama.cpp's meta.n_ctx on any port, vLLM's max_model_len; the owner's own figure wins", async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "friday-ownwin-"));
  // os.homedir() reads USERPROFILE on Windows and HOME elsewhere: both, or models.json is looked for in the runner's own home.
  const was = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  Object.assign(process.env, { HOME: home, USERPROFILE: home });
  t.after(() => {
    for (const [k, v] of Object.entries(was)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  });
  const s = http.createServer((req, res) => {
    if (req.url === "/v1/models") return void res.end(JSON.stringify({ data: [{ id: "big.gguf", meta: { n_ctx: 8192, n_ctx_train: 1048576 } }, { id: "vl", max_model_len: 32768 }] }));
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => s.close(() => r())));
  const url = `http://127.0.0.1:${(s.address() as { port: number }).port}/v1`;
  mkdirSync(path.join(home, ".friday"), { recursive: true });
  writeFileSync(path.join(home, ".friday", "models.json"), JSON.stringify({ models: [{ id: "a1", name: "big", baseUrl: url, model: "big.gguf" }, { id: "b1", name: "vl", baseUrl: url, model: "vl" }, { id: "c1", name: "vl", baseUrl: url, model: "vl", ctx: { window: 16384 } }] }));
  const { ownWindow } = await import("../src/runner/own-models.js");
  assert.deepEqual(await ownWindow({ id: "a1" }), { window: 8192, server: "llamacpp" });
  assert.equal((await ownWindow({ id: "b1" })).window, 32768);
  assert.equal((await ownWindow({ id: "c1" })).window, 16384, "set by its owner");
});
