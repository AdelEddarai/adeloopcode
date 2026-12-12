import assert from "node:assert/strict";
import test from "node:test";
import { phoneLog, phonePage } from "../src/phone-log.js";
import type { SessionEvent } from "../src/types.js";

/** What a phone gets of a session's log on joining (phone-log.ts): what its feed draws, the newest of it per lane, cut down. */
const actor = { id: "a", name: "Ann", kind: "human" as const };
const ev = (seq: number, body: SessionEvent["body"], lane?: string): SessionEvent => ({ seq, ts: seq, actor, body, ...(lane ? { lane } : {}) });

test("only the kinds the phone's feed draws, in order", () => {
  const log = [
    ev(1, { type: "instruction", text: "hi", interrupt: false }),
    ev(2, { type: "run.started" } as SessionEvent["body"]),
    ev(3, { type: "agent.message", text: "done", toolCalls: [] }),
  ];
  assert.deepEqual(phoneLog(log).map((e) => e.seq), [1, 3]);
});

test("subagents and background commands come too, for the Background tasks sheet, without pushing messages out", () => {
  const log: SessionEvent[] = [ev(1, { type: "instruction", text: "go", interrupt: false })];
  for (let i = 2; i <= 60; i++) log.push(ev(i, { type: "agent.task", id: `t${i}`, status: "running", description: "npm run dev", agentType: "command", background: true } as SessionEvent["body"]));
  const got = phoneLog(log, 1);
  assert.equal(got[0]!.seq, 1, "the one message is kept");
  assert.equal(got.filter((e) => e.body.type === "agent.task").length, 59);
});

test("the newest per lane, so a quiet lane keeps its own", () => {
  const log = [ev(1, { type: "instruction", text: "side", interrupt: false }, "l2")];
  for (let i = 2; i <= 10; i++) log.push(ev(i, { type: "instruction", text: `m${i}`, interrupt: false }));
  assert.deepEqual(phoneLog(log, 3).map((e) => e.seq), [1, 8, 9, 10]);
});

test("tool output and arguments cut to what the phone shows, reasoning dropped, arguments still JSON", () => {
  const big = "x".repeat(5000);
  const log = [
    ev(1, { type: "agent.message", text: "", toolCalls: [{ id: "c", name: "write_file", arguments: JSON.stringify({ path: "src/a.ts", content: big }) }], reasoning: [{ big }] }),
    ev(2, { type: "tool.result", callId: "c", name: "write_file", output: big, isError: false }),
  ];
  const [call, result] = phoneLog(log);
  assert.ok(call.body.type === "agent.message" && !("reasoning" in call.body));
  assert.ok(call.body.type === "agent.message" && JSON.parse(call.body.toolCalls[0].arguments).path === "src/a.ts");
  assert.ok(result.body.type === "tool.result" && result.body.output.length === 400);
});

test("a page further back: one lane's shown events before a point, newest last, and whether there are more", () => {
  const log: SessionEvent[] = [];
  for (let i = 1; i <= 10; i++) log.push(ev(i, { type: "instruction", text: `m${i}`, interrupt: false }, i % 2 ? undefined : "l2"));
  const page = phonePage(log, "main", 9, 2);
  assert.deepEqual(page.events.map((e) => e.seq), [5, 7]);
  assert.equal(page.more, true);
  const last = phonePage(log, "main", 5, 2);
  assert.deepEqual(last.events.map((e) => e.seq), [1, 3]);
  assert.equal(last.more, false);
});

test("a plan's steps reach the phone whole, each step's words cut short, for its plan strip", () => {
  const todos = ["Read the cart code", "Fix the rounding", "Add a test", "Run the tests"].map((content, n) => ({ content: content + " ".repeat(n ? 0 : 1) + "y".repeat(n ? 0 : 300), activeForm: `Doing ${n}`, status: n < 1 ? "completed" : n === 1 ? "in_progress" : "pending", id: `t${n}` }));
  const log = [ev(1, { type: "agent.message", text: "", toolCalls: [{ id: "p", name: "TodoWrite", arguments: JSON.stringify({ todos }) }, { id: "q", name: "update_plan", arguments: JSON.stringify({ explanation: "x".repeat(400), plan: [{ step: "One", status: "completed" }, { step: "Two", status: "in_progress" }] }) }] })];
  const [m] = phoneLog(log);
  assert.ok(m.body.type === "agent.message");
  const a = JSON.parse(m.body.toolCalls[0].arguments).todos;
  assert.deepEqual(a.map((t: any) => t.status), ["completed", "in_progress", "pending", "pending"]);
  assert.equal(a[1].content, "Fix the rounding");
  assert.equal(a[1].activeForm, "Doing 1");
  assert.equal(a[0].content.length, 120);
  assert.deepEqual(JSON.parse(m.body.toolCalls[1].arguments).todos.map((t: any) => t.content), ["One", "Two"]);
});

test("the cards agents draw come too, and what a step gave back to look at (Arun, 2026-11-21: visuals in the phone's chat)", () => {
  const log = [
    ev(1, { type: "ui.card", id: "c1", card: { kind: "choices", title: "Which way?", options: [{ label: "A" }, { label: "B" }] } } as SessionEvent["body"]),
    ev(2, { type: "tool.result", callId: "s", name: "Read", output: "x".repeat(900), isError: false, pictures: ["/tmp/shot.png"] } as SessionEvent["body"]),
  ];
  const got = phoneLog(log);
  assert.deepEqual(got.map((e) => e.body.type), ["ui.card", "tool.result"]);
  assert.deepEqual((got[1]!.body as { pictures?: string[] }).pictures, ["/tmp/shot.png"], "a step's pictures survive the cut");
  assert.equal(phonePage(log, "main", Infinity).events.length, 2);
});

test("Work's artifact calls keep their title and artifact, Friday's check keeps only its phase, and a taken-back message comes too", () => {
  const body = "x".repeat(3000);
  const log = [
    ev(1, { type: "agent.message", text: "", toolCalls: [{ id: "m", name: "mcp__friday__make_artifact", arguments: JSON.stringify({ kind: "table", title: "Launch tracker", content: body }) }, { id: "e", name: "mcp__friday__edit_artifact", arguments: JSON.stringify({ artifact: "Launch brief", edits: [{ find: body, replace: body }] }) }] }),
    ev(2, { type: "proof.verdict", run: 9, root: 9, try: 2, phase: "failed", why: "2 tests fail", claims: 0, stages: [{ big: body }], checks: [], files: [] } as unknown as SessionEvent["body"]),
    ev(3, { type: "instruction.withdrawn", seq: 1 } as SessionEvent["body"]),
  ];
  const [msg, verdict, back] = phoneLog(log);
  assert.ok(msg!.body.type === "agent.message");
  assert.deepEqual(msg!.body.toolCalls.map((c) => JSON.parse(c.arguments)), [{ kind: "table", title: "Launch tracker" }, { artifact: "Launch brief" }]);
  assert.deepEqual(verdict!.body, { type: "proof.verdict", run: 9, root: 9, try: 2, phase: "failed", why: "2 tests fail" });
  assert.equal(back!.body.type, "instruction.withdrawn");
});

test("a change set reaches the phone by name and counts, its patch text fetched on open", () => {
  const log = [
    ev(1, { type: "instruction", text: "go", interrupt: false }),
    ev(7, {
      type: "agent.diff",
      files: [
        { path: "src/a.ts", status: "modified", additions: 4, deletions: 1, patch: "@@ -1 +1 @@\n-old\n+new" },
        { path: "src/b.ts", status: "added", additions: 9, deletions: 0, patch: "", at: 3 },
      ],
    } as SessionEvent["body"]),
  ];
  const [msg, diff] = phoneLog(log);
  assert.equal(msg!.body.type, "instruction");
  assert.ok(diff!.body.type === "agent.diff");
  const [a, b] = diff!.body.files;
  assert.equal(a!.path, "src/a.ts");
  assert.equal(a!.patch, "", "the text is not sent whole");
  assert.equal(a!.later, 7, "fetched by this change set's seq when opened");
  assert.equal(a!.additions, 4, "counts stay, so the row still totals");
  assert.equal(b!.patch, "");
  assert.equal(b!.later, undefined, "a file kept as a reference already names where its text lives");
  assert.deepEqual(phonePage(log, "main", Infinity).events.map((e) => e.seq), [1, 7], "a page further back carries it too");
});
