// The Check panel v2 (Arun, 2026-12-06: "make this side panel more clearer", "show all of the checks in a session for audit/visibility"):
// a chained command cut into steps, each step's own exit recorded only when Friday ran it stepped; the session's checks list, its
// summary, filters and place; and the export as Markdown and JSON.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { failedStepOf, isChained, readSteps, splitSteps, stepName, steppedScript, withoutMarks } from "../src/check-steps.js";
import { checksJson, checksMarkdown, checksSummary, dayOf, filterChecks, placeOf, sessionChecks, summaryWords, testsFact } from "../src/check-list.js";
import type { SessionEvent } from "../src/types.js";
import type { VerdictBody } from "../src/verdict.js";

const TODAY = "T=$HOME/.cache/edge-selfhost-test; rsync -a --delete --exclude .env . \"$T\" && npm test --prefix $T && docker compose -f $T/deploy/cloud-selfhost/docker-compose.yml restart functions";

test("a chained command is cut where the shell runs one step after another, never inside quotes, brackets or a pipe", () => {
  const s = splitSteps(TODAY);
  assert.deepEqual(
    s.map((x) => [x.sep, x.what]),
    [
      ["", "Set a variable"],
      [";", "Copy files"],
      ["&&", "Run the tests"],
      ["&&", "Restart functions"],
    ],
  );
  assert.deepEqual(splitSteps(`git commit -m "fix; npm test && done" && npm test 2>&1 | tail -40`).map((x) => x.cmd), [`git commit -m "fix; npm test && done"`, "npm test 2>&1 | tail -40"]);
  assert.deepEqual(splitSteps("(cd app && npm test) || echo failed").map((x) => x.cmd), ["(cd app && npm test)", "echo failed"]);
  assert.equal(splitSteps("echo $(date; whoami) && ls").length, 2);
  // A block or a heredoc stays whole: the shell reads it as one.
  assert.equal(splitSteps("for f in a b; do echo $f; done").length, 1);
  assert.equal(splitSteps("cat <<EOF > x\na;b\nEOF").length, 1);
  assert.equal(isChained("npm test"), false);
  assert.equal(stepName("npx vitest run"), "Run the tests");
  assert.equal(stepName("pnpm run build"), "Build");
  assert.equal(stepName("git status --short"), "Git status");
  assert.equal(stepName("./deploy.sh prod"), "Run deploy.sh");
  assert.equal(stepName("docker-compose up -d web"), "Start web");
});

test("a stepped run records each step's own exit and time, honours && and ;, and keeps the line's own exit", { skip: process.platform === "win32" }, () => {
  const line = `X=1; echo copied && echo "254 passed" && (exit 1) && echo never; echo "x=$X"`;
  const script = steppedScript(line)!;
  let out = "";
  let code = 0;
  try {
    out = execFileSync("/bin/sh", ["-c", script], { encoding: "utf8" });
  } catch (e) {
    out = (e as { stdout: string }).stdout;
    code = (e as { status: number }).status;
  }
  assert.equal(code, 0, "the last step's exit is the line's");
  const steps = readSteps(line, out)!;
  assert.deepEqual(
    steps.map((s) => [s.ran, s.exit ?? null]),
    [
      [true, 0],
      [true, 0],
      [true, 0],
      [true, 1],
      [false, null],
      [true, 0],
    ],
  );
  assert.equal(steps[2]!.out, "254 passed");
  assert.equal(steps[5]!.out, "x=1", "the steps share one shell: a variable set early is there later");
  assert.equal(failedStepOf(steps)?.cmd, "(exit 1)");
  assert.ok(!withoutMarks(out).includes("@@friday-step"));
  assert.equal(steppedScript("npm test"), null, "one step: nothing to split");
});

test("an agent's own output carries no markers, so its command is never split into blamed steps", () => {
  assert.equal(readSteps(TODAY, "254 passed, 0 failed, 8 skipped\nError: health check timed out"), null);
  assert.equal(failedStepOf(undefined), undefined);
});

// ── The session's checks ──
let seq = 0;
const ev = (body: SessionEvent["body"], o: { lane?: string; ts?: number; actor?: SessionEvent["actor"] } = {}): SessionEvent => ({ seq: ++seq, ts: o.ts ?? 1_700_000_000_000 + seq * 60_000, actor: o.actor ?? { id: "friday", name: "Friday", kind: "system" }, body, ...(o.lane ? { lane: o.lane } : {}) });
const human = { id: "u1", name: "Arun", kind: "human" as const };
function verdict(run: number, o: Partial<VerdictBody>): VerdictBody {
  return { type: "proof.verdict", run, root: run, try: 1, phase: "verified", claims: 0, stages: [], checks: [], files: [{ path: "src/a.ts", add: 3, del: 1 }], notChecked: [], where: "This computer", started: 0, ...o };
}
const tests = (o: Partial<VerdictBody["checks"][number]>): VerdictBody["checks"][number] => ({ kind: "tests", command: "npm test", by: "agent", ok: true, ran: true, tail: "", ...o });

function session(): SessionEvent[] {
  seq = 0;
  const out: SessionEvent[] = [];
  const turn = (ask: string | null, v: (end: number) => VerdictBody, lane?: string) => {
    if (ask) out.push(ev({ type: "instruction", text: ask, interrupt: false }, { actor: human, ...(lane ? { lane } : {}) }));
    out.push(ev({ type: "run.started" } as SessionEvent["body"], lane ? { lane } : {}));
    const end = ev({ type: "run.ended", outcome: "done" } as SessionEvent["body"], lane ? { lane } : {});
    out.push(end);
    // A checking verdict first, then the finished one: only the latest counts.
    out.push(ev(verdict(end.seq, { phase: "checking" }), lane ? { lane } : {}));
    out.push(ev(v(end.seq), lane ? { lane } : {}));
    return end.seq;
  };
  const first = turn("Storage copy keeps metadata", (r) => verdict(r, { phase: "failed", sent: true, why: "1 test failed", checks: [tests({ ok: false, passed: 253, failed: 1 })] }));
  turn(null, (r) => verdict(r, { root: first, try: 2, phase: "verified", checks: [tests({ passed: 254, skipped: 8 })], review: { name: "Codex", verdict: "right", issues: [] }, walks: [{ name: "w", width: "desktop", url: "/", ok: true, steps: [{ n: 1, title: "Opened /", kind: "action", state: "ok", atMs: 0 }], console: [], network: [], durationMs: 1, ms: 1, attempts: 1 }] }));
  const today = turn("Move the hosted data home", (r) => verdict(r, { phase: "unproven", why: "npm test: exited 1 after the tests passed", checks: [tests({ ok: false, ran: false, passed: 254, skipped: 8, exit: 1, line: TODAY })], review: { name: "Codex", verdict: "issues", issues: [{ severity: "high", text: "Old data is deleted before the copy is checked.", file: "migrate.sh", line: 41 }], extra: ["scripts/backup.sh: rewrote the backup", ".claude/skills/: skills"] } }));
  out.push(ev({ type: "proof.accepted", run: today, check: "tests" }, { actor: human }));
  turn("Rotate the keys", (r) => verdict(r, { phase: "needs", try: 3, checks: [tests({ ok: false, failed: 2, passed: 10 })] }), "cx");
  return out;
}

test("the session's checks: every run's latest verdict on every lane, newest first, with the ask, the agent and each fact", () => {
  const rows = sessionChecks(session(), (l) => (l === "cx" ? "Codex" : "Claude Code"), (l) => (l === "cx" ? "codex" : "claude"));
  assert.equal(rows.length, 4, "the checking verdicts don't make rows of their own");
  assert.deepEqual(rows.map((r) => r.word), ["Needs you", "Not proven", "Verified", "Failed"]);
  const [needs, today, two, one] = rows as [typeof rows[0], typeof rows[0], typeof rows[0], typeof rows[0]];
  assert.equal(needs.agent, "Codex");
  assert.equal(needs.tool, "codex");
  assert.equal(two.task, "Storage copy keeps metadata", "a later try keeps its chain's ask");
  assert.equal(two.follows, one.key, "try 2 hangs off try 1");
  assert.equal(two.tests.text, "254/262");
  assert.equal(two.walk.text, "Walked");
  assert.equal(two.review.text, "No issues");
  assert.equal(one.tests.text, "1 failed");
  assert.equal(one.tests.tone, "bad");
  assert.equal(today.review.text, "1 issue");
  assert.equal(today.review.tone, "need");
  assert.equal(today.scope.past, 1, "tool churn the reviewer listed isn't past the ask");
  assert.equal(today.accepted?.by, "Arun");
  assert.equal(testsFact(verdict(1, { checks: [tests({ kind: "build", ok: false })] })).text, "Build broke");
});

test("filters, the summary and a check's place among them", () => {
  const rows = sessionChecks(session(), () => "Claude Code");
  assert.equal(filterChecks(rows, "all").length, 4);
  assert.deepEqual(filterChecks(rows, "failed").map((r) => r.word), ["Failed"]);
  assert.equal(filterChecks(rows, "unproven").length, 0, "a Not proven run whose tests a person counted is settled");
  assert.deepEqual(filterChecks(rows, "needs").map((r) => r.word), ["Needs you"]);
  assert.deepEqual(checksSummary(rows), { all: 4, verified: 1, failed: 1, unproven: 0, needs: 1, checking: 0, accepted: 1 });
  assert.equal(summaryWords(rows), "4 checks · 1 verified · 1 failed · 1 needs you · 1 counted by a person");
  assert.deepEqual(placeOf(rows, rows[2]!.lane, rows[2]!.run), { n: 3, of: 4 });
  const now = new Date(2026, 11, 6, 2, 0).getTime();
  assert.equal(dayOf(new Date(2026, 11, 6, 1, 0).getTime(), now), "Today");
  assert.equal(dayOf(new Date(2026, 11, 5, 23, 0).getTime(), now), "Yesterday");
});

test("the export carries each check's verdict, task, agent, try, time, tests, review, walk, scope and choices", () => {
  const rows = sessionChecks(session(), () => "Claude Code");
  const md = checksMarkdown(rows, "edge · self-host");
  assert.match(md, /^## Checks · edge · self-host\n\n4 checks · /);
  assert.match(md, /\| Verdict \| Task \| Agent \| Try \| Time \| Tests \| Review \| Walk \| Scope \| Commit \|/);
  assert.match(md, /\| Not proven \(tests counted\) \| Move the hosted data home \| Claude Code \| 1 \| /);
  assert.match(md, /- Review \(Codex, high\): migrate\.sh:41 Old data is deleted/);
  assert.match(md, /- Counted the tests as the proof: Arun, /);
  assert.match(md, /- Walk \(desktop\): passed, 1 steps/);
  assert.ok(!md.split("\n").some((l) => l.startsWith("|") && l.split("|").length !== 12), "every table row has its ten cells");
  const j = JSON.parse(checksJson(rows, "edge")) as { session: string; checks: Record<string, unknown>[] };
  assert.equal(j.session, "edge");
  assert.equal(j.checks.length, 4);
  const today = j.checks[1] as { verdict: string; task: string; try: number; tests: { exit: number }[]; review: { issues: unknown[]; pastTheAsk: string[] }; overrides: { by: string }[]; scope: { files: number } };
  assert.equal(today.verdict, "Not proven");
  assert.equal(today.tests[0]!.exit, 1);
  assert.equal(today.review.issues.length, 1);
  assert.deepEqual(today.review.pastTheAsk, ["scripts/backup.sh: rewrote the backup"]);
  assert.equal(today.overrides[0]!.by, "Arun");
  assert.equal(today.scope.files, 1);
});

test("Count the tests is offered only when the step that exited isn't a test or build step; the head says what happened", async () => {
  const { canCountTests, exitedAfter, headLine } = await import("../src/client/CheckPanel.js");
  const step = (cmd: string, what: string, exit: number) => ({ cmd, what, ran: true, exit, ms: 10, out: "" });
  const passedThenExit = (o: Partial<VerdictBody["checks"][number]> = {}) => tests({ ok: false, ran: false, passed: 254, skipped: 8, exit: 1, line: TODAY, ...o });
  const v = (c: VerdictBody["checks"][number]) => verdict(1, { phase: "unproven", checks: [c] });
  assert.deepEqual(exitedAfter(passedThenExit()), { exit: 1 });
  assert.equal(exitedAfter(tests({ ok: false, failed: 2, passed: 10, exit: 1 })), null, "a real failure isn't a step after the tests");
  assert.equal(canCountTests(v(passedThenExit())), true, "unrecorded: no other step of the line is a test or build");
  assert.equal(canCountTests(v(passedThenExit({ steps: [step("npm test", "Run the tests", 0), step("docker compose restart functions", "Restart functions", 1)] }))), true);
  assert.equal(canCountTests(v(passedThenExit({ steps: [step("npm test", "Run the tests", 0), step("npm run build", "Build", 2)] }))), false, "a build that exited can't be stood in for");
  assert.equal(canCountTests(v(passedThenExit({ line: "npm test && npm run build" }))), false, "unrecorded with a build step in the line: not offered");
  assert.equal(canCountTests(verdict(1, { phase: "failed", checks: [passedThenExit()] })), false, "only on Not proven");
  assert.equal(headLine(v(passedThenExit()), "Claude Code"), "The tests passed. The command ended with exit 1.");
  assert.equal(headLine(v(passedThenExit({ steps: [step("npm test", "Run the tests", 0), step("docker compose restart functions", "Restart functions", 1)] })), "Claude Code"), "The tests passed. Restart functions exited 1.");
  assert.equal(headLine(verdict(1, { phase: "failed", checks: [tests({ ok: false, failed: 1, passed: 253, failing: ["migrate › copies storage objects"] })] }), "Claude Code"), "1 test failed: migrate › copies storage objects.");
});
