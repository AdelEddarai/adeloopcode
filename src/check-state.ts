/**
 * Where a check of a finished run stands (spec 13; check-badge.tsx draws it under the reply): read from the proof events after the run
 * ended and before the lane's next run began, so every place that sums up a finished run says what the reply's badge says, the side
 * panel's agent row and the thread card's proof among them (Arun, 2026-11-24: "Go all out and fix these problems").
 */
import { MAIN_LANE, type SessionEvent } from "./types.js";
import type { VerdictBody } from "./verdict.js";
import { verdictOf, verdictWords } from "./verdict-read.js";

type ProofEv = Extract<SessionEvent["body"], { type: "proof.tests" | "proof.status" | "proof.clip" }>;
type TestsBody = Extract<SessionEvent["body"], { type: "proof.tests" }>;

/** Where a check of one run stands, from the proof events after it ended and before the lane's next run began. */
export type CheckState = (
  | { phase: "none" }
  | { phase: "checking"; command?: string }
  | { phase: "passed"; tests?: number; command: string }
  | { phase: "failed"; failing: number; first?: string; command: string; tail: string }
  | { phase: "couldnt"; why: string }
  | { phase: "clip" }
) & {
  /** The run's verdict (verdict.ts), when Friday checked it by itself: every place says it in its words. */
  v?: VerdictBody;
};

/**
 * A verdict as a check's state, for everything that reads one (the Captains among them): sent back to the agent, the work isn't done,
 * so it reads as still being checked, never as a failure for a second Fix it; Needs you is the failure; Not proven, a check that
 * couldn't say.
 */
function fromVerdict(v: VerdictBody): CheckState {
  const running = v.checks.at(-1)?.command ?? "";
  if (v.phase === "checking" || (v.sent && (v.phase === "failed" || v.phase === "unproven"))) return { phase: "checking", ...(running ? { command: running } : {}), v };
  if (v.phase === "verified") {
    const counted = v.checks.filter((c) => c.kind === "tests" && c.passed !== undefined);
    return { phase: "passed", ...(counted.length ? { tests: counted.reduce((n, c) => n + (c.passed ?? 0), 0) } : {}), command: v.checks.map((c) => c.command).join("\n"), v };
  }
  const bad = v.checks.find((c) => c.ran && !c.ok);
  if (bad) return { phase: "failed", failing: bad.failed || bad.failing?.length || 0, ...(bad.failing?.[0] ? { first: bad.failing[0] } : {}), command: bad.command, tail: bad.tail, v };
  // A walk that failed (spec 19): Fix it sends its moment, as the check sent it back.
  const walk = (v.walks ?? []).find((w) => w.ok === false);
  if (walk) {
    // Its why is the verdict's (walk-read.ts walkWhy); the first console and network lines are said as the check said them.
    const c = walk.console[0];
    const n = walk.network[0];
    const tail = [v.why ?? "The walk failed", ...(c ? [`Console: ${c.text}${c.where ? ` at ${c.where}` : ""}`] : []), ...(n ? [`Network: ${n.method} ${n.url} → ${n.status || "failed"}${n.body ? ` ${n.body}` : ""}`] : [])].join("\n");
    return { phase: "failed", failing: 1, ...(v.why ? { first: v.why } : {}), command: `the walk “${walk.name}”`, tail, v };
  }
  return { phase: "couldnt", why: v.why ?? "Nothing could prove it.", v };
}

export function checkStateOf(events: readonly SessionEvent[], lane: string, endSeq: number): CheckState {
  const v = verdictOf(events, lane, endSeq);
  if (v) return fromVerdict(v);
  const on = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
  const next = events.find((e) => e.seq > endSeq && on(e) && e.body.type === "run.started")?.seq ?? Number.MAX_SAFE_INTEGER;
  const mine = events.filter((e) => e.seq > endSeq && e.seq < next && on(e) && (e.body.type === "proof.tests" || e.body.type === "proof.status" || e.body.type === "proof.clip"));
  const tests = mine.findLast((e) => e.body.type === "proof.tests")?.body as TestsBody | undefined;
  if (tests?.runs.length) {
    const bad = tests.runs.filter((r) => !r.ok);
    if (!bad.length) {
      const counted = tests.runs.filter((r) => r.passed !== undefined);
      return { phase: "passed", ...(counted.length ? { tests: counted.reduce((n, r) => n + (r.passed ?? 0), 0) } : {}), command: tests.runs.map((r) => r.command).join("\n") };
    }
    const b = bad[0]!;
    return { phase: "failed", failing: bad.reduce((n, r) => n + (r.failed || r.failing?.length || 0), 0), ...(b.failing?.[0] ? { first: b.failing[0] } : {}), command: b.command, tail: b.tail };
  }
  const last = mine.at(-1)?.body as ProofEv | undefined;
  if (!last) return { phase: "none" };
  if (last.type === "proof.clip") return { phase: "clip" };
  if (last.type === "proof.status" && last.stage === "failed") return { phase: "couldnt", why: last.why ?? "Friday couldn't run a check here." };
  return { phase: "checking", ...(last.type === "proof.status" && last.command ? { command: last.command } : {}) };
}

/** A check's words as the reply's badge says them ("Checked · 3 tests pass", "Check failed · 2 tests", "Checking…"); null when none was asked. */
export function checkWords(st: CheckState): { text: string; tone: "pass" | "fail" | "none" } | null {
  if (st.v) {
    const w = verdictWords(st.v);
    const text = st.v.phase === "checking" ? `${w.text}…` : st.v.sent && st.v.phase !== "verified" ? `${w.text} · sent back` : w.text;
    return { text, tone: w.tone === "pass" ? "pass" : w.tone === "fail" ? "fail" : "none" };
  }
  switch (st.phase) {
    case "checking":
      return { text: "Checking…", tone: "none" };
    case "passed":
      return { text: `Checked · ${st.tests !== undefined ? `${st.tests} ${st.tests === 1 ? "test passes" : "tests pass"}` : "tests pass"}`, tone: "pass" };
    case "failed":
      return { text: `Check failed${st.failing > 1 ? ` · ${st.failing} tests` : ""}`, tone: "fail" };
    case "couldnt":
      return { text: "Done · couldn't check", tone: "none" };
    case "clip":
      return { text: "Done · shown in a clip", tone: "none" };
    default:
      return null;
  }
}

/** What Fix it asks the agent: the first failing check, the end of what it printed, and to fix that, honestly. */
export function fixFirstText(s: Extract<CheckState, { phase: "failed" }>): string {
  const lines = s.tail.split(/\r?\n/);
  if (lines[0]?.trim() === `$ ${s.command}`) lines.shift();
  const tail = lines.slice(-40).join("\n").trim().slice(-3000);
  return `The check failed: \`${s.command}\`${s.first ? `, first at "${s.first}"` : ""}.\n\n\`\`\`\n${tail}\n\`\`\`\n\nFix the first failure, run the check again until it passes, and say where it stands. Don't skip or disable anything to get there.`;
}

/**
 * What Fix it asks the agent, for any verdict that needs a person (Needs you, a failure): the first failing check as fixFirstText says
 * it, else the reviewer's real issues, else the checks it said it ran. Null when there is nothing to fix. Fix it on a run held back
 * by its review alone sent nothing (it asked only for a failing check), though the button was there.
 */
export function fixItText(st: CheckState): string | null {
  if (st.phase === "failed") return fixFirstText(st);
  const v = st.v;
  if (!v || v.phase === "verified" || v.phase === "checking") return null;
  const real = v.review?.verdict === "issues" ? (v.review.issues ?? []).filter((i) => i.severity === "high" || i.severity === "medium") : [];
  if (real.length)
    return `${v.review!.name ?? "Another agent"} reviewed your change and found:\n${real.map((i) => `- ${i.file ? `${i.file}${i.line ? `:${i.line}` : ""} ` : ""}(${i.severity}) ${i.text}`).join("\n")}\n\nFix these, run the checks again, and say where it stands. Change only what fixes them.`;
  if (v.claim && !v.claim.backed) return "Nothing in your last turn ran the checks you said pass. Run them yourself now and say plainly where they stand. Don't say something passes unless you ran it.";
  return null;
}
