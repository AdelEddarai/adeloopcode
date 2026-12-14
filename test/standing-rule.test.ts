// A standing instruction said in chat ("never run builds, only tests") is kept for the project:
// standingRule (brain.ts) picks the rule sentences out of a person's message, conservatively —
// a one-off ask, or a "never" buried mid-thought, is not a rule and stays a one-off.
import assert from "node:assert/strict";
import test from "node:test";
import { standingRule } from "../src/brain.js";

test("a plain never/only instruction is the rule", () => {
  assert.equal(standingRule("Never run npm run build or typecheck. Only run tests."), "Never run npm run build or typecheck. Only run tests.");
});

test("the rule is picked out of a message that also asks for work", () => {
  assert.equal(standingRule("Fix the login bug. Never run builds, only tests."), "Never run builds, only tests.");
  assert.equal(standingRule("Please never commit directly to main"), "Please never commit directly to main");
});

test("remember/from-now-on framing is stripped, the rule kept", () => {
  assert.equal(standingRule("Remember: always run the tests before finishing"), "Always run the tests before finishing");
  assert.equal(standingRule("remember that we never edit generated files"), "We never edit generated files");
  assert.equal(standingRule("From now on, only run tests to check your work"), "From now on, only run tests to check your work");
});

test("an ordinary ask states no rule", () => {
  assert.equal(standingRule("Fix the login bug and add a test for it"), null);
  assert.equal(standingRule("The tests never pass on Fridays"), null);
  assert.equal(standingRule("This should always render the list immediately"), null);
  assert.equal(standingRule(""), null);
});

test("several rule sentences are kept together, capped", () => {
  const r = standingRule("Always run tests. Never run builds. Fix the typo in the README too.");
  assert.equal(r, "Always run tests. Never run builds.");
  const long = standingRule(`Never ${"x".repeat(500)}`);
  assert.ok(long && long.length <= 400, "clipped to the lesson cap");
});
