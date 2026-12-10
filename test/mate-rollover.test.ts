// A crew mate's day rolled over (mate-rollover.ts; spec 24 wave 5, Arun 2026-12-08: "It gets better over time"): when, what the
// model is asked and how its answer is read, the memory merged within its cap, the new day's brief and conversation mark.
import assert from "node:assert/strict";
import test from "node:test";
import { dayBrief, dayTranscript, epochOf, homeKeep, laneDay, mergeMemory, parseRollover, plainSummary, rolloverAsk, rolloverDue, type RollRecord } from "../src/mate-rollover.js";
import type { EventBody, SessionEvent } from "../src/types.js";

const at = (iso: string) => Date.parse(iso);
let seq = 0;
const ev = (ts: number, body: EventBody, lane = "l1", kind: "human" | "agent" | "system" = "agent"): SessionEvent => ({ seq: ++seq, ts, sid: "s", lane, actor: { kind, id: kind, name: kind === "agent" ? "Ivy" : "Arun" }, body }) as SessionEvent;

test("when a day rolls over: late, quiet after a long day, or the morning after one it missed; never mid-turn or twice a day", () => {
  const tz = "UTC";
  const base = { tz, last: null as RollRecord | null, turns: 3, busy: false };
  assert.equal(rolloverDue({ ...base, now: at("2026-12-08T23:30:00Z"), lastActive: at("2026-12-08T23:00:00Z") }), "late");
  assert.equal(rolloverDue({ ...base, now: at("2026-12-08T23:30:00Z"), lastActive: at("2026-12-08T23:25:00Z") }), null, "still at it");
  assert.equal(rolloverDue({ ...base, busy: true, now: at("2026-12-08T23:30:00Z"), lastActive: at("2026-12-08T22:00:00Z") }), null);
  assert.equal(rolloverDue({ ...base, turns: 0, now: at("2026-12-08T23:30:00Z"), lastActive: 0 }), null, "nothing done, nothing to roll over");
  assert.equal(rolloverDue({ ...base, turns: 14, now: at("2026-12-08T20:30:00Z"), lastActive: at("2026-12-08T18:00:00Z") }), "long day");
  assert.equal(rolloverDue({ ...base, turns: 3, now: at("2026-12-08T20:30:00Z"), lastActive: at("2026-12-08T18:00:00Z") }), null, "a short day waits for late");
  assert.equal(rolloverDue({ ...base, now: at("2026-12-09T08:00:00Z"), lastActive: at("2026-12-08T21:00:00Z") }), "missed");
  assert.equal(rolloverDue({ ...base, last: { day: "2026-12-08", at: 0, epoch: "", brief: "" }, now: at("2026-12-08T23:50:00Z"), lastActive: at("2026-12-08T23:00:00Z") }), null, "once a day");
});

test("the day read: its turns, its words oldest first, routines with nothing new left out, the newest kept when long", () => {
  const t0 = at("2026-12-08T09:00:00Z");
  const events = [
    ev(t0, { type: "instruction", text: "File the invoices" } as EventBody, "l1", "human"),
    ev(t0 + 1, { type: "agent.message", text: "Filed 3 invoices in Work.", toolCalls: [] } as unknown as EventBody),
    ev(t0 + 2, { type: "run.ended", outcome: "done" } as EventBody),
    ev(t0 + 3, { type: "agent.message", text: "NO_UPDATE", toolCalls: [] } as unknown as EventBody),
    ev(t0 + 4, { type: "agent.message", text: "elsewhere", toolCalls: [] } as unknown as EventBody, "l2"),
  ];
  assert.deepEqual(laneDay(events, "l1", t0 - 1), { turns: 1, lastActive: t0 + 3 });
  assert.equal(dayTranscript(events, "l1", t0 - 1, "Ivy"), "Person: File the invoices\nIvy: Filed 3 invoices in Work.");
  assert.match(dayTranscript(events, "l1", t0 - 1, "Ivy", 30), /^\(earlier in the day left out\)\nIvy: Filed/);
  assert.equal(plainSummary(events, "l1", t0 - 1), "Filed 3 invoices in Work.");
});

test("the model's answer: JSON wherever it is, six learned lines at most, plain words", () => {
  assert.match(rolloverAsk("Ivy", "Person: hi", "").prompt, /^\[Friday rollover\] Ivy's day\./);
  const a = parseRollover('Here: {"learned":{"About you":["**Arun** likes short replies"],"Facts":["a","b","c","d","e","f","g"]},"summary":"Filed invoices.","open":["Chase Acme"]}')!;
  assert.deepEqual(a.learned["About you"], ["Arun likes short replies"]);
  assert.equal(a.learned.Facts!.length, 5, "six in all");
  assert.equal(a.summary, "Filed invoices.");
  assert.deepEqual(a.open, ["Chase Acme"]);
  assert.equal(parseRollover("no json"), null);
});

test("the memory merged: under its sections, nothing twice, within its cap, the oldest of the longest section dropped first", () => {
  const md = "## About you\n- Arun likes short replies\n\n## Facts\n- Invoices go in Work\n";
  const out = mergeMemory(md, { "About you": ["arun likes short replies", "Arun signs off as A."], People: ["Dana runs ops"] });
  assert.equal(out, "## About you\n- Arun likes short replies\n- Arun signs off as A.\n\n## People\n- Dana runs ops\n\n## Facts\n- Invoices go in Work\n");
  assert.equal(mergeMemory(md, { Facts: ["Invoices go in Work"] }), md, "nothing new, unchanged");
  const long = `## Facts\n${Array.from({ length: 40 }, (_, i) => `- fact ${i} ${"x".repeat(20)}`).join("\n")}\n`;
  const capped = mergeMemory(long, { Facts: ["the newest fact"] }, 600);
  assert.ok(capped.length <= 600);
  assert.match(capped, /the newest fact/);
  assert.doesNotMatch(capped, /fact 0 /, "the oldest went first");
});

test("the new day's brief and its conversation's mark", () => {
  const b = dayBrief({ name: "Ivy", day: "2026-12-08", summary: "Filed invoices.", open: ["Chase Acme"], goals: ["Inbox zero"] });
  assert.match(b, /^\[Friday\] A new day: this is a fresh conversation/);
  assert.match(b, /Still open:\n- Chase Acme/);
  assert.match(b, /Your goals:\n- Inbox zero/);
  assert.equal(homeKeep("t1"), "t1");
  assert.equal(homeKeep("t1", 42), "t1#42", "a deleted chat's mark as before");
  assert.equal(homeKeep("t1", undefined, epochOf(at("2026-12-09T00:00:00Z"))), `t1~${epochOf(at("2026-12-09T00:00:00Z"))}`);
  assert.ok(homeKeep("x".repeat(40), 123456, "zzzzzz").length <= 40);
  assert.notEqual(epochOf(at("2026-12-09T00:00:00Z")), epochOf(at("2026-12-10T00:00:00Z")));
});
