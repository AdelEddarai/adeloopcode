import assert from "node:assert/strict";
import { test } from "node:test";
import { checkStateOf, checkWords } from "../src/check-state.js";
import { claimOf } from "../src/claims.js";
import { agentChecks, auditRows, chipsOf, reviewersOf, claimsIn, decide, DOCS_ONLY, extraParts, issueParts, linesOf, parseReview, pickReviewer, reviewPrompt, fridayCheck, ladderOf, sendBackText, triesWords, verdictFacts, verdictOf, verdictTitle, verdictWords, type VerdictBody, type VerifyCheck } from "../src/verdict.js";
import type { SessionEvent } from "../src/types.js";

// Kept a few minutes ago: a check older than STALE_MS with no word reads as stopped (verdict-read.ts settled).
const T0 = Date.now() - 5 * 60_000;
const ev = (seq: number, body: unknown, lane?: string): SessionEvent => ({ seq, ts: T0 + seq * 1000, actor: { id: "friday", name: "Friday", kind: "system" }, body, ...(lane ? { lane } : {}) }) as unknown as SessionEvent;
const call = (seq: number, id: string, command: string) => ev(seq, { type: "agent.message", text: "", toolCalls: [{ id, name: "shell", arguments: JSON.stringify({ command }) }] });
const result = (seq: number, id: string, output: string, isError = false) => ev(seq, { type: "tool.result", callId: id, name: "shell", output, isError });
const check = (o: Partial<VerifyCheck>): VerifyCheck => ({ kind: "tests", command: "npm test", by: "friday", ok: true, ran: true, tail: "", ...o });
const verdict = (o: Partial<VerdictBody>): VerdictBody => ({ type: "proof.verdict", run: 10, root: 10, try: 1, phase: "verified", claims: 0, stages: [], checks: [], files: [{ path: "src/cart.ts", add: 6, del: 2 }], notChecked: [], where: "This computer", started: 0, ...o });

test("claimsIn finds each kind once, with the sentence", () => {
  const c = claimsIn("I fixed the rounding. All tests pass. The build succeeds too. All tests pass again.", claimOf);
  assert.deepEqual(c.map((x) => x.kind), ["tests", "build"]);
  assert.equal(c[0]!.words, "All tests pass.");
  assert.deepEqual(claimsIn("I couldn't run the tests.", claimOf), []);
});

test("agentChecks: each kind's last attempt, failing then fixed is a pass", () => {
  const events = [
    call(2, "a", "npm test 2>&1 | tail -40"),
    result(3, "a", "ℹ tests 3\nℹ pass 2\nℹ fail 1\nnot ok 2 - cart total rounds to cents", true),
    call(4, "b", "npm test"),
    result(5, "b", "ℹ tests 3\nℹ pass 3\nℹ fail 0"),
    call(6, "c", "npm run build"),
    result(7, "c", "built", false),
    call(8, "d", "node --version"),
    result(9, "d", "v24"),
  ];
  const got = agentChecks(events, "main", 1, 10);
  assert.deepEqual(got.map((c) => [c.kind, c.command, c.ok, c.passed]), [["tests", "npm test", true, 3], ["build", "npm run build", true, undefined]]);
  assert.ok(got.every((c) => c.by === "agent"));
});

test("fridayCheck reads the runner's exit line, and a command that never started proves nothing", () => {
  const ok = fridayCheck("tests", "npm test", "$ npm test\n(exited 0)\nℹ pass 12\nℹ fail 0\nℹ duration_ms 212", 900);
  assert.equal(ok.ok, true);
  assert.equal(ok.passed, 12);
  assert.equal(ok.exit, 0);
  const bad = fridayCheck("tests", "npm test", "$ npm test\n(exited 1)\nℹ pass 2\nℹ fail 1\nnot ok 3 - the cart total rounds to cents", 900);
  assert.equal(bad.ok, false);
  assert.equal(bad.ran, true);
  const never = fridayCheck("tests", "npm test", "$ npm test\n(exited 127)\nsh: npm: command not found", 10);
  assert.equal(never.ran, false);
  const out = fridayCheck("tests", "npm test", "$ npm test\n(timed out after 600s)\n", 600_000);
  assert.equal(out.ran, false);
  assert.match(out.why ?? "", /out of time/);
  // Windows line ends read the same.
  assert.equal(fridayCheck("build", "npm run build", "$ npm run build\r\n(exited 0)\r\ndone\r\n", 5).ok, true);
});

test("decide: verified, failed and sent back, a claim nothing backed, and Needs you after three tries", () => {
  const claim = { kind: "tests" as const, words: "All tests pass." };
  assert.deepEqual(decide({ claims: [], agent: [check({ by: "agent" })], friday: [], tries: 1 }), { phase: "verified", send: false });
  assert.deepEqual(decide({ claims: [], agent: [], friday: [check({ ok: false, failed: 1 })], tries: 1 }), { phase: "failed", why: "1 test failed", send: true });
  assert.deepEqual(decide({ claims: [], agent: [], friday: [check({ ok: false, failed: 2 })], tries: 3 }), { phase: "needs", why: "2 tests failed", send: false });
  const unbacked = decide({ claims: [claim], agent: [], friday: [check({ passed: 12 })], tries: 1 });
  assert.deepEqual(unbacked, { phase: "unproven", why: "it said the tests pass, but no test ran", send: true });
  assert.equal(decide({ claims: [claim], agent: [check({ by: "agent" })], friday: [], tries: 1 }).phase, "verified");
  assert.deepEqual(decide({ claims: [], agent: [], friday: [], tries: 1 }), { phase: "unproven", why: "this project has no tests Friday knows", send: false });
  assert.equal(decide({ claims: [], agent: [], friday: [check({ ran: false, ok: false, why: "it isn't installed here" })], tries: 1 }).why, "npm test couldn't run: it isn't installed here");
});

test("sendBackText says the failure, or the claim, and the try", () => {
  const t = sendBackText({ why: "1 test failed", check: check({ ok: false, tail: "not ok 1 - rounds\nexpected 10, got 10.004", failing: ["rounds"] }), tryNext: 2 });
  assert.match(t, /^\[Friday\] Friday checked your last turn \(try 2 of 3\)\. `npm test` failed, first at "rounds"\./);
  assert.match(t, /Don't skip or disable anything/);
  const c = sendBackText({ why: "", claim: { kind: "tests", words: "All tests pass." }, check: check({ passed: 12 }), tryNext: 2 });
  assert.match(c, /You said the tests pass, but no test ran in your turn\. Friday ran `npm test` after you: 12 passed\./);
});

test("verdict words, title and facts", () => {
  assert.deepEqual(verdictWords({ phase: "verified", try: 1 }), { text: "Verified", tone: "pass" });
  assert.equal(verdictWords({ phase: "needs", try: 3 }).text, "Needs you · 3 tries failed");
  assert.equal(verdictTitle(verdict({})), "Ready to merge");
  assert.equal(verdictTitle(verdict({ try: 2 })), "On the second try");
  assert.equal(verdictTitle(verdict({ phase: "unproven", claim: { kind: "tests", words: "All tests pass.", backed: false } })), "“All tests pass”, but no test ran");
  assert.equal(verdictFacts(verdict({ checks: [check({ passed: 42 }), check({ kind: "build", command: "npm run build" })], files: [{ path: "a", add: 1, del: 0 }, { path: "b", add: 1, del: 0 }] })), "42 tests pass · builds · 2 files");
  assert.equal(verdictFacts(verdict({ phase: "unproven" })), "1 file");
});

test("verdictOf takes the run's latest, ladderOf its chain, and checkStateOf speaks in its words", () => {
  const first = verdict({ run: 10, root: 10, try: 1, phase: "failed", sent: true, why: "1 test failed", checks: [check({ ok: false, failed: 1, tail: "x" })] });
  const events = [ev(10, { type: "run.ended", outcome: "done" }), ev(11, { ...first, phase: "checking", sent: undefined }), ev(12, first), ev(20, { type: "run.started" }), ev(30, { type: "run.ended", outcome: "done" }), ev(31, verdict({ run: 30, root: 10, try: 2, phase: "checking" }))];
  assert.equal(verdictOf(events, "main", 10)?.phase, "failed");
  assert.equal(verdictOf(events, "main", 30)?.phase, "checking");
  assert.equal(verdictOf(events, "other", 30), null);
  assert.deepEqual(ladderOf(events, "main", verdictOf(events, "main", 30)!).map((l) => l.v.try), [1]);
  // Sent back, the work isn't done: still being checked, never a failure for a second Fix it.
  const sent = checkStateOf(events, "main", 10);
  assert.equal(sent.phase, "checking");
  assert.equal(checkWords(sent)?.text, "Failed · sent back");
  const done = checkStateOf([...events, ev(40, verdict({ run: 30, root: 10, try: 2, checks: [check({ passed: 44 })] }))], "main", 30);
  assert.equal(done.phase, "passed");
  assert.equal(checkWords(done)?.text, "Verified");
  const needs = checkStateOf([ev(50, { type: "run.ended" }), ev(51, verdict({ run: 50, try: 3, phase: "needs", checks: [check({ ok: false, failed: 1, tail: "t" })] }))], "main", 50);
  assert.equal(needs.phase, "failed");
});

test("auditRows: one row a run, its latest verdict, the ask, the sends in its chain, and an undo after it", () => {
  const human = (seq: number, text: string) => ({ ...ev(seq, { type: "instruction", text, interrupt: false }), actor: { id: "u", name: "Ada", kind: "human" } }) as SessionEvent;
  const events = [
    human(1, "Fix the flaky login test\nmore"),
    ev(2, { type: "run.started", causedBy: 1, checkpoint: "abc" }),
    ev(3, { type: "run.ended", outcome: "done" }),
    ev(4, verdict({ run: 3, root: 3, phase: "checking" })),
    ev(5, verdict({ run: 3, root: 3, phase: "failed", sent: true, checks: [check({ ok: false, exit: 1 })] })),
    ev(6, { type: "run.started", causedBy: 5, checkpoint: "def" }),
    ev(7, { type: "run.ended", outcome: "done" }),
    ev(8, verdict({ run: 7, root: 3, try: 2, checks: [check({ passed: 12, exit: 0 })], commit: "9f3e1c2" })),
    ev(9, { type: "folder.restored", sha: "def", undo: "x", restored: 1, removed: 0 }),
  ];
  const rows = auditRows("s1", "Login", events);
  assert.deepEqual(rows.map((r) => [r.run, r.phase, r.try, r.sentBack, r.asked]), [[7, "verified", 2, 1, "Fix the flaky login test"], [3, "failed", 1, 1, "Fix the flaky login test"]]);
  assert.equal(rows[0]!.undoneAt, T0 + 9000);
  assert.equal(rows[1]!.undoneAt, undefined);
  assert.deepEqual(rows[0]!.checks[0], { kind: "tests", command: "npm test", by: "friday", ok: true, ran: true, exit: 0, passed: 12 });
});

test("parseReview reads the JSON however it's wrapped, and words when there is none", () => {
  const j = { verdict: "has issues", summary: "Rounds each line.", matchesAsk: false, extra: ["src/x.ts: not asked"], issues: [{ file: "src/cart.ts", line: 12, severity: "HIGH", text: "rounds each line" }, { severity: "nit", text: "naming" }, { text: "no severity" }], looked: ["the diff"], notJudged: ["speed"] };
  const r = parseReview(`Here it is.\r\n\`\`\`json\r\n${JSON.stringify(j)}\r\n\`\`\``)!;
  assert.equal(r.verdict, "issues");
  assert.equal(r.matchesAsk, false);
  assert.deepEqual(r.issues?.map((i) => i.severity), ["high", "nit", "medium"]);
  assert.equal(r.issues?.[0]?.line, 12);
  assert.equal(parseReview(`blah {"verdict":"looks right","issues":[]} done`)?.verdict, "right");
  assert.equal(parseReview("It looks right to me.")?.verdict, "right");
  assert.equal(parseReview("```json\n{not json}\n```"), null);
  assert.equal(parseReview(""), null);
});

test("pickReviewer: never the author, never one out of usage or signed out; Auto prefers the usual order; a pick sticks", () => {
  const t = (tool: string, o: Record<string, unknown> = {}) => ({ tool: tool as never, path: `/bin/${tool}`, loggedIn: true, ...o });
  const tools = [t("claude"), t("codex", { loggedIn: false }), t("cursor"), t("amp"), t("pi", { unavailable: "no" })];
  assert.equal(pickReviewer(tools, "claude", "auto", () => false)?.tool, "cursor");
  assert.equal(pickReviewer(tools, "claude", "auto", (x) => x === "cursor")?.tool, "amp");
  assert.equal(pickReviewer(tools, "cursor", "auto", () => false)?.tool, "claude");
  assert.equal(pickReviewer(tools, "claude", "amp", () => false)?.tool, "amp");
  assert.equal(pickReviewer(tools, "amp", "amp", () => false), null);
  assert.equal(pickReviewer([t("claude")], "claude", "auto", () => false), null);
});

test("a review's real issues hold a run back and go back to the agent; nits don't", () => {
  const issues = { name: "Codex", verdict: "issues" as const, issues: [{ file: "src/a.ts", line: 3, severity: "high" as const, text: "off by one" }, { severity: "nit" as const, text: "naming" }] };
  assert.deepEqual(decide({ claims: [], agent: [check({ by: "agent" })], friday: [], tries: 1, review: issues }), { phase: "failed", why: "Codex found an issue", send: true });
  assert.equal(decide({ claims: [], agent: [check({ by: "agent" })], friday: [], tries: 3, review: issues }).phase, "needs");
  assert.equal(decide({ claims: [], agent: [check({ by: "agent" })], friday: [], tries: 1, review: { name: "Codex", verdict: "issues", issues: [{ severity: "nit", text: "naming" }] } }).phase, "verified");
  assert.equal(decide({ claims: [], agent: [check({ by: "agent" })], friday: [], tries: 1, review: { skipped: "Review timed out" } }).phase, "verified");
  const t = sendBackText({ why: "", review: issues, tryNext: 2 });
  assert.match(t, /Codex reviewed your change and found:\n- src\/a\.ts:3 \(high\) off by one/);
  assert.doesNotMatch(t, /naming/);
  assert.equal(DOCS_ONLY.test("README.md") && DOCS_ONLY.test("docs/guide.html") && !DOCS_ONLY.test("src/a.ts"), true);
  assert.match(reviewPrompt("Fix the cart", [{ path: "src/a.ts", patch: "+x" }]), /^Review this change\. What the person asked for:\nFix the cart\n\nThe change \(a diff of each file\):\n--- src\/a\.ts\n\+x/);
});

test("a failed test run keeps each failure test by test, read from the whole output, not only its end", () => {
  const files = Array.from({ length: 300 }, (_, i) => `test/t${i}.test.js`).join(" ");
  const out = [
    "$ npm test",
    "(exited 1)",
    "✖ failing tests:",
    "",
    "test at test/cart.test.js:8:1",
    "✖ the cart total rounds to cents (0.4ms)",
    "  AssertionError [ERR_ASSERTION]: expected 10.00, got 10.004",
    "      at TestContext.<anonymous> (/x/test/cart.test.js:8:62)",
    "ℹ pass 24",
    "ℹ fail 1",
    ...Array.from({ length: 40 }, (_, i) => `trailing line ${i}`),
    `Command failed: node --test ${files}`,
  ].join("\n");
  const c = fridayCheck("tests", "npm test", out, 1000);
  assert.equal(c.ok, false);
  assert.deepEqual(c.failures?.map((f) => [f.name, f.file, f.line, f.expected, f.got]), [["the cart total rounds to cents", "test/cart.test.js", 8, "10.00", "10.004"]]);
  // The tail keeps more of a failed run, and the echoed command line is cut, not left to fill it.
  assert.match(c.tail, /Command failed: node --test test\/t0\.test\.js .*… [\d,]+ more characters$/);
  assert.ok(c.tail.split("\n").length > 30);
  // A passing run keeps none.
  assert.equal(fridayCheck("tests", "npm test", "$ npm test\n(exited 0)\nℹ pass 3\nℹ fail 0\n", 10).failures, undefined);
});

test("an issue as its first sentence and the rest; an extra as its paths and what; looked at as chips", () => {
  assert.deepEqual(issueParts("Rounds each line in backtest_soak.py, not the total. A cart of 3 × 3.335 comes to 10.01. Round once at the end."), {
    title: "Rounds each line in backtest_soak.py, not the total.",
    rest: "A cart of 3 × 3.335 comes to 10.01. Round once at the end.",
  });
  assert.deepEqual(issueParts("Short one"), { title: "Short one", rest: "" });
  assert.deepEqual(extraParts("src/forest/model.py, src/forest/seed.py: retunes the seed it was not asked to touch"), { paths: ["src/forest/model.py", "src/forest/seed.py"], what: "retunes the seed it was not asked to touch" });
  assert.deepEqual(extraParts("Logging: it also changed how runs log"), { paths: [], what: "Logging: it also changed how runs log" });
  assert.deepEqual(extraParts("not part of the ask"), { paths: [], what: "not part of the ask" });
  assert.deepEqual(chipsOf(["the whole diff, src/note.js.", "Backtest results were not independently reproduced.", "Fresh holdout; README"]), ["the whole diff", "src/note.js", "Backtest results were not independently reproduced", "Fresh holdout", "README"]);
  assert.deepEqual(linesOf(["how it reads in the app.", "how it reads in the app"]), ["how it reads in the app"]);
});

test("Review with lists the tools that could review here, in Auto's order: not the author, not signed out, not missing, not out of usage", () => {
  const tools = [
    { tool: "claude" as const, path: "/bin/claude", loggedIn: true },
    { tool: "amp" as const, path: "/bin/amp", loggedIn: true },
    { tool: "codex" as const, path: "/bin/codex", loggedIn: null },
    { tool: "cursor" as const, path: "/bin/cursor", loggedIn: false },
    { tool: "gemini" as const, path: null, loggedIn: true },
    { tool: "opencode" as const, path: "/bin/opencode", loggedIn: true, unavailable: "needs Windows Subsystem for Linux" },
    { tool: "pi" as const, path: "/bin/pi", loggedIn: true },
    { tool: "acp" as const, path: "/bin/acp", loggedIn: true },
  ];
  assert.deepEqual(reviewersOf(tools, "claude").map((t) => t.tool), ["codex", "pi", "amp"]);
  assert.deepEqual(reviewersOf(tools, "codex", (t) => t === "pi").map((t) => t.tool), ["claude", "amp"]);
  assert.deepEqual(reviewersOf([], "claude"), []);
});

test("the card's tries line and the Check panel's try agree: a run's own try is v.try, the times it went back before it are v.try - 1", () => {
  const fail = (run: number, t: number, sent: boolean) => verdict({ run, root: 10, try: t, phase: sent ? "failed" : "needs", sent: sent || undefined, checks: [check({ ok: false, failed: 2, passed: 24, tail: "x" })] });
  const events = [
    ev(10, { type: "run.ended", outcome: "done" }), ev(11, fail(10, 1, true)),
    ev(20, { type: "run.ended", outcome: "done" }), ev(21, fail(20, 2, true)),
    ev(30, { type: "run.ended", outcome: "done" }), ev(31, fail(30, 3, false)),
  ];
  for (const run of [10, 20, 30]) {
    const v = verdictOf(events, "main", run)!;
    assert.equal(ladderOf(events, "main", v).length, v.try - 1, `run ${run}: its ladder is the tries before it`);
    // The card never says a try's number, so it can't say a different one from the panel's "try N of 3".
    assert.doesNotMatch(triesWords(v, ladderOf(events, "main", v).length, "Claude Code"), /\bTry \d/i);
  }
  // Try 2, sent back: said as that, not as "Try 3 of 3" (the panel says "try 2 of 3" for it).
  assert.equal(triesWords(verdictOf(events, "main", 20)!, 1, "Claude Code"), "Friday sent it back to Claude Code with the failure");
  // The last try, after two went back.
  const last = verdictOf(events, "main", 30)!;
  assert.equal(triesWords(last, ladderOf(events, "main", last).length, "Claude Code"), "Friday sent it back twice with the failures");
  assert.equal(triesWords(verdict({}), 0, "Claude Code"), "");
  // Said as what went back: the same failures each time, or the review each time.
  assert.equal(triesWords(last, ladderOf(events, "main", last).map((x) => x.v), "Claude Code"), "Friday sent it back twice with the failures");
});
