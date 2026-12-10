/**
 * The check audit (2026-12-06, Arun: "the whole entire checks process is fully accurate and stable as well everything needs to be
 * dynamic and actually correct!"): every mismatch found replaying real session logs through the verdict code, each as a test with the
 * log's own output (paths and names scrubbed, cut to the lines that matter). The audit is in Friday Work HQ/product/designs/
 * check-panel-v2/audit/audit.md; scripts/check-replay.mts replays the logs again.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { lastPiece, splitCommand, unwrapShell } from "../src/receipt.js";
import { agentChecks, decide, fridayCheck, kindOf, type VerdictBody } from "../src/verdict.js";
import { backgrounded, noneFailed, readRun, testCounts, toldExit } from "../src/test-proof.js";
import { failingTests } from "../src/baseline.js";
import { checks } from "../src/claims.js";
import { settled, STALE_MS, STOPPED_WHY, tolerateVerdict, verdictIndex, verdictOf } from "../src/verdict-read.js";
import { sessionChecks } from "../src/check-list.js";
import { checkStateOf } from "../src/check-state.js";
import type { SessionEvent } from "../src/types.js";

const T0 = Date.now() - 5 * 60_000;
const ev = (seq: number, body: unknown, lane?: string, ts = T0 + seq * 1000): SessionEvent => ({ seq, ts, actor: { id: "friday", name: "Friday", kind: "system" }, body, ...(lane ? { lane } : {}) }) as unknown as SessionEvent;
const shell = (seq: number, id: string, command: string) => ev(seq, { type: "agent.message", text: "", toolCalls: [{ id, name: "shell", arguments: JSON.stringify({ command }) }] });
const result = (seq: number, id: string, output: string, isError = false) => ev(seq, { type: "tool.result", callId: id, name: "shell", output, isError });
const isTests = (p: string) => checks("tests", p);

// ── What counts as a check ──

test("a heredoc's body is the command's input, not more commands (a python edit whose script had `make …` counted as a build)", () => {
  const edit = "python3 - <<'EOF'\np='src/editor/editor.css'\nmake the border thinner\ntest('x')\nnpm run build\nEOF";
  assert.equal(kindOf(edit), null);
  assert.deepEqual(splitCommand(edit).length, 1);
  // What follows the heredoc's line still splits, and the line after its end word too.
  const then = "cat > notes.md <<EOF && npm test\nnpm run build\nEOF\necho done";
  assert.equal(kindOf(then), "tests");
  assert.deepEqual(splitCommand(then).map((p) => p.text), ["cat > notes.md <<EOF", "npm test", "echo done"]);
});

test("Codex's `/bin/zsh -lc \"…\"` is read as the line inside it (its test runs were never counted)", () => {
  assert.equal(unwrapShell(`/bin/zsh -lc "cd app && npm test"`), "cd app && npm test");
  assert.equal(unwrapShell(`bash -lc 'cd x && ./node_modules/.bin/jest --ci'`), "cd x && ./node_modules/.bin/jest --ci");
  assert.equal(unwrapShell(`sh -c 'echo '"'"'hi'"'"''`), "echo 'hi'");
  assert.equal(unwrapShell("npm test"), null);
  assert.equal(kindOf(`/bin/zsh -lc "cd mobile && npx jest --ci"`), "tests");
  assert.equal(lastPiece(`/bin/zsh -lc "npm test | tail -5"`), "tail -5");
});

test("a program named by its path counts as itself (./node_modules/.bin/tsc, ~/.cargo/bin/cargo test, a venv's python -m pytest)", () => {
  assert.equal(kindOf("./node_modules/.bin/tsc --noEmit --incremental false -p tsconfig.json"), "types");
  assert.equal(kindOf("./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/jest --ci --runInBand"), "tests");
  assert.equal(kindOf("~/.cargo/bin/cargo test --manifest-path src-tauri/Cargo.toml"), "tests");
  assert.equal(kindOf("cd ml && .venv-train/bin/python -m pytest -q tests/test_eval.py 2>&1 | tail -2"), "tests");
  // A path alone is no runner: `cat ./node_modules/.bin/tsc` reads a file.
  assert.equal(kindOf("cat ./node_modules/.bin/tsc"), null);
});

test("runners the audit found missed: a test file run by node or python, xcodebuild test, go vet, deno check, cargo check", () => {
  assert.equal(kindOf("node server/scripts/test-wan-remediation.js"), "tests");
  assert.equal(kindOf("python3 ml/tests/test_cloud_export.py"), "tests");
  assert.equal(kindOf("node src/cart.test.mjs"), "tests");
  assert.equal(kindOf("xcodebuild -scheme App -destination 'platform=iOS Simulator,name=iPhone 16' test"), "tests");
  assert.equal(kindOf("xcodebuild -scheme App build"), "build");
  assert.equal(kindOf("go vet ./..."), "lint");
  assert.equal(kindOf("deno check supabase/functions/x/index.ts"), "types");
  assert.equal(kindOf("cargo check"), "types");
  // Still not checks: words, reads and a loop around a script.
  for (const c of ["git commit -m 'fix tests'", "grep -rn test/ src", "node --check agent.js", "cat server/scripts/test-x.js"]) assert.equal(kindOf(c), null, c);
});

// ── Counting what ran ──

test("a project runner's own last summary is the run's, not the first runner's inside it (\"0 tests failed\" of a run where 2 did)", () => {
  const out = [
    "ℹ tests 26", "ℹ pass 26", "ℹ fail 0", "PASS test_sensor_feed",
    "  pass    scripts/test-live-attack-test.py (11.0s)",
    "----------------------------------------------------------------------", "Ran 12 tests in 1.453s", "", "OK",
    "", "247 passed, 2 failed, 8 skipped (257 total)", "failed: test-autopatch-helper.js, test-reservoir-persist.js",
  ].join("\n");
  assert.deepEqual(testCounts(out), { passed: 247, failed: 2, skipped: 8 });
  assert.deepEqual(failingTests(out), ["test-autopatch-helper.js", "test-reservoir-persist.js"]);
  const c = fridayCheck("tests", "npm test", `$ npm test\n(exited 1)\n${out}`, 430_319);
  assert.equal(c.ok, false);
  assert.equal(c.failed, 2);
  assert.match(decide({ claims: [], agent: [], friday: [c], tries: 1 }).why!, /^2 tests failed$/);
});

test("a hundred and forty failing said as 140, not as the 2 the first runner printed", () => {
  const out = ["✖ a labelled scan is visible in the replay", "ℹ pass 24", "ℹ fail 2", "Ran 12 tests in 1.0s", "", "OK", "109 passed, 140 failed, 8 skipped (257 total)"].join("\n");
  assert.deepEqual(testCounts(out), { passed: 109, failed: 140, skipped: 8 });
});

test("Python's unittest and Deno's summaries are read", () => {
  assert.deepEqual(testCounts("....\n----------------------------------------------------------------------\nRan 13 tests in 12.328s\n\nOK"), { passed: 13, failed: 0 });
  assert.deepEqual(testCounts("Ran 5 tests in 0.1s\n\nFAILED (failures=1, errors=1, skipped=1)"), { passed: 2, failed: 2, skipped: 1 });
  assert.deepEqual(testCounts("ok | 175 passed (26 steps) | 0 failed (10s)"), { passed: 175, failed: 0 });
  assert.deepEqual(testCounts("FAILED | 3 passed | 1 failed | 2 ignored (2s)"), { passed: 3, failed: 1, skipped: 2 });
  assert.deepEqual(failingTests("FAIL: test_upload (tests.test_sink.SinkTest.test_upload)\nERROR: test_dns (tests.test_sink.SinkTest.test_dns)"), ["test_upload (tests.test_sink.SinkTest.test_upload)", "test_dns (tests.test_sink.SinkTest.test_dns)"]);
});

test("Jest, Vitest, node --test and cargo read as before", () => {
  assert.deepEqual(testCounts("Test Suites: 2 failed, 9 passed, 11 total\nTests:       2 failed, 129 passed, 131 total"), { passed: 129, failed: 2 });
  assert.deepEqual(testCounts(" Test Files  1 failed | 10 passed (11)\n      Tests  1 failed | 134 passed (135)"), { passed: 134, failed: 1 });
  assert.deepEqual(testCounts("ℹ tests 27\nℹ pass 27\nℹ fail 0"), { passed: 27, failed: 0 });
  assert.deepEqual(testCounts("test result: ok. 12 passed; 0 failed; 1 ignored\ntest result: ok. 3 passed; 0 failed; 0 ignored"), { passed: 15, failed: 0, skipped: 1 });
  // Windows line ends change nothing.
  assert.deepEqual(testCounts("Tests:       1 failed, 4 passed, 5 total\r\n"), { passed: 4, failed: 1 });
});

// ── Whose exit status it was ──

test("`tsc; echo \"tsc exit: $?\"` is read by the number it printed, never by echo's 0 (types that didn't check read as checking)", () => {
  const command = 'npx tsc -p tsconfig.app.json --noEmit; echo "tsc exit: $?"';
  const isTypes = (p: string) => checks("types", p);
  assert.equal(toldExit(command, "src/a.ts(3,1): error TS2304: Cannot find name 'x'.\ntsc exit: 2", isTypes), 2);
  assert.equal(readRun({ command, output: "src/a.ts(3,1): error TS2304: Cannot find name 'x'.\ntsc exit: 2", said: false, tests: false, isCheck: isTypes }).state, "fail");
  assert.equal(readRun({ command, output: "tsc exit: 0", said: false, tests: false, isCheck: isTypes }).state, "pass");
  // zsh's ${pipestatus[1]} the same way.
  assert.equal(toldExit('./node_modules/.bin/tsc --noEmit -p . 2>&1 | tail -5; echo "tsc exit=${pipestatus[1]}"', "tsc exit=0", isTypes), null);
  // `&& echo OK`: OK printed, passed; not printed, failed.
  assert.equal(readRun({ command: "npx tsc --noEmit && echo TSC-OK; npx expo lint", output: "TSC-OK\n✖ 0 problems", said: false, tests: false, isCheck: isTypes }).state, "pass");
  assert.equal(readRun({ command: "npx tsc --noEmit && echo TSC-OK; git status --short", output: "src/a.ts(1,1): error TS1005", said: false, tests: false, isCheck: isTypes }).state, "fail");
});

test("`npm test && git diff --check` exiting 0 passed; `npm test; git diff --check` with no summary can't be told", () => {
  assert.equal(readRun({ command: "node server/scripts/test-reservoir.js && git diff --check", output: "  ok saved\n", said: false, tests: true, isCheck: isTests }).state, "pass");
  const r = readRun({ command: "node server/scripts/test-reservoir.js; git diff --check", output: "  ok saved\n", said: false, tests: true, isCheck: isTests });
  assert.equal(r.state, "unsure");
  assert.match(r.why!, /git diff --check/);
  // A test script's own last word, said outright, is its summary.
  assert.equal(readRun({ command: "node server/scripts/test-reservoir.js; git diff --check", output: "  ok saved\n\nALL PASS\n", said: false, tests: true, isCheck: isTests }).state, "pass");
  assert.equal(noneFailed("nft-enforce: all checks passed"), true);
  assert.equal(noneFailed("x: 1 failed\nall checks passed"), false);
});

test("a test run its tool put in the background proves nothing (it was shown as passing)", () => {
  const out = "Command running in background with ID: bf9i2w0nd. Output is being written to: /private/tmp/x/tasks/bf9i2w0nd.output";
  assert.equal(backgrounded(out), true);
  const events = [ev(1, { type: "run.started" }), shell(2, "c1", "npm test 2>&1 | tail -4"), result(3, "c1", out), ev(4, { type: "run.ended", outcome: "done" })];
  assert.deepEqual(agentChecks(events, "main", 1, 4), []);
});

test("output sent to a file: the tool's own failed flag is the test's, said without a count it never printed", () => {
  const events = [ev(1, { type: "run.started" }), shell(2, "c1", "npm test > /tmp/x/rerun.log 2>&1"), result(3, "c1", "Command failed.", true), ev(4, { type: "run.ended", outcome: "done" })];
  const [c] = agentChecks(events, "main", 1, 4);
  assert.equal(c!.ok, false);
  assert.equal(c!.failed, undefined);
  assert.equal(decide({ claims: [], agent: [c!], friday: [], tries: 1 }).why, "the tests failed");
});

// ── Stable ──

test("a check left on Checking with no word for STALE_MS reads as stopped, Not proven, its stages under way stopped", () => {
  const v = { type: "proof.verdict", run: 5, root: 5, try: 1, phase: "checking", claims: 0, stages: [{ key: "tests", state: "done" }, { key: "walk", state: "running", note: "Walking the home page" }], checks: [], files: [], notChecked: [], where: "This computer", started: 0 } as unknown as VerdictBody;
  const now = T0 + 10_000 + STALE_MS + 1;
  const s = settled(v, T0 + 10_000, now);
  assert.equal(s.phase, "unproven");
  assert.equal(s.why, STOPPED_WHY);
  assert.equal(s.stopped, true);
  assert.deepEqual(s.stages.map((x) => x.state), ["done", "skipped"]);
  assert.equal(settled(v, T0 + 10_000, T0 + 20_000), v);
  // Everywhere that reads a verdict reads it so: the panel, the chat's index, the Checks list, the badge.
  const events = [ev(5, { type: "run.ended", outcome: "done" }), ev(10, v, undefined, T0 + 10_000)];
  assert.equal(verdictOf(events, "main", 5, now)!.phase, "unproven");
  assert.equal(verdictIndex(events, now).get("main:5")?.phase, "unproven");
  assert.equal(sessionChecks(events, () => "Claude Code", undefined, now)[0]!.word, "Not proven");
  assert.equal(verdictOf(events, "main", 5, T0 + 20_000)!.phase, "checking");
  assert.equal(checkStateOf(events, "main", 5).phase, "checking");
});

test("a verdict kept by an older Friday, missing its lists, is made whole and never breaks a reader", () => {
  const old = ev(9, { type: "proof.verdict", run: 7, phase: "verified" });
  tolerateVerdict(old);
  const b = old.body as VerdictBody;
  assert.deepEqual([b.stages, b.checks, b.files, b.notChecked, b.root, b.try, b.where], [[], [], [], [], 7, 1, "This computer"]);
  const odd = ev(10, { type: "proof.verdict", run: 8, phase: "weird", checks: [{ kind: "tests", ok: true }], walks: [{ name: "x" }], review: { issues: "none" } });
  tolerateVerdict(odd);
  const o = odd.body as VerdictBody;
  assert.equal(o.phase, "unproven");
  assert.deepEqual([o.checks[0]!.tail, o.checks[0]!.ran, o.checks[0]!.by], ["", true, "agent"]);
  assert.deepEqual(o.walks![0]!.steps, []);
  assert.deepEqual(o.review!.issues, []);
  const rows = sessionChecks([ev(6, { type: "run.ended", outcome: "done" }), old, odd], () => "Codex");
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => typeof r.tests.text === "string"));
  // Any other event passes as it is.
  const other = ev(11, { type: "run.ended", outcome: "done" });
  assert.equal(tolerateVerdict(other), other);
});
