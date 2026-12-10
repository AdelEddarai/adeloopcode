// The CI fixer (Arun, 2026-12-06: "Ticket to pr and ci fixer"): a red run re-run once before any fix (green then is flaky), fixes
// within the tries and the day's cap, never a push to main, a fork or someone else's pull request, the log trimmed to the failing
// step, and the comments it leaves.
import assert from "node:assert/strict";
import test from "node:test";
import { ciBrief, ciFixComment, ciGiveUpComment, ciLine, ciMoved, ciNext, CI_DEFAULTS, CI_MARK, cleanCiSettings, failingCommand, firstError, fixesLeft, localRerun, mayTouch, trimCiLog, type CiLook, type CiWatch } from "../src/ci-fixer.js";

const watch = (over: Partial<CiWatch> = {}): CiWatch => ({ id: "acme/site#43", repo: "acme/site", pr: 43, url: "https://github.com/acme/site/pull/43", branch: "friday/42-csv", base: "main", origin: "friday", state: "watching", at: 0, stateAt: 0, tries: 0, reran: [], attempts: [], line: "CI watched", history: [], ...over });
const red = (head = "a1"): CiLook => ({ pr: "open", head, state: "failing", failing: [{ name: "test", runId: "900", jobId: "901" }] });
const green = (head = "a1"): CiLook => ({ pr: "open", head, state: "passing", failing: [] });
const S = { tries: 2, perDay: 4 };
const NOW = 10 * 24 * 3_600_000;

test("red: re-run the failed jobs once first; green after it is flaky and nothing changes", () => {
  assert.deepEqual(ciNext(watch(), red(), S, NOW, 0), { kind: "rerun", runIds: ["900"] });
  const rerunning = watch({ state: "rerunning", stateAt: NOW, reran: ["a1"] });
  assert.equal(ciNext(rerunning, red(), S, NOW + 1000, 60_000).kind, "wait", "GitHub is given a moment before the old red is read as the answer");
  assert.deepEqual(ciNext(rerunning, green(), S, NOW + 1000, 60_000), { kind: "flaky" }, "a pass needs no wait");
  assert.deepEqual(ciNext(rerunning, red(), S, NOW + 61_000, 60_000), { kind: "fix", try: 1 }, "red again: a fix");
  assert.equal(ciNext(watch(), { ...red(), state: "running" }, S, NOW, 0).kind, "wait");
  assert.deepEqual(ciNext(watch(), green(), S, NOW, 0), { kind: "green" });
});

test("a fix pushed: green is fixed; red again on Friday's own push is not re-run, it is the next try, then the person", () => {
  const pushed = watch({ state: "pushed", stateAt: NOW, pushed: "b2", reran: ["a1", "b2"], tries: 1, attempts: [NOW] });
  assert.deepEqual(ciNext(pushed, green("b2"), S, NOW + 1, 0), { kind: "fixed" });
  assert.deepEqual(ciNext(pushed, red("b2"), S, NOW + 1, 0), { kind: "fix", try: 2 });
  assert.deepEqual(ciNext({ ...pushed, tries: 2 }, red("b2"), S, NOW + 1, 0), { kind: "give-up", why: "CI is still red after 2 fixes." });
  assert.equal(ciNext(watch({ state: "fixing" }), red(), S, NOW, 0).kind, "wait", "while the agent fixes, nothing else");
  assert.equal(ciNext(watch({ state: "gave-up", head: "a1" }), red("a1"), S, NOW, 0).kind, "wait", "gave up on this commit: it waits on you");
  assert.deepEqual(ciNext(watch({ state: "gave-up", head: "a1" }), red("c3"), S, NOW, 0), { kind: "rerun", runIds: ["900"] }, "a new commit: a fresh look");
  assert.deepEqual(ciNext(watch(), { ...red(), pr: "merged" }, S, NOW, 0), { kind: "closed", merged: true });
  assert.equal(ciNext(watch({ reran: ["a1"] }), { pr: "open", head: "a1", state: "failing", failing: [{ name: "lint" }] }, S, NOW, 0).kind, "fix", "nothing to re-run (no run id): straight to a fix");
});

test("the day's cap: fixes a pull request a day, at most", () => {
  const a = [NOW - 1000, NOW - 2000, NOW - 3000, NOW - 4000];
  assert.equal(fixesLeft(a, NOW, 4), 0);
  assert.equal(fixesLeft([...a.slice(1), NOW - 25 * 3_600_000], NOW, 4), 1, "a day old doesn't count");
  const capped = ciNext(watch({ reran: ["a1"], attempts: a }), red(), { tries: 9, perDay: 4 }, NOW, 0);
  assert.equal(capped.kind, "give-up");
  assert.match((capped as { why: string }).why, /4 fixes on this pull request today/);
});

test("guardrails: never main or the default branch, never a fork, only Friday's own pull requests unless the person's are turned on", () => {
  assert.deepEqual(mayTouch({ branch: "friday/42-csv", base: "main" }, "friday", { scope: "friday" }, ""), { ok: true });
  assert.equal(mayTouch({ branch: "main", base: "develop" }, "friday", { scope: "friday" }, "").ok, false);
  assert.equal(mayTouch({ branch: "trunk", base: "x" }, "friday", { scope: "mine" }, "").ok, false, "named like a mainline");
  assert.equal(mayTouch({ branch: "release-2", base: "release-2" }, "friday", { scope: "friday" }, "").ok, false, "its own base");
  assert.equal(mayTouch({ branch: "feature", base: "dev", defaultBranch: "feature" }, "friday", { scope: "friday" }, "").ok, false, "the default branch, whatever it's called");
  assert.equal(mayTouch({ branch: "feature", base: "main", fork: true }, "friday", { scope: "friday" }, "").ok, false);
  assert.equal(mayTouch({ branch: "", base: "main" }, "friday", { scope: "friday" }, "").ok, false);
  assert.equal(mayTouch({ branch: "ada/fix", base: "main", author: "ada" }, "mine", { scope: "friday" }, "ada").ok, false, "the person's own only when turned on");
  assert.deepEqual(mayTouch({ branch: "ada/fix", base: "main", author: "Ada" }, "mine", { scope: "mine" }, "ada"), { ok: true });
  assert.equal(mayTouch({ branch: "kim/fix", base: "main", author: "kim" }, "mine", { scope: "mine" }, "ada").ok, false, "never someone else's");
});

const LOG = [
  "test\tSet up job\t2026-12-06T10:00:00.0000000Z ##[group]Run actions/checkout@v4",
  "test\tSet up job\t2026-12-06T10:00:01.0000000Z Syncing repository",
  "test\tSet up job\t2026-12-06T10:00:02.0000000Z ##[endgroup]",
  "test\tRun npm test\t2026-12-06T10:00:03.0000000Z ##[group]Run npm test",
  "test\tRun npm test\t2026-12-06T10:00:04.0000000Z > site@1.0.0 test",
  "test\tRun npm test\t2026-12-06T10:00:05.0000000Z ✓ reads rows",
  "test\tRun npm test\t2026-12-06T10:00:06.0000000Z ✕ encodes commas (4 ms)",
  "test\tRun npm test\t2026-12-06T10:00:07.0000000Z   Expected: \"a,\\\"b\\\"\"",
  "test\tRun npm test\t2026-12-06T10:00:08.0000000Z   Received: \"a,b\"",
  "test\tRun npm test\t2026-12-06T10:00:09.0000000Z ##[error]Process completed with exit code 1.",
].join("\n");

test("the log trimmed to the failing step: GitHub's prefixes gone, from its Run line to its error", () => {
  const t = trimCiLog(LOG);
  assert.equal(t.split("\n")[0], "Run npm test");
  assert.doesNotMatch(t, /checkout|Syncing/, "earlier steps left out");
  assert.match(t, /✕ encodes commas/);
  assert.match(t, /Error: Process completed with exit code 1\.$/);
  assert.equal(failingCommand(LOG), "npm test");
  assert.equal(firstError(t), "✕ encodes commas (4 ms)");
  const long = ["##[group]Run npm test", ...Array.from({ length: 400 }, (_, i) => `ok line ${i} with some words to make it longer`), "FAIL src/csv.test.ts", "  Error: boom", ...Array.from({ length: 50 }, (_, i) => `after ${i}`), "##[error]Process completed with exit code 1."].join("\n");
  const cut = trimCiLog(long, 600);
  assert.ok(cut.length <= 601, "capped");
  assert.match(cut, /FAIL src\/csv\.test\.ts/, "the errors kept when cut");
  assert.doesNotMatch(cut, /ok line 200/, "the noise between left out");
  assert.equal(trimCiLog(""), "");
  assert.match(trimCiLog("just a line\nerror: x"), /error: x/, "no groups: the log as it is");
});

test("the brief, the agent's re-run line, and the comments", () => {
  const b = ciBrief(watch({ tries: 1 }), [{ name: "test", log: "✕ boom", command: "npm test", link: "https://github.com/acme/site/actions/runs/900/job/901" }], 2);
  assert.match(b, /try 1 of 2/);
  assert.match(b, /<untrusted source="CI log of test">\n✕ boom\n<\/untrusted>/);
  assert.match(b, /Reproduce it first, here in this copy: run `npm test`/);
  assert.match(b, /Local re-run: <command> → passed/);
  assert.equal(localRerun("Fixed the encoder.\n\nLocal re-run: `npm test` → passed (12 tests)"), "npm test → passed (12 tests)");
  assert.equal(localRerun("Fixed it."), "");
  const c = ciFixComment({ failing: ["test"], error: "✕ encodes commas", why: "The encoder didn't quote fields with quotes.", files: [{ path: "src/csv.ts", add: 3, del: 1 }], sha: "b2c3d4e5f6", rerun: "npm test → passed", tool: "claude", tries: 1 });
  assert.match(c, /^\*\*CI was red here; Friday pushed a fix \(b2c3d4e\)\.\*\*/);
  assert.match(c, /\*\*What failed:\*\* `test` · ✕ encodes commas/);
  assert.match(c, /\*\*Why:\*\* The encoder didn't quote/);
  assert.match(c, /\*\*What changed:\*\* `src\/csv\.ts` \(\+3 −1\)/);
  assert.match(c, /\*\*Local re-run:\*\* npm test → passed/);
  assert.ok(c.endsWith(CI_MARK));
  const g = ciGiveUpComment({ failing: ["test"], why: "CI is still red after 2 fixes.", log: "✕ boom ```", tries: 2 });
  assert.match(g, /^\*\*Friday couldn't fix the failing CI here after 2 tries\.\*\* CI is still red after 2 fixes\./);
  assert.match(g, /<details><summary>The failing log<\/summary>/);
  assert.equal(g.split("```").length - 1, 2, "the log can't close its own fence");
  assert.match(g, /✕ boom ʼʼʼ/);
});

test("lines on the card, and settings", () => {
  assert.equal(ciLine({ state: "fixing", tries: 1 }), "CI red → fixing · try 1");
  assert.equal(ciLine({ state: "fixed", tries: 0, pushed: "abc123456" }), "Fixed · pushed abc1234");
  assert.equal(ciLine({ state: "pushed", tries: 1, pushed: "abc123456" }), "Fix pushed · abc1234 · waiting for CI");
  assert.equal(ciLine({ state: "flaky", tries: 0 }), "Flaky · passed on a re-run, no code changed");
  assert.equal(ciLine({ state: "rerunning", tries: 0, failing: ["test"] }), "CI red · re-running test once");
  const m = ciMoved(watch(), "fixing", 5, { tries: 1 });
  assert.equal(m.line, "CI red → fixing · try 1");
  assert.deepEqual(m.history, [{ at: 5, text: "CI red → fixing · try 1" }]);
  assert.deepEqual(cleanCiSettings({}), CI_DEFAULTS);
  assert.deepEqual(cleanCiSettings({ on: false, scope: "mine", tries: 9, perDay: 0, tool: "codex" }), { on: false, scope: "mine", tries: 3, tool: "codex", perDay: 1 });
  assert.equal(cleanCiSettings({ tool: "rm -rf" }).tool, "auto");
});
