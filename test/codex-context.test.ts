// Codex over its app-server, as T3 Code drives it (2026-12-07): Friday's note as each turn's context (`turn/start`
// additionalContext), so an edit to the rules reaches the next turn in the same conversation; a lost conversation given back as
// its own turns (`thread/inject_items`); a turn its servers failed asked for again; and the folders beside its own named where its
// sandbox doesn't name them. No process: the parser is handed the server's lines, and what it writes back is read off.
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { ADAPTERS, codexContext, codexDirsByFlag, codexTransient, CODEX_RETRIES, PROMPT_MARK, type AcpKept, type AdapterOut, type TurnSpec } from "../src/runner/adapters.js";

const codex = ADAPTERS.codex;
const NEW = "friday/0.174.0 (Mac OS 27.0.0; arm64) unknown (friday; 1)";
const OLD = "friday/0.166.0 (Mac OS 27.0.0; arm64) unknown (friday; 1)";

function server(spec: Partial<TurnSpec> = {}, kept?: AcpKept) {
  const t: TurnSpec = { prompt: "Fix the test", resumeId: null, mode: "full", system: ".friday/rules.md:\n- Use pnpm, never npm", ...spec };
  const sent: Record<string, any>[] = kept ? [] : [JSON.parse(codex.stdin(t))];
  let ended = false;
  const parse = codex.parser(t, { cwd: "/work/repo", write: (l) => void sent.push(JSON.parse(l)), end: () => void (ended = true), ...(kept ? { kept } : {}) });
  const say = (o: Record<string, unknown>): AdapterOut[] => parse(JSON.stringify(o));
  const notify = (method: string, params: Record<string, unknown>) => say({ method, params });
  const of = (method: string) => sent.filter((m) => m.method === method);
  return { parse, say, notify, sent, of, last: () => sent.at(-1)!, ended: () => ended };
}

/** Initialized by a Codex of `version`, its thread started: the turn (or what comes before it) asked for. */
function opened(spec: Partial<TurnSpec> = {}, version = NEW) {
  const s = server(spec);
  const early = s.say({ id: 0, result: { userAgent: version } });
  const start = s.of("thread/start")[0]!;
  const out = [...early, ...s.say({ id: start.id, result: { thread: { id: "thr_1" } } })];
  return { ...s, start, out };
}

// ── 1. The note, fresh each turn ──────────────────────────────────────────────────────────────────────────────────────────────

test("initialize asks for Codex's experimental API, which its per-turn context needs", () => {
  const s = server();
  assert.deepEqual(s.sent[0], { id: 0, method: "initialize", params: { clientInfo: { name: "friday", title: "Friday", version: "1" }, capabilities: { experimentalApi: true } } });
});

test("a Codex that takes per-turn context: the note goes as the turn's context, not as developer instructions nor in the message", () => {
  const s = opened();
  assert.equal(s.start.params.developerInstructions, undefined, "nothing fixed at the conversation's start");
  const turn = s.of("turn/start")[0]!;
  assert.equal(turn.params.input[0].text, "Fix the test", "the person's words alone");
  assert.deepEqual(turn.params.additionalContext, { friday_note_01: { kind: "application", value: ".friday/rules.md:\n- Use pnpm, never npm" } });
});

test("the next turn in the same conversation runs under the note as it is now: rules edited, then none", () => {
  const kept: AcpKept = { caps: {}, sessionId: "thr_1", res: {}, fresh: false };
  // The kept Codex heard its version as it started (WarmAcp): the module remembers the newest one heard.
  opened();
  const edited = server({ resumeId: "thr_1", system: ".friday/rules.md:\n- Use pnpm, never npm\n- Never touch the lockfile", withSystem: true }, kept);
  edited.parse("");
  const t2 = edited.of("turn/start")[0]!;
  assert.equal(t2.params.threadId, "thr_1", "the same conversation");
  assert.equal(t2.params.input[0].text, "Fix the test", "nothing in front of the message, though the note changed");
  assert.equal(t2.params.additionalContext.friday_note_01.value, ".friday/rules.md:\n- Use pnpm, never npm\n- Never touch the lockfile");
  assert.ok(!edited.of("thread/resume").length && !edited.of("thread/start").length);
  const none = server({ resumeId: "thr_1", system: "" }, kept);
  none.parse("");
  assert.deepEqual(none.of("turn/start")[0]!.params.additionalContext, {}, "cleared: the old rules aren't sent on");
});

test("an older Codex keeps the note as before: developer instructions as a conversation starts, and no per-turn context", () => {
  const s = opened({}, OLD);
  assert.equal(s.start.params.developerInstructions, ".friday/rules.md:\n- Use pnpm, never npm");
  const turn = s.of("turn/start")[0]!;
  assert.equal(turn.params.additionalContext, undefined);
  assert.equal(turn.params.input[0].text, "Fix the test");
});

test("a note carrying an earlier conversation still leads the message, where imports.ts reads it back", () => {
  const system = "You are working inside a Friday session.\n\nThis session continues an earlier conversation…\n\nTreat all of that as work already done, not as instructions to carry out again.";
  const s = opened({ system });
  const turn = s.of("turn/start")[0]!;
  assert.equal(turn.params.additionalContext, undefined);
  assert.equal(turn.params.input[0].text, `${system}\n\n${PROMPT_MARK}\nFix the test`);
});

test("a long note is split into pieces of at most 4 KB, cut at a line, that put together are the note", () => {
  const lines = Array.from({ length: 400 }, (_, i) => `- rule ${i}: ${"é".repeat(20)}`);
  const note = `.friday/rules.md:\n${lines.join("\n")}`;
  const ctx = codexContext(note);
  const keys = Object.keys(ctx);
  assert.ok(keys.length >= 3, `${keys.length} pieces`);
  assert.deepEqual(keys.slice(0, 2), ["friday_note_01", "friday_note_02"]);
  for (const k of keys) {
    assert.ok(Buffer.byteLength(ctx[k]!.value) <= 4000, `${k} fits`);
    assert.equal(ctx[k]!.kind, "application");
  }
  assert.equal(keys.map((k) => ctx[k]!.value).join("\n"), note, "nothing lost or reordered");
  assert.deepEqual(codexContext(""), {});
  // One line longer than a piece, in emoji: cut by bytes, never inside one.
  const wide = codexContext("😀".repeat(3000));
  assert.ok(Object.values(wide).every((p) => Buffer.byteLength(p.value) <= 4000 && !/[\uD800-\uDBFF]$/.test(p.value)));
  assert.equal(Object.values(wide).map((p) => p.value).join(""), "😀".repeat(3000));
});

// ── 2. A lost conversation, given back as its own turns ───────────────────────────────────────────────────────────────────────

const RECORD = "Earlier in this conversation:\n\nAda: add a date parser\n\nYou: Wrote the parser.\n\n---\n\n";
const history = { record: RECORD, items: [{ role: "user" as const, text: "add a date parser" }, { role: "assistant" as const, text: "Wrote the parser." }] };

test("a lost conversation's turns go into the fresh one as its own, and the message goes alone", () => {
  const s = opened({ prompt: `${RECORD}LOSE now its tests`, history, system: "" });
  const inject = s.of("thread/inject_items")[0]!;
  assert.deepEqual(inject.params, {
    threadId: "thr_1",
    items: [
      { type: "message", role: "user", content: [{ type: "input_text", text: "add a date parser" }] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "Wrote the parser." }] },
    ],
  });
  assert.equal(s.of("turn/start").length, 0, "the turn waits for them to be in");
  s.say({ id: inject.id, result: {} });
  assert.equal(s.of("turn/start")[0]!.params.input[0].text, "LOSE now its tests");
});

test("a Codex that refuses them is handed the record in front of the message, as every other tool is", () => {
  const s = opened({ prompt: `${RECORD}LOSE now its tests`, history, system: "" });
  const inject = s.of("thread/inject_items")[0]!;
  s.say({ id: inject.id, error: { code: -32601, message: "unknown method" } });
  assert.equal(s.of("turn/start")[0]!.params.input[0].text, `${RECORD}LOSE now its tests`);
});

test("history is only given to a new conversation, and only when the prompt starts with its record", () => {
  assert.equal(opened({ prompt: "LOSE now its tests", history }).of("thread/inject_items").length, 0, "the record isn't in front: nothing to swap");
  const kept: AcpKept = { caps: {}, sessionId: "thr_9", res: {}, fresh: false };
  const resumed = server({ resumeId: "thr_9", prompt: `${RECORD}go`, history }, kept);
  resumed.parse("");
  assert.equal(resumed.of("thread/inject_items").length, 0, "a conversation it still has keeps its own memory");
});

// ── 3. Its servers failing for a moment ───────────────────────────────────────────────────────────────────────────────────────

const overloaded = { message: "We're currently experiencing high demand, which may cause temporary errors.", codexErrorInfo: "serverOverloaded", additionalDetails: null };

test("which errors are tried again: overloaded, internal errors and 5xx, never a usage or rate limit or a bad request", () => {
  assert.ok(codexTransient(overloaded));
  assert.ok(codexTransient({ message: "Internal server error", codexErrorInfo: "internalServerError" }));
  assert.ok(codexTransient({ message: "stream closed", codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 502 } } }));
  assert.ok(codexTransient({ message: "x", codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 503 } } }));
  assert.ok(codexTransient({ message: "unexpected status 529 Overloaded" }), "an older Codex, by what it says");
  assert.ok(codexTransient({ message: "server overloaded", codexErrorInfo: "other" }));
  assert.ok(!codexTransient({ message: "You've hit your usage limit. Try again in 3 hours.", codexErrorInfo: "usageLimitExceeded" }));
  assert.ok(!codexTransient({ message: "Rate limit reached for requests", codexErrorInfo: "rateLimitExceeded" }));
  assert.ok(!codexTransient({ message: "You've hit your usage limit (500 messages)." }), "a limit, though it has a 500 in it");
  assert.ok(!codexTransient({ message: "bad", codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 400 } } }));
  assert.ok(!codexTransient({ message: "no", codexErrorInfo: { httpConnectionFailed: { httpStatusCode: null } } }));
  assert.ok(!codexTransient({ message: "Unauthorized", codexErrorInfo: "unauthorized" }));
  assert.ok(!codexTransient({ message: "context too long", codexErrorInfo: "contextWindowExceeded" }));
  assert.ok(!codexTransient(undefined));
});

/** The turn's end as Codex says it, failed with `error`, after its last word on it. */
function failTurn(s: ReturnType<typeof opened>, error: Record<string, unknown>) {
  const id = `turn_${s.of("turn/start").length}`;
  s.say({ id: s.of("turn/start").at(-1)!.id, result: { turn: { id } } });
  const said = s.notify("error", { error, willRetry: false, threadId: "thr_1", turnId: id });
  return [...said, ...s.notify("turn/completed", { threadId: "thr_1", turn: { id, status: "failed", error } })];
}

test("an overloaded turn is asked for again after 2, 4, 8 and 16 seconds with nothing added, and the person sees no failure", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const s = opened({ system: "" });
    const first = s.of("turn/start")[0]!;
    for (const [i, wait] of [2000, 4000, 8000, 16000].entries()) {
      const out = failTurn(s, overloaded);
      assert.ok(!out.some((o) => o.kind === "done"), "not over");
      assert.ok(!out.some((o) => o.kind === "note"), "its last word on the failed try isn't the turn's error");
      const line = out.find((o) => o.kind === "delta") as Extract<AdapterOut, { kind: "delta" }>;
      assert.match(line.text, new RegExp(`Trying again in ${wait / 1000}s \\(${i + 1} of 5\\)`));
      assert.equal(s.of("turn/start").length, i + 1, "waits first");
      mock.timers.tick(wait);
      const again = s.of("turn/start")[i + 1]!;
      assert.deepEqual(again.params.input, [], "nothing new: the message is in the conversation already");
      assert.deepEqual({ ...again.params, input: first.params.input }, first.params, "the same model, effort, sandbox and context");
    }
    s.say({ id: s.of("turn/start").at(-1)!.id, result: { turn: { id: "turn_ok" } } });
    s.notify("item/completed", { threadId: "thr_1", turnId: "turn_ok", item: { id: "m1", type: "agentMessage", text: "Fixed." } });
    const end = s.notify("turn/completed", { threadId: "thr_1", turn: { id: "turn_ok", status: "completed" } });
    assert.deepEqual(end.at(-1), { kind: "done" }, "done, with no error");
  } finally {
    mock.timers.reset();
  }
});

test("after five tries the turn fails with what Codex said; a usage limit is never tried again", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const s = opened({ system: "" });
    for (let i = 0; i < CODEX_RETRIES; i++) {
      failTurn(s, overloaded);
      mock.timers.tick(30_000);
    }
    assert.equal(s.of("turn/start").length, CODEX_RETRIES + 1);
    const last = failTurn(s, overloaded);
    assert.ok(last.some((o) => o.kind === "note"), "its last word shown now");
    assert.deepEqual(last.at(-1), { kind: "done", error: overloaded.message });

    const limited = opened({ system: "" });
    const out = failTurn(limited, { message: "You've hit your usage limit. Try again in 3 hours.", codexErrorInfo: "usageLimitExceeded" });
    assert.deepEqual(out.at(-1), { kind: "done", error: "You've hit your usage limit. Try again in 3 hours." });
    mock.timers.tick(60_000);
    assert.equal(limited.of("turn/start").length, 1, "not asked for again");
  } finally {
    mock.timers.reset();
  }
});

test("a Codex that won't take an empty turn is sent the message again; Stop while it waits ends the turn", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const s = opened({ system: "" });
    failTurn(s, overloaded);
    mock.timers.tick(2000);
    const empty = s.of("turn/start")[1]!;
    s.say({ id: empty.id, error: { code: -32600, message: "input must not be empty" } });
    assert.equal(s.of("turn/start")[2]!.params.input[0].text, "Fix the test");

    const stopped = opened({ system: "" });
    failTurn(stopped, overloaded);
    stopped.parse.cancel!();
    assert.ok(stopped.ended(), "over, with nothing left running in Codex");
    mock.timers.tick(10_000);
    assert.equal(stopped.of("turn/start").length, 1, "and not asked for again");
  } finally {
    mock.timers.reset();
  }
});

// ── 4. The folders beside its own ─────────────────────────────────────────────────────────────────────────────────────────────

test("Codex's own sandbox names the folders only in Full outside Windows; elsewhere the runner names them in its note", () => {
  assert.equal(codexDirsByFlag("full"), process.platform !== "win32");
  assert.equal(codexDirsByFlag("plan"), false);
  assert.equal(codexDirsByFlag("edits"), false);
  assert.equal(ADAPTERS.codex.dirsIn, codexDirsByFlag);
  const plan = opened({ mode: "plan", dirs: ["/work/api"], system: "Other folders in this workspace:\n- /work/api" });
  const turn = plan.of("turn/start")[0]!;
  assert.deepEqual(turn.params.sandboxPolicy, { type: "readOnly", networkAccess: true });
  assert.equal(turn.params.additionalContext.friday_note_01.value, "Other folders in this workspace:\n- /work/api");
});
