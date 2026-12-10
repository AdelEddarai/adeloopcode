// A step a coding tool is still writing out is said as that step (Arun, 2026-11-29: "we need better working states instead of just
// thinking about what to do next"). Claude Code wrote nine subagents' instructions for minutes and the reply's line said "Thinking
// about what to do next" all that time: the tool call streams, and Friday dropped it.
import assert from "node:assert/strict";
import test from "node:test";
import { claude, type TurnSpec } from "../src/runner/adapters.js";
import { draftingOf, draftingWords, livePhase, liveWords } from "../src/step-words.js";
import { streamsAfter, type Streams } from "../src/client/useSession.js";
import { doingNow } from "../src/activity-line.js";
import { Bus } from "../src/bus.js";
import type { SessionEvent } from "../src/types.js";

test("the step being written out, in words: subagents counted, a file and an edit named, the rest left to their own step", () => {
  assert.equal(draftingWords("Agent", "", 9), "Writing instructions for 9 subagents");
  assert.equal(draftingWords("Task", '{"description":"Build the \\"parser\\" crate","prompt":"You are', 1), 'Briefing a subagent: Build the "parser" crate');
  assert.equal(draftingWords("Agent", '{"descr', 1), "Writing instructions for a subagent", "its description not whole yet");
  assert.equal(draftingWords("Write", '{"file_path":"/Users/a/src/lib.rs","content":"fn ma'), "Writing lib.rs");
  assert.equal(draftingWords("Write", '{"file_pa'), "Writing a file");
  assert.equal(draftingWords("Edit", '{"file_path":"C:\\\\app\\\\src\\\\main.ts","old_string":"'), "Writing a change to main.ts", "a Windows path");
  assert.equal(draftingWords("Bash", '{"command":"cargo te'), "Writing a command");
  assert.equal(draftingWords("TodoWrite", ""), "Updating its plan");
  // Written in a moment and then said as itself ("Reading lib.rs"): nothing in between.
  assert.equal(draftingWords("Read", '{"file_path":"a.ts"}'), "");
  assert.equal(draftingWords("mcp__friday__send_message", ""), "");
});

test("the phase and the words every place says: a step being written out beats thinking, its words beat it", () => {
  assert.equal(draftingOf("tool:Writing lib.rs"), "Writing lib.rs");
  assert.equal(draftingOf("text"), "");
  assert.equal(livePhase(true, "tool:Writing lib.rs"), "drafting");
  assert.equal(livePhase(true, "text"), "writing");
  assert.equal(livePhase(true, null), "thinking");
  assert.equal(liveWords({ phase: "drafting", drafting: "Writing instructions for 9 subagents" }), "Writing instructions for 9 subagents");
  assert.equal(liveWords({ phase: "drafting" }), "Writing its next step", "said plainly when the step has no words");
  assert.equal(liveWords({ doing: { name: "read_file", target: "a.ts" }, phase: "drafting", drafting: "Writing lib.rs" }).startsWith("Reading"), true, "a step under way is said as itself");
});

test("Claude Code: each tool call it starts writing is said, counted by subagent, named once its target streams, and a subagent's own calls are not", () => {
  const parse = claude.parser({ prompt: "hi", system: "", mode: "full" } as unknown as TurnSpec);
  const ev = (event: unknown, parent: string | null = null) => JSON.stringify({ type: "stream_event", event, parent_tool_use_id: parent });
  assert.deepEqual(parse(ev({ type: "message_start", message: {} })), []);
  assert.deepEqual(parse(ev({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } })), [], "words are said by their own deltas");
  assert.deepEqual(parse(ev({ type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t1", name: "Agent", input: {} } })), [{ kind: "delta", channel: "tool", text: "Writing instructions for a subagent" }]);
  assert.deepEqual(parse(ev({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"description":"Bui' } })), [], "nothing new to say until the description is whole");
  assert.deepEqual(parse(ev({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: 'ld the parser","prompt":"You' } })), [{ kind: "delta", channel: "tool", text: "Briefing a subagent: Build the parser" }]);
  assert.deepEqual(parse(ev({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: " are a builder" } })), [], "the same words are not said again");
  assert.deepEqual(parse(ev({ type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "t2", name: "Agent", input: {} } })), [{ kind: "delta", channel: "tool", text: "Writing instructions for 2 subagents" }]);
  // A subagent's own stream is its business: the room sees its task, not its keystrokes.
  assert.deepEqual(parse(ev({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "s1", name: "Write", input: {} } }, "t1")), []);
  assert.deepEqual(parse(ev({ type: "content_block_start", index: 3, content_block: { type: "tool_use", id: "t3", name: "Read", input: {} } })), [], "a read is written in a moment");
  // The next message counts afresh.
  parse(ev({ type: "message_start", message: {} }));
  assert.deepEqual(parse(ev({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t4", name: "Agent", input: {} } })), [{ kind: "delta", channel: "tool", text: "Writing instructions for a subagent" }]);
  assert.deepEqual(parse(ev({ type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t5", name: "Write", input: {} } })), [{ kind: "delta", channel: "tool", text: "Writing a file" }]);
  assert.deepEqual(parse(ev({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"file_path":"/w/src/lib.rs","content":"' } })), [{ kind: "delta", channel: "tool", text: "Writing lib.rs" }]);
});

test("the page: the step being written out replaces the last one said, and its words, thinking or the step itself end it", () => {
  const d = (text: string, channel?: "text" | "reasoning" | "tool") => ({ kind: "delta" as const, text, ...(channel ? { channel } : {}) });
  const feed = (msgs: Parameters<typeof streamsAfter>[1][], from: Streams = {}) => msgs.reduce(streamsAfter, from);
  let s = feed([d("Writing instructions for a subagent", "tool"), d("Writing instructions for 2 subagents", "tool")]);
  assert.deepEqual(s.main, { text: "", reasoning: "", tool: "Writing instructions for 2 subagents" }, "replaced, never joined");
  s = feed([d("Now", "text")], s);
  assert.deepEqual(s.main, { text: "Now", reasoning: "" }, "its words after it: done writing the step");
  s = feed([d("Writing lib.rs", "tool"), { kind: "event", event: { body: { type: "agent.message" } } }]);
  assert.equal(s.main, undefined, "the step logged: nothing streaming");
});

test("the server: held for a joiner and the sidebar, said as the step, cleared by words", async () => {
  const published: string[] = [];
  const bus = new Bus({ publish: async (_c: string, raw: string) => void published.push(raw) } as never, { on: () => {} } as never, "t:");
  await bus.publish("s1", { kind: "delta", channel: "tool", text: "Writing instructions for 9 subagents", lane: "l1" });
  assert.equal(bus.streaming("s1", "l1"), "tool:Writing instructions for 9 subagents");
  assert.deepEqual(
    bus.liveText("s1").deltas.map((x) => (x.kind === "delta" ? [x.channel, x.text, x.lane] : [])),
    [["tool", "Writing instructions for 9 subagents", "l1"]],
    "a joiner mid-step sees it",
  );
  assert.equal(JSON.parse(published[0]!).channel, "tool", "passed on to the room as the step it is");
  await bus.publish("s1", { kind: "delta", text: "Launching", lane: "l1" });
  assert.equal(bus.streaming("s1", "l1"), "text");
});

test("the activity line (board, side panel) says the step being written out, where it said thinking", () => {
  const evs: SessionEvent[] = [
    { seq: 1, ts: 1, actor: "a", body: { type: "run.started" } } as unknown as SessionEvent,
    { seq: 2, ts: 2, actor: "a", body: { type: "agent.message", text: "Scaffold done. Launching the fleet.", toolCalls: [] } } as unknown as SessionEvent,
  ];
  assert.equal(doingNow(evs, "main", null)?.text, "Writing its answer");
  assert.equal(doingNow(evs, "main", "tool:Writing instructions for 9 subagents")?.text, "Writing instructions for 9 subagents");
  assert.equal(doingNow(evs.slice(0, 1), "main", "tool:Writing lib.rs")?.text, "Writing lib.rs");
});

test("Codex: a patch it is still writing names its files, a plan says so, and neither once the step is drawn", async () => {
  const { ADAPTERS } = await import("../src/runner/adapters.js");
  const t = { prompt: "Fix", resumeId: null, mode: "edits", system: "" } as unknown as TurnSpec;
  const sent: unknown[] = [];
  const parse = ADAPTERS.codex.parser(t, { cwd: "/w", write: (l: string) => void sent.push(l), end: () => {} });
  const notify = (method: string, params: Record<string, unknown>) => parse(JSON.stringify({ method, params }));
  parse(JSON.stringify({ id: 0, result: { userAgent: "codex" } }));
  parse(JSON.stringify({ id: 1, result: { thread: { id: "thr_1" } } }));
  const ids = { threadId: "thr_1", turnId: "u1" };
  assert.deepEqual(notify("item/fileChange/patchUpdated", { ...ids, itemId: "p1", changes: [{ path: "/w/src/cart.ts", kind: { type: "update" }, diff: "" }] }), [{ kind: "delta", channel: "tool", text: "Writing a change to cart.ts" }]);
  assert.deepEqual(notify("item/fileChange/patchUpdated", { ...ids, itemId: "p1", changes: [{ path: "/w/src/cart.ts", kind: { type: "update" }, diff: "" }] }), [], "said once");
  assert.deepEqual(notify("item/fileChange/patchUpdated", { ...ids, itemId: "p1", changes: [{ path: "/w/src/cart.ts" }, { path: "/w/test/cart.test.ts" }] }), [{ kind: "delta", channel: "tool", text: "Writing changes to 2 files" }]);
  assert.deepEqual(notify("item/plan/delta", { ...ids, itemId: "pl1", delta: "1. Read" }), [{ kind: "delta", channel: "tool", text: "Writing its plan" }]);
  assert.deepEqual(notify("item/plan/delta", { ...ids, itemId: "pl1", delta: " the code" }), []);
  // Drawn: the step is in the feed, and what streams after is not news.
  const drawn = notify("item/started", { ...ids, item: { type: "fileChange", id: "p1", changes: [{ path: "/w/src/cart.ts", kind: { type: "update" }, diff: "" }], status: "inProgress" } });
  assert.ok(drawn.some((o) => o.kind === "message"), "the patch drawn as its step");
  assert.deepEqual(notify("item/fileChange/patchUpdated", { ...ids, itemId: "p1", changes: [{ path: "/w/src/other.ts" }] }), []);
});

test("an ACP tool's call announced before its input: a change to its files, a command, a subagent; a read is left to itself", async () => {
  const { acpDrafting } = await import("../src/runner/adapters.js");
  assert.equal(acpDrafting({ kind: "edit", title: "Edit", locations: [{ path: "/w/src/app.ts" }] }), "Writing a change to app.ts");
  assert.equal(acpDrafting({ kind: "edit", title: "Write" }), "Writing a change");
  assert.equal(acpDrafting({ kind: "execute", title: "bash" }), "Writing a command");
  assert.equal(acpDrafting({ kind: "other", title: "Task" }), "Writing instructions for a subagent");
  assert.equal(acpDrafting({ kind: "read", title: "Read agent.ts" }), "");
  assert.equal(acpDrafting({ kind: "search", title: "grep" }), "");
});

test("Pi: a tool call it is still writing (toolcall_start, toolcall_delta) is said, once per change, and its message ending clears it", async () => {
  const { pi } = await import("../src/runner/adapters.js");
  const parse = pi.parser({ prompt: "Go", resumeId: null, mode: "edits", system: "" } as unknown as TurnSpec, { cwd: "/w", write: () => {}, end: () => {} });
  const upd = (type: string, block: Record<string, unknown>) => parse(JSON.stringify({ type: "message_update", assistantMessageEvent: { type, contentIndex: 1, delta: "", partial: { content: [{ type: "text", text: "" }, { type: "toolCall", id: "c1", ...block }] } } }));
  assert.deepEqual(upd("toolcall_start", { name: "write", arguments: {} }), [{ kind: "delta", channel: "tool", text: "Writing a file" }]);
  assert.deepEqual(upd("toolcall_delta", { name: "write", arguments: { path: "src/main.go" } }), [{ kind: "delta", channel: "tool", text: "Writing main.go" }]);
  assert.deepEqual(upd("toolcall_delta", { name: "write", arguments: { path: "src/main.go", content: "package" } }), []);
  assert.deepEqual(upd("toolcall_start", { name: "read", arguments: {} }), [], "a read is drawn as itself");
});
