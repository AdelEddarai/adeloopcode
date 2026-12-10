import type { DiffFile } from "./types.js";

/**
 * A command line cut where one command ends and the next starts (`&&`, `||`, `;`, `|`, `&`, a new line), quotes respected: each
 * piece as written, and what joined it to the one before ("" for the first). A `;` or `|` inside quotes is part of its word
 * (`git commit -m "fix; npm test"` is one command), and `2>&1`, `&>` and `>&2` are redirections, not a background `&`.
 */
export function splitCommand(command: string): { text: string; sep: string }[] {
  // A line a shell was handed whole (`/bin/zsh -lc "cd app && npm test"`, how Codex runs every command): its pieces are the inner
  // line's (the check audit, 2026-12-06: Codex's test runs were never counted, being one `/bin/zsh` piece).
  const inner = unwrapShell(command);
  if (inner !== null) return splitCommand(inner);
  const out: { text: string; sep: string }[] = [];
  let cur = "";
  let sep = "";
  let quote: string | null = null;
  const cut = (next: string) => {
    out.push({ text: cur.trim(), sep });
    sep = next;
    cur = "";
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (quote) {
      cur += ch;
      if (ch === "\\" && quote === '"' && i + 1 < command.length) cur += command[++i];
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\\") {
      cur += ch + (command[i + 1] ?? "");
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    // A heredoc's body is the command's input, not more commands (the check audit, 2026-12-06: a `python3 - <<'EOF'` edit whose
    // script had a line starting "make" or "test" counted as a build or a test that passed): kept with its command to the end word.
    const doc = /^<<-?\s*(['"]?)([\w.-]+)\1/.exec(command.slice(i));
    if (doc) {
      const nl = command.indexOf("\n", i);
      if (nl < 0) {
        cur += command.slice(i);
        break;
      }
      const lines = command.slice(nl + 1).split("\n");
      const endAt = lines.findIndex((l) => (doc[0].startsWith("<<-") ? l.trim() : l.trimEnd()) === doc[2]);
      const body = endAt < 0 ? lines.length : endAt + 1;
      const taken = lines.slice(0, body).join("\n");
      // The rest of the line the heredoc began on still splits (`cat <<EOF > f && npm test`).
      const head = command.slice(i, nl);
      const restAt = nl + 1 + taken.length;
      const tail = splitCommand(head.slice(doc[0].length));
      cur += doc[0];
      // What follows the marker on its line: more of this command (`> f`), then, after an operator, commands of their own.
      const rest = tail[0] && tail[0].sep === "" ? tail.slice(1) : tail;
      if (tail[0] && tail[0].sep === "") cur += ` ${tail[0].text}`;
      cut(rest[0]?.sep ?? "\n");
      for (let k = 0; k < rest.length; k++) {
        cur = rest[k]!.text;
        cut(rest[k + 1]?.sep ?? "\n");
      }
      // The heredoc's own pieces end at its body; the line goes on after it.
      i = restAt;
      continue;
    }
    const two = command.slice(i, i + 2);
    if (two === "&&" || two === "||" || two === "|&") {
      cut(two === "|&" ? "|" : two);
      i++;
    } else if (ch === ";" || ch === "\n" || ch === "|") cut(ch);
    else if (ch === "&" && command[i - 1] !== ">" && command[i - 1] !== "<" && command[i + 1] !== ">") cut("&");
    else cur += ch;
  }
  cut("");
  return out.filter((p) => p.text);
}

/**
 * The line inside `sh -c '…'`, `bash -lc "…"`, `/bin/zsh -lc "…"` when that is the whole command, quotes taken off; null otherwise.
 */
export function unwrapShell(command: string): string | null {
  const m = /^\s*(?:\S*\/)?(?:ba|z|da|k)?sh\s+(?:-[a-z]*c[a-z]*|-[a-z]+\s+-c)\s+(['"])([\s\S]*)\1\s*$/.exec(command);
  if (!m) return null;
  const body = m[2]!;
  if (m[1] === "'") {
    // '…'"'"'…' is how a single quote is written inside one: put back; any other lone ' means it wasn't one quoted string.
    const joined = body.replace(/'"'"'/g, "'").replace(/'\\''/g, "'");
    return /'/.test(body.replace(/'"'"'/g, "").replace(/'\\''/g, "")) ? null : joined;
  }
  if (/(^|[^\\])"/.test(body)) return null;
  return body.replace(/\\(["\\$`])/g, "$1");
}

/** What only shows a command's output, trimmed or searched: piped into it, it changes nothing the command did. */
const FILTER = /^(?:tail|head|grep|egrep|fgrep|rg|less|more|cat|tee|sed|awk|cut|sort|uniq|wc|tr|jq)\b/;

/**
 * A command as one, however its output was piped or trimmed: `npm test 2>&1 | tail -40` is `npm test`. Only the filters go, where
 * they are: `a 2>&1 | tail -1 && npm test` keeps `npm test` (Arun's check, 2026-12-06: the old cut dropped everything after the
 * first `| tail`, so a deploy line counted as the run's tests, its `npm test` cut off behind it).
 */
export function keyOf(c: string): string {
  const pieces = splitCommand(c.replace(/\s*2>&1/g, ""));
  const kept = pieces.filter((p) => !(p.sep === "|" && FILTER.test(p.text)));
  return kept
    .map((p, i) => (i === 0 ? p.text : `${p.sep === "\n" ? ";" : ` ${p.sep}`} ${p.text}`))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * What a run can show for itself.
 *
 * An agent's "done" is a sentence; this is the evidence under it, read from the
 * log and the diff rather than from what the agent said: the commands it really
 * ran, whether they passed, and the few things a run does that look like
 * success and aren't — weakening a test, or claiming one passed that never ran.
 */

/** What may come before the program: an env assignment, a runner of runners (npx, pnpm exec), a wrapper (time, timeout, nice). */
const LEAD = /^(?:[A-Z_][A-Z0-9_]*=\S*\s+|(?:npx|bunx|pnpx)\s+(?:--?[\w-]+\s+)*|(?:pnpm|yarn)\s+(?:exec|dlx)\s+|bun\s+x\s+|env\s+|time\s+|nice\s+|timeout\s+\S+\s+|(?:nyc|c8)\s+(?:--?[\w-]+\s+)*|bundle\s+exec\s+|poetry\s+run\s+|uv\s+run\s+|pipenv\s+run\s+)+/i;
/** A piece of a command line that runs tests: its program is a test runner, or a package manager asked for its test script. */
const RUNS_TESTS = new RegExp(
  [
    String.raw`^(?:jest|vitest|pytest|py\.test|mocha|rspec|phpunit|ava|tap|karma|jasmine|nextest)\b`,
    String.raw`^playwright\s+test\b`,
    String.raw`^cypress\s+run\b`,
    String.raw`^(?:npm|pnpm|yarn|bun)\s+(?:(?:run|run-script)\s+)?(?:t|test|tests|e2e|spec)(?::[\w-]+)?(?:\s|$)`,
    String.raw`^(?:npm|pnpm|yarn|bun)\s+(?:run|run-script)\s+[\w:-]*(?:test|e2e|spec)[\w:-]*(?:\s|$)`,
    String.raw`^(?:go|cargo|swift|mix|deno|bun|dotnet|zig)\s+test\b`,
    String.raw`^cargo\s+nextest\b`,
    String.raw`^(?:\./)?gradlew?\s+(?:\S+\s+)*?(?:test|check)\b`,
    String.raw`^(?:\./)?mvnw?\s+(?:\S+\s+)*?(?:test|verify)\b`,
    String.raw`^make\s+(?:test|tests|check)\b`,
    String.raw`^python3?\s+-m\s+(?:pytest|unittest)\b`,
    String.raw`^(?:node|tsx|bun)\s+(?:--[\w-]+\s+)*--test\b`,
    String.raw`^(?:rake|rails)\s+(?:test|spec)\b`,
    String.raw`^(?:\./)?(?:bin|scripts?)/[\w.-]*test[\w.-]*(?:\s|$)`,
    // A test file run as it is: `node server/scripts/test-bounds.js`, `python3 ml/tests/test_export.py` (the check audit, 2026-12-06).
    String.raw`^(?:node|tsx|bun|python3?)\s+(?:-[\w-]+\s+)*(?:[\w.@~-]+\/)*(?:test[-_][\w.-]+|[\w.-]+[._-](?:test|spec))\.(?:[cm]?[jt]s|py)(?:\s|$)`,
    String.raw`^(?:node|tsx|bun|python3?)\s+(?:-[\w-]+\s+)*(?:[\w.@~-]+\/)*tests?\/(?:[\w.@-]+\/)*[\w.-]+\.(?:[cm]?[jt]s|py)(?:\s|$)`,
    String.raw`^xcodebuild\b(?:\s+\S+)*?\s+test(?:-without-building)?(?:\s|$)`,
  ].join("|"),
  "i",
);
/** The pieces of a command line, each as the shell runs it: split where one command ends and the next starts. */
export const piecesOf = (command: string) =>
  splitCommand(command)
    .map((p) => bare(p.text))
    .filter(Boolean);
/** A piece as its program starts it: no backticks, no subshell's parentheses, no env assignment or runner of runners before it. */
const bare = (p: string) => p.replace(/[`]/g, "").trim().replace(/^\(+|\)+$/g, "").trim().replace(LEAD, "").replace(PROGRAM_PATH, "").replace(LEAD, "");
/**
 * A program named by its path (`./node_modules/.bin/tsc`, `~/.cargo/bin/cargo test`, `.venv/bin/python -m pytest`): read as its name
 * (the check audit, 2026-12-06: each ran a real check that was never counted). Only for programs a check is run with.
 */
const PROGRAM_PATH = /^(?:~|\$HOME|\.{1,2})?\/?(?:[\w.@+-]+\/)+(?=(?:tsc|jest|vitest|mocha|pytest|py\.test|cargo|python3?(?:\.\d+)?|go|deno|node|tsx|bun|npm|npx|pnpm|yarn|eslint|ruff|mypy|pyright|swift|xcodebuild|playwright|rspec|phpunit|golangci-lint|vue-tsc|biome)(?:\s|$))/;

/**
 * The piece whose exit status the whole command line reports: its last (`npm test | tail -5` exits with tail's status, `npm test;
 * grep fail log` with grep's). Null for an empty command.
 */
export function lastPiece(command: string): string | null {
  const pieces = splitCommand(command);
  const p = pieces.at(-1);
  return p ? bare(p.text) || null : null;
}

/**
 * Whether a command is a test run: one of its pieces runs a test runner, not just names the word (Arun, 2026-11-13: "they need
 * to be air tight and actually be trust worthy"). "grep -rn foo test/", "cat test/x.ts" and "git commit -m 'fix tests'" ran no
 * test, yet the old word match counted each as a passing run under an agent's "done".
 */
export function isTestRun(command: string): boolean {
  return piecesOf(command).some((p) => RUNS_TESTS.test(p));
}

/** Commands that are a test run, whatever the project calls them: `TEST_CMD.test(command)`, as the old pattern was read. */
export const TEST_CMD: { test(command: string): boolean } = { test: (c) => !!c && isTestRun(c) };

/** Joined so the exit status is the last command's, or deliberately ignored: `npm test; git diff`, `pytest || true`, `a & b`. */
// A single pipe too: `npm test | tail -40` exits with tail's 0 whatever the tests did (Arun, 2026-11-13: "air tight").
const CHAINED = /;|\n|\|\||(?<!\|)\|(?!\|)|(?<![&|])&(?![&>])/;
/** What a test run prints when it did not pass, in the runners people use. */
const FAILED_OUTPUT = /npm (?:ERR!|error)\b|^\s*(?:Uncaught )?\w*Error(?: \[[\w-]+\])?:|\b[1-9]\d* (?:failed|failing)\b|^\s*FAIL(?:ED)?\b|\bexit(?:ed)? (?:with )?code [1-9]/im;

/**
 * A test command that failed although the command as a whole exited 0.
 *
 * An agent that runs `npm test; git diff` gets git's exit status, so a suite that crashed came back as a success, and the
 * review card said "Tests passed" beside the agent saying the tests could not run. Only for a test command whose status
 * was not its own, and only on what a failing run prints.
 */
export function testFailedInChain(command: string | undefined, output: string): boolean {
  return !!command && TEST_CMD.test(command) && CHAINED.test(command) && FAILED_OUTPUT.test(output);
}

/** The gate's answers (runtime.ts commandGate) when a command is put to a person rather than run. */
const ASKED = /^(That command needs a person's approval first|Still waiting for their answer|They said not to run that command|That command is \d+ characters)/;

/**
 * Whether a command failed, read from its result, or null when it never ran.
 *
 * Friday's own run_command marks a command that never ran as an error (waiting on a person's yes, told no, a machine
 * that didn't answer), because nothing ran and that is not a success. It is not a failure either: a run that stopped to
 * ask before `npm test` has neither passed nor failed its tests. Every command that ran answers with a transcript that
 * starts "$ ", or, from a machine on an older Friday that stopped it at its limit, "Timed out after". run_background and
 * show_preview go through the same question, and their answers while it is open are the gate's own words.
 */
export function commandFailed(r: { name: string; output: string; isError: boolean }): boolean | null {
  if (/^(run_command|run_background|show_preview)$/.test(r.name) && ASKED.test(r.output)) return null;
  return r.name === "run_command" && !/^(?:\$ |Timed out after)/.test(r.output) ? null : r.isError;
}

export const TEST_FILE = /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$|Tests?\.(java|kt|cs)$/i;
/** Files whose change is not code, so "no tests ran" is no complaint. */
export const NOT_CODE = /\.(md|mdx|txt|rst|json|ya?ml|toml|lock|svg|png|jpe?g|gif|css|scss|html)$/i;
/** A test turned off rather than fixed. */
const SKIP = /\b(?:it|test|describe|context)\.(?:skip|todo)\s*\(|\bx(?:it|describe|test)\s*\(|@pytest\.mark\.skip|@unittest\.skip|\bt\.Skip\w*\(|#\[ignore\]|@Disabled\b|@Ignore\b/;
/** A check made to stop complaining rather than satisfied: a type or lint error silenced in place. */
const SILENCE = /@ts-(?:ignore|nocheck|expect-error)\b|eslint-disable|#\s*type:\s*ignore|#\s*noqa\b|\/\/\s*nolint\b|#\s*pylint:\s*disable|@SuppressWarnings\b|#!?\[allow\(/;
/** An error caught and dropped on the floor: `except: pass`, an empty catch. */
const SWALLOW = /\bexcept(?:\s+[\w.]+(?:\s+as\s+\w+)?)?\s*:\s*pass\b|\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}|\brescue\s*(?:=>\s*\w+)?\s*;?\s*end\b|\bif\s+err\s*!=\s*nil\s*\{\s*\}/;
/** An assertion that pins a value, and one that only checks something exists or is truthy. */
const STRONG = /\.(?:toEqual|toStrictEqual|toBe|toMatchObject|toHaveBeenCalledWith|toThrow)\s*\(|\bassert(?:\.|_)?(?:equal|deepEqual|strictEqual|deepStrictEqual|Equal|Equals|_eq|_ne|ne|Raises)\b|\bassertEqual\w*\(|\bassert\s+\w[^=\n]*==|\bexpect\([^)]*\)\.to\.(?:equal|eql|deep)/;
const WEAK = /\.(?:toBeTruthy|toBeDefined|toBeFalsy|not\.toBeNull|not\.toThrow)\s*\(|\bassert\.ok\s*\(|\bassertTrue\s*\(|\bassertIsNotNone\s*\(|\bassert\s+\w+\s*$|\.to\.(?:be\.ok|exist)\b/;
/** A CI step told to pass whatever happens, or a test run told to pass with no tests. */
const CI_FILE = /(^|\/)(\.github\/workflows\/|\.gitlab-ci\.ya?ml$|\.circleci\/|azure-pipelines\.ya?ml$|Jenkinsfile$|package\.json$)/;
const IGNORE_FAILURE = /continue-on-error:\s*true|allow_failure:\s*true|\|\|\s*true\b|--passWithNoTests|--pass-with-no-tests|exit\s+0\s*$/;

/** The diff's added and removed lines, without the file headers. */
const linesOf = (patch: string, sign: "+" | "-") => patch.split("\n").filter((l) => l.startsWith(sign) && !l.startsWith(sign.repeat(3))).map((l) => l.slice(1));

/** "all tests pass", "the suite is green", "build succeeds". */
const CLAIM = /\b(?:all\s+)?(?:the\s+)?(?:tests?|suite|specs?|build|checks?|ci)\b[^.\n]{0,40}\b(?:pass(?:es|ed|ing)?|green|succe(?:ed|eds|ssful)|work(?:s|ing))\b|\ball (?:tests )?(?:pass|green)\b/i;

export interface ReceiptCommand {
  command: string;
  ok: boolean;
  test: boolean;
}

export interface ReceiptFlag {
  level: "bad" | "warn";
  text: string;
}

export interface Receipt {
  commands: ReceiptCommand[];
  /** The newest attempt at each test command, worst first: one failure fails the run. */
  tests: "pass" | "fail" | "none";
  files: number;
  flags: ReceiptFlag[];
}

type Call = { id: string; name: string; arguments: string };

const short = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function receiptOf(input: {
  calls: Call[];
  /** True if that call errored, false if it worked, null if it has no result yet. */
  failed: (callId: string) => boolean | null;
  files: DiffFile[];
  /** What the agent finally said, for checking its claims against the commands. */
  answer?: string;
}): Receipt {
  // Every attempt is kept, so a failure that was then fixed reads as both.
  const commands: ReceiptCommand[] = [];
  for (const c of input.calls) {
    if (c.name !== "run_command" && c.name !== "shell") continue;
    let command = "";
    try {
      command = String((JSON.parse(c.arguments || "{}") as { command?: unknown }).command ?? "").trim();
    } catch {
      continue;
    }
    const f = input.failed(c.id);
    if (!command || f === null) continue;
    commands.push({ command, ok: !f, test: TEST_CMD.test(command) });
  }

  // One command however it was piped: `npm test 2>&1 | tail -40` failing, then `npm test` passing, is tests that pass now.
  const lastByCommand = new Map<string, boolean>();
  for (const c of commands) if (c.test) lastByCommand.set(keyOf(c.command), c.ok);
  const latest = [...lastByCommand.values()];
  const tests = !latest.length ? "none" : latest.includes(false) ? "fail" : "pass";

  const flags: ReceiptFlag[] = [];
  for (const f of input.files) {
    if (!TEST_FILE.test(f.path)) continue;
    if (f.status === "deleted") flags.push({ level: "bad", text: `Deleted the test file ${f.path}` });
    else if (f.patch.split("\n").some((l) => l.startsWith("+") && !l.startsWith("+++") && SKIP.test(l))) flags.push({ level: "bad", text: `Switched off a test in ${f.path}` });
    else if (f.deletions >= 3 && f.deletions > f.additions) flags.push({ level: "warn", text: `Removed ${f.deletions - f.additions} net lines from ${f.path}` });
  }
  // A skip added to a file that isn't named like a test is still a skipped test.
  for (const f of input.files) {
    if (TEST_FILE.test(f.path)) continue;
    if (f.patch.split("\n").some((l) => l.startsWith("+") && !l.startsWith("+++") && SKIP.test(l))) flags.push({ level: "bad", text: `Switched off a test in ${f.path}` });
  }
  // What looks like a fix and isn't: the ways an agent makes a red check go quiet, read from what it added.
  for (const f of input.files) {
    if (f.status === "deleted") continue;
    const added = linesOf(f.patch, "+");
    const removed = linesOf(f.patch, "-");
    if (added.some((l) => SILENCE.test(l))) flags.push({ level: "warn", text: `Silenced a type or lint check in ${f.path}` });
    if (added.some((l) => SWALLOW.test(l))) flags.push({ level: "warn", text: `Catches an error and ignores it in ${f.path}` });
    if (CI_FILE.test(f.path) && added.some((l) => IGNORE_FAILURE.test(l))) flags.push({ level: "bad", text: `Made a check pass whatever happens in ${f.path}` });
    // The check itself rewritten: a package.json "test" (or "check", "lint", "typecheck") script changed by the work it checks
    // (Arun, 2026-11-13: "air tight"). "test": "echo ok" passed every run after it.
    else if (/(^|\/)package\.json$/.test(f.path)) {
      const script = /^\s*"(?:test|tests|check|lint|typecheck|e2e)(?::[\w-]+)?"\s*:/;
      const was = removed.filter((l) => script.test(l));
      const now = added.filter((l) => script.test(l));
      if (was.length && (now.length < was.length || now.some((l) => !was.includes(l)))) flags.push({ level: "warn", text: `Changed how the project checks itself: ${(now[0] ?? was[0]!).trim().replace(/,$/, "")} in ${f.path}` });
    }
    if (TEST_FILE.test(f.path)) {
      const strongGone = removed.filter((l) => STRONG.test(l)).length - added.filter((l) => STRONG.test(l)).length;
      if (strongGone > 0 && added.some((l) => WEAK.test(l))) flags.push({ level: "bad", text: `Loosened ${strongGone === 1 ? "an assertion" : `${strongGone} assertions`} in ${f.path}` });
      else if (strongGone >= 2) flags.push({ level: "warn", text: `Removed ${strongGone} assertions from ${f.path}` });
    }
  }

  const claims = !!input.answer && CLAIM.test(input.answer);
  if (claims && tests === "none") flags.push({ level: "warn", text: "Says something passes, but ran no test command" });
  if (claims && tests === "fail") flags.push({ level: "bad", text: "Says tests pass, but the last test run failed" });
  if (!claims && tests === "none" && input.files.some((f) => !NOT_CODE.test(f.path) && !TEST_FILE.test(f.path))) flags.push({ level: "warn", text: "Changed code and ran no tests" });

  // Worst first, without repeating one fact twice.
  const seen = new Set<string>();
  const unique = flags.filter((f) => !seen.has(f.text) && !!seen.add(f.text)).sort((a, b) => Number(b.level === "bad") - Number(a.level === "bad"));
  return { commands: commands.map((c) => ({ ...c, command: short(c.command) })), tests, files: input.files.length, flags: unique };
}
