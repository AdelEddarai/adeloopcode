/**
 * Done means proven (Arun, 2026-12-02: "build it into my build"; the mock in Friday Work HQ/product/designs/proof-everywhere). Every
 * finished run of a coding session that changed files gets a verdict of its own, worked out by Friday after the run (app.ts verifyRun)
 * and kept as proof.verdict events: one as it starts ("Checking"), one as each stage lands, and the last one the verdict. Each is the
 * whole record so far, so the reply's card (EvidenceCard.tsx) and the side panel (VerifyPane.tsx) read the latest and redraw.
 *
 * - Verified: the checks ran and passed (its own, in its turn, or Friday's when it ran none).
 * - Not proven: nothing could prove it, or it said something passes that nothing in its turn ran ("it said tests pass, but no test ran").
 * - Failed: a check failed. It goes back to the same agent with the failure, up to MAX_TRIES tries in all.
 * - Needs you: MAX_TRIES tries and still failing, or still claiming what it didn't run.
 *
 * What is here is pure: the server decides with it, and every place that shows a verdict says it in these words. Cross-agent review
 * and a per-tool track record are phase 2 (a `review` stage and a reader over these events): not built.
 */
import { failingTests } from "./baseline.js";
import { checks, claimWords, type ClaimKind } from "./claims.js";
import { commandFailed } from "./receipt.js";
import { backgrounded, countsLine, keyOf, neverRan, readRun, tailOf, testCounts, testPart } from "./test-proof.js";
import { testFailures, type TestFailure } from "./test-failures.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";
import { settled, verdictIndex, verdictOf, verdictWords } from "./verdict-read.js";
import { walkLabel, walkWhy } from "./walk-read.js";
import type { WalkResult } from "./walk.js";
import type { WalkSource } from "./walk-plan.js";

export { verdictIndex, verdictOf, verdictWords };

/** Tries in all, the first included, before a failing run is left to the person. */
export const MAX_TRIES = 3;

export type VerdictPhase = "checking" | "verified" | "unproven" | "failed" | "needs";
export type StageKey = "claims" | "scope" | ClaimKind | "review" | "walk";

/**
 * The page walked (spec 19, walk.ts): the walk as planned (its YAML, the panel's Walk tab), what it was planned from, and its label
 * on the line ("checkout"); or, with none walked, why ("No dev server", "Nothing on screen changed").
 */
export interface VerifyWalk {
  name?: string;
  label?: string;
  source?: WalkSource;
  yaml?: string;
  start?: string;
  /** Why there was no walk, or why it couldn't run: a few words for the line. */
  why?: string;
}
export interface VerifyStage {
  key: StageKey;
  state: "waiting" | "running" | "done" | "failed" | "skipped";
  /** A few words beside it: "3", "2 files", "12 passed". */
  note?: string;
  /** When it started, and how long it took once done. */
  at?: number;
  ms?: number;
}
export interface VerifyCheck {
  kind: ClaimKind;
  command: string;
  /** The whole command line as it was run, when the check is one piece of it (`rsync … && npm test && docker compose restart`). */
  line?: string;
  /** Who ran it: the agent in its turn, or Friday after it. */
  by: "agent" | "friday";
  /**
   * Each step of a chained command with its own exit code and time (check-steps.ts), when Friday ran it stepped: its own check, or
   * Run it here on the agent's (then `stepsBy`, who asked, and `stepsAt`). An agent's own run has none: one exit for the line.
   */
  steps?: import("./check-steps.js").CheckStep[];
  stepsAt?: number;
  stepsBy?: string;
  /** Run it here under way: when it started and who asked (cleared once its steps are kept). */
  steppingAt?: number;
  steppingBy?: string;
  ok: boolean;
  /** It never ran (not installed, Manual mode, timed out): proves nothing either way. */
  ran: boolean;
  exit?: number;
  passed?: number;
  failed?: number;
  skipped?: number;
  failing?: string[];
  ms?: number;
  /** The end of its output. */
  tail: string;
  /** Each failing test read from the whole output (test-failures.ts): its name, file, expected and got, and its lines. At most six. */
  failures?: TestFailure[];
  /** Why it couldn't run, when it didn't; or, with `unsure`, why what it came to can't be told. */
  why?: string;
  /** It ran, but its result can't be told (its exit status was another command's, or it contradicts its own summary): it proves
   *  nothing either way, as one that never ran, and Friday runs the project's own in its place. */
  unsure?: true;
  /** Beside a pass: what exited non-zero in the same command line, and that it wasn't the check ("`grep …` exited 1 after the tests passed"). */
  note?: string;
}
export interface VerifyFile {
  path: string;
  add: number;
  del: number;
}
export type VerdictBody = Extract<SessionEvent["body"], { type: "proof.verdict" }>;

/** One thing a reviewer found, where, and how much it matters ("nit" and "low" never hold a run back). */
export interface ReviewIssue {
  file?: string;
  line?: number;
  severity: "high" | "medium" | "low" | "nit";
  text: string;
}
/**
 * Another agent's read of the change (Arun, 2026-12-02: "add cross agent review not just codex"): a different coding tool than the
 * one that did the work, read-only, against the diff and what was asked. `skipped` says why there is none ("No other agent to
 * review", "Docs only: not reviewed", "Review timed out").
 */
export interface VerifyReview {
  tool?: import("./types.js").EngineTool;
  name?: string;
  verdict?: "right" | "issues";
  summary?: string;
  /** Whether the change is what was asked, and what it changed besides. */
  matchesAsk?: boolean;
  extra?: string[];
  issues?: ReviewIssue[];
  looked?: string[];
  notJudged?: string[];
  ms?: number;
  skipped?: string;
}

const KINDS: ClaimKind[] = ["tests", "build", "types", "lint"];
/** Which check a command is: the first kind it checks, tests first ("npm run test:unit" isn't a build). */
export const kindOf = (command: string): ClaimKind | null => KINDS.find((k) => checks(k, command)) ?? null;

/** Every claim in an answer that something passes, a kind once each, with the sentence that says it. */
export function claimsIn(text: string, claimOf: (t: string) => { kind: ClaimKind; words: string } | null): { kind: ClaimKind; words: string }[] {
  const out: { kind: ClaimKind; words: string }[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    const c = claimOf(sentence);
    if (c && !out.some((o) => o.kind === c.kind)) out.push(c);
  }
  return out;
}

/** A shell call's command, whatever the tool named it. */
export function commandOf(name: string, raw: string): string {
  if (!/^(run_command|shell|bash|exec_command|local_shell)$/i.test(name)) return "";
  try {
    const a = JSON.parse(raw || "{}") as { command?: unknown; cmd?: unknown };
    const c = a.command ?? a.cmd;
    return (Array.isArray(c) ? c.join(" ") : String(c ?? "")).trim();
  } catch {
    return "";
  }
}

/** The checks an agent ran in its turn (seqs after `start` up to `end`): each kind's last attempt, with its counts and output. */
export function agentChecks(events: readonly SessionEvent[], lane: string, start: number, end: number): VerifyCheck[] {
  const on = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane && e.seq > start && e.seq <= end;
  const results = new Map<string, { name: string; output: string; isError: boolean; ts: number }>();
  for (const e of events) if (on(e) && e.body.type === "tool.result") results.set(e.body.callId, { name: e.body.name ?? "", output: e.body.output, isError: e.body.isError, ts: e.ts });
  const last = new Map<ClaimKind, VerifyCheck>();
  for (const e of events) {
    if (!on(e) || e.body.type !== "agent.message") continue;
    for (const c of e.body.toolCalls ?? []) {
      const command = commandOf(c.name, c.arguments);
      const kind = command ? kindOf(command) : null;
      const r = kind ? results.get(c.id) : undefined;
      if (!kind || !r) continue;
      const said = commandFailed({ ...r, name: r.name || c.name });
      if (said === null) continue;
      const counts = kind === "tests" ? testCounts(r.output) : {};
      if ((neverRan(r.output) && !Object.keys(counts).length) || backgrounded(r.output)) continue;
      // Its exit status read against what it printed: a status that was another piece's (a `grep` after the tests) isn't the check's.
      const read = readRun({ command, output: r.output, said, tests: kind === "tests", isCheck: (p) => checks(kind, p) });
      const failed = read.state === "fail";
      const names = failed && kind === "tests" ? (failingTests(r.output) ?? []).slice(0, 8) : [];
      const between = r.ts - e.ts;
      last.set(kind, {
        kind,
        command: kind === "tests" ? testPart(keyOf(command)) : keyOf(command),
        ...((kind === "tests" ? testPart(keyOf(command)) : keyOf(command)) !== command.trim() ? { line: command.trim() } : {}),
        by: "agent",
        ok: read.state === "pass",
        ran: read.state !== "unsure",
        ...(read.exit !== undefined ? { exit: read.exit } : {}),
        ...counts,
        ...(names.length ? { failing: names } : {}),
        ...(between >= 100 ? { ms: between } : {}),
        ...(read.state === "unsure" ? { unsure: true as const, why: read.why! } : {}),
        ...(read.note ? { note: read.note } : {}),
        tail: failed && kind === "tests" ? tailOf(r.output, 60, 5000) : tailOf(r.output),
        ...failuresOf(failed && kind === "tests", r.output),
      });
    }
  }
  return KINDS.flatMap((k) => (last.has(k) ? [last.get(k)!] : []));
}

/** Friday's own run of a check (the runner's "$ cmd\n(exited N)\n…" output), as a check. */
export function fridayCheck(kind: ClaimKind, command: string, out: string | null, ms: number): VerifyCheck {
  const text = out ?? "";
  const status = /^\$ [^\n]*\n\((exited (\d+)|timed out[^)]*)\)/.exec(text);
  const body = text.replace(/^\$ [^\n]*\n\([^)]*\)\n?/, "");
  if (!status || !status[2]) {
    const why = !text ? "it couldn't be started here" : /timed out/.test(status?.[1] ?? "") ? "it ran out of time" : /^Couldn't run it: /.test(text) ? text.slice(16, 160) : "it couldn't run here";
    return { kind, command, by: "friday", ok: false, ran: false, tail: tailOf(body || text), why, ms };
  }
  const exit = Number(status[2]);
  const counts = kind === "tests" ? testCounts(body) : {};
  if (exit !== 0 && neverRan(body) && !Object.keys(counts).length) return { kind, command, by: "friday", ok: false, ran: false, exit, tail: tailOf(body), why: "it isn't installed here", ms };
  // Its own command, so its status is its own: a non-zero one beside a summary that says none failed (a coverage threshold, an
  // unhandled error after the tests) can't be told a pass or a failure, and isn't called either.
  const read = readRun({ command, output: text, said: exit !== 0, tests: kind === "tests", isCheck: () => true });
  if (read.state === "unsure") return { kind, command, by: "friday", ok: false, ran: false, unsure: true, exit, ...counts, tail: tailOf(body), why: read.why!, ms };
  const ok = read.state === "pass";
  const names = !ok && kind === "tests" ? (failingTests(body) ?? []).slice(0, 8) : [];
  return { kind, command, by: "friday", ok, ran: true, exit, ...counts, ...(names.length ? { failing: names } : {}), ms, tail: !ok && kind === "tests" ? tailOf(body, 60, 5000) : tailOf(body), ...failuresOf(!ok && kind === "tests", body) };
}

/** A failed test run's failures, test by test, read from its whole output while it is still at hand (the tail keeps only its end,
 *  60 lines of it for a failed test run, 30 otherwise). */
const failuresOf = (failed: boolean, output: string): { failures?: TestFailure[] } => {
  const f = failed ? testFailures(output, 6) : [];
  return f.length ? { failures: f } : {};
};

/** What the verdict is, from what was claimed and what ran: the checks that count (Friday's run of a kind over the agent's). */
export function decide(o: { claims: { kind: ClaimKind; words: string }[]; agent: VerifyCheck[]; friday: VerifyCheck[]; tries: number; review?: VerifyReview | undefined; walks?: readonly WalkResult[] | undefined }): { phase: Exclude<VerdictPhase, "checking">; why?: string; send: boolean } {
  const counted = new Map<ClaimKind, VerifyCheck>();
  for (const c of o.agent) counted.set(c.kind, c);
  for (const c of o.friday) if (c.ran || !counted.has(c.kind)) counted.set(c.kind, c);
  const all = [...counted.values()];
  const failed = all.find((c) => c.ran && !c.ok);
  const unbacked = o.claims.find((c) => !o.agent.some((a) => a.kind === c.kind));
  const last = o.tries >= MAX_TRIES;
  if (failed) return { phase: last ? "needs" : "failed", why: failedWhy(failed), send: !last };
  // A walk that failed fails the run as a failing test does (spec 19: a clip can now fail it).
  const walks = o.walks ?? [];
  const walkFailed = walks.find((w) => w.ok === false);
  if (walkFailed) return { phase: last ? "needs" : "failed", why: walkWhy(walkFailed), send: !last };
  if (unbacked) return { phase: last ? "needs" : "unproven", why: `it said ${claimWords(unbacked.kind)}, but no ${NOUN[unbacked.kind]} ran`, send: !last };
  const real = blockingIssues(o.review);
  if (real.length) return { phase: last ? "needs" : "failed", why: `${o.review!.name ?? "the reviewer"} found ${real.length === 1 ? "an issue" : `${real.length} issues`}`, send: !last };
  if (all.some((c) => c.ran && c.ok) || walks.some((w) => w.ok === true)) return { phase: "verified", send: false };
  const couldnt = all.find((c) => !c.ran);
  const unwalked = walks.find((w) => w.ok === null);
  return { phase: "unproven", why: couldnt ? (couldnt.unsure ? `${couldnt.command}: ${couldnt.why ?? "its result can't be told"}` : `${couldnt.command} couldn't run: ${couldnt.why ?? "it didn't start"}`) : unwalked ? `the page couldn't be walked: ${unwalked.why ?? "it didn't start"}` : "this project has no tests Friday knows", send: false };
}
const NOUN: Record<ClaimKind, string> = { tests: "test", build: "build", lint: "linter", types: "type check" };

function failedWhy(c: VerifyCheck): string {
  if (c.kind === "tests") {
    // Counted only from what the runner printed: a run whose failures weren't printed failed, but never "1 test failed" (Arun's
    // check, 2026-12-06: said of a run whose summary said 0 failed).
    const n = c.failed || c.failing?.length || 0;
    return n ? `${n} ${n === 1 ? "test" : "tests"} failed` : `the tests failed${c.exit ? ` (exit ${c.exit})` : ""}`;
  }
  return c.kind === "build" ? "the build failed" : c.kind === "lint" ? "the linter failed" : "the types don't check";
}

/** The issues that hold a run back: not nits, not low. */
export const blockingIssues = (r: VerifyReview | undefined): ReviewIssue[] => (r?.verdict === "issues" ? (r.issues ?? []).filter((i) => i.severity === "high" || i.severity === "medium") : []);

/** An issue as a line: "src/cart.ts:12 (high) rounds each line, not the total". */
export const issueLine = (i: ReviewIssue): string => `${i.file ? `${i.file}${i.line ? `:${i.line}` : ""} ` : ""}(${i.severity}) ${i.text}`;

/**
 * An issue as a title and the rest (the redesign of 2026-12-02: "this gives me nothing really idk what im looking at"): its first
 * sentence, then what follows, shown behind More. A period inside a file name or a number ("soak.py", "0.3") doesn't end it.
 */
export function issueParts(text: string): { title: string; rest: string } {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  const m = /^(.+?[.!?])\s+(?=[A-Z0-9"'`(\[])/.exec(t);
  if (!m || m[1]!.length < 12) return { title: t, rest: "" };
  return { title: m[1]!, rest: t.slice(m[0].length).trim() };
}

/** An extra change the reviewer listed ("src/a.py, src/b.py: what it changed"), as its paths and its what: split on the first ": ". */
export function extraParts(x: string): { paths: string[]; what: string } {
  const t = (x ?? "").trim();
  const i = t.indexOf(": ");
  const head = i > 0 ? t.slice(0, i) : "";
  const paths = head
    .split(/\s*(?:,|;|\band\b)\s*/)
    .map((p) => p.trim().replace(/^`|`$/g, ""))
    .filter(Boolean);
  // A head that isn't paths ("Logging: it also changed…") stays part of the words.
  if (!paths.length || !paths.every((p) => /[./\\]/.test(p) && !/\s/.test(p))) return { paths: [], what: t };
  return { paths, what: t.slice(i + 2).trim() };
}

/** What the reviewer looked at, as short chips: an item that is a list ("the diff, the tests; README") split, stray periods off. */
export function chipsOf(items: readonly string[] | undefined, max = 14): string[] {
  const out: string[] = [];
  for (const raw of items ?? [])
    for (const part of raw.split(/\s*[;,]\s+|\s*;\s*/)) {
      const c = part.trim().replace(/^(?:and|or)\s+/i, "").replace(/[.\s]+$/, "");
      if (c && !out.includes(c)) out.push(c);
    }
  return out.slice(0, max);
}

/** What it didn't judge, as short lines: whole sentences kept, trailing periods off. */
export const linesOf = (items: readonly string[] | undefined): string[] => [...new Set((items ?? []).map((x) => x.trim().replace(/[.\s]+$/, "")).filter(Boolean))];

/** The words a person sees on an issue's severity. */
export const SEVERITY_WORD: Record<ReviewIssue["severity"], string> = { high: "High", medium: "Medium", low: "Low", nit: "Nit" };

/** What goes back to the agent: the failure, or the claim nothing backed, in Fix it's words (check-state.ts fixFirstText). */
export function sendBackText(o: { why: string; claim?: { kind: ClaimKind; words: string }; check?: VerifyCheck; tryNext: number; review?: VerifyReview | undefined; walk?: { result: WalkResult; text: string } | undefined }): string {
  // A failed walk with no failing check goes back as the moment it broke (`text`, walk.ts walkSendBack, built by the server); with
  // one, a line after the check's.
  const walkBad = o.walk && o.walk.result.ok === false ? o.walk : undefined;
  if (walkBad && !(o.check && o.check.ran && !o.check.ok)) return walkBad.text;
  const also = walkBad ? `\n\nThe page's walk “${walkBad.result.name}” failed too: ${walkWhy(walkBad.result)}.` : "";
  return sendBackCore(o) + also;
}
function sendBackCore(o: { why: string; claim?: { kind: ClaimKind; words: string }; check?: VerifyCheck; tryNext: number; review?: VerifyReview | undefined }): string {
  const head = `[Friday] Friday checked your last turn (try ${o.tryNext} of ${MAX_TRIES}).`;
  const real = blockingIssues(o.review);
  const findings = real.length ? `\n\n${o.review!.name ?? "Another agent"} reviewed your change and found:\n${real.map((i) => `- ${issueLine(i)}`).join("\n")}` : "";
  if (real.length && !(o.check && o.check.ran && !o.check.ok)) return `${head}${findings}\n\nFix these, run the checks again, and say where it stands. Change only what fixes them.`;
  const c = o.check;
  if (c && c.ran && !c.ok) {
    const tail = c.tail.split(/\r?\n/).slice(-40).join("\n").trim().slice(-3000);
    const said = o.claim ? ` You said ${claimWords(o.claim.kind)}.` : "";
    return `${head}${said} \`${c.command}\` failed${c.failing?.[0] ? `, first at "${c.failing[0]}"` : ""}.\n\n\`\`\`\n${tail}\n\`\`\`${findings}\n\nFix the first failure, run the check again until it passes, and say where it stands. Don't skip or disable anything to get there.`;
  }
  const k = o.claim?.kind ?? "tests";
  const ran = c && c.ran && c.ok ? ` Friday ran \`${c.command}\` after you${c.passed !== undefined ? `: ${c.passed} passed` : ": it passed"}.` : "";
  return `${head} You said ${claimWords(k)}, but no ${NOUN[k]} ran in your turn.${ran} Run it yourself now and say plainly where it stands. Don't say something passes unless you ran it.`;
}

/**
 * The run a check panel shows, live: the one it was opened on, or the lane's newest run checked since it was opened (`after`, the
 * last event's seq then). A run sent back, by Friday or by a person's Fix it, is followed to the try that came of it as that is
 * checked, so the panel never goes on showing the previous try's verdict as the current one; a run opened after the newer one
 * landed stays put.
 */
export function followRun(events: readonly SessionEvent[], lane: string, run: number, after: number): number {
  let to = run;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.seq <= after) break;
    if (e.body.type === "proof.verdict" && e.body.run > to && (e.lane ?? MAIN_LANE) === lane) to = e.body.run;
  }
  return to;
}

/** The finished verdicts before this one in its chain of tries (the earlier runs that were sent back), oldest first. */
export function ladderOf(events: readonly SessionEvent[], lane: string, v: VerdictBody): { v: VerdictBody; at: number }[] {
  if (v.try <= 1) return [];
  const out = new Map<number, { v: VerdictBody; at: number }>();
  for (const e of events) {
    if (e.body.type !== "proof.verdict" || (e.lane ?? MAIN_LANE) !== lane || e.body.run >= v.run || e.body.root !== v.root || e.body.phase === "checking") continue;
    out.set(e.body.run, { v: e.body, at: e.ts });
  }
  return [...out.values()].sort((a, b) => a.v.try - b.v.try);
}

/**
 * The line under a run's card about its chain of tries (the chat's one card, 2026-12-05 mock: "Friday sent it back twice with the
 * failures"). It never names a try by number: the card said "Try 3 of 3" on a run that was itself try 2 (it counted the try it had
 * just been sent back for) while the Check panel said "try 2 of 3" for the same run. The panel's number is the run's own, `v.try`;
 * the times it went back before it are its ladder, `v.try - 1`.
 */
type TryWhy = Pick<VerdictBody, "checks" | "review" | "claim">;
const sentWhy = (v: TryWhy) => (v.checks.some((c) => c.ran && !c.ok) ? "failure" : blockingIssues(v.review).length ? "review" : v.claim && !v.claim.backed ? "claim" : "failure");
export function triesWords(v: Pick<VerdictBody, "sent"> & TryWhy, ladder: number | readonly TryWhy[], agent: string, by?: string | null): string {
  if (v.sent) {
    const why = sentWhy(v);
    return `Friday sent it back to ${agent} ${why === "review" ? "with the review" : why === "claim" ? "to run them" : "with the failure"}`;
  }
  const n = typeof ladder === "number" ? ladder : ladder.length;
  // A person's Fix it (EvidenceCard.tsx fixedBy) sent it back: said as Friday's is, by their name, after the times Friday did.
  const mine = by ? ((why) => `${by} sent it back to ${agent} ${why === "review" ? "with the review" : why === "claim" ? "to run them" : "with the failure"}`)(sentWhy(v)) : "";
  if (n < 1) return mine;
  // Said as what went back each time when it was always the same: the review, or the checks it said it ran; else the failures.
  const whys = typeof ladder === "number" ? [] : [...new Set(ladder.map(sentWhy))];
  const why = whys.length === 1 && whys[0] === "review" ? "with the review" : whys.length === 1 && whys[0] === "claim" ? "to run the checks" : "with the failures";
  const friday = `Friday sent it back ${n === 1 ? "once" : n === 2 ? "twice" : `${n} times`} ${why}`;
  return by ? `${friday}, then ${by} sent it back` : friday;
}

const ORDINAL = ["", "first", "second", "third", "fourth", "fifth"];
/** The card's title beside the pill. */
export function verdictTitle(v: VerdictBody): string {
  switch (v.phase) {
    case "checking":
      return v.try > 1 ? `Checking try ${v.try} of ${MAX_TRIES}` : "Checking the work";
    case "verified":
      return v.try > 1 ? `On the ${ORDINAL[v.try] ?? `${v.try}th`} try` : "Ready to merge";
    case "unproven":
      return v.claim && !v.claim.backed ? `“${short(v.claim.words, 60)}”, but no ${NOUN[v.claim.kind]} ran` : cap(v.why ?? "Nothing could prove it");
    case "failed":
      return cap(v.why ?? "A check failed");
    default:
      return cap(v.why ?? "It still fails");
  }
}

/** "42 tests pass · builds · 2 files": what was proven, in a line. */
export function verdictFacts(v: VerdictBody): string {
  const tests = v.checks.find((c) => c.kind === "tests" && c.ran);
  const parts: string[] = [];
  // A page walked leads (spec 19 mock: "Walked checkout · 46 tests").
  const walked = (v.walks ?? []).find((w) => w.ok === true);
  if (walked) parts.push(`Walked ${v.walk?.label ?? walkLabel({ start: v.walk?.start ?? "/" })}`);
  if (tests) parts.push(tests.ok ? (tests.passed !== undefined ? `${tests.passed} ${tests.passed === 1 ? "test passes" : "tests pass"}` : "tests pass") : failedWhy(tests));
  const build = v.checks.find((c) => c.kind === "build" && c.ran);
  if (build) parts.push(build.ok ? "builds" : "build fails");
  const n = v.files.length + (v.more ?? 0);
  if (n) parts.push(`${n} ${n === 1 ? "file" : "files"}`);
  return parts.join(" · ");
}

/** A stage's label, by its state: "Ran the tests", "Running the tests". */
export function stageLabel(s: Pick<VerifyStage, "key" | "state">): string {
  const live = s.state === "running" || s.state === "waiting";
  switch (s.key) {
    case "claims":
      return live ? "Reading its claims" : "Read its claims";
    case "scope":
      return live ? "Scoping the change" : "Scoped the change";
    case "tests":
      return s.state === "running" ? "Running the tests" : s.state === "waiting" ? "Run the tests" : s.state === "skipped" ? "No tests ran" : "Ran the tests";
    case "build":
      return s.state === "running" ? "Building" : s.state === "waiting" ? "Build" : s.state === "skipped" ? "Couldn't build" : "Built it";
    case "types":
      return s.state === "running" ? "Checking the types" : "Checked the types";
    case "walk":
      return s.state === "running" ? "Walking the page" : s.state === "waiting" ? "Walk the page" : s.state === "skipped" ? "No walk" : s.state === "failed" ? "The walk failed" : "Walked the page";
    case "review":
      return s.state === "running" ? "Reviewing" : s.state === "skipped" ? "Not reviewed" : s.state === "waiting" ? "Review" : "Reviewed";
    default:
      return s.state === "running" ? "Running the linter" : "Ran the linter";
  }
}

/** A check's counts and time, for a line under its command. */
export const checkCounts = (c: VerifyCheck): string => (c.ran ? countsLine(c) || (c.ok ? "passed" : `exit ${c.exit ?? "?"}`) : c.unsure ? `not proven: ${c.why ?? "its result can't be told"}` : `couldn't run: ${c.why ?? "it didn't start"}`);

/** The time a check took, short: "1.8s", "212ms", "1m 4s". */
export const took = (ms?: number): string => (ms === undefined ? "" : ms < 1000 ? `${ms}ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s).replace(/[.!]+$/, "");
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());


/** One run in a project's audit log (AuditLog.tsx): what was asked, what checked it, how it ended, and what happened to it after. */
export interface AuditRow {
  sid: string;
  title: string;
  lane: string;
  /** The run's run.ended. */
  run: number;
  at: number;
  asked: string;
  askedAt?: number;
  phase: VerdictPhase;
  why?: string;
  try: number;
  /** This run went back to the agent. */
  sent: boolean;
  /** How many times this chain went back to the agent, up to and with this run. */
  sentBack: number;
  /** What it said that nothing backed, if anything. */
  unbacked?: string;
  claims: number;
  commit?: string;
  where: string;
  checks: { kind: ClaimKind; command: string; by: "agent" | "friday"; ok: boolean; ran: boolean; exit?: number; passed?: number; failed?: number }[];
  files: number;
  /** Put back afterwards (Undo, a rewind to before it), and when. */
  undoneAt?: number;
  /** A person took its tests as the proof (the Check panel's Count the tests, proof.accepted): who, and when. */
  accepted?: { by: string; at: number };
  /** Who reviewed it and what it said, or why nobody did. */
  review?: { tool?: import("./types.js").EngineTool; name?: string; verdict?: "right" | "issues"; summary?: string; issues: string[]; skipped?: string };
}

/** A session's runs, each with its latest verdict, newest first, for the audit log. */
export function auditRows(sid: string, title: string, events: readonly SessionEvent[]): AuditRow[] {
  const latest = new Map<string, { v: VerdictBody; at: number; lane: string }>();
  for (const e of events) if (e.body.type === "proof.verdict") latest.set(`${e.lane ?? MAIN_LANE}:${e.body.run}`, { v: settled(e.body, e.ts), at: e.ts, lane: e.lane ?? MAIN_LANE });
  const rows: AuditRow[] = [];
  for (const { v, at, lane } of latest.values()) {
    const on = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
    const rootStart = events.findLast((e) => e.seq < v.root && on(e) && e.body.type === "run.started");
    const ask = events.findLast((e) => e.seq < (rootStart?.seq ?? v.root) && on(e) && e.body.type === "instruction" && e.actor.kind === "human");
    const start = events.findLast((e) => e.seq < v.run && on(e) && e.body.type === "run.started");
    const sha = start?.body.type === "run.started" ? start.body.checkpoint : undefined;
    const undo = sha ? events.find((e) => e.seq > v.run && on(e) && e.body.type === "folder.restored" && e.body.sha === sha) : undefined;
    const chain = [...latest.values()].filter((x) => x.lane === lane && x.v.root === v.root && x.v.run <= v.run && x.v.sent).length;
    rows.push({
      sid,
      title,
      lane,
      run: v.run,
      at,
      asked: ask?.body.type === "instruction" ? ask.body.text.trim().split("\n")[0]!.slice(0, 140) : "",
      ...(ask ? { askedAt: ask.ts } : {}),
      phase: v.phase,
      ...(v.why ? { why: v.why } : {}),
      try: v.try,
      sent: !!v.sent,
      sentBack: chain,
      ...(v.claim && !v.claim.backed ? { unbacked: v.claim.words } : {}),
      claims: v.claims,
      ...(v.commit ? { commit: v.commit } : {}),
      where: v.where,
      checks: v.checks.map((c) => ({ kind: c.kind, command: c.command, by: c.by, ok: c.ok, ran: c.ran, ...(c.exit !== undefined ? { exit: c.exit } : {}), ...(c.passed !== undefined ? { passed: c.passed } : {}), ...(c.failed !== undefined ? { failed: c.failed } : {}) })),
      files: v.files.length + (v.more ?? 0),
      ...(undo ? { undoneAt: undo.ts } : {}),
      ...((acc) => (acc ? { accepted: { by: acc.actor.name, at: acc.ts } } : {}))(events.find((e) => on(e) && e.body.type === "proof.accepted" && e.body.run === v.run)),
      ...(v.review ? { review: { ...(v.review.tool ? { tool: v.review.tool } : {}), ...(v.review.name ? { name: v.review.name } : {}), ...(v.review.verdict ? { verdict: v.review.verdict } : {}), ...(v.review.summary ? { summary: v.review.summary } : {}), issues: (v.review.issues ?? []).map(issueLine), ...(v.review.skipped ? { skipped: v.review.skipped } : {}) } } : {}),
    });
  }
  return rows.sort((a, b) => b.at - a.at);
}


/** Docs only: a change to these alone isn't worth another agent's usage to review. */
export const DOCS_ONLY = /\.(md|mdx|markdown|txt|rst|adoc)$|(^|\/)docs?\//i;

/** The coding tools a review is tried on, in order, after the author's own is left out: the ones people use most first. */
export const REVIEW_ORDER: import("./types.js").EngineTool[] = ["codex", "claude", "cursor", "antigravity", "pi", "opencode", "copilot", "gemini", "amp", "devin", "kiro", "droid", "grok", "cline", "kilo", "junie", "qwen", "goose", "muse", "aider", "crush", "auggie"];

/**
 * Which tool reviews: the one picked when it can, else (Auto) the first in REVIEW_ORDER that is here, signed in, can run, isn't
 * out of usage, and isn't the author's. Null when there is none.
 */
export function pickReviewer<T extends { tool: import("./types.js").EngineTool; path: string | null; loggedIn: boolean | null; unavailable?: string }>(tools: readonly T[], author: string | undefined, choice: string, out: (tool: import("./types.js").EngineTool) => boolean): T | null {
  const usable = reviewersOf(tools, author, out);
  if (choice !== "auto") return usable.find((t) => t.tool === choice) ?? null;
  return usable[0] ?? null;
}

/**
 * Every tool that could review here, in Auto's order: installed, not signed out, not unavailable, not out of usage, not the author.
 * Review with (the card's and the panel's menu; Arun, 2026-12-02: "also be able to select the tool for review and not just codex....")
 * lists these.
 */
export function reviewersOf<T extends { tool: import("./types.js").EngineTool; path: string | null; loggedIn: boolean | null; unavailable?: string }>(tools: readonly T[], author: string | undefined, out: (tool: import("./types.js").EngineTool) => boolean = () => false): T[] {
  const rank = (t: string) => ((i) => (i < 0 ? 99 : i))(REVIEW_ORDER.indexOf(t as never));
  return tools.filter((t) => t.tool !== "acp" && t.path && t.loggedIn !== false && !t.unavailable && t.tool !== author && !out(t.tool)).sort((a, b) => rank(a.tool) - rank(b.tool));
}

/** What the reviewer is told: read only, the ask and the diff, and the one shape to answer in. */
export const REVIEW_SYSTEM = [
  "You review another coding agent's change, read only: never edit files or run anything that changes them.",
  "Judge whether the change does what the person asked, whether it changed anything they didn't ask for, and whether it has real problems: bugs, broken behaviour, security holes, edge cases it should handle. Leave style and taste alone; call those nits.",
  "Answer with one JSON object in a ```json block, and nothing after it:",
  `{"verdict":"looks right"|"has issues","summary":"one short sentence","matchesAsk":true|false,"extra":["file: what it changed that wasn\'t asked"],"issues":[{"file":"path","line":12,"severity":"high"|"medium"|"low"|"nit","text":"what is wrong"}],"looked":["what you read"],"notJudged":["what you couldn't judge"]}`,
].join("\n");

/** The ask and the diff, cut to `max` characters: the review is spent on the person's own usage, so nothing else goes in. */
export function reviewPrompt(ask: string, files: readonly { path: string; patch?: string }[], max = 30_000): string {
  let diff = "";
  for (const f of files) {
    const part = `--- ${f.path}\n${(f.patch ?? "").trim()}\n`;
    if (diff.length + part.length > max) {
      diff += `(${files.length - diff.split("\n--- ").length} more files not shown)\n`;
      break;
    }
    diff += part;
  }
  return `Review this change. What the person asked for:\n${ask.trim() || "(not said)"}\n\nThe change (a diff of each file):\n${diff}`;
}

const SEVERITIES = new Set(["high", "medium", "low", "nit"]);
const list = (v: unknown, n = 12): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).map((x: string) => x.trim().slice(0, 300)).slice(0, n) : []);
/** The reviewer's answer read: the last JSON object it wrote, fenced or not; failing that, its words. Null when it said nothing usable. */
export function parseReview(text: string): Omit<VerifyReview, "tool" | "name" | "ms"> | null {
  const t = (text ?? "").replace(/\r\n/g, "\n");
  const fenced = [...t.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]!);
  const bare = (() => {
    const i = t.lastIndexOf('"verdict"');
    if (i < 0) return [];
    const open = t.lastIndexOf("{", i);
    const close = t.lastIndexOf("}");
    return open >= 0 && close > open ? [t.slice(open, close + 1)] : [];
  })();
  for (const raw of [...fenced.reverse(), ...bare]) {
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(raw.trim()) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (typeof j !== "object" || !j || !("verdict" in j)) continue;
    const issues = (Array.isArray(j.issues) ? j.issues : [])
      .filter((i): i is Record<string, unknown> => !!i && typeof i === "object" && typeof (i as { text?: unknown }).text === "string")
      .slice(0, 12)
      .map((i) => {
        const sev = String(i.severity ?? "medium").toLowerCase();
        const line = Number(i.line);
        return { ...(typeof i.file === "string" && i.file ? { file: i.file.slice(0, 200) } : {}), ...(Number.isInteger(line) && line > 0 ? { line } : {}), severity: (SEVERITIES.has(sev) ? sev : "medium") as ReviewIssue["severity"], text: String(i.text).trim().slice(0, 400) };
      });
    const says = String(j.verdict).toLowerCase();
    const verdict: "right" | "issues" = /issue|wrong|bad|fail/.test(says) || (!/right|good|ok|pass/.test(says) && issues.length > 0) ? "issues" : "right";
    return {
      verdict,
      ...(typeof j.summary === "string" && j.summary.trim() ? { summary: j.summary.trim().slice(0, 240) } : {}),
      ...(typeof j.matchesAsk === "boolean" ? { matchesAsk: j.matchesAsk } : {}),
      extra: list(j.extra, 8),
      issues,
      looked: list(j.looked),
      notJudged: list(j.notJudged, 8),
    };
  }
  const words = t.trim();
  if (!words) return null;
  if (/\bhas issues\b/i.test(words)) return { verdict: "issues", summary: words.split("\n")[0]!.slice(0, 240), issues: [{ severity: "medium", text: words.slice(0, 400) }], extra: [], looked: [], notJudged: [] };
  if (/\blooks right\b/i.test(words)) return { verdict: "right", summary: words.split("\n")[0]!.slice(0, 240), extra: [], issues: [], looked: [], notJudged: [] };
  return null;
}
