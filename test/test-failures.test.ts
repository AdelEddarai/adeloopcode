import assert from "node:assert/strict";
import { test } from "node:test";
import { clipLine, clipLines, expectGotIn, failLine, lastLines, testFailures } from "../src/test-failures.js";

// Real output of `node --test` (Node 26, spec reporter) on two failing tests among passing ones, then the runner script echoing the
// command it ran, every test file on one line: the run Arun's check panel showed only the end of (2026-12-02).
const files = Array.from({ length: 240 }, (_, i) => `tests/forest/test_model_${String(i).padStart(3, "0")}.test.js`);
const NODE_SPEC = [
  "✔ adds two numbers (0.276916ms)",
  "✖ the cart total rounds to cents (0.388166ms)",
  "✖ forest model keeps its seed (0.479792ms)",
  "✔ ok one (0.072709ms)",
  "ℹ tests 26",
  "ℹ suites 0",
  "ℹ pass 24",
  "ℹ fail 2",
  "ℹ cancelled 0",
  "ℹ skipped 0",
  "ℹ todo 0",
  "ℹ duration_ms 94032.958",
  "",
  "✖ failing tests:",
  "",
  "test at test/a.test.js:3:1",
  "✖ the cart total rounds to cents (0.388166ms)",
  "  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:",
  "  ",
  "  10.004 !== 10",
  "  ",
  "      at TestContext.<anonymous> (/Users/me/edge/test/a.test.js:3:53)",
  "      at Test.runInAsyncScope (node:async_hooks:226:14)",
  "      at Test.run (node:internal/test_runner/test:1402:25)",
  "      at async startSubtestAfterBootstrap (node:internal/test_runner/harness:387:3) {",
  "    generatedMessage: true,",
  "    code: 'ERR_ASSERTION',",
  "    actual: 10.004,",
  "    expected: 10,",
  "    operator: 'strictEqual',",
  "    diff: 'simple'",
  "  }",
  "",
  "test at test/b.test.js:2:1",
  "✖ forest model keeps its seed (0.479792ms)",
  "  AssertionError [ERR_ASSERTION]: expected 42, got 41",
  "      at TestContext.<anonymous> (/Users/me/edge/test/b.test.js:2:52)",
  "      at Test.runInAsyncScope (node:async_hooks:226:14)",
  "      at startSubtestAfterBootstrap (node:internal/test_runner/harness:387:17) {",
  "    generatedMessage: false,",
  "    code: 'ERR_ASSERTION',",
  "    actual: false,",
  "    expected: true,",
  "    operator: '=='",
  "  }",
  `Command failed: node --test ${files.join(" ")}`,
].join("\n");

test("node --test (spec): each failing test, its file and line, expected and got, and its lines without the runner's frames", () => {
  const f = testFailures(NODE_SPEC);
  assert.equal(f.length, 2);
  assert.deepEqual(
    { name: f[0]!.name, file: f[0]!.file, line: f[0]!.line, expected: f[0]!.expected, got: f[0]!.got },
    { name: "the cart total rounds to cents", file: "test/a.test.js", line: 3, expected: "10", got: "10.004" },
  );
  assert.match(f[0]!.excerpt, /^AssertionError \[ERR_ASSERTION\]: Expected values to be strictly equal:/);
  assert.match(f[0]!.excerpt, /10\.004 !== 10/);
  assert.doesNotMatch(f[0]!.excerpt, /node:internal|generatedMessage|Command failed|\/Users\/me|^\s*$/m);
  assert.match(f[0]!.excerpt, /at TestContext\.<anonymous> \(test\/a\.test\.js:3:53\)/);
  assert.deepEqual([f[1]!.name, f[1]!.file, f[1]!.expected, f[1]!.got], ["forest model keeps its seed", "test/b.test.js", "42", "41"]);
});

test("the same output with Windows line ends reads the same", () => {
  const f = testFailures(NODE_SPEC.replace(/\n/g, "\r\n"));
  assert.deepEqual(f.map((x) => [x.name, x.file, x.expected, x.got]), [
    ["the cart total rounds to cents", "test/a.test.js", "10", "10.004"],
    ["forest model keeps its seed", "test/b.test.js", "42", "41"],
  ]);
  assert.ok(!f.some((x) => x.excerpt.includes("\r")));
});

test("node --test (TAP): not ok, its location and its error", () => {
  const tap = [
    "TAP version 13",
    "# Subtest: the cart total rounds to cents",
    "not ok 2 - the cart total rounds to cents",
    "  ---",
    "  duration_ms: 0.428208",
    "  type: 'test'",
    "  location: '/Users/me/edge/test/a.test.js:3:1'",
    "  failureType: 'testCodeFailure'",
    "  error: |-",
    "    Expected values to be strictly equal:",
    "    ",
    "    10.004 !== 10",
    "    ",
    "  code: 'ERR_ASSERTION'",
    "  name: 'AssertionError'",
    "  expected: 10",
    "  actual: 10.004",
    "  operator: 'strictEqual'",
    "  stack: |-",
    "    TestContext.<anonymous> (/Users/me/edge/test/a.test.js:3:53)",
    "  ...",
    "# Subtest: suite",
    "not ok 3 - suite",
    "  ---",
    "  failureType: 'subtestsFailed'",
    "  ...",
    "# pass 1",
    "# fail 2",
  ].join("\n");
  const f = testFailures(tap);
  assert.equal(f.length, 1);
  assert.deepEqual([f[0]!.name, f[0]!.file, f[0]!.line, f[0]!.expected, f[0]!.got], ["the cart total rounds to cents", "test/a.test.js", 3, "10", "10.004"]);
  assert.match(f[0]!.excerpt, /10\.004 !== 10/);
});

test("Vitest: FAIL file > suite > name, its diff, its line", () => {
  const out = [
    " ❯ src/cart.test.ts (3 tests | 1 failed) 12ms",
    "   × cart > rounds to cents 5ms",
    "",
    "⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯",
    "",
    " FAIL  src/cart.test.ts > cart > rounds to cents",
    "AssertionError: expected 10.004 to be 10 // Object.is equality",
    "",
    "- Expected",
    "+ Received",
    "",
    "- 10",
    "+ 10.004",
    "",
    " ❯ src/cart.test.ts:8:20",
    "      6|   it('rounds to cents', () => {",
    "      7|     const t = total([3.334, 3.335, 3.335]);",
    "      8|     expect(t).toBe(10);",
    "       |                   ^",
    "",
    "⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯",
    "",
    " Test Files  1 failed (1)",
    "      Tests  1 failed | 2 passed (3)",
  ].join("\n");
  const f = testFailures(out);
  assert.deepEqual([f[0]!.name, f[0]!.file, f[0]!.line, f[0]!.expected, f[0]!.got], ["cart › rounds to cents", "src/cart.test.ts", 8, "10", "10.004"]);
  assert.match(f[0]!.excerpt, /^AssertionError: expected 10\.004 to be 10/);
});

test("Jest: ● Suite › name, Expected and Received, the code frame, not the stack", () => {
  const out = [
    "FAIL src/cart.test.js",
    "  cart",
    "    ✕ rounds to cents (5 ms)",
    "",
    "  ● cart › rounds to cents",
    "",
    "    expect(received).toBe(expected) // Object.is equality",
    "",
    "    Expected: 10",
    "    Received: 10.004",
    "",
    "       6 | test('rounds to cents', () => {",
    "    >  8 |   expect(total()).toBe(10);",
    "         |                   ^",
    "",
    "      at Object.<anonymous> (src/cart.test.js:8:19)",
    "      at Promise.then.completed (node_modules/jest-circus/build/utils.js:298:28)",
    "",
    "Test Suites: 1 failed, 1 total",
    "Tests:       1 failed, 2 passed, 3 total",
  ].join("\n");
  const f = testFailures(out);
  assert.deepEqual([f[0]!.name, f[0]!.file, f[0]!.line, f[0]!.expected, f[0]!.got], ["cart › rounds to cents", "src/cart.test.js", 8, "10", "10.004"]);
  assert.doesNotMatch(f[0]!.excerpt, /jest-circus/);
});

test("pytest: the FAILURES blocks, the E lines, the whole test id", () => {
  const out = [
    "============================= test session starts ==============================",
    "collected 26 items",
    "",
    "tests/test_backtest.py ........................FF                       [100%]",
    "",
    "=================================== FAILURES ===================================",
    "_______________________________ test_soak_rounds _______________________________",
    "",
    "    def test_soak_rounds():",
    ">       assert soak(0.3) == 10",
    "E       assert 10.004 == 10",
    "E        +  where 10.004 = soak(0.3)",
    "",
    "tests/test_backtest.py:77: AssertionError",
    "____________________________ test_holdout_is_fresh _____________________________",
    "",
    "    def test_holdout_is_fresh():",
    ">       raise ValueError('holdout overlaps training rows')",
    "E       ValueError: holdout overlaps training rows",
    "",
    "tests/test_backtest.py:91: ValueError",
    "=========================== short test summary info ============================",
    "FAILED tests/test_backtest.py::test_soak_rounds - assert 10.004 == 10",
    "FAILED tests/test_backtest.py::test_holdout_is_fresh - ValueError: holdout overlaps training rows",
    "========================= 2 failed, 24 passed in 94.21s =========================",
  ].join("\n");
  const f = testFailures(out);
  assert.deepEqual(f.map((x) => [x.name, x.file, x.line]), [
    ["tests/test_backtest.py::test_soak_rounds", "tests/test_backtest.py", 77],
    ["tests/test_backtest.py::test_holdout_is_fresh", "tests/test_backtest.py", 91],
  ]);
  assert.deepEqual([f[0]!.expected, f[0]!.got], ["10", "10.004"]);
  assert.match(f[1]!.excerpt, /ValueError: holdout overlaps training rows/);
  // pytest -q --tb=no: the summary alone.
  const short = testFailures("FAILED tests/test_a.py::test_x - assert 1 == 2\n1 failed in 0.1s");
  assert.deepEqual([short[0]!.name, short[0]!.file, short[0]!.expected, short[0]!.got], ["tests/test_a.py::test_x", "tests/test_a.py", "2", "1"]);
});

test("go test: --- FAIL and what the test logged", () => {
  const out = [
    "=== RUN   TestRounds",
    "    cart_test.go:8: expected 10, got 10.004",
    "--- FAIL: TestRounds (0.00s)",
    "=== RUN   TestOK",
    "--- PASS: TestOK (0.00s)",
    "FAIL",
    "FAIL\texample.com/cart\t0.002s",
  ].join("\n");
  const f = testFailures(out);
  assert.deepEqual([f[0]!.name, f[0]!.file, f[0]!.line, f[0]!.expected, f[0]!.got], ["TestRounds", "cart_test.go", 8, "10", "10.004"]);
});

test("nothing a runner said: no failures; the last lines, long ones cut", () => {
  assert.deepEqual(testFailures("Command failed: npm test\nexit 1"), []);
  const long = `x\n${"y".repeat(5000)}`;
  assert.equal(lastLines(long), `x\n${"y".repeat(300)}… 4,700 more characters`);
  assert.equal(lastLines(Array.from({ length: 100 }, (_, i) => `l${i}`).join("\n")).split("\n").length, 80);
  assert.equal(clipLine("abc", 300), "abc");
  assert.equal(clipLines("a\r\n\u001b[31mb\u001b[0m"), "a\nb");
});

test("failLine marks what failed, not a summary saying nothing did", () => {
  assert.ok(failLine("✖ the cart total rounds to cents"));
  assert.ok(failLine("not ok 2 - x"));
  assert.ok(failLine("AssertionError [ERR_ASSERTION]: x"));
  assert.ok(failLine("E       assert 1 == 2"));
  assert.ok(!failLine("ℹ fail 0"));
  assert.ok(!failLine("✔ adds two numbers"));
  assert.ok(!failLine("Tests  0 failed | 3 passed"));
});

test("expectGotIn reads the shapes runners print", () => {
  assert.deepEqual(expectGotIn("AssertionError: expected [ 1 ] to deeply equal [ 2 ]"), { expected: "[ 2 ]", got: "[ 1 ]" });
  assert.equal(expectGotIn("TypeError: x is not a function"), null);
});
