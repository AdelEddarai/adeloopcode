import type { ToolCall } from "../types.js";

/**
 * Reading what a model server streams back, the same way whatever server it is (Arun, 2026-12-04: "improve local model stability
 * and performance"). The OpenAI chat format over server-sent events, as Ollama, LM Studio, llama.cpp, vLLM and the hosted ones send
 * it, with the ways they differ:
 *  - a chunk of the stream can end anywhere, mid-line or mid-JSON, and lines end in \n, \r\n or \r;
 *  - most send one `data:` line per event, a few split one event's JSON over several `data:` lines (the SSE spec's way);
 *  - `data: [DONE]` ends it, and some proxies keep the connection open after it;
 *  - a line that doesn't parse (a proxy's stray text) is skipped, never the end of the step;
 *  - the last event may come without a newline after it.
 */
export class SseReader {
  private buf = "";
  private data: string[] = [];
  private decoder = new TextDecoder();
  /** Lines that didn't parse and were skipped. */
  skipped = 0;
  done = false;

  /** The events whole in what has arrived so far, each parsed. */
  push(chunk: Uint8Array | string): unknown[] {
    this.buf += typeof chunk === "string" ? chunk : this.decoder.decode(chunk, { stream: true });
    const out: unknown[] = [];
    let at: number;
    while (!this.done && (at = this.buf.search(/\r\n|\r|\n/)) >= 0) {
      // A \r at the very end may be the first half of a \r\n: wait for the next chunk to say.
      if (this.buf[at] === "\r" && at === this.buf.length - 1) break;
      const line = this.buf.slice(0, at);
      this.buf = this.buf.slice(at + (this.buf.startsWith("\r\n", at) ? 2 : 1));
      this.line(line, out);
    }
    return out;
  }

  /** The stream ended: whatever was left in it. */
  end(): unknown[] {
    const out: unknown[] = [];
    if (!this.done) {
      this.buf += this.decoder.decode();
      if (this.buf) this.line(this.buf, out);
      this.buf = "";
      this.flush(out);
    }
    return out;
  }

  private line(raw: string, out: unknown[]): void {
    // A blank line ends an event; comments (": keep-alive", a gateway's ": PROCESSING") and event:/id:/retry: lines say nothing here.
    if (!raw.trim()) return this.flush(out);
    if (!raw.startsWith("data:")) return;
    const v = raw.slice(raw.startsWith("data: ") ? 6 : 5);
    if (v.trim() === "[DONE]") {
      this.flush(out);
      this.done = true;
      return;
    }
    // One data line that is a whole JSON value is an event of its own, blank line or not: a proxy may have stripped the blank
    // lines, and this way nothing waits on one. Anything held before it that never parsed was a stray line, and is dropped.
    const alone = tryJson(v);
    if (alone !== undefined) {
      if (this.data.length) this.skipped++;
      this.data = [];
      out.push(alone);
      return;
    }
    this.data.push(v);
    const joined = this.data.join("\n");
    const parsed = tryJson(joined);
    if (parsed !== undefined) {
      this.data = [];
      out.push(parsed);
    }
  }

  private flush(out: unknown[]): void {
    if (!this.data.length) return;
    const joined = this.data.join("\n");
    this.data = [];
    const parsed = tryJson(joined);
    if (parsed === undefined) this.skipped++;
    else out.push(parsed);
  }
}

const tryJson = (s: string): unknown => {
  const t = s.trim();
  if (!t || (t[0] !== "{" && t[0] !== "[")) return undefined;
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
};

/**
 * A model's thinking written into its answer as <think>…</think> (Qwen, DeepSeek R1 and the like on a server with no reasoning
 * parser): taken out of the text as it streams and passed on as thinking, so it is shown as thinking and never replayed as part of
 * the conversation, where it filled a small window with old thoughts. A tag split across two chunks is held back until it is whole.
 */
export class ThinkSplitter {
  private inside = false;
  private held = "";
  private seen = false;
  constructor(private onText: (t: string) => void, private onThought: (t: string) => void) {}

  push(t: string): void {
    let s = this.held + t;
    this.held = "";
    while (s) {
      const tag = this.inside ? "</think>" : "<think>";
      const at = s.indexOf(tag);
      if (at >= 0) {
        this.emit(s.slice(0, at));
        this.inside = !this.inside;
        this.seen = true;
        s = s.slice(at + tag.length);
        // The answer after thinking usually opens with a newline or two.
        if (!this.inside) s = s.replace(/^\s+/, "");
        continue;
      }
      // The end may be the start of a tag: kept for the next chunk.
      const keep = partialTail(s, tag);
      this.emit(s.slice(0, s.length - keep));
      this.held = s.slice(s.length - keep);
      s = "";
    }
  }

  end(): void {
    if (this.held) this.emit(this.held);
    this.held = "";
  }

  /** Whether any thinking was found. */
  get thought(): boolean {
    return this.seen;
  }

  private emit(s: string): void {
    if (!s) return;
    if (this.inside) this.onThought(s);
    else this.onText(s);
  }
}

/** How many characters at the end of `s` could be the start of `tag`. */
function partialTail(s: string, tag: string): number {
  for (let n = Math.min(tag.length - 1, s.length); n > 0; n--) if (tag.startsWith(s.slice(-n))) return n;
  return 0;
}

/**
 * Tool calls a model wrote into its text instead of the server's tool_calls field: a model with no native tool support, or a server
 * started without it (llama.cpp without --jinja, an Ollama model with no tools template). Read only when the step got no native
 * calls, and only for tools the step offered, so prose that mentions a tool isn't run. The shapes models write:
 *  - Qwen, Hermes and most fine-tunes: <tool_call>{"name": …, "arguments": {…}}</tool_call>
 *  - Mistral: [TOOL_CALLS][{"name": …, "arguments": {…}}]
 *  - Llama 3.1+: <|python_tag|>{"name": …, "parameters": {…}}, or the bare object as the whole answer
 *  - a fenced ```json block holding one such object, or a list of them, as the whole answer or at its end
 * What is left of the text, with the calls taken out, comes back with them.
 */
export function textToolCalls(text: string, offered: readonly string[]): { text: string; calls: ToolCall[] } {
  const names = new Set(offered);
  const none = { text, calls: [] as ToolCall[] };
  if (!names.size || !text.trim()) return none;
  const calls: ToolCall[] = [];
  const take = (v: unknown): boolean => {
    const list = Array.isArray(v) ? v : [v];
    const got: ToolCall[] = [];
    for (const c of list) {
      if (!c || typeof c !== "object") return false;
      const o = c as Record<string, unknown>;
      const fn = (o.function && typeof o.function === "object" ? o.function : o) as Record<string, unknown>;
      const name = typeof fn.name === "string" ? fn.name : "";
      if (!names.has(name)) return false;
      const args = fn.arguments ?? fn.parameters ?? fn.args ?? {};
      got.push({ id: `call_t${calls.length + got.length}_${Date.now().toString(36)}`, name, arguments: typeof args === "string" ? args : JSON.stringify(args) });
    }
    if (!got.length) return false;
    calls.push(...got);
    return true;
  };

  let rest = text;
  // <tool_call>…</tool_call>, as many as there are; an unclosed last one runs to the end of the answer.
  rest = rest.replace(/<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|$)/g, (all, body: string) => (take(looseJson(body)) ? "" : all));
  if (!calls.length) {
    const m = /\[TOOL_CALLS\]\s*(\[[\s\S]*\]|\{[\s\S]*\})\s*$/.exec(rest);
    if (m && take(looseJson(m[1]!))) rest = rest.slice(0, m.index);
  }
  if (!calls.length) {
    const m = /<\|python_tag\|>\s*([\s\S]*?)\s*(?:<\|eom_id\|>|<\|eot_id\|>|$)/.exec(rest);
    if (m && take(looseJson(m[1]!))) rest = rest.slice(0, m.index) + rest.slice(m.index + m[0].length);
  }
  if (!calls.length) {
    // A fenced block at the end, or the whole answer as one object: a call only when it names an offered tool.
    const m = /```(?:json|tool_call|tool)?\s*\n?([\s\S]*?)\n?```\s*$/.exec(rest);
    if (m && take(looseJson(m[1]!))) rest = rest.slice(0, m.index);
    else if (/^\s*[[{][\s\S]*[\]}]\s*$/.test(rest) && take(looseJson(rest))) rest = "";
  }
  if (!calls.length) return none;
  return { text: rest.trim(), calls };
}

/** JSON as models write it: strict first, then with trailing commas taken out. */
function looseJson(s: string): unknown {
  const t = s.trim();
  try {
    return JSON.parse(t);
  } catch {
    try {
      return JSON.parse(t.replace(/,\s*([}\]])/g, "$1"));
    } catch {
      return undefined;
    }
  }
}

/**
 * The tools put into the instructions, for a server that refuses them as a field (llama.cpp without --jinja: "tools param requires
 * --jinja flag"; an Ollama model whose template has none: "does not support tools"). The model is shown the tools and the
 * <tool_call> shape, which textToolCalls reads back.
 */
export function toolsAsText(tools: readonly { function: { name: string; description: string; parameters: unknown } }[]): string {
  if (!tools.length) return "";
  return [
    "# Tools",
    "You can call these tools. To call one, write exactly this and nothing after it, one block per call:",
    '<tool_call>{"name": "<tool name>", "arguments": {<arguments as JSON>}}</tool_call>',
    "The result comes back in the next message. Call tools only when the task needs them.",
    "",
    ...tools.map((t) => `- ${t.function.name}: ${t.function.description}\n  arguments: ${JSON.stringify(t.function.parameters)}`),
  ].join("\n");
}

/**
 * A request's tokens when the server doesn't say (it sent no usage): its characters over the ratio Friday has learned for the
 * model, else 3.5, a little under English prose with code in it, so the estimate errs on the full side.
 */
export const estimateTokens = (chars: number, ratio = 3.5) => Math.ceil(chars / ratio);
