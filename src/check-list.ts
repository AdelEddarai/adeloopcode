/**
 * Every check in a session, for audit and visibility (the Check panel v2's Checks list, frames 8–11; Arun, 2026-12-06: "we need to
 * work on the side panel for it to show all of the checks in a session for audit/visibility!"). Read from the verdicts Friday kept
 * (proof.verdict, the latest per run, every lane, every try), newest first, with the one fact each part of a check came to: its
 * tests, its review, its walk, its scope, and what a person chose about it (Count the tests). Exported whole as Markdown (a table
 * for a PR or a doc) or JSON (every check with its proof). Pure: the panel draws these, tests read them.
 */
import { MAIN_LANE, type EngineTool, type SessionEvent } from "./types.js";
import { extraParts, type VerdictBody, type VerdictPhase } from "./verdict.js";
import { settled } from "./verdict-read.js";
import { churnOnly } from "./run-scope.js";

export type CheckTone = "ok" | "bad" | "need" | "live";
export type CheckFilter = "all" | "failed" | "unproven" | "needs";

export interface CheckRow {
  /** `${lane}:${run}`, unique in the session. */
  key: string;
  lane: string;
  run: number;
  root: number;
  try: number;
  phase: VerdictPhase;
  /** The verdict in one word: Verified, Failed, Not proven, Needs you, Checking. */
  word: string;
  tone: CheckTone;
  why?: string;
  /** What was asked: the person's last message to the lane before the chain's first try. */
  task: string;
  agent: string;
  tool?: EngineTool;
  /** When its verdict landed. */
  at: number;
  commit?: string;
  sent: boolean;
  /** The tests' one fact: "254/262", "1 failed", "Build broke", "Not run". */
  tests: { text: string; tone: CheckTone | "none" };
  review: { text: string; tone: CheckTone | "none"; issues: number };
  walk: { text: string; tone: CheckTone | "none" };
  scope: { files: number; past: number };
  /** A person took its tests as the proof (proof.accepted): who and when. */
  accepted?: { by: string; at: number };
  /** The try before it in its chain, when this is a later try. */
  follows?: string;
  v: VerdictBody;
}

export const PHASE_WORD: Record<VerdictPhase, string> = { checking: "Checking", verified: "Verified", unproven: "Not proven", failed: "Failed", needs: "Needs you" };
export const PHASE_TONE: Record<VerdictPhase, CheckTone> = { checking: "live", verified: "ok", unproven: "need", failed: "bad", needs: "need" };

const num = (n: number) => n.toLocaleString("en-US");

/** The tests' one fact for a row: counts as passed of all, the failures, or why there are none. */
export function testsFact(v: Pick<VerdictBody, "checks" | "phase">): { text: string; tone: CheckTone | "none" } {
  const c = v.checks.findLast((x) => x.kind === "tests");
  const build = v.checks.findLast((x) => x.kind === "build");
  if (build && build.ran && !build.ok && !(c && c.ran && !c.ok)) return { text: "Build broke", tone: "bad" };
  if (!c) return { text: v.phase === "checking" ? "Running" : "No tests", tone: "none" };
  if (!c.ran) return { text: c.unsure ? "Unclear" : "Couldn't run", tone: "need" };
  if (!c.ok) {
    const n = c.failed || c.failures?.length || c.failing?.length || 0;
    return { text: n ? `${num(n)} failed` : c.exit !== undefined ? `exit ${c.exit}` : "Exited ≠ 0", tone: "bad" };
  }
  if (c.passed !== undefined) {
    const all = c.passed + (c.failed ?? 0) + (c.skipped ?? 0);
    return { text: all > c.passed ? `${num(c.passed)}/${num(all)}` : `${num(c.passed)} passed`, tone: "ok" };
  }
  return { text: "Passed", tone: "ok" };
}

/** The review's one fact: its issues, nothing found, or why there was none. */
export function reviewFact(v: Pick<VerdictBody, "review">): { text: string; tone: CheckTone | "none"; issues: number } {
  const r = v.review;
  if (!r || r.skipped) return { text: "Not reviewed", tone: "none", issues: 0 };
  if (!r.verdict) return { text: "Reviewing", tone: "live", issues: 0 };
  const n = (r.issues ?? []).length;
  const real = (r.issues ?? []).filter((i) => i.severity === "high" || i.severity === "medium").length;
  return n ? { text: `${n} ${n === 1 ? "issue" : "issues"}`, tone: real ? "need" : "none", issues: n } : { text: "No issues", tone: "ok", issues: 0 };
}

/** The walk's one fact. */
export function walkFact(v: Pick<VerdictBody, "walks" | "walk">): { text: string; tone: CheckTone | "none" } {
  const ws = v.walks ?? [];
  if (ws.some((w) => w.ok === false)) return { text: "Walk failed", tone: "bad" };
  if (ws.some((w) => w.ok === true)) return { text: "Walked", tone: "ok" };
  if (ws.length) return { text: "Couldn't walk", tone: "need" };
  return { text: "No walk", tone: "none" };
}

/** The areas a reviewer said it changed past the ask, less tool churn. */
export function pastAreas(v: Pick<VerdictBody, "review">): string[] {
  const r = v.review;
  if (!r || r.skipped) return [];
  return (r.extra ?? []).filter((x) => !churnOnly(extraParts(x).paths));
}

/**
 * Every check in the session, newest first: each run's latest verdict on any lane, with what was asked, who did it and the facts.
 * `nameOf` and `toolOf` say a lane's agent (the panel has the session's state). Accepted tests (proof.accepted) ride on their run.
 */
export function sessionChecks(events: readonly SessionEvent[], nameOf: (lane: string) => string, toolOf: (lane: string) => EngineTool | undefined = () => undefined, now = Date.now()): CheckRow[] {
  const latest = new Map<string, { v: VerdictBody; at: number; lane: string }>();
  const accepted = new Map<string, { by: string; at: number }>();
  for (const e of events) {
    const lane = e.lane ?? MAIN_LANE;
    // A check cut short reads as stopped (verdict-read.ts settled), never as Checking for good.
    if (e.body.type === "proof.verdict") latest.set(`${lane}:${e.body.run}`, { v: settled(e.body, e.ts, now), at: e.ts, lane });
    else if (e.body.type === "proof.accepted") accepted.set(`${lane}:${e.body.run}`, { by: e.actor.name, at: e.ts });
  }
  const rows: CheckRow[] = [];
  for (const [key, { v, at, lane }] of latest) {
    const on = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
    const rootStart = events.findLast((e) => e.seq < v.root && on(e) && e.body.type === "run.started");
    const ask = events.findLast((e) => e.seq < (rootStart?.seq ?? v.root) && on(e) && e.body.type === "instruction" && e.actor.kind === "human");
    const before = v.try > 1 ? [...latest.values()].filter((x) => x.lane === lane && x.v.root === v.root && x.v.run < v.run).sort((a, b) => b.v.run - a.v.run)[0] : undefined;
    const tool = toolOf(lane);
    rows.push({
      key,
      lane,
      run: v.run,
      root: v.root,
      try: v.try,
      phase: v.phase,
      word: PHASE_WORD[v.phase],
      tone: PHASE_TONE[v.phase],
      ...(v.why ? { why: v.why } : {}),
      task: ask?.body.type === "instruction" ? ask.body.text.trim().split("\n")[0]!.slice(0, 160) : "",
      agent: nameOf(lane),
      ...(tool ? { tool } : {}),
      at,
      ...(v.commit ? { commit: v.commit } : {}),
      sent: !!v.sent,
      tests: testsFact(v),
      review: reviewFact(v),
      walk: walkFact(v),
      scope: { files: v.files.length + (v.more ?? 0), past: pastAreas(v).length },
      ...(accepted.has(key) ? { accepted: accepted.get(key)! } : {}),
      ...(before ? { follows: `${lane}:${before.v.run}` } : {}),
      v,
    });
  }
  return rows.sort((a, b) => b.at - a.at || b.run - a.run);
}

/** Which rows a filter keeps. Accepted tests take a Not proven row out of Not proven: a person settled it. */
export function filterChecks(rows: readonly CheckRow[], f: CheckFilter): CheckRow[] {
  if (f === "all") return [...rows];
  if (f === "failed") return rows.filter((r) => r.phase === "failed");
  if (f === "unproven") return rows.filter((r) => r.phase === "unproven" && !r.accepted);
  return rows.filter((r) => r.phase === "needs");
}

/** How many of each: the summary line and the filters' counts. */
export function checksSummary(rows: readonly CheckRow[]): { all: number; verified: number; failed: number; unproven: number; needs: number; checking: number; accepted: number } {
  const n = (p: VerdictPhase) => rows.filter((r) => r.phase === p).length;
  return { all: rows.length, verified: n("verified"), failed: n("failed"), unproven: rows.filter((r) => r.phase === "unproven" && !r.accepted).length, needs: n("needs"), checking: n("checking"), accepted: rows.filter((r) => r.accepted).length };
}

/** The summary as words: "12 checks · 8 verified · 2 failed · 1 not proven · 1 needs you" (the parts with none left out). */
export function summaryWords(rows: readonly CheckRow[]): string {
  const s = checksSummary(rows);
  const parts = [`${s.all} ${s.all === 1 ? "check" : "checks"}`, s.verified && `${s.verified} verified`, s.failed && `${s.failed} failed`, s.unproven && `${s.unproven} not proven`, s.needs && `${s.needs} needs you`, s.accepted && `${s.accepted} counted by a person`, s.checking && `${s.checking} checking`];
  return parts.filter(Boolean).join(" · ");
}

/** A row's place among the session's checks, newest first: "3 of 12". */
export function placeOf(rows: readonly CheckRow[], lane: string, run: number): { n: number; of: number } | null {
  const i = rows.findIndex((r) => r.lane === lane && r.run === run);
  return i < 0 ? null : { n: i + 1, of: rows.length };
}

/** What day a check landed, as the list groups them: Today, Yesterday, else the date ("Tue 2 Dec"). */
export function dayOf(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(new Date(now)) - start(d)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

/** One check as its record: everything the panel shows, as data. The JSON export is a list of these. */
export function checkRecord(r: CheckRow) {
  const v = r.v;
  return {
    verdict: r.word,
    ...(r.why ? { why: r.why } : {}),
    task: r.task,
    agent: r.agent,
    ...(r.tool ? { tool: r.tool } : {}),
    try: r.try,
    at: new Date(r.at).toISOString(),
    ...(r.commit ? { commit: r.commit } : {}),
    where: v.where,
    sentBack: r.sent,
    tests: v.checks.map((c) => ({
      kind: c.kind,
      command: c.command,
      by: c.by,
      ran: c.ran,
      ok: c.ok,
      ...(c.exit !== undefined ? { exit: c.exit } : {}),
      ...(c.passed !== undefined ? { passed: c.passed } : {}),
      ...(c.failed !== undefined ? { failed: c.failed } : {}),
      ...(c.skipped !== undefined ? { skipped: c.skipped } : {}),
      ...(c.failing?.length ? { failing: c.failing } : {}),
      ...(c.ms !== undefined ? { ms: c.ms } : {}),
      ...(c.why ? { why: c.why } : {}),
      ...(c.steps?.length ? { steps: c.steps.map((s) => ({ step: s.what, command: s.cmd, ran: s.ran, ...(s.exit !== undefined ? { exit: s.exit } : {}), ...(s.ms !== undefined ? { ms: s.ms } : {}) })), ...(c.stepsBy ? { steppedBy: c.stepsBy } : {}) } : {}),
    })),
    review: v.review
      ? {
          ...(v.review.name ? { by: v.review.name } : {}),
          ...(v.review.verdict ? { verdict: v.review.verdict === "right" ? "looks right" : "has issues" } : {}),
          ...(v.review.summary ? { summary: v.review.summary } : {}),
          ...(v.review.skipped ? { skipped: v.review.skipped } : {}),
          issues: (v.review.issues ?? []).map((i) => ({ severity: i.severity, text: i.text, ...(i.file ? { file: i.file } : {}), ...(i.line ? { line: i.line } : {}) })),
          pastTheAsk: pastAreas(v),
        }
      : null,
    walk: (v.walks ?? []).map((w) => ({ width: w.width, url: w.url, ok: w.ok, ...(w.why ? { why: w.why } : {}), steps: w.steps.map((s) => ({ n: s.n, step: s.title, state: s.state, ...(s.expected ? { expected: s.expected } : {}), ...(s.saw ? { saw: s.saw } : {}) })), consoleErrors: w.console.length, networkFailures: w.network.length })),
    ...(v.walk?.why && !(v.walks ?? []).length ? { noWalk: v.walk.why } : {}),
    scope: { files: r.scope.files, ...(v.lines ? { added: v.lines.add, removed: v.lines.del } : {}), pastTheAsk: r.scope.past, changed: v.files.map((f) => f.path) },
    overrides: r.accepted ? [{ choice: "Counted the tests as the proof", by: r.accepted.by, at: new Date(r.accepted.at).toISOString() }] : [],
  };
}

/** Every check as JSON, with its proof. */
export const checksJson = (rows: readonly CheckRow[], session?: string): string => JSON.stringify({ ...(session ? { session } : {}), exported: new Date().toISOString(), checks: rows.map(checkRecord) }, null, 2);

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim() || "—";

/** Every check as Markdown: a table for a PR or a doc, then each check's review issues, walk and choices, newest first. */
export function checksMarkdown(rows: readonly CheckRow[], session?: string): string {
  const out: string[] = [`## Checks${session ? ` · ${session}` : ""}`, "", summaryWords(rows), "", "| Verdict | Task | Agent | Try | Time | Tests | Review | Walk | Scope | Commit |", "|---|---|---|---|---|---|---|---|---|---|"];
  for (const r of rows) {
    const time = new Date(r.at).toISOString().replace("T", " ").slice(0, 16);
    const scope = `${r.scope.files} ${r.scope.files === 1 ? "file" : "files"}${r.scope.past ? `, ${r.scope.past} past the ask` : ""}`;
    out.push(`| ${cell(r.word + (r.accepted ? " (tests counted)" : ""))} | ${cell(r.task)} | ${cell(r.agent)} | ${r.try} | ${time} | ${cell(r.tests.text)} | ${cell(r.review.text)} | ${cell(r.walk.text)} | ${cell(scope)} | ${r.commit ? `\`${r.commit}\`` : "—"} |`);
  }
  for (const r of rows) {
    const rec = checkRecord(r);
    const lines: string[] = [];
    if (r.why) lines.push(`- Why: ${r.why}`);
    for (const t of rec.tests) {
      lines.push(`- ${t.kind}: \`${t.command}\` by ${t.by === "agent" ? r.agent : "Friday"}, ${t.ran ? (t.ok ? "passed" : "failed") : "didn't run"}${t.exit !== undefined ? ` (exit ${t.exit})` : ""}${t.passed !== undefined ? `, ${t.passed} passed` : ""}${t.failed ? `, ${t.failed} failed` : ""}`);
      for (const s of t.steps ?? []) lines.push(`  - ${s.step}: \`${s.command}\` ${s.ran ? `exit ${s.exit}` : "didn't run"}`);
    }
    if (rec.review?.issues.length) for (const i of rec.review.issues) lines.push(`- Review (${rec.review.by ?? "reviewer"}, ${i.severity}): ${i.file ? `${i.file}${i.line ? `:${i.line}` : ""} ` : ""}${i.text}`);
    for (const p of rec.review?.pastTheAsk ?? []) lines.push(`- Past the ask: ${p}`);
    for (const w of rec.walk) lines.push(`- Walk (${w.width}): ${w.ok === true ? "passed" : w.ok === false ? "failed" : `couldn't walk${w.why ? `: ${w.why}` : ""}`}, ${w.steps.length} steps`);
    for (const o of rec.overrides) lines.push(`- ${o.choice}: ${o.by}, ${o.at.replace("T", " ").slice(0, 16)}`);
    if (lines.length) out.push("", `### ${r.word}: ${r.task || "The work"} (try ${r.try})`, ...lines);
  }
  return out.join("\n") + "\n";
}
