/**
 * What failed in a test run, test by test (Arun, 2026-12-02, on the check panel's output: "this gives me nothing really idk what im
 * looking at"). The panel showed the end of the output, and the end was the runner echoing its own command line, hundreds of test
 * files long. Read here instead, from the whole output: each failing test's name, its file when the runner says, what it expected and
 * what it got, and the few lines of output around the failure. Small tolerant parsers for node:test (spec and TAP), Vitest, Jest,
 * pytest and go test; what none of them reads is left to the output itself, cut to its last lines with long lines shortened.
 */
import { expectedGot } from "./test-proof.js";

export interface TestFailure {
  name: string;
  /** The test file, as the runner named it (relative where it can be). */
  file?: string;
  line?: number;
  expected?: string;
  got?: string;
  /** The assertion or error lines around the failure, ten or so. */
  excerpt: string;
}

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007]*\u0007/g;

/** An output as text to read: no colours, no carriage returns. */
export const cleanOutput = (text: string): string => (text ?? "").replace(ANSI, "").replace(/\r\n?/g, "\n");

/** One line, cut at `max` characters with how much was left out: an echoed command line of every test file is one line. */
export const clipLine = (line: string, max = 300): string => (line.length > max ? `${line.slice(0, max)}… ${(line.length - max).toLocaleString("en-US")} more characters` : line);

/** Every line of an output cut to `max` characters. */
export const clipLines = (text: string, max = 300): string => cleanOutput(text).split("\n").map((l) => clipLine(l, max)).join("\n");

/** A line that says something failed: highlighted in the full output, and where it scrolls to first. */
export const FAIL_LINE = /✖|✕|×|\bnot ok\b|\bFAIL(?:ED)?\b|\bfail(?:ed|ing|ure|s)?\b|\berror\b|AssertionError|^E\s{2,}|^\s*●\s/i;
/** A summary line ("ℹ fail 0", "0 failed") says nothing failed, though it names failing. */
const QUIET_LINE = /^(?:ℹ|#)\s*(?:fail|failures?)\s+0\s*$|\b0 fail(?:ed|ures?)?\b|\bfail(?:ed|ures?)?:?\s+0\b/i;
export const failLine = (line: string): boolean => FAIL_LINE.test(line) && !QUIET_LINE.test(line);

/** Stack frames inside the runner itself say nothing about the change. */
const NOISE = /^\s*at .*(?:node:internal|node_modules[\\/]|node:async_hooks|<anonymous>\)?$)|^\s*(?:Test\.|async startSubtest|startSubtest)/;
const MAX_LINES = 12;
const MAX_CHARS = 1200;

/** The lines of a failure worth reading: blank ends trimmed, the runner's own frames left out, each line cut short. */
/** A whole path in a stack frame, cut to its place in the project ("(/Users/me/edge/test/a.test.js:3:9)" → "(test/a.test.js:3:9)"). */
const shortPaths = (l: string) => l.replace(/(?:[A-Za-z]:)?[\\/](?:[^\s()'"`:\\/]+[\\/])+?((?:test|tests|spec|specs|src|lib|__tests__|e2e|pkg|internal|app)[\\/][^\s()'"`]+)/g, "$1");

function excerptOf(lines: readonly string[]): string {
  // Blank lines go: an excerpt is read at a glance, and the runner's spacing is for a terminal.
  const kept = lines.filter((l) => !NOISE.test(l) && l.trim()).map(shortPaths);
  // A common indent (a block under its header) comes off.
  const pad = Math.min(...kept.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length));
  let out = kept.map((l) => clipLine(l.slice(Number.isFinite(pad) ? pad : 0).trimEnd(), 200));
  while (out.length && !out[0]!.trim()) out.shift();
  while (out.length && !out[out.length - 1]!.trim()) out.pop();
  // Two blank lines in a row are one.
  out = out.filter((l, i) => l.trim() || out[i - 1]?.trim());
  let text = out.slice(0, MAX_LINES).join("\n");
  if (text.length > MAX_CHARS) text = `${text.slice(0, MAX_CHARS - 1)}…`;
  return text;
}

/** A path relative to the project when the runner printed it whole (a node stack, a TAP location). */
const relPath = (p: string): string => {
  const s = p.replace(/\\/g, "/");
  const m = /(?:^|\/)((?:test|tests|spec|specs|src|lib|__tests__|e2e|pkg|internal|app)\/.+)$/.exec(s);
  return m ? m[1]! : s.split("/").slice(-2).join("/");
};

/** What it expected and what it got, from a failure's own lines: the shapes test-proof reads, and Vitest's, Chai's and pytest's. */
export function expectGotIn(text: string): { expected: string; got: string } | null {
  const t = cleanOutput(text);
  const cut = (raw: string) => ((s) => (s.length > 60 ? `${s.slice(0, 59)}…` : s))(raw.trim().replace(/^['"`]+|['"`,;]+$/g, ""));
  // Vitest and Chai: "expected 10.004 to be 10 // Object.is equality", "expected [ 1 ] to deeply equal [ 2 ]".
  const chai = /\bexpected (.+?) to (?:be|equal|deeply equal|strictly equal|eql|have length(?: of)?) (.+?)(?:\s+\/\/.*)?$/m.exec(t);
  if (chai) return { expected: cut(chai[2]!), got: cut(chai[1]!) };
  // pytest: "E       assert 10.004 == 10".
  const py = /^(?:E\s+)?assert (.+?) == (.+)$/m.exec(t);
  if (py) return { expected: cut(py[2]!), got: cut(py[1]!) };
  // Vitest's diff: "- Expected" / "+ Received", then "- 10" / "+ 10.004", one line each.
  const diff = /^\s*- Expected\s*\n\s*\+ Received\s*\n\s*\n\s*- (.+)\n\s*\+ (.+)$/m.exec(t);
  if (diff) return { expected: cut(diff[1]!), got: cut(diff[2]!) };
  return expectedGot(t);
}

const withEg = (f: Omit<TestFailure, "expected" | "got">, text: string): TestFailure => {
  const eg = expectGotIn(text);
  return eg ? { ...f, expected: eg.expected, got: eg.got } : f;
};
const timeOff = (name: string) => name.replace(/\s*\((?:[\d.]+\s*m?s|\d+\s*ms)\)\s*$/, "").replace(/\s+[\d.]+\s*m?s$/, "").trim();

/** node --test, spec reporter: the "✖ failing tests:" section, each "test at file:line" then "✖ name" and its error. */
function nodeSpec(lines: readonly string[]): TestFailure[] {
  let start = lines.findIndex((l) => /^\s*✖ failing tests:\s*$/.test(l));
  // Older Node prints the error under the test where it ran, with no section at the end.
  if (start < 0) start = -1;
  const out: TestFailure[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const at = /^\s*test at (.+?):(\d+):\d+\s*$/.exec(lines[i]!);
    const head = /^(\s*)✖ (.+)$/.exec(at ? (lines[i + 1] ?? "") : lines[i]!);
    if (!head || /^failing tests:?$/.test(head[2]!.trim())) continue;
    const j0 = at ? i + 2 : i + 1;
    const indent = head[1]!.length;
    let j = j0;
    // Its block: the lines indented under it, up to the next test.
    while (j < lines.length && (lines[j]!.trim() === "" || /^\s*/.exec(lines[j]!)![0].length > indent) && !/^\s*test at /.test(lines[j]!)) j++;
    const body = lines.slice(j0, j);
    // A ✖ with nothing under it is the run's list of results, not a failure's detail (the section repeats it).
    if (!body.some((l) => l.trim()) && start < 0) continue;
    const stackFile = body.map((l) => /\(([^()]+?):(\d+):\d+\)\s*$/.exec(l)).find((m) => m && !/node:|node_modules/.test(m[1]!));
    const file = at ? relPath(at[1]!) : stackFile ? relPath(stackFile[1]!) : undefined;
    const line = at ? Number(at[2]) : stackFile ? Number(stackFile[2]) : undefined;
    // The error object node prints after the stack ("{ generatedMessage: …, code: … }") is the runner's, not the test's.
    const brace = body.findIndex((l) => /^\s*(?:at .*)?\{\s*$|\) \{\s*$/.test(l));
    const text = brace >= 0 ? body.slice(0, brace + 1).map((l, k) => (k === brace ? l.replace(/\s*\{\s*$/, "") : l)) : body;
    out.push(withEg({ name: timeOff(head[2]!), ...(file ? { file } : {}), ...(line ? { line } : {}), excerpt: excerptOf(text) }, text.join("\n")));
    i = j - 1;
  }
  return dedupe(out);
}

/** TAP (node --test's tap reporter, tape): "not ok 3 - name", then its YAML block. */
function tap(lines: readonly string[]): TestFailure[] {
  const out: TestFailure[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)not ok \d+\s*-?\s*(.+?)(?:\s+#.*)?$/.exec(lines[i]!);
    if (!m) continue;
    let j = i + 1;
    const body: string[] = [];
    if (/^\s*---\s*$/.test(lines[j] ?? "")) {
      for (j++; j < lines.length && !/^\s*\.\.\.\s*$/.test(lines[j]!); j++) body.push(lines[j]!);
    }
    // A parent suite's "not ok" says only that a test under it failed.
    if (body.some((l) => /failureType: 'subtestsFailed'/.test(l))) continue;
    const loc = body.map((l) => /^\s*location: '(.+?):(\d+):\d+'/.exec(l)).find(Boolean);
    const keep = body.filter((l) => !/^\s*(?:duration_ms|type|location|failureType|code|name|operator|stack):/.test(l));
    const errAt = keep.findIndex((l) => /^\s*error:/.test(l));
    const errLines = errAt >= 0 ? keep.slice(errAt) : keep;
    const text = errLines.map((l) => l.replace(/^(\s*)error: (?:\|-?)?\s*/, "$1")).filter((l, k) => k > 0 || l.trim());
    out.push(withEg({ name: m[2]!.trim(), ...(loc ? { file: relPath(loc[1]!), line: Number(loc[2]) } : {}), excerpt: excerptOf(text.slice(0, MAX_LINES)) }, errLines.join("\n")));
  }
  return dedupe(out);
}

/** Vitest: each failure under " FAIL  file > suite > name", up to the "⎯⎯⎯" rule between them. */
function vitest(lines: readonly string[]): TestFailure[] {
  const out: TestFailure[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*FAIL\s+(\S+?)\s+>\s+(.+)$/.exec(lines[i]!);
    if (!m) continue;
    let j = i + 1;
    while (j < lines.length && !/^\s*⎯{3,}|^\s*FAIL\s+\S+\s+>/.test(lines[j]!) && !/^\s*Test Files\s/.test(lines[j]!)) j++;
    const body = lines.slice(i + 1, j);
    const at = body.map((l) => /❯\s+(\S+?):(\d+):\d+/.exec(l)).find(Boolean);
    out.push(withEg({ name: m[2]!.replace(/\s+>\s+/g, " › ").trim(), file: m[1]!, ...(at ? { line: Number(at[2]) } : {}), excerpt: excerptOf(body) }, body.join("\n")));
    i = j - 1;
  }
  return dedupe(out);
}

/** Jest: "● Suite › name", its message, the code frame and the stack, up to the next ● or the summary. */
function jest(lines: readonly string[]): TestFailure[] {
  const out: TestFailure[] = [];
  let file: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const suite = /^\s*FAIL\s+(\S+\.(?:[cm]?[jt]sx?))\s*(?:\(.*\))?\s*$/.exec(lines[i]!);
    if (suite) file = suite[1]!;
    const m = /^\s*●\s+(.+)$/.exec(lines[i]!);
    if (!m || /^Console$/.test(m[1]!.trim())) continue;
    let j = i + 1;
    while (j < lines.length && !/^\s*●\s|^\s*(?:FAIL|PASS)\s+\S|^Test Suites:|^Tests:/.test(lines[j]!)) j++;
    const body = lines.slice(i + 1, j);
    const at = body.map((l) => /\(([^()]+?):(\d+):\d+\)\s*$/.exec(l)).find((x) => x && !/node_modules/.test(x[1]!));
    // The code frame ("  6 | …", "> 8 | …") stays; the stack after it is noise once the test's own frame is read.
    const cut = body.findIndex((l) => /^\s*at /.test(l));
    const text = cut >= 0 ? body.slice(0, cut) : body;
    out.push(withEg({ name: m[1]!.trim(), ...(at ? { file: relPath(at[1]!), line: Number(at[2]) } : file ? { file } : {}), excerpt: excerptOf(text) }, text.join("\n")));
    i = j - 1;
  }
  return dedupe(out);
}

/** pytest: the FAILURES section's "____ test_name ____" blocks; the short summary's "FAILED path::name" gives the whole id. */
function pytest(lines: readonly string[]): TestFailure[] {
  const start = lines.findIndex((l) => /^=+ FAILURES =+$/.test(l.trim()));
  const ids = lines.map((l) => /^FAILED\s+(\S+?)(?:\s+-\s+.*)?$/.exec(l)?.[1]).filter((x): x is string => !!x);
  const out: TestFailure[] = [];
  if (start >= 0) {
    for (let i = start + 1; i < lines.length; i++) {
      const m = /^_{3,}\s+(.+?)\s+_{3,}$/.exec(lines[i]!.trim());
      if (!m) {
        if (/^=+ .* =+$/.test(lines[i]!.trim())) break;
        continue;
      }
      let j = i + 1;
      while (j < lines.length && !/^_{3,}\s+.+\s+_{3,}$/.test(lines[j]!.trim()) && !/^=+ .* =+$/.test(lines[j]!.trim())) j++;
      const body = lines.slice(i + 1, j);
      const at = body.map((l) => /^(\S+\.py):(\d+): \w/.exec(l)).findLast(Boolean);
      const short = m[1]!.replace(/^\S+\./, "");
      const id = ids.find((x) => x.endsWith(`::${m[1]!}`) || x.endsWith(`::${short}`) || x.endsWith(`::${m[1]!.replace(/\./g, "::")}`));
      // The source lines and the E lines are what to read; the "path:line: Error" line closes it.
      const errs = body.filter((l) => /^E\s|^>\s/.test(l));
      out.push(withEg({ name: id ?? m[1]!, ...(at ? { file: at[1]!, line: Number(at[2]) } : id ? { file: id.split("::")[0]! } : {}), excerpt: excerptOf(errs.length ? [...errs, ...(at ? [at.input] : [])] : body) }, body.join("\n")));
      i = j - 1;
    }
  }
  // Only the short summary (pytest -q --tb=no): its reasons.
  if (!out.length)
    for (const l of lines) {
      const m = /^FAILED\s+(\S+?)(?:\s+-\s+(.*))?$/.exec(l);
      if (m) out.push(withEg({ name: m[1]!, file: m[1]!.split("::")[0]!, excerpt: m[2] ? clipLine(m[2], 200) : "" }, m[2] ?? ""));
    }
  return dedupe(out);
}

/** go test: "--- FAIL: TestName (0.00s)", with the lines the test logged ("    cart_test.go:8: …") under its "=== RUN". */
function goTest(lines: readonly string[]): TestFailure[] {
  const out: TestFailure[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)--- FAIL:\s+(\S+)/.exec(lines[i]!);
    if (!m) continue;
    // What it logged: indented lines right after the FAIL line (go test -v prints them there), else the ones after its RUN.
    let j = i + 1;
    const after: string[] = [];
    while (j < lines.length && /^\s{4,}\S/.test(lines[j]!) && !/^\s*(?:---|===) /.test(lines[j]!)) after.push(lines[j++]!);
    let body = after;
    if (!body.length) {
      const run = lines.findLastIndex((l, k) => k < i && new RegExp(`^=== RUN\\s+${m[2]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`).test(l));
      if (run >= 0) body = lines.slice(run + 1, i).filter((l) => !/^\s*(?:===|---) /.test(l));
    }
    const at = body.map((l) => /^\s*(\S+?\.go):(\d+):/.exec(l)).find(Boolean);
    out.push(withEg({ name: m[2]!, ...(at ? { file: at[1]!, line: Number(at[2]) } : {}), excerpt: excerptOf(body) }, body.join("\n")));
  }
  return dedupe(out);
}

const dedupe = (fs: TestFailure[]): TestFailure[] => {
  const seen = new Map<string, TestFailure>();
  // The same test twice (the run's list and the closing section): the one that says more wins.
  for (const f of fs) {
    const was = seen.get(f.name);
    if (!was || f.excerpt.length > was.excerpt.length) seen.set(f.name, f);
  }
  return [...seen.values()];
};

/** The failing tests in a run's output, each with what it expected, what it got and its lines: at most `max`. */
export function testFailures(output: string, max = 8): TestFailure[] {
  const lines = cleanOutput(output).split("\n");
  const text = lines.join("\n");
  const tries: (() => TestFailure[])[] = [];
  if (/^\s*--- FAIL:/m.test(text)) tries.push(() => goTest(lines));
  if (/^=+ FAILURES =+$|^FAILED\s+\S+::/m.test(text)) tries.push(() => pytest(lines));
  if (/^\s*FAIL\s+\S+\s+>\s+/m.test(text)) tries.push(() => vitest(lines));
  if (/^\s*●\s+.+/m.test(text)) tries.push(() => jest(lines));
  if (/^\s*not ok \d+/m.test(text)) tries.push(() => tap(lines));
  if (/^\s*✖ /m.test(text)) tries.push(() => nodeSpec(lines));
  for (const t of tries) {
    const found = t().filter((f) => f.name);
    if (found.length) return found.slice(0, max);
  }
  return [];
}

/** The lines of an output to show when nothing reads as a failure: the last `n`, each cut short. */
export function lastLines(output: string, n = 80): string {
  return clipLines(output).replace(/\s+$/, "").split("\n").slice(-n).join("\n");
}
