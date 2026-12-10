import assert from "node:assert/strict";
import { test } from "node:test";
import { checkStateOf, checkWords, fixFirstText, fixItText } from "../src/check-state.js";
import { fixedBy, verdictLine } from "../src/client/EvidenceCard.js";
import { followRun, triesWords, verdictWords, type VerdictBody, type VerifyCheck } from "../src/verdict.js";
import type { SessionEvent } from "../src/types.js";

// The check stays live (Arun, 2026-12-05: "make sure the check is dynamic and everything is good and verified once it is either
// reviewed or send back"): a review under way is "Reviewing" in every place, the Check panel follows a run sent back to the try that
// came of it, and Fix it sends something for every Needs you and is said on the card it came from.

// Kept a few minutes ago: a check older than STALE_MS with no word reads as stopped (verdict-read.ts settled).
const T0 = Date.now() - 5 * 60_000;
const ev = (seq: number, body: unknown, o: { lane?: string; human?: string } = {}): SessionEvent =>
  ({ seq, ts: T0 + seq * 1000, actor: o.human ? { id: "u1", name: o.human, kind: "human" } : { id: "friday", name: "Friday", kind: "system" }, body, ...(o.lane ? { lane: o.lane } : {}) }) as unknown as SessionEvent;
const check = (o: Partial<VerifyCheck>): VerifyCheck => ({ kind: "tests", command: "npm test", by: "friday", ok: true, ran: true, tail: "", ...o });
const verdict = (o: Partial<VerdictBody>): VerdictBody => ({ type: "proof.verdict", run: 10, root: 10, try: 1, phase: "verified", claims: 0, stages: [], checks: [], files: [{ path: "src/cart.ts", add: 6, del: 2 }], notChecked: [], where: "This computer", started: 0, ...o });
const issues = { tool: "amp", name: "Amp", verdict: "issues", summary: "", issues: [{ file: "src/note.js", line: 2, severity: "high", text: "Leaves a marker" }, { severity: "nit", text: "Say why" }], extra: [], looked: [], notJudged: [] } as unknown as VerdictBody["review"];

test("a review under way reads Reviewing everywhere: the card, the panel's word, the chip and the badge's words", () => {
  const v = verdict({ phase: "checking", stages: [{ key: "tests", state: "done" }, { key: "review", state: "running", at: 1 }], checks: [check({ passed: 3 })], review: { tool: "amp", name: "Amp" } });
  assert.deepEqual(verdictWords(v), { text: "Reviewing", tone: "live" });
  const line = verdictLine(v, v.stages[1]);
  assert.equal(line.word, "Reviewing");
  assert.equal(line.sum, "Amp is reviewing · step 2 of 2");
  const events = [ev(10, { type: "run.ended", outcome: "done" }), ev(11, v)];
  assert.equal(checkWords(checkStateOf(events, "main", 10))!.text, "Reviewing…");
  // Its tests still running before the review: Checking, as before.
  const testing = verdict({ phase: "checking", stages: [{ key: "tests", state: "running", at: 1 }, { key: "review", state: "waiting" }] });
  assert.equal(verdictWords(testing).text, "Checking");
  assert.equal(verdictLine(testing, testing.stages[0]).word, "Checking");
  assert.equal(checkWords(checkStateOf([ev(10, { type: "run.ended", outcome: "done" }), ev(11, testing)], "main", 10))!.text, "Checking…");
  // Without the stages (the audit's rows, a try's step): the phase alone.
  assert.equal(verdictWords({ phase: "checking", try: 1 }).text, "Checking");
});

test("once reviewed, the newest verdict is what every place says: never the Reviewing or Not reviewed before it", () => {
  const before = verdict({ stages: [{ key: "tests", state: "done" }], checks: [check({ passed: 3 })] });
  const during = verdict({ phase: "checking", stages: [{ key: "tests", state: "done" }, { key: "review", state: "running", at: 5 }], checks: [check({ passed: 3 })], review: { tool: "amp", name: "Amp" } });
  const after = verdict({ stages: [{ key: "tests", state: "done" }, { key: "review", state: "done" }], checks: [check({ passed: 3 })], review: { tool: "amp", name: "Amp", verdict: "right", issues: [] } });
  const events = [ev(10, { type: "run.ended", outcome: "done" }), ev(11, before), ev(12, during), ev(13, after)];
  const st = checkStateOf(events, "main", 10);
  assert.equal(st.phase, "passed");
  assert.equal(checkWords(st)!.text, "Verified");
  assert.equal(verdictLine(st.v!).word, "Verified");
  assert.match(verdictLine(st.v!).sum, /Amp found nothing/);
  // The same events arriving late, after the lane's next run began: still the run's own newest verdict.
  const late = [ev(10, { type: "run.ended", outcome: "done" }), ev(11, before), ev(20, { type: "run.started" }), ev(21, during), ev(22, after)];
  assert.equal(checkWords(checkStateOf(late, "main", 10))!.text, "Verified");
});

test("followRun: the Check panel moves to a run checked since it was opened on its lane, and only then", () => {
  const events = [ev(10, { type: "run.ended" }), ev(11, verdict({ run: 10, phase: "failed", sent: true })), ev(12, { type: "instruction", verify: 10 }), ev(20, { type: "run.ended" }), ev(21, verdict({ run: 20, root: 10, try: 2, phase: "checking" })), ev(22, verdict({ run: 20, root: 10, try: 2 }))];
  // Opened on run 10 before the second try was checked (the log at 12): it follows to run 20.
  assert.equal(followRun(events, "main", 10, 12), 20);
  // Opened on run 10 after run 20 was checked: someone looking at the old try on purpose stays there.
  assert.equal(followRun(events, "main", 10, 22), 10);
  // Another lane's runs, or an older run reviewed again since, never take it.
  assert.equal(followRun(events, "other", 10, 12), 10);
  const reReviewed = [...events, ev(30, verdict({ run: 5 }))];
  assert.equal(followRun(reReviewed, "main", 20, 22), 20);
});

test("fixItText: Fix it sends the first failure, else the review's real issues, else the checks it said it ran; nothing when nothing needs fixing", () => {
  const failing = check({ ok: false, failed: 1, failing: ["rounds"], tail: "$ npm test\nnot ok 1 - rounds" });
  const failed = checkStateOf([ev(10, { type: "run.ended" }), ev(11, verdict({ phase: "needs", try: 3, checks: [failing] }))], "main", 10);
  assert.equal(failed.phase, "failed");
  assert.equal(fixItText(failed), fixFirstText(failed as Extract<typeof failed, { phase: "failed" }>));
  // Held back by its review alone: Fix it had the button and sent nothing.
  const reviewed = checkStateOf([ev(10, { type: "run.ended" }), ev(11, verdict({ phase: "needs", try: 3, review: issues, checks: [check({ passed: 3 })] }))], "main", 10);
  assert.equal(reviewed.phase, "couldnt");
  const text = fixItText(reviewed)!;
  assert.match(text, /^Amp reviewed your change and found:\n- src\/note\.js:2 \(high\) Leaves a marker\n\nFix these/);
  assert.ok(!text.includes("Say why"), "a nit doesn't go back");
  const claimed = checkStateOf([ev(10, { type: "run.ended" }), ev(11, verdict({ phase: "needs", try: 3, claim: { kind: "tests", words: "All tests pass.", backed: false } }))], "main", 10);
  assert.match(fixItText(claimed)!, /Run them yourself now/);
  assert.equal(fixItText(checkStateOf([ev(10, { type: "run.ended" }), ev(11, verdict({}))], "main", 10)), null);
  assert.equal(fixItText({ phase: "none" }), null);
});

test("fixedBy and triesWords: a person's Fix it is said on the card it came from, as Friday's send-back is", () => {
  const v = verdict({ phase: "needs", try: 3, root: 4, review: issues, checks: [check({ passed: 3 })] });
  const base = [ev(10, { type: "run.ended" }), ev(11, v)];
  const text = fixItText(checkStateOf(base, "main", 10))!;
  assert.equal(fixedBy([...base, ev(12, { type: "instruction", text }, { human: "Arun" })], "main", 10), "Arun");
  assert.equal(fixedBy([...base, ev(12, { type: "instruction", text: "something else" }, { human: "Arun" })], "main", 10), null);
  assert.equal(fixedBy([...base, ev(12, { type: "run.started" }), ev(13, { type: "instruction", text }, { human: "Arun" })], "main", 10), null);
  assert.equal(fixedBy([...base, ev(12, { type: "instruction", text }, { human: "Arun", lane: "b" })], "main", 10), null);
  assert.equal(fixedBy(base, "main", 10), null);
  assert.equal(triesWords(v, 0, "Claude Code", "Arun"), "Arun sent it back to Claude Code with the review");
  assert.equal(triesWords(v, 2, "Claude Code", "Arun"), "Friday sent it back twice with the failures, then Arun sent it back");
  assert.equal(triesWords(v, 2, "Claude Code"), "Friday sent it back twice with the failures");
  assert.equal(triesWords({ ...v, sent: true }, 0, "Claude Code", null), "Friday sent it back to Claude Code with the review");
});
