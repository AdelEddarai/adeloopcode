/**
 * Proof for a change that draws nothing: its tests (Arun, 2026-11-22: "how do we show proofs for tests ran and stuff?", "Yes, build it").
 * A clip shows a page; a library, an API or a script is shown by the tests that ran on it. Read from the run itself (no model call): each
 * test command its agent ran, its last attempt (one that failed and was then fixed is a pass), whether it passed, the counts its runner
 * printed, the tests that failed by name (baseline.ts failingTests), how long it took, and the end of its output. Kept as a proof.tests
 * event as the run ends, so the chat, the phone and Code Review show the same thing; Friday's own run of a check a reply only claimed
 * comes the same way (by: "friday").
 */
import { failingTests } from "./baseline.js";
import { commandFailed, keyOf, lastPiece, piecesOf, splitCommand, TEST_CMD } from "./receipt.js";
import type { SessionEvent } from "./types.js";

export interface TestRun {
  command: string;
  ok: boolean;
  passed?: number;
  failed?: number;
  skipped?: number;
  /** The tests that failed, by name, at most eight. */
  failing?: string[];
  /** How long it took, from the call to its answer. */
  ms?: number;
  /** The end of its output, for "Show output". */
  tail: string;
}

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
const n = (s: string | undefined) => (s === undefined ? undefined : Number(s));

/** The counts a runner prints at the end, in the runners people use; what it didn't print is left out. */
export function testCounts(output: string): { passed?: number; failed?: number; skipped?: number } {
  const t = output.replace(ANSI, "");
  // Every summary the output holds, where it ends: the last one is the run's own (the check audit, 2026-12-06: a project's runner
  // ran node --test, unittest and its own scripts in turn and ended "247 passed, 2 failed, 8 skipped (257 total)", and the first
  // runner's "# pass 26" was read as the whole run's, "0 tests failed" said of a run where two did).
  const found: { at: number; c: { passed?: number; failed?: number; skipped?: number } }[] = [];
  const each = (re: RegExp, read: (m: RegExpExecArray) => { passed?: number; failed?: number; skipped?: number } | null) => {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    for (let m: RegExpExecArray | null; (m = g.exec(t)); ) {
      const c = read(m);
      if (c) found.push({ at: m.index + m[0].length, c });
      if (!m[0].length) g.lastIndex++;
    }
  };
  const part = (s: string, w: string) => n(s.match(new RegExp(`(\\d+) ${w}`))?.[1]);
  // Jest: "Tests:       2 failed, 1 skipped, 140 passed, 143 total".
  each(/^Tests:\s+(.+total)$/m, (m) => ({ passed: part(m[1]!, "passed"), failed: part(m[1]!, "failed"), skipped: part(m[1]!, "skipped") }));
  // Vitest: "Tests  2 failed | 140 passed (142)".
  each(/^\s*Tests\s+(.+\(\d+\))\s*$/m, (m) => ({ passed: part(m[1]!, "passed"), failed: part(m[1]!, "failed"), skipped: part(m[1]!, "skipped") }));
  // node --test / TAP: "# pass 140", "# fail 2", "# skipped 1" (ℹ in the spec reporter), read as one where its "pass" line is.
  each(/^(?:#|ℹ)\s*pass\s+(\d+)\s*$/m, (m) => {
    const after = t.slice(m.index, m.index + 400);
    const w = (x: string) => n(after.match(new RegExp(`^(?:#|ℹ)\\s*${x}\\s+(\\d+)\\s*$`, "m"))?.[1]);
    return { passed: n(m[1]), failed: w("fail"), skipped: w("skipped") ?? w("skip") };
  });
  // pytest: "==== 2 failed, 140 passed, 1 skipped in 3.21s ====".
  each(/=+ (.*(?:passed|failed).*) in [\d.]+s/, (m) => ({ passed: part(m[1]!, "passed"), failed: part(m[1]!, "failed"), skipped: part(m[1]!, "skipped") }));
  // Python's unittest: "Ran 12 tests in 2.019s", then "OK", "OK (skipped=1)" or "FAILED (failures=1, errors=2)".
  each(/^Ran (\d+) tests? in [\d.]+s\s*\n\s*\n?(OK|FAILED)\b(?: \(([^)]*)\))?/m, (m) => {
    const k = (w: string) => Number(m[3]?.match(new RegExp(`${w}=(\\d+)`))?.[1] ?? 0);
    const failed = k("failures") + k("errors") + k("unexpected successes");
    const skipped = k("skipped") + k("expected failures");
    return { passed: Number(m[1]) - failed - skipped, failed, ...(skipped ? { skipped } : {}) };
  });
  // Deno: "ok | 175 passed (26 steps) | 0 failed | 2 ignored (10s)", "FAILED | 3 passed | 1 failed (2s)".
  each(/^(?:ok|FAILED) \| (\d+) passed(?: \(\d+ steps?\))? \| (\d+) failed(?: \(\d+ steps?\))?(?: \| (\d+) ignored)?/m, (m) => ({ passed: n(m[1]), failed: n(m[2]), skipped: n(m[3]) }));
  // RSpec: "143 examples, 2 failures, 1 pending".
  each(/(\d+) examples?, (\d+) failures?(?:, (\d+) pending)?/, (m) => ({ passed: Number(m[1]) - Number(m[2]) - Number(m[3] ?? 0), failed: n(m[2]), skipped: n(m[3]) }));
  // Mocha: "  140 passing (2s)", "  2 failing", "  1 pending".
  each(/^\s*(\d+) passing\b.*$/m, (m) => {
    const after = t.slice(m.index, m.index + 200);
    return { passed: n(m[1]), failed: n(after.match(/^\s*(\d+) failing\b/m)?.[1]) ?? 0, skipped: n(after.match(/^\s*(\d+) pending\b/m)?.[1]) };
  });
  // A project's own runner, in words: "254 passed, 0 failed, 8 skipped (262 total)" (Arun's check, 2026-12-06: unread, its
  // exit status was taken for the tests', and "1 test failed" was said of a run whose summary said none did).
  each(/\b(\d+) (?:tests? )?passed[,;]\s*(\d+) (?:tests? )?failed(?:[,;]\s*(\d+) (?:tests? )?skipped)?/i, (m) => ({ passed: n(m[1]), failed: n(m[2]), skipped: n(m[3]) }));
  // cargo: "test result: ok. 12 passed; 0 failed; 1 ignored", one line per test binary in a workspace: added up, at the last.
  const cargo = [...t.matchAll(/test result: \w+\. (\d+) passed; (\d+) failed(?:; (\d+) ignored)?/g)];
  if (cargo.length) {
    const sum = (i: number) => cargo.reduce((a, x) => a + Number(x[i] ?? 0), 0);
    const lastM = cargo.at(-1)!;
    found.push({ at: lastM.index! + lastM[0].length, c: { passed: sum(1), failed: sum(2), skipped: sum(3) } });
  }
  // Go, verbose: a "--- PASS:" or "--- FAIL:" line per test, counted, at the last of them.
  const goLines = [...t.matchAll(/^\s*--- (PASS|FAIL|SKIP): .*$/gm)];
  if (goLines.length) {
    const c = (w: string) => goLines.filter((x) => x[1] === w).length;
    const lastG = goLines.at(-1)!;
    if (c("PASS") || c("FAIL")) found.push({ at: lastG.index! + lastG[0].length, c: { passed: c("PASS"), failed: c("FAIL"), skipped: c("SKIP") || undefined } });
  }
  if (!found.length) return {};
  // Two readings that end at the same place (Jest's "Tests:" is also words): the first rule's, as before.
  const best = found.reduce((a, b) => (b.at > a.at ? b : a));
  return clean(best.c);
}

/**
 * Whether a test run's own words say none failed: a summary with its passes counted and no failure, or, for `go test` without -v,
 * only "ok" packages. Read when the command's exit status says otherwise, to tell that status from the tests'.
 */
export function noneFailed(output: string, counts = testCounts(output)): boolean {
  // Jest and Vitest leave "failed" out of a summary with none.
  if ((counts.passed ?? 0) > 0 && !counts.failed) return true;
  if (counts.failed !== undefined || counts.passed !== undefined) return false;
  const t = output.replace(ANSI, "");
  if (/^ok\s+\S+\s+(?:[\d.]+s|\(cached\))/m.test(t) && !/^(?:FAIL|--- FAIL|panic:)/m.test(t)) return true;
  // A test script's own last word, said outright ("ALL PASS", "nft-enforce: all checks passed"), with no failure anywhere in it.
  const end = t.trimEnd().split(/\r?\n/).slice(-3).join("\n");
  return /^(?:[\w .:-]{0,40}:\s*)?all (?:the )?(?:tests|checks) passed\b|^ALL (?:TESTS )?PASS(?:ED)?\b/im.test(end) && !/\bFAIL(?:ED|URE)?\b|✗|✖|^not ok\b|\b[1-9]\d* (?:failed|failing)\b/im.test(t);
}

/**
 * The exit code a command's output says it ended with: Friday's runner writes "(exited N)" under the command, Claude Code's Bash
 * starts a failed one "Exit code N". Null when it says neither.
 */
export function exitIn(output: string): number | null {
  const m = /\(exited (\d+)\)/.exec(output) ?? /^Exit code (\d+)\b/.exec(output.replace(ANSI, "").trimStart());
  return m ? Number(m[1]) : null;
}
const clean = (o: { passed?: number; failed?: number; skipped?: number }) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && Number.isFinite(v))) as { passed?: number; failed?: number; skipped?: number };

/** The last lines of an output, as many as fit in `max` characters, each line at most 400. */
export function tailOf(output: string, lines = 30, max = 2500): string {
  const t = output.replace(ANSI, "").replace(/\s+$/, "");
  // A line past 400 characters is cut short with how much was left (Arun's check, 2026-12-02: a runner echoing its command line,
  // every test file on it, filled the whole tail and hid what failed).
  const cut = t.split(/\r?\n/).slice(-lines).map((l) => (l.length > 400 ? `${l.slice(0, 400)}… ${(l.length - 400).toLocaleString("en-US")} more characters` : l)).join("\n");
  return cut.length > max ? cut.slice(cut.length - max) : cut;
}

/** A shell call's command, whatever the tool named it. */
function commandOf(name: string, raw: string): string {
  if (!/^(run_command|shell|bash|exec_command|local_shell)$/i.test(name)) return "";
  try {
    const a = JSON.parse(raw || "{}") as { command?: unknown; cmd?: unknown };
    const c = a.command ?? a.cmd;
    return (Array.isArray(c) ? c.join(" ") : String(c ?? "")).trim();
  } catch {
    return "";
  }
}

/** A command as one: what only trims its output ("| tail -40", "2>&1") doesn't make it another (also the chat's failed-commands line). */
export { keyOf };

/** How long the runner said it took ("ℹ duration_ms 212", pytest's "in 3.21s", Jest's "Time: 3.2 s", cargo's "finished in 0.42s"). */
export function durationIn(output: string): number | undefined {
  const t = output.replace(ANSI, "");
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(?:#|ℹ)\s*duration_ms\s+([\d.]+)\s*$/m))) return Math.round(Number(m[1]));
  if ((m = t.match(/^Time:\s+([\d.]+)\s*(ms|s)\b/m))) return Math.round(Number(m[1]) * (m[2] === "s" ? 1000 : 1));
  if ((m = t.match(/=+ .*(?:passed|failed).* in ([\d.]+)s/) ?? t.match(/finished in ([\d.]+)s/))) return Math.round(Number(m[1]) * 1000);
  if ((m = t.match(/^\s*Duration\s+([\d.]+)(ms|s)\b/m))) return Math.round(Number(m[1]) * (m[2] === "s" ? 1000 : 1));
  return undefined;
}

/**
 * What a check's command came to, read from its output rather than from its exit status alone (Arun's check, 2026-12-06: a Claude
 * Code command ending `(npm test > log; tail -1 log; grep "^  fail" log)` printed "254 passed, 0 failed" and exited 1, grep's 1 for
 * finding no failure, and the check said "1 test failed"). The status is the last piece's: when that piece isn't the check and the
 * tests' own summary says none failed, they passed and the status was the other piece's; when it can't be told, it is "unsure",
 * which proves nothing either way, and Friday runs the project's own instead. `said` is the tool's own failed flag; `isCheck`
 * whether a piece runs the check.
 */
export interface RunRead {
  state: "pass" | "fail" | "unsure";
  exit?: number;
  /** Beside a pass: what exited non-zero, and that it wasn't the check. */
  note?: string;
  /** Why it is unsure. */
  why?: string;
}
export function readRun(o: { command: string; output: string; said: boolean; tests: boolean; isCheck: (piece: string) => boolean }): RunRead {
  const counts = o.tests ? testCounts(o.output) : {};
  const code = exitIn(o.output);
  const exit = code === null ? {} : { exit: code };
  const byExit = o.said || (code !== null && code !== 0);
  if (o.tests && counts.failed) return { state: "fail", ...exit };
  if (!byExit) {
    // A zero status is the last piece's: the check's own only when it is the last piece (the check audit, 2026-12-06: `npx tsc
    // --noEmit; echo "tsc exit: $?"` printed "tsc exit: 2" and read as types that check, echo's 0 taken for tsc's).
    const tail = lastPiece(o.command) ?? "";
    if (o.isCheck(tail)) return { state: "pass", ...exit };
    // `npm test && git diff --check` exiting 0: every piece joined by && after the check ran and passed, so the check did too.
    if (andAfterCheck(o.command, o.isCheck)) return { state: "pass", ...exit };
    const told = toldExit(o.command, o.output, o.isCheck);
    if (told === 0) return { state: "pass", ...exit };
    if (told !== null) return { state: "fail", ...(told > 0 ? { exit: told } : exit) };
    if (o.tests) {
      if (noneFailed(o.output, counts)) return { state: "pass", ...exit };
      if (failingTests(o.output)?.length) return { state: "fail", ...exit };
    } else if (CHECK_FAILED.test(o.output.replace(ANSI, ""))) return { state: "fail", ...exit };
    else if (o.output.replace(ANSI, "").trim() === "" || CHECK_CLEAN.test(o.output.replace(ANSI, ""))) return { state: "pass", ...exit };
    const cmd = `\`${tail.length > 60 ? `${tail.slice(0, 59)}…` : tail}\``;
    return { state: "unsure", ...exit, why: `${cmd} ran after it, so its own result can't be told` };
  }
  if (o.tests && failingTests(o.output)?.length) return { state: "fail", ...exit };
  const last = lastPiece(o.command) ?? "";
  const how = code !== null && code !== 0 ? `exited ${code}` : "failed";
  const cmd = `\`${last.length > 60 ? `${last.slice(0, 59)}…` : last}\``;
  if (!o.isCheck(last)) {
    if (o.tests && noneFailed(o.output, counts)) return { state: "pass", ...exit, note: `${cmd} ${how} after the tests passed; it isn't a test` };
    return { state: "unsure", ...exit, why: `${cmd} ${how} after it, so its own result can't be told` };
  }
  if (o.tests && noneFailed(o.output, counts)) return { state: "unsure", ...exit, why: `it ${how}, though its summary says none failed` };
  return { state: "fail", ...exit };
}

/** What a build, type check or linter prints when it fails, in the ones people use. */
const CHECK_FAILED = /\berror TS\d+\b|^\s*✖ \d+ problems? \([1-9]|^\s*\d+ problems? \([1-9]\d* errors?|\berror\[E\d+\]|^error: could not compile|\bBuild failed\b|\bBUILD FAILED\b|^ERROR in |\bFound [1-9]\d* errors?\b|^\s*\S+\.\w+:\d+:\d+: error\b|^Failed to compile/im;
/** What one prints when it found nothing wrong, said outright (mypy, ruff, eslint's silence is the empty output above). */
const CHECK_CLEAN = /^Success: no issues found|^All checks passed!|^Found 0 errors\b|\b0 errors?, 0 warnings?\b|^\s*✓ (?:built|Compiled) /im;

/** Whether everything after the command line's check is joined to it by `&&` alone, so a zero status means the check passed. */
function andAfterCheck(command: string, isCheck: (piece: string) => boolean): boolean {
  const pieces = splitCommand(command);
  const i = pieces.findLastIndex((p) => isCheck(piecesOf(p.text)[0] ?? ""));
  return i >= 0 && i < pieces.length - 1 && pieces.slice(i + 1).every((p) => p.sep === "&&");
}

/**
 * The exit code a command line says its check came to, when its status is another piece's: an `echo "tsc exit: $?"` straight after it
 * (or `${PIPESTATUS[0]}`, zsh's `${pipestatus[1]}`), whose words are found in the output with the number; or `&& echo OK` (its OK
 * printed: 0; not printed: failed, -1) and `|| echo FAIL` the other way. Null when the line says nothing about it.
 */
export function toldExit(command: string, output: string, isCheck: (piece: string) => boolean): number | null {
  const pieces = splitCommand(command);
  const bareOf = (t: string) => piecesOf(t)[0] ?? "";
  const i = pieces.findLastIndex((p) => isCheck(bareOf(p.text)));
  const next = i >= 0 ? pieces[i + 1] : undefined;
  if (!next) return null;
  const out = output.replace(ANSI, "");
  const echo = /^echo\s+(?:-[neE]+\s+)?(.*)$/s.exec(next.text.trim());
  if (!echo) return null;
  const arg = echo[1]!.trim();
  const status = /\$\?|\$\{(?:PIPESTATUS\[0\]|pipestatus\[1\])\}/.exec(arg);
  if (status) {
    if (next.sep === "&&" || next.sep === "||") return null;
    const label = arg.slice(0, status.index).replace(/^["']/, "");
    if (label.trim().length < 2) return null;
    const m = new RegExp(`${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\d+)`).exec(out);
    return m ? Number(m[1]) : null;
  }
  const word = arg.replace(/^(["'])(.*)\1$/s, "$2").trim();
  if (word.length < 2 || /\$/.test(word)) return null;
  const said = out.split(/\r?\n/).some((l) => l.trim() === word);
  if (next.sep === "&&") return said ? 0 : -1;
  if (next.sep === "||") return said ? -1 : 0;
  return null;
}

/**
 * A command its tool put in the background (Claude Code's run_in_background: "Command running in background with ID …"): it hadn't
 * finished, so its output says nothing about it (the check audit, 2026-12-06: such an `npm test` was shown as tests that passed).
 */
export const backgrounded = (output: string) => /^\s*Command running in background with ID\b/.test(output.replace(ANSI, ""));

/** The shell never found the command (or the folder) it was asked to run. */
export const neverRan = (output: string) => /command not found|: not found$|is not recognized as an internal or external command|cannot find the path specified|No such file or directory/im.test(output.replace(ANSI, ""));

/** The test part of a command that does more ("cd app && npm test", "git status --short && cargo test -q"): what the card shows. */
export function testPart(command: string): string {
  const parts = splitCommand(command).map((p) => p.text.replace(/^\(+|\)+$/g, "").trim());
  return parts.findLast((p) => TEST_CMD.test(p)) ?? command;
}

/** The test commands one run of a lane ran, each once (its last attempt), in the order they last ran. */
export function testRunsIn(events: readonly SessionEvent[], lane: string, start: number, end: number): TestRun[] {
  const onLane = (e: SessionEvent) => (e.lane ?? "main") === lane && e.seq > start && e.seq <= end;
  const results = new Map<string, { body: { name: string; output: string; isError: boolean }; ts: number }>();
  for (const e of events) if (onLane(e) && e.body.type === "tool.result") results.set(e.body.callId, { body: e.body as never, ts: e.ts });
  const last = new Map<string, TestRun>();
  for (const e of events) {
    if (!onLane(e) || e.body.type !== "agent.message") continue;
    for (const c of e.body.toolCalls ?? []) {
      const command = commandOf(c.name, c.arguments);
      if (!command || !TEST_CMD.test(command)) continue;
      const r = results.get(c.id);
      const said = r ? commandFailed({ ...r.body, name: r.body.name ?? c.name }) : null;
      if (!r || said === null) continue;
      const counts = testCounts(r.body.output);
      // A run that never got to the tests (Arun's video harness, 2026-11-22: `timeout 600 cargo test` on a Mac with no timeout,
      // which its tool still called a success) proves nothing either way: left out, never shown as passing.
      if ((neverRan(r.body.output) && !Object.keys(counts).length) || backgrounded(r.body.output)) continue;
      // The exit code the shell printed, when the tool's own flag says otherwise; a status that was another piece's isn't the
      // tests' (readRun), and one that can't be told proves nothing either way.
      const read = readRun({ command, output: r.body.output, said, tests: true, isCheck: (p) => TEST_CMD.test(p) });
      if (read.state === "unsure") continue;
      const failed = read.state === "fail";
      const names = failed ? (failingTests(r.body.output) ?? []).slice(0, 8) : [];
      const key = keyOf(command);
      last.delete(key);
      last.set(key, { command: testPart(key), ok: !failed, ...counts, ...(names.length ? { failing: names } : {}), ...msOf(r.body.output, r.ts - e.ts), tail: tailOf(r.body.output) });
    }
  }
  return [...last.values()].slice(-4);
}

/** The runner's own time, else the time from the call to its answer when that is a real one (a call answered at once says nothing). */
const msOf = (output: string, between: number): { ms?: number } => {
  const said = durationIn(output);
  return said !== undefined ? { ms: said } : between >= 100 ? { ms: between } : {};
};

/** "140 passed · 2 failed · 12.4s", for a line under the command. */
export function countsLine(r: Pick<TestRun, "passed" | "failed" | "skipped" | "ms">): string {
  const secs = r.ms === undefined ? "" : r.ms < 1000 ? `${r.ms}ms` : r.ms < 60_000 ? `${(r.ms / 1000).toFixed(1)}s` : `${Math.floor(r.ms / 60_000)}m ${Math.round((r.ms % 60_000) / 1000)}s`;
  return [r.passed !== undefined ? `${r.passed} passed` : "", r.failed ? `${r.failed} failed` : "", r.skipped ? `${r.skipped} skipped` : "", secs].filter(Boolean).join(" · ");
}

/**
 * What a failing test expected and what it got, from the output its runner printed, for the check card's line under the test (the
 * redesign of 2026-11-27: "expected 10, got 10.004" tells rounding from a real bug). Node's assert ("10.004 !== 10": got, then
 * expected), Jest and Vitest's "Expected:" and "Received:", and a runner that says it in a sentence; null when the output doesn't.
 */
export function expectedGot(tail: string): { expected: string; got: string } | null {
  const t = tail.replace(ANSI, "");
  // A message quoted in a stack ('expected 10.00, got 10.004') keeps none of its quotes or a trailing comma.
  const cut = (raw: string) => ((s) => (s.length > 60 ? `${s.slice(0, 59)}…` : s))(raw.trim().replace(/^['"`]+|['"`,;]+$/g, ""));
  // Node's strictEqual says "10.004 !== 10" on a line of its own, or after "AssertionError:" for a short one.
  const node = /^(?:\s*AssertionError[^:\n]*:)?\s*(\S.*?)\s+!==\s+(.+)$/m.exec(t);
  if (node) return { expected: cut(node[2]!), got: cut(node[1]!) };
  // Jest and Vitest, capitalised: node's own error object lists "expected: true" for assert.ok, which says nothing.
  const exp = /^\s*Expected(?: value)?:\s*(.+)$/m.exec(t);
  const rec = /^\s*Received(?: value)?:\s*(.+)$/m.exec(t);
  if (exp && rec) return { expected: cut(exp[1]!), got: cut(rec[1]!) };
  const said = /\bexpected\s+(.+?),?\s+(?:but\s+)?got\s+(.+)/i.exec(t);
  return said ? { expected: cut(said[1]!), got: cut(said[2]!) } : null;
}
