import assert from "node:assert/strict";
import test from "node:test";
import { baselineSafe, commandKey } from "../src/baseline.js";
import { isTestRun, keyOf, lastPiece, piecesOf } from "../src/receipt.js";
import { testPart } from "../src/test-proof.js";
import { chainScope, churnOnly, runScope } from "../src/run-scope.js";
import type { DiffFile, SessionEvent } from "../src/types.js";
import { agentChecks, checkCounts, decide, fridayCheck, kindOf } from "../src/verdict.js";

// Arun, 2026-12-02: "as a user this doesnt even give me any info": a run that only read a file in a folder named live-attack-test
// showed "Ran the tests · passed". A check is a command whose program runs one, never a word somewhere in it.
test("only a real check counts as one: a folder or file named with the word is not", () => {
  for (const c of ["cat /tmp/live-attack-test/slow-login/truth.txt; date -u +%T", "grep -rn build src/", "ls tests/", "cat test/x.ts", "git commit -m 'fix tests and build'", "echo lint"]) assert.equal(kindOf(c), null, c);
});

test("real checks are known by their program", () => {
  const cases: [string, string][] = [
    ["npm test", "tests"],
    ["cd app && npx vitest run", "tests"],
    ["go test ./...", "tests"],
    ["python -m pytest -q", "tests"],
    ["npm run build", "build"],
    ["tsc -b", "build"],
    ["cargo build --release", "build"],
    ["npx tsc --noEmit -p .", "types"],
    ["npm run typecheck", "types"],
    ["mypy src", "types"],
    ["cd app && pnpm lint", "lint"],
    ["npx eslint .", "lint"],
    ["ruff check .", "lint"],
  ];
  for (const [c, k] of cases) assert.equal(kindOf(c), k, c);
});

// Arun's check, 2026-12-06: a Claude Code command that synced and restarted a self-hosted stack, ran a smoke test, then the suite
// with its output in a log, and ended on a grep for failures that found none, so it exited 1. The check said "The tests failed",
// "1 test failed", and showed the deploy line as the test command: the old keyOf cut everything after the first `| tail`.
const DEPLOY = `T=$HOME/.cache/edge-selfhost-test; rsync -a --delete --exclude .env --exclude dump --exclude backups /tmp/edge-cve/deploy/cloud-selfhost/ $T/deploy/cloud-selfhost/ && cd $T/deploy/cloud-selfhost && docker compose restart functions`;
const WHOLE = `${DEPLOY} 2>&1 | tail -1 && sleep 8 && node smoke-test.mjs 2>&1 | tail -2 && docker compose logs functions 2>&1 | grep "\\[router\\]" | tail -2; cd /tmp/edge-cve && git status --short && (npm test > /tmp/edge-sh-test.log 2>&1; tail -1 /tmp/edge-sh-test.log; grep "^  fail" /tmp/edge-sh-test.log)`;
const OUTPUT = "Exit code 1\n Container edge-cloud-functions-1 Started \n\nall checks passed\nfunctions-1  | [router] serving 17 function(s); 6 need a session\nfunctions-1  | [router] serving 17 function(s); 6 need a session\n?? deploy/cloud-selfhost/\n?? server/scripts/test-cloud-selfhost.js\n254 passed, 0 failed, 8 skipped (262 total)";

test("a deploy or sync line is no test run, whatever its paths or output say", () => {
  assert.equal(isTestRun(DEPLOY), false);
  assert.equal(kindOf(DEPLOY), null);
  for (const c of ["rsync -a test/ /tmp/test-copy/", "docker compose restart functions-test", "git commit -m \"fix; npm test passes\"", "echo 'npm test' > notes.txt", "cat server/scripts/test-cloud-selfhost.js"]) assert.equal(isTestRun(c), false, c);
});

test("keyOf drops only the filters: a test after a piped deploy stays in the command", () => {
  assert.equal(keyOf("npm test 2>&1 | tail -40"), "npm test");
  assert.equal(keyOf("a 2>&1 | tail -1 && npm test"), "a && npm test");
  assert.match(keyOf(WHOLE), /npm test > \/tmp\/edge-sh-test\.log/);
  assert.equal(testPart(keyOf(WHOLE)), "npm test > /tmp/edge-sh-test.log");
  assert.equal(lastPiece(WHOLE), 'grep "^  fail" /tmp/edge-sh-test.log');
  // A quoted `|` or `;` is part of its word.
  assert.deepEqual(piecesOf('grep "FAIL\\|ALL PASS" log; npm test'), ['grep "FAIL\\|ALL PASS" log', "npm test"]);
  assert.deepEqual(piecesOf("npm test > /tmp/x.log 2>&1 &"), ["npm test > /tmp/x.log 2>&1"]);
});

const ev = (seq: number, body: unknown): SessionEvent => ({ seq, ts: seq * 1000, actor: { id: "e", name: "Claude Code", kind: "agent" }, body }) as unknown as SessionEvent;
const ran = (command: string, output: string, isError: boolean) => [ev(2, { type: "agent.message", text: "", toolCalls: [{ id: "a", name: "shell", arguments: JSON.stringify({ command }) }] }), ev(3, { type: "tool.result", callId: "a", name: "shell", output, isError })];

test("the case itself: the tests passed, and the 1 came from the grep after them", () => {
  const [c] = agentChecks(ran(WHOLE, OUTPUT, true), "main", 1, 10);
  assert.ok(c);
  assert.equal(c.kind, "tests");
  assert.equal(c.command, "npm test > /tmp/edge-sh-test.log");
  assert.equal(c.ok, true);
  assert.equal(c.ran, true);
  assert.equal(c.passed, 254);
  assert.equal(c.failed, 0);
  assert.equal(c.skipped, 8);
  assert.equal(c.exit, 1);
  assert.match(c.note ?? "", /grep "\^  fail".* exited 1 after the tests passed/);
  const d = decide({ claims: [{ kind: "tests", words: "The smoke test passes 26 of 26 on both." }], agent: [c], friday: [], tries: 1 });
  assert.equal(d.phase, "verified");
  assert.doesNotMatch(JSON.stringify(d), /test failed/);
});

// Each runner's summary with none failed, then a command after it that exits 1: the tests passed, the 1 isn't theirs.
const SUMMARIES: [string, string][] = [
  ["npx vitest run", " Test Files  12 passed (12)\n      Tests  140 passed (140)\n   Duration  3.21s"],
  ["npx jest", "Test Suites: 9 passed, 9 total\nTests:       140 passed, 140 total\nTime:        3.2 s"],
  ["python -m pytest -q", "........\n==== 140 passed, 2 skipped in 3.21s ===="],
  ["go test ./...", "ok  \texample.com/cart\t0.123s\nok  \texample.com/api\t(cached)"],
  ["cargo test", "test result: ok. 140 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.42s"],
  ["node --test", "ℹ tests 140\nℹ pass 140\nℹ fail 0\nℹ duration_ms 212"],
];

test("a summary that says 0 failed with exit 1 from a later command: the tests passed, never \"1 test failed\"", () => {
  for (const [runner, out] of SUMMARIES) {
    const [c] = agentChecks(ran(`${runner} 2>&1 | tail -20; grep -c FAIL /tmp/none.log`, `Exit code 1\n${out}\n0`, true), "main", 1, 10);
    assert.ok(c, runner);
    assert.equal(c.ok, true, runner);
    assert.equal(c.ran, true, runner);
    assert.match(c.note ?? "", /exited 1 after the tests passed/, runner);
    assert.equal(decide({ claims: [], agent: [c], friday: [], tries: 1 }).phase, "verified", runner);
  }
});

test("the runner's own exit 1 beside a summary of 0 failed is not proven, not a failure", () => {
  for (const [runner, out] of SUMMARIES) {
    const [c] = agentChecks(ran(runner, `Exit code 1\n${out}`, true), "main", 1, 10);
    assert.ok(c, runner);
    assert.equal(c.ran, false, runner);
    assert.equal(c.unsure, true, runner);
    assert.match(c.why ?? "", /none failed/, runner);
    const d = decide({ claims: [], agent: [c], friday: [], tries: 1 });
    assert.equal(d.phase, "unproven", runner);
    assert.doesNotMatch(d.why ?? "", /test failed/, runner);
    // Friday's own run of it says the same.
    const f = fridayCheck("tests", runner, `$ ${runner}\n(exited 1)\n${out}`, 100);
    assert.equal(f.ran, false, runner);
    assert.equal(f.unsure, true, runner);
    assert.equal(decide({ claims: [], agent: [], friday: [f], tries: 1 }).phase, "unproven", runner);
  }
});

test("a status that was another command's, with no summary to read, proves nothing: Friday runs the project's own", () => {
  const [c] = agentChecks(ran("npm test > /tmp/t.log 2>&1; grep -q ok /tmp/t.log", "Exit code 1", true), "main", 1, 10);
  assert.ok(c);
  assert.equal(c.ran, false);
  assert.equal(c.unsure, true);
  assert.match(c.why ?? "", /grep -q ok \/tmp\/t\.log.* exited 1 after it/);
  assert.match(checkCounts(c), /^not proven: /);
  // Friday's run of the project's tests then decides it.
  const f = fridayCheck("tests", "npm test", "$ npm test\n(exited 0)\nℹ pass 12\nℹ fail 0", 100);
  assert.equal(decide({ claims: [], agent: [c], friday: [f], tries: 1 }).phase, "verified");
});

test("a real failing test still fails, counted from what the runner printed", () => {
  const out = "Exit code 1\nℹ tests 3\nℹ pass 2\nℹ fail 1\nnot ok 2 - cart total rounds to cents";
  const [c] = agentChecks(ran("npm test 2>&1 | tail -40; grep -c fail /tmp/x", out, true), "main", 1, 10);
  assert.ok(c);
  assert.equal(c.ok, false);
  assert.equal(c.ran, true);
  assert.equal(c.failed, 1);
  assert.deepEqual(decide({ claims: [], agent: [c], friday: [], tries: 1 }), { phase: "failed", why: "1 test failed", send: true });
  // The runner's own failure with nothing printed to count: "the tests failed", never an invented "1 test failed".
  const [bare] = agentChecks(ran("cd app && npm test", "Exit code 1\nnpm ERR! Test failed.", true), "main", 1, 10);
  assert.ok(bare);
  assert.equal(bare.ok, false);
  assert.equal(bare.ran, true);
  assert.equal(decide({ claims: [], agent: [bare], friday: [], tries: 1 }).why, "the tests failed (exit 1)");
  const [own] = agentChecks(ran("npx vitest run", "Exit code 1\n Test Files  1 failed | 11 passed (12)\n      Tests  2 failed | 138 passed (140)", true), "main", 1, 10);
  assert.equal(own?.failed, 2);
  assert.equal(own?.ok, false);
});

test("a build after which grep exits 1 is not \"the build failed\"", () => {
  const [c] = agentChecks(ran("npm run build && grep -q TODO dist/app.js", "Exit code 1\nbuilt in 2.1s", true), "main", 1, 10);
  assert.ok(c);
  assert.equal(c.kind, "build");
  assert.equal(c.unsure, true);
  assert.notEqual(decide({ claims: [], agent: [c], friday: [], tries: 1 }).phase, "failed");
});

test("a baseline never runs a line that syncs, deploys or restarts, and keeps the test in what it does run", () => {
  assert.equal(baselineSafe(commandKey(WHOLE)), false);
  assert.equal(baselineSafe(commandKey(DEPLOY)), false);
  assert.match(commandKey(WHOLE), /npm test/);
  assert.equal(baselineSafe(commandKey("cd app && npm test 2>&1 | tail -40")), true);
  assert.equal(baselineSafe("npm install && npm test"), false);
  assert.equal(baselineSafe("git status --short"), false);
});

const file = (path: string, patch = `+${path}`, additions = 1): DiffFile => ({ path, status: "modified", additions, deletions: 0, patch });

test("scope: only what this run changed counts, tool churn folded apart, what was there before left out", () => {
  // The case: 80 files and 500 more named, mostly skills, all there before the run; the run changed none of them.
  const earlier = [...Array.from({ length: 37 }, (_, i) => file(`.claude/skills/s${i}/SKILL.md`)), file(".claude/launch.json"), file(".claude/skills-lock.json"), file(".dockerignore"), file(".env.example")];
  const more = Array.from({ length: 500 }, (_, i) => `.agents/skills/s${i}/x.md`);
  const same = runScope({ files: earlier, more }, { files: earlier, more });
  assert.deepEqual([same.own.length, same.ownMore.length, same.tools.length, same.toolsMore.length, same.earlier], [0, 0, 0, 0, 541]);
  // A run that writes code and installs skills on the way: the code is the change, the skills and lockfile are folded.
  const after = { files: [...earlier, file("src/cart.ts"), file(".claude/skills/new/SKILL.md"), file("package-lock.json"), file(".env.example", "+changed", 2)], more: [...more, ".agents/skills/new/a.md"] };
  const s = runScope({ files: earlier, more }, after);
  assert.deepEqual(s.own.map((f) => f.path), ["src/cart.ts", ".env.example"]);
  assert.deepEqual(s.tools.map((f) => f.path), [".claude/skills/new/SKILL.md", "package-lock.json"]);
  assert.deepEqual(s.toolsMore, [".agents/skills/new/a.md"]);
  // A lockfile beside a changed manifest is part of the work.
  const dep = runScope(null, { files: [file("package.json"), file("package-lock.json"), file("web/yarn.lock")] });
  assert.deepEqual(dep.own.map((f) => f.path), ["package.json", "package-lock.json"]);
  assert.deepEqual(dep.tools.map((f) => f.path), ["web/yarn.lock"]);
  // The session's first run: everything is its own, but skills are still churn.
  assert.deepEqual(runScope(null, { files: [file("a.ts"), file(".claude/skills/x/SKILL.md")] }).own.map((f) => f.path), ["a.ts"]);
  // A reviewer's "past the ask" about skills folders alone isn't the agent going past it.
  assert.equal(churnOnly([".agents/skills/", ".claude/skills/"]), true);
  assert.equal(churnOnly([".claude/skills-lock.json"]), true);
  assert.equal(churnOnly([".dockerignore"]), false);
});

test("scope of a try sent back: its tries' work together, and a file it put back as it was still counts as its change", () => {
  const page = file("public/checkout.html", "+ok");
  const broken = file("public/checkout.html", "+broken");
  const chainStart = { files: [page] };
  const tryOneEnd = { files: [broken, file("src/api.ts")] };
  const tryTwoEnd = { files: [page, file("src/api.ts")] };
  const s = chainScope(chainStart, tryOneEnd, tryTwoEnd);
  assert.deepEqual(s.own.map((f) => f.path).sort(), ["public/checkout.html", "src/api.ts"]);
  assert.equal(s.earlier, 0);
});
