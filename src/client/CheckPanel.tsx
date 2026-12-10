/**
 * The Check panel, v2 (Arun, 2026-12-06, on the mocks in Friday Work HQ/product/designs/check-panel-v2: "Yes, build it"; asked as
 * "use affectUI components PRO and other ones that can really enhance and also make this side panel more clearer"). One run's check:
 *
 * - The bar: back to All checks with this one's place ("3 of 12"), and who reviews.
 * - The head: what happened in one word and one sentence, the task, then who · try · commit · time.
 * - Proof: each part of the check as a row with its one fact on it (Tests, the step that exited, Review, Scope, Walk), a grey line
 *   with the gist; one opens in place: the failing tests with what they expected and got, a command line's steps (Root Cause Tree),
 *   the review's issues as cards with Send and Dismiss (Agent Issue Stack), the scope by area with Ask to drop, the walk.
 * - Output: every command as a row with its exit and time, a waterfall when wide (Tool Calls Network), then the changed files.
 * - Tries: each try a checkpoint on one rail, what went back between them (Agent Checkpoints).
 * - Next: one sentence on what to do now and one main button that matches the verdict.
 *
 * Colours: red only for failed, amber only for needs-you, grey for everything else, Verified included. Per-step exit codes are only
 * shown where Friday recorded them (its own stepped runs, Run it here); an agent's own command line is one step with one exit.
 */
import { useCheckOut } from "./check-out.js";
import { fileUrl } from "./api.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MAIN_LANE, type SessionEvent } from "../types.js";
import type { SessionState } from "../session/projection.js";
import { claimWords } from "../claims.js";
import { agentNameFor } from "./agent-name.js";
import { blockingIssues, chipsOf, extraParts, issueLine, issueParts, ladderOf, linesOf as notJudgedLines, MAX_TRIES, took, type VerdictBody, type VerifyCheck } from "../verdict.js";
import { checkStateOf, fixFirstText, fixItText } from "../check-state.js";
import { failedStepOf, splitSteps, stepName, type CheckStep } from "../check-steps.js";
import { pastAreas, PHASE_TONE, PHASE_WORD, reviewFact, testsFact, walkFact } from "../check-list.js";
import { clock, failedStep, walkSlug, type WalkWidth } from "../walk.js";
import { lastLines, type TestFailure } from "../test-failures.js";
import { WalkPlayer } from "./WalkPlayer.js";
import { SegmentedControl } from "./components/affect/segmented-control.js";
import { CodeBlock } from "./components/affect/code-block.js";
import { Button } from "./components/affect/button.js";
import { TreeView, type TreeNode } from "./components/affect/tree-view.js";
import { Mark, Log, FileRef, LinkButton, linesOf, type Tone } from "./components/affect-pro/check-parts.js";
import { RootCauseTree, type RootCausePart } from "./components/affect-pro/root-cause-tree.js";
import { AgentIssueStack } from "./components/affect-pro/agent-issue-stack.js";
import { AgentCheckpoints, type Checkpoint } from "./components/affect-pro/agent-checkpoints.js";
import { ToolCallsNetwork, type NetworkCall } from "./components/affect-pro/tool-calls-network.js";
import { EngineMark } from "./BrandMarks.js";
import { Icon } from "./icons.js";
import { Since, failuresOfCheck } from "./EvidenceCard.js";
import { ReviewerSetting, ReviewWith } from "./ReviewWith.js";
import type { Identity } from "./storage.js";

const at = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const num = (n: number) => n.toLocaleString("en-US");
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const low = (s: string) => s.replace(/^./, (c) => c.toLowerCase());

/** Whoever may steer the lane gets a way to send it words, else null. */
export type Steer = (lane: string) => ((text: string) => void) | null;
/** Who reviews, picked here (ReviewWith.tsx): for the session's owner on this computer. */
export type Pick = { invite: string; identity: Identity; onError?: ((msg: string) => void) | undefined };

/** What the person asked for in this chain of tries: the last thing a person told the lane before its first run. */
export function askOf(events: readonly SessionEvent[], lane: string, before: number): string {
  const e = events.findLast((x) => x.seq < before && (x.lane ?? MAIN_LANE) === lane && x.body.type === "instruction" && x.actor.kind === "human");
  return e?.body.type === "instruction" ? e.body.text.trim().split("\n")[0]!.slice(0, 160) : "";
}

/** The panel's own width, measured: wide from 640, narrow under 440. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(440);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth || 440);
    const ro = new ResizeObserver(() => setW(el.clientWidth || 440));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** A check's counts in a row: "254 passed · 8 skipped", "1 failed · 253 passed", "passes". */
export function countsFact(c: VerifyCheck): string {
  if (!c.ran) return c.unsure ? "can't be told" : "couldn't run";
  if (c.kind !== "tests") return c.ok ? "passes" : `exit ${c.exit ?? "?"}`;
  const failed = c.ok ? 0 : c.failed || failuresOfCheck(c).length || c.failing?.length || 0;
  const parts = [failed > 0 && `${num(failed)} failed`, c.passed !== undefined && `${num(c.passed)} passed`, c.skipped && `${num(c.skipped)} skipped`].filter(Boolean) as string[];
  if (!c.ok && !failed) parts.push(c.exit !== undefined ? `exit ${c.exit}` : "exited non-zero");
  return parts.length ? parts.join(" · ") : c.ok ? "passed" : `exit ${c.exit ?? "?"}`;
}

/**
 * A test run whose own summary says none failed while its command line exited non-zero (check-truth's "0 failed + exit 1"): the
 * tests passed and something else in the line exited. Null otherwise.
 */
export function exitedAfter(c: VerifyCheck | undefined): { exit?: number } | null {
  if (!c || c.kind !== "tests" || c.exit === 0) return null;
  if (!((c.passed ?? 0) > 0) || c.failed) return null;
  // Its exit unread (an older record): only a run kept as failed with no failure of its own counts.
  if (c.exit === undefined && (c.ok || !c.ran)) return null;
  if (c.failures?.length || c.failing?.length) return null;
  return c.exit === undefined ? {} : { exit: c.exit };
}
/** "exit 1", or "a non-zero exit" when the code wasn't read. */
const exitWords = (n: number | undefined) => (n === undefined ? "a non-zero exit" : `exit ${n}`);

/** Run it here under way on a check, by the verdict's own mark: started, its steps not back yet, and not older than a check can run. */
export const steppingNow = (c: { steppingAt?: number | undefined; stepsAt?: number | undefined } | undefined, now = Date.now()): boolean => !!c?.steppingAt && !((c.stepsAt ?? 0) >= c.steppingAt) && now - c.steppingAt < 11 * 60_000;

/** The end of what a running check prints, as it prints it (check-out.ts): its last lines, nothing before the first comes. */
function LiveTail({ sid, lane, run, kind }: { sid: string; lane: string; run: number; kind: string }) {
  const out = useCheckOut(sid, lane, run, kind);
  const text = out?.text.replace(/\s+$/, "").split(/\r?\n/).slice(-8).join("\n");
  return text ? (
    <pre className="cp-live-tail" aria-live="polite" aria-label="Output so far">
      {text}
    </pre>
  ) : null;
}

/** The test or build step of a line: a step Count the tests may not stand in for. */
const isCheckStep = (cmd: string) => /^(Run the tests|Build|Check the types)$/.test(stepName(cmd));

/**
 * Whether Count the tests is offered (decision, 2026-12-06): on a Not proven run whose tests passed, only when the step that exited
 * isn't a test or build step. With the steps recorded, the one that exited; without, every other step of the line.
 */
export function canCountTests(v: VerdictBody): boolean {
  if (v.phase !== "unproven") return false;
  const t = v.checks.findLast((c) => c.kind === "tests");
  if (!t || !exitedAfter(t)) return false;
  if (v.checks.some((c) => c.kind === "build" && c.ran && !c.ok)) return false;
  const bad = failedStepOf(t.steps);
  if (bad) return !isCheckStep(bad.cmd);
  const steps = splitSteps(t.line ?? t.command);
  const tests = steps.findIndex((s) => s.what === "Run the tests");
  return steps.filter((_, i) => i !== tests).every((s) => !isCheckStep(s.cmd));
}

/** The head's sentence: what happened, plainly. */
export function headLine(v: VerdictBody, agent: string): string {
  const tests = v.checks.findLast((c) => c.kind === "tests");
  const bad = v.checks.find((c) => c.ran && !c.ok && !exitedAfter(c));
  const issues = blockingIssues(v.review);
  const walkBad = (v.walks ?? []).find((w) => w.ok === false);
  const after = exitedAfter(tests);
  switch (v.phase) {
    case "checking":
      return v.stages.some((s) => s.key === "review" && s.state === "running") ? `${v.review?.name ?? "Another agent"} is reading the change.` : "Friday is checking the work.";
    case "verified": {
      const walked = (v.walks ?? []).some((w) => w.ok === true);
      const t = tests?.ran && tests.ok ? (tests.passed !== undefined ? `${num(tests.passed)} ${tests.passed === 1 ? "test" : "tests"} passed` : "The tests passed") : "";
      if (v.try > 1) return `Try ${v.try} fixed it.${t ? ` ${t}.` : ""}`;
      return t && walked ? `${t}, and a walk of the page did what was asked.` : t ? `${t}.` : walked ? "A walk of the page did what was asked." : "The checks passed.";
    }
    case "unproven":
      if (after) {
        const step = failedStepOf(tests?.steps);
        return step ? `The tests passed. ${cap(low(step.what))} exited ${step.exit}.` : `The tests passed. The command ended with ${exitWords(after.exit)}.`;
      }
      if (v.claim && !v.claim.backed) return `${agent} said ${claimWords(v.claim.kind)}, but none ran.`;
      return `${cap(v.why ?? "nothing could prove it")}.`;
    case "failed":
    case "needs": {
      const tries = v.phase === "needs" ? ` after ${v.try} ${v.try === 1 ? "try" : "tries"}` : "";
      if (!bad && after && !walkBad && !issues.length) {
        const step = failedStepOf(tests?.steps);
        return step ? `The tests passed. ${cap(low(step.what))} exited ${step.exit}.` : `The tests passed. The command ended with ${exitWords(after.exit)}.`;
      }
      if (bad?.kind === "tests") {
        const f = failuresOfCheck(bad);
        const n = bad.failed || f.length || bad.failing?.length || 0;
        return `${n ? `${num(n)} ${n === 1 ? "test" : "tests"} failed` : "The tests failed"}${tries}${f[0] ? `: ${f[0].name}` : bad.failing?.[0] ? `: ${bad.failing[0]}` : ""}.`;
      }
      if (bad) return `${bad.kind === "build" ? "The build failed" : bad.kind === "lint" ? "The linter failed" : "The types don't check"}${tries}.`;
      if (walkBad) return `The walk failed${tries}: ${cap(v.why ?? "a step didn't do what was asked")}.`;
      if (issues.length) return `${v.review?.name ?? "The reviewer"} found ${issues.length === 1 ? "an issue" : `${issues.length} issues`}${tries}.`;
      return `${cap(v.why ?? "A check failed")}${tries}.`;
    }
  }
}

type Tab = "proof" | "output" | "tries";
type Row = { id: string; t: Tone; name: ReactNode; fact?: ReactNode; factTone?: "bad" | "need"; sub?: ReactNode; body?: ReactNode; live?: boolean };

/** The proof rows: each with its one fact visible; one opens in place. */
function Rows({ rows, open: start }: { rows: Row[]; open: string | null }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(start ? [start] : []));
  return (
    <ol className="cp-rows" aria-label="Proof">
      {rows.map((r) => {
        const on = open.has(r.id) && !!r.body;
        const head = (
          <>
            <Mark t={r.t} />
            <span className={`cp-row-n${r.live ? " vf-live" : ""}`}>{r.name}</span>
            <span className={`cp-row-f ${r.factTone ?? ""}`}>{r.fact}</span>
            {r.body ? <Icon name="chevronDown" size={14} className="cp-row-c" /> : <span className="cp-row-c0" />}
          </>
        );
        return (
          <li key={r.id} className={`cp-row ${r.t}${on ? " on" : ""}`} data-row={r.id}>
            {r.body ? (
              <button
                type="button"
                className="cp-row-h"
                aria-expanded={on}
                onClick={() =>
                  setOpen((o) => {
                    const n = new Set(o);
                    if (n.has(r.id)) n.delete(r.id);
                    else n.add(r.id);
                    return n;
                  })
                }
              >
                {head}
              </button>
            ) : (
              <div className="cp-row-h">{head}</div>
            )}
            {r.sub && !on && <div className="cp-row-sub">{r.sub}</div>}
            {on && <div className="cp-row-b">{r.body}</div>}
          </li>
        );
      })}
    </ol>
  );
}

/** One failing test as a person reads one: which test, where, expected and got, the lines around it. */
function TestFail({ f, open }: { f: TestFailure; open: (path: string, line?: number) => void }) {
  return (
    <div className="cp-tf">
      <div className="cp-tf-n">{f.name}</div>
      {f.file && <FileRef path={f.file} line={f.line} onOpen={() => open(f.file!, f.line)} />}
      {f.expected !== undefined && (
        <div className="cp-eg" role="group" aria-label="Expected and got">
          <div className="cp-eg-r">
            <span className="cp-eg-k">Expected</span>
            <code>{f.expected}</code>
          </div>
          <div className="cp-eg-r bad">
            <span className="cp-eg-k">Got</span>
            <code>{f.got}</code>
          </div>
        </div>
      )}
      {f.excerpt && <Log lines={linesOf(f.excerpt, 14)} />}
    </div>
  );
}

/** A step's own row data, for the Root Cause Tree and the Output. */
const stepTone = (s: CheckStep): Tone => (!s.ran || s.exit === undefined ? "none" : s.exit ? "bad" : "ok");

export function CheckBody({ v, lane, first, sid, state, events, steer, pick: chooser, invite, back, onTab, onOpenRun }: { v: VerdictBody; lane: string; first: string | null; sid: string; state: SessionState; events: readonly SessionEvent[]; steer?: Steer | undefined; pick?: Pick | undefined; invite?: string | undefined; back: { count: number; place: string | null; go: () => void } | null; onTab?: ((tab: string) => void) | undefined; onOpenRun: (run: number) => void }) {
  const [root, width] = useWidth<HTMLDivElement>();
  const wide = width >= 640;
  const name = agentNameFor(state, lane);
  const tool = state.engines[lane]?.tool;
  const ask = askOf(events, lane, v.root);
  const runEnd = events.find((e) => e.seq === v.run);
  const steerIt = steer?.(lane) ?? null;
  const tone = PHASE_TONE[v.phase];
  // While another agent reads the change it is "Reviewing", the word every place says (verdictWords).
  const word = v.phase === "checking" ? (v.stages.some((x) => x.key === "review" && x.state === "running") ? "Reviewing" : v.try > 1 ? `Checking try ${v.try}` : "Checking") : PHASE_WORD[v.phase];
  const accepted = events.findLast((e) => (e.lane ?? MAIN_LANE) === lane && e.body.type === "proof.accepted" && e.body.run === v.run);
  const tests = v.checks.findLast((c) => c.kind === "tests");
  const after = exitedAfter(tests);
  const failedCheck = v.checks.find((c) => c.ran && !c.ok && !(c === tests && after));
  const walks = v.walks ?? [];
  const failedWalk = walks.find((w) => w.ok === false);
  const reviewStage = v.stages.find((s) => s.key === "review");
  const walkStage = v.stages.find((s) => s.key === "walk");
  const unbacked = v.claim && !v.claim.backed ? v.claim : null;
  const past = pastAreas(v);
  const [tab, setTab] = useState<Tab>("proof");
  const [busy, setBusy] = useState("");
  const [sentIssues, setSentIssues] = useState<Set<number>>(() => new Set());
  const [dismissed, setDismissed] = useState<Set<number>>(() => new Set());
  const [said, setSaid] = useState("");
  const toError = (m: string) => chooser?.onError?.(m);
  const post = async (path: string, body: object) => {
    const r = await fetch(`/api/sessions/${encodeURIComponent(sid)}/proof/${path}?${new URLSearchParams({ invite: invite ?? "" })}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lane, run: v.run, ...body }) });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "That didn't work.");
  };
  const act = (label: string, path: string, body: object = {}) => async () => {
    setBusy(label);
    try {
      await post(path, body);
    } catch (e) {
      toError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  // Run it here ends when the verdict comes back with the check's steps: the button says it is running until then.
  const [pressed, setStepping] = useState<number | null>(null);
  useEffect(() => {
    if (pressed !== null && (tests?.stepsAt ?? 0) > pressed) setStepping(null);
  }, [tests?.stepsAt, pressed]);
  // Running here as the verdict says (the server marks it as it starts), so a panel opened elsewhere, or after a reload, shows it too.
  const stepping = pressed ?? (steppingNow(tests) ? tests!.steppingAt! : null);
  const runHere = invite && chooser && tests && tests.by === "agent" && v.phase !== "checking" ? async () => {
    setStepping(Date.now());
    try {
      await post("steps", { kind: "tests" });
    } catch (e) {
      setStepping(null);
      toError((e as Error).message);
    }
  } : null;
  const openFile = (path: string, line?: number) => void dispatchEvent(new CustomEvent("friday:open-file", { detail: { path, ...(line ? { line } : {}), ...(lane !== MAIN_LANE ? { lane } : {}) }, cancelable: true }));
  const send = (text: string, done?: string) => {
    if (!steerIt) return;
    steerIt(text);
    if (done) setSaid(done);
  };

  // ── The rows ──
  const rows: Row[] = [];
  if (unbacked)
    rows.push({ id: "claim", t: "need", name: `Said ${claimWords(unbacked.kind)}`, fact: "none ran", factTone: "need", sub: <span>“{unbacked.words}”</span> });
  const steps = (c: VerifyCheck): RootCausePart[] | null => {
    const line = c.line ?? c.command;
    if (c.steps?.length)
      return c.steps.map((s) => ({ what: s.what, detail: s.cmd, t: stepTone(s), ...(s.ran && s.exit ? { fact: `exit ${s.exit}` } : !s.ran ? { fact: "didn't run" } : {}), ...(s.ms !== undefined ? { time: took(s.ms) } : {}), ...(s.ran && s.exit ? { log: linesOf(s.out, 8) } : {}) }));
    const split = splitSteps(line);
    if (split.length < 2) return null;
    // Not recorded: the agent's line had one exit. Only its tests' own summary says they passed.
    return split.map((s) => (s.what === "Run the tests" && c.kind === "tests" && (c.passed ?? 0) > 0 && !c.failed ? { what: s.what, detail: s.cmd, t: "ok" as Tone, fact: `${countsFact({ ...c, ok: true, ran: true })} · its own summary` } : { what: s.what, detail: s.cmd, t: "none" as Tone }));
  };
  const runByLine = (c: VerifyCheck) =>
    c.stepsBy ? (
      <span>
        Friday ran it here for {c.stepsBy} at {at(c.stepsAt ?? Date.now())}, step by step.
      </span>
    ) : c.by === "agent" ? (
      <>
        <span>Run by {name} in its turn. Friday didn't run it again.</span>
        {runHere && (
          <LinkButton onClick={() => void runHere()} disabled={stepping !== null}>
            {stepping !== null ? "Running it here…" : "Run it here"}
          </LinkButton>
        )}
        {stepping !== null && <LiveTail sid={sid} lane={lane} run={v.run} kind={`steps:${c.kind}`} />}
      </>
    ) : (
      <span>Run by Friday on {low(v.where)}.</span>
    );
  for (const s of v.stages.filter((x) => x.key === "tests" || x.key === "build" || x.key === "types" || x.key === "lint")) {
    const c = v.checks.findLast((x) => x.kind === s.key);
    const label = s.key === "tests" ? "Tests" : s.key === "build" ? "Build" : s.key === "types" ? "Types" : "Lint";
    if (!c) {
      rows.push({ id: s.key, t: s.state === "running" ? "live" : "none", name: label, live: s.state === "running", fact: s.state === "running" && s.at ? <Since at={s.at} /> : s.state === "skipped" ? (s.note ?? "skipped") : "waiting", ...(s.state === "running" && s.note ? { sub: <span className="cp-run-sub"><code className="cp-mono">{s.note}</code><LiveTail sid={sid} lane={lane} run={v.run} kind={s.key} /></span> } : {}) });
      continue;
    }
    const passedHere = c === tests && after;
    const t: Tone = passedHere ? "ok" : !c.ran ? (c.unsure ? "need" : "none") : c.ok ? "ok" : "bad";
    const fails = c.kind === "tests" && c.ran && !c.ok && !passedHere ? failuresOfCheck(c) : [];
    const chain = !passedHere ? steps(c) : null;
    const note = c.note;
    const body =
      fails.length || (c.failing?.length && !c.ok && !passedHere) ? (
        <div className="cp-tfs">
          {fails.map((f, i) => (
            <TestFail key={i} f={f} open={openFile} />
          ))}
          {!fails.length && c.failing?.map((n) => <div key={n} className="cp-tf-n">{n}</div>)}
          {(c.failed ?? 0) > fails.length && fails.length > 0 && <p className="cp-mu cp-sm">{num((c.failed ?? 0) - fails.length)} more in the output</p>}
          <div className="cp-note">
            {runByLine(c)}
            <LinkButton onClick={() => setTab("output")}>Output</LinkButton>
          </div>
        </div>
      ) : (
        <div className="cp-chk">
          {chain ? <RootCauseTree parts={chain} lead={chain.some((p) => p.t === "bad") ? undefined : `One command, ${chain.length} steps.`} /> : <code className="cp-cmdline">{c.line ?? c.command}</code>}
          {note && <p className="cp-mu cp-sm">{cap(note)}.</p>}
          {!c.ran && c.why && <p className="cp-mu cp-sm">{cap(c.why)}.</p>}
          {!chain && c.tail && <Log lines={linesOf(lastLines(c.tail, 8), 8)} />}
          <div className="cp-note">
            {runByLine(c)}
            <LinkButton onClick={() => setTab("output")}>Output</LinkButton>
          </div>
        </div>
      );
    rows.push({
      id: s.key,
      t,
      name: label,
      fact: passedHere ? countsFact({ ...c, ok: true, ran: true }) : countsFact(c),
      ...(t === "bad" ? { factTone: "bad" as const } : t === "need" ? { factTone: "need" as const } : {}),
      sub: <span>{c.by === "agent" ? `Run by ${name} in its turn` : "Run by Friday"}{c.ms !== undefined ? ` · ${took(c.ms)}` : ""}</span>,
      body,
    });
    // The step after the tests that exited, as its own amber row (frame 2): never the tests' failure.
    if (passedHere && after) {
      const recorded = failedStepOf(c.steps);
      const parts = steps(c);
      const lineSteps = splitSteps(c.line ?? c.command);
      const testsAt = lineSteps.findIndex((x) => x.what === "Run the tests");
      const lead = recorded ? (
        <>
          One command, {c.steps!.length} steps. The tests passed. {cap(low(recorded.what))} exited {recorded.exit}, so the command did too. <b>Not a test failure.</b>
        </>
      ) : (
        <>
          {lineSteps.length > 1 ? `One command, ${lineSteps.length} steps. ` : ""}The tests' own summary says none failed; the command ended with {exitWords(after.exit)}
          {testsAt >= 0 && testsAt < lineSteps.length - 1 ? " after them" : ""}. <b>Not a test failure.</b> {lineSteps.length > 1 ? "Which step exited isn't recorded." : ""}
        </>
      );
      rows.push({
        id: "step",
        t: "need",
        name: recorded ? `${recorded.what} step` : "After the tests",
        fact: recorded ? `exit ${recorded.exit}` : after.exit === undefined ? "exited" : `exit ${after.exit}`,
        factTone: "need",
        sub: <span>{recorded ? recorded.cmd : note ? cap(note) : (c.line ?? c.command)}</span>,
        body: (
          <div className="cp-chk">
            {parts ? <RootCauseTree parts={parts} lead={lead} foot={runByLine(c)} /> : (
              <>
                <p className="cp-rct-lead">{lead}</p>
                <code className="cp-cmdline">{c.line ?? c.command}</code>
                {c.tail && <Log lines={linesOf(lastLines(c.tail, 6), 6)} />}
                <div className="cp-note">{runByLine(c)}</div>
              </>
            )}
            {note && !recorded && <p className="cp-mu cp-sm">{cap(note)}.</p>}
          </div>
        ),
      });
    }
  }
  // Review
  {
    const r = v.review;
    const f = reviewFact(v);
    const running = reviewStage?.state === "running";
    const real = blockingIssues(r);
    const issues = r?.verdict ? [...real, ...(r.issues ?? []).filter((i) => !real.includes(i))] : [];
    const looked = chipsOf(r?.looked);
    const notJudged = notJudgedLines(r?.notJudged);
    const sendOne = (i: number) => {
      const x = issues[i]!;
      send(`${r?.name ?? "Another agent"} reviewed your change and found:\n- ${issueLine(x)}\n\nFix this, run the checks again, and say where it stands. Change only what fixes it.`);
      setSentIssues((s) => new Set(s).add(i));
    };
    const again = chooser && invite ? <ReviewWith sid={sid} invite={chooser.invite} lane={lane} v={v} onError={chooser.onError} /> : null;
    rows.push({
      id: "review",
      t: running ? "live" : !r || r.skipped ? "none" : !r.verdict ? "live" : real.length ? "need" : "ok",
      live: running,
      name: r?.name && !r.skipped ? `Review by ${r.name}` : "Review",
      fact: running && reviewStage?.at ? <Since at={reviewStage.at} /> : f.text,
      ...(f.tone === "need" ? { factTone: "need" as const } : {}),
      ...(issues.length ? { sub: <span>{issueParts(issues[0]!.text).title}{issues.length > 1 ? ` · ${issues.length - 1} more` : ""}</span> } : r?.summary ? { sub: <span>{r.summary}</span> } : r?.skipped ? { sub: <span>{r.skipped}</span> } : {}),
      body:
        r?.verdict || again ? (
          <div className="cp-rv">
            {r?.summary && <p className="cp-rv-sum">{r.summary}</p>}
            {issues.length > 0 && (
              <AgentIssueStack
                issues={issues.map((i) => {
                  const p = issueParts(i.text);
                  return { title: p.title, ...(p.rest ? { text: p.rest } : {}), weight: i.severity === "high" || i.severity === "medium" ? "blocks" : "look", ...(i.file ? { where: <FileRef path={i.file} line={i.line} onOpen={() => openFile(i.file!, i.line)} /> } : {}) };
                })}
                to={name}
                sent={sentIssues}
                dismissed={dismissed}
                onSend={steerIt && !v.sent && v.phase !== "checking" ? sendOne : undefined}
                onDismiss={(i) => setDismissed((s) => new Set(s).add(i))}
              />
            )}
            {looked.length > 0 && (
              <section className="cp-sec" aria-label="Looked at">
                <h5 className="cp-h">Looked at</h5>
                <div className="cp-chips">
                  {looked.map((x) => (
                    <span key={x} className="cp-chip" title={x}>
                      {x}
                    </span>
                  ))}
                </div>
              </section>
            )}
            {notJudged.length > 0 && (
              <section className="cp-sec" aria-label="Didn't judge">
                <h5 className="cp-h">Didn't judge</h5>
                <ul className="cp-bul">
                  {notJudged.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </section>
            )}
            {again && <div className="cp-again">{again}</div>}
          </div>
        ) : undefined,
    });
  }
  // Scope
  {
    const r = v.review;
    const tools = v.tools ?? [];
    const toolsMore = v.toolsMore ?? 0;
    const earlier = v.earlier ?? 0;
    const off = !!r && !r.skipped && r.matchesAsk === false;
    const areas = past.map(extraParts);
    const pastPaths = new Set(areas.flatMap((a) => a.paths));
    const inAsk = v.files.filter((f) => ![...pastPaths].some((p) => f.path === p || f.path.startsWith(p.endsWith("/") ? p : `${p}/`)));
    const add = inAsk.reduce((n, f) => n + f.add, 0);
    const del = inAsk.reduce((n, f) => n + f.del, 0);
    const n = v.files.length + (v.more ?? 0);
    rows.push({
      id: "scope",
      t: past.length || off ? "need" : r?.verdict ? "ok" : "none",
      name: "Scope",
      fact: past.length ? `${past.length} ${past.length === 1 ? "area" : "areas"} past the ask` : off ? "not what was asked" : r?.verdict ? "In the ask" : `${num(n)} ${n === 1 ? "file" : "files"}`,
      ...(past.length || off ? { factTone: "need" as const } : {}),
      ...(past.length ? { sub: <span>{areas.map((a) => (a.paths[0] ?? a.what).replace(/\/$/, "").split("/").pop()).join(", ")}</span> } : {}),
      body: (
        <div className="cp-sc">
          {ask && (
            <div className="cp-sc-ask">
              <span className="cp-sc-k">Asked</span>
              <span>{ask}</span>
            </div>
          )}
          <div className="cp-sc-g">
            <div className="cp-sc-gh">
              In the ask <span className="cp-mu">{num(inAsk.length + (v.more ?? 0))} {inAsk.length + (v.more ?? 0) === 1 ? "file" : "files"}</span>
            </div>
            <FilesTree files={inAsk} more={v.more ?? 0} id="ask" />
            <div className="cp-ar-d cp-sc-tot">
              <span>+{num(add)}</span>
              <span>−{num(del)}</span>
            </div>
          </div>
          {areas.length > 0 && (
            <div className="cp-sc-g">
              <div className="cp-sc-gh">
                Past the ask <span className="cp-mu">{areas.length} {areas.length === 1 ? "area" : "areas"}</span>
              </div>
              {areas.map((a, i) => (
                <div key={i} className="cp-ar">
                  <div className="cp-ar-m">
                    {a.paths.length > 0 && <code className="cp-ar-p">{a.paths.join(", ")}</code>}
                    <span className="cp-ar-w">{a.what}</span>
                  </div>
                  {steerIt && v.phase !== "checking" && (
                    <Button size="sm" variant="ghost" onClick={() => send(`Please undo what you changed that wasn't asked: ${a.paths.length ? a.paths.join(", ") : a.what}. Keep the rest of the change as it is, run the checks again, and say where it stands.`, `Asked ${name} to drop ${a.paths[0] ?? "that"}`)}>
                      Ask to drop
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
          {off && !areas.length && <p className="cp-mu cp-sm">{r?.name ?? "The reviewer"} says it doesn't quite do what was asked.</p>}
          {(tools.length > 0 || toolsMore > 0) && (
            <div className="cp-sc-g noise">
              <div className="cp-sc-gh">
                Not written by {name} <span className="cp-mu">{num(tools.length + toolsMore)} files · tools and config</span>
              </div>
              <FilesTree files={tools} more={toolsMore} id="tools" folded />
            </div>
          )}
          {earlier > 0 && <p className="cp-mu cp-sm">{num(earlier)} {earlier === 1 ? "file" : "files"} changed before this run, not counted.</p>}
        </div>
      ),
    });
  }
  // Walk
  {
    const f = walkFact(v);
    const running = walkStage?.state === "running";
    const n = walks.find((w) => w.ok !== null)?.steps.length ?? 0;
    rows.push({
      id: "walk",
      t: running ? "live" : f.tone === "none" ? "none" : (f.tone as Tone),
      live: running,
      name: "Walk",
      fact: running ? (walkStage?.at ? <Since at={walkStage.at} /> : "walking") : walks.some((w) => w.ok !== null) ? `${n} ${n === 1 ? "step" : "steps"} · ${walks.filter((w) => w.ok !== null).map((w) => w.width).join(" and ")}` : walks.length ? "Couldn't walk" : "None",
      ...(f.tone === "bad" ? { factTone: "bad" as const } : {}),
      ...(running && walkStage?.note ? { sub: <span>{walkStage.note}</span> } : !walks.length && v.walk?.why ? { sub: <span>{v.walk.why}</span> } : walks.length && !walks.some((w) => w.ok !== null) ? { sub: <span>{walks[0]!.why ?? ""}</span> } : {}),
      ...(walks.some((w) => w.ok !== null) && invite ? { body: <WalkBody v={v} sid={sid} invite={invite} wide={wide} again={chooser && v.walk?.yaml && v.phase !== "checking" && !running ? act("Walking…", "walk") : null} busy={busy === "Walking…"} /> } : {}),
    });
  }
  // The row that opens first: asked for, else the failure, else the step, else the walk.
  const firstOpen = first && rows.some((r) => r.id === first) ? first : failedCheck && rows.some((r) => r.id === failedCheck.kind) ? failedCheck.kind : after ? "step" : failedWalk ? "walk" : blockingIssues(v.review).length ? "review" : past.length ? null : walks.some((w) => w.video) ? "walk" : null;
  // Walks first when one is the proof (frame 3).
  if (walks.some((w) => w.ok === true) && !failedCheck) rows.sort((a, b) => (a.id === "walk" ? -1 : b.id === "walk" ? 1 : 0));
  // A recording (proof-offer.ts): offered on one quiet line after green checks, being made, or made (a proof.clip after the verdict).
  const rec = v.record;
  // Under way while the verdict reads Checking for its walk again, or a clip is being made (proof.status after the run, no clip yet).
  const clipping = (() => {
    const st = events.findLast((e) => e.seq > v.run && (e.lane ?? MAIN_LANE) === lane && (e.body.type === "proof.status" || e.body.type === "proof.clip"));
    return st?.body.type === "proof.status" && st.body.stage !== "failed" && !st.body.tests;
  })();
  const recording = !!rec && rec.action === "record" && !(walks.some((w) => w.video)) && (v.phase === "checking" || walkStage?.state === "running" || clipping);
  const clipped = walks.some((w) => w.video) || events.some((e) => e.seq > v.run && (e.lane ?? MAIN_LANE) === lane && e.body.type === "proof.clip");
  // Shown while its walk runs again on video (the verdict reads Checking then) as well as once it is Verified.
  if (rec && rec.action !== "none" && (v.phase === "verified" || rec.action === "record"))
    rows.push({
      id: "record",
      t: clipped ? "ok" : recording ? "live" : rec.action === "record" ? "need" : "none",
      live: recording,
      name: "Recording",
      fact: clipped ? "Recorded" : recording ? "Recording…" : rec.action === "record" ? "Not recorded" : "Offered",
      sub:
        rec.action === "offer" && !clipped ? (
          <span className="cp-rec-offer">
            {invite && chooser ? (
              <>
                <LinkButton onClick={() => void act("Recording…", "record")()} disabled={!!busy}>
                  Record a test
                </LinkButton>
                <span className="cp-mu">·</span>
                <LinkButton onClick={() => void act("Saving…", "record", { never: true })()} disabled={!!busy}>
                  Never for this project
                </LinkButton>
              </>
            ) : (
              <span className="cp-mu">The change is on screen: it can be recorded.</span>
            )}
          </span>
        ) : (
          <span className="cp-mu">{clipped ? (walks.some((w) => w.video) ? "The walk, recorded: play it above." : "The recording is in the chat.") : rec.action === "record" && !recording ? `The walk couldn't be recorded${walkStage?.note ? `: ${walkStage.note}` : v.walk?.why ? `: ${v.walk.why}` : ""}.` : rec.why}</span>
        ),
    });

  // ── Next ──
  const st = checkStateOf(events, lane, v.run);
  const fixText = st.phase === "failed" ? fixFirstText(st) : fixItText(st);
  const failed = failedStepOf(tests?.steps);
  const real = blockingIssues(v.review);
  let next: { tone?: "bad" | "need"; text: string; main?: ReactNode; alt?: ReactNode } | null = null;
  const main = (label: string, onClick: () => void, icon: "send" | "check" | "gitBranch" = "send", disabled = false) => (
    <Button icon={<Icon name={icon} size={14} />} onClick={onClick} disabled={disabled || !!busy}>
      {label}
    </Button>
  );
  if (said) next = { text: `${said}. ${name} gets it as its next message.` };
  else if (v.phase === "checking") next = { text: reviewStage?.state === "running" ? `${v.review?.name ?? "Another agent"} is reviewing. The verdict lands here.` : "Friday is checking it. The verdict lands here as each step ends." };
  else if (accepted) next = { text: `${accepted.actor.name} counted the tests as the proof at ${at(accepted.ts)}. It's kept in the audit log.`, ...(onTab ? { main: main("Open the changes", () => onTab("files"), "gitBranch") } : {}) };
  else if (v.sent) next = { tone: tone === "bad" ? "bad" : "need", text: `Friday sent it back to ${name}${failedCheck ? " with the failure" : real.length ? " with the review" : ""}. Try ${v.try + 1} of ${MAX_TRIES} is checked here when it lands.` };
  else if (v.phase === "verified") next = { text: v.try > 1 ? `Proven on try ${v.try}.` : "Proven. Nothing left to check.", ...(onTab ? { main: main("Open the changes", () => onTab("files"), "gitBranch") } : {}) };
  else if (v.phase === "unproven" && after) {
    const what = failed ? low(failed.what) : "the step after the tests";
    next = {
      tone: "need",
      text: `Ask ${name} why ${what} ${failed ? `exited ${failed.exit}` : `ended with ${exitWords(after.exit)}`}${canCountTests(v) && invite && chooser ? ", or count the tests as the proof" : ""}.`,
      ...(steerIt ? { main: main(failed ? `Ask about ${cap(low(failed.what)).length > 22 ? "that step" : low(failed.what)}` : "Ask about the exit", () => send(`Your command \`${tests!.line ?? tests!.command}\` ended with ${failed ? `exit ${failed.exit}` : exitWords(after.exit)}${failed ? ` at \`${failed.cmd}\`` : ""} after the tests passed. Find out why that step failed and say what you find. Don't change anything unrelated to it.`, `Asked ${name} about it`)) } : {}),
      ...(canCountTests(v) && invite && chooser ? { alt: <Button variant="ghost" onClick={() => void act("Counting…", "accept")()} disabled={!!busy}>Count the tests</Button> } : {}),
    };
  } else if (v.phase === "unproven") next = { tone: "need", text: unbacked ? `${name} said ${claimWords(unbacked.kind)}, but none ran. Ask it to run them.` : `Nothing could prove it: ${low(v.why ?? "no check ran")}.`, ...(steerIt && fixText ? { main: main("Ask it to run them", () => send(fixText, `Asked ${name} to run them`)) } : runHere ? { main: main(stepping !== null ? "Running…" : "Run it here", () => void runHere(), "send", stepping !== null) } : {}) };
  else if (failedCheck || failedWalk) next = { tone: v.phase === "needs" ? "need" : "bad", text: v.phase === "needs" ? `${v.try} tries failed. It's yours now: send it back once more, or take it from here.` : failedCheck?.kind === "tests" ? `Send the failure back. ${name} gets the test, the line and what it got.` : `Send the failure back to ${name}.`, ...(steerIt && fixText ? { main: main(v.phase === "needs" ? "Send it back once more" : "Fix it", () => send(fixText, `Sent the failure to ${name}`)) } : {}), ...(runHere && failedCheck?.kind === "tests" ? { alt: <Button variant="ghost" onClick={() => void runHere()} disabled={stepping !== null}>{stepping !== null ? "Running…" : "Run tests again"}</Button> } : {}) };
  else if (real.length) next = { tone: v.phase === "needs" ? "need" : "bad", text: `${v.review?.name ?? "The reviewer"} found ${real.length === 1 ? "an issue" : `${real.length} issues`}${real.some((i) => i.severity === "high") ? ". One blocks the merge" : ""}.`, ...(steerIt ? { main: main(real.length === 1 ? `Send it to ${name}` : real.length === 2 ? `Send both to ${name}` : `Send all to ${name}`, () => send(`${v.review?.name ?? "Another agent"} reviewed your change and found:\n${real.map((i) => `- ${issueLine(i)}`).join("\n")}\n\nFix these, run the checks again, and say where it stands. Change only what fixes them.`, `Sent the issues to ${name}`)) } : {}) };
  else next = { tone: "need", text: v.why ? `${cap(v.why)}.` : "It needs a look." };

  const tries = [...ladderOf(events, lane, v), { v, at: events.findLast((e) => e.body.type === "proof.verdict" && e.body.run === v.run)?.ts ?? Date.now() }];
  return (
    <div className={`vfp cp${wide ? " wide" : ""}${width < 440 ? " narrow" : ""}`} aria-label="The check" ref={root}>
      <div className="cp-pb">
        {back ? (
          <button type="button" className="cp-pb-back" onClick={back.go} aria-label={`All checks, ${back.count}`}>
            <Icon name="navBack" size={15} />
            All checks
          </button>
        ) : (
          <b className="cp-pb-t">Check</b>
        )}
        {back?.place && <span className="cp-pb-c">{back.place}</span>}
        <span className="cp-sp" />
        {chooser && <ReviewerSetting identity={chooser.identity} sid={sid} invite={chooser.invite} lane={lane} onError={chooser.onError} />}
      </div>
      <header className={`cp-vh ${tone}`}>
        <div className="cp-vh-1">
          <Mark t={tone} big />
          <div className="cp-vh-w">
            <div className="cp-vh-word vfp-verdict-word">{word}</div>
            <div className="cp-vh-line">{headLine(v, name)}</div>
          </div>
        </div>
        <div className="cp-vh-task" title={ask}>
          {ask || "The work"}
        </div>
        <div className="cp-vh-meta">
          {tool && <EngineMark tool={tool} size={14} />}
          <span>{name}</span>
          <i>·</i>
          <span>
            Try {v.try} of {MAX_TRIES}
          </span>
          {v.commit && (
            <>
              <i>·</i>
              <code>{v.commit}</code>
            </>
          )}
          {runEnd && (
            <>
              <i>·</i>
              <span>{at(runEnd.ts)}</span>
            </>
          )}
          {accepted && (
            <>
              <i>·</i>
              <span>Tests counted by {accepted.actor.name}</span>
            </>
          )}
        </div>
        {chooser && v.phase === "checking" && !v.stages.some((s) => s.key === "review") && (
          <div className="cp-vh-pick">
            <ReviewWith sid={sid} invite={chooser.invite} lane={lane} v={v} onError={chooser.onError} />
          </div>
        )}
      </header>
      <div className="cp-tabs">
        <SegmentedControl<Tab>
          variant="underline"
          kind="tabs"
          size="sm"
          aria-label="The check's views"
          value={tab}
          onChange={setTab}
          options={[
            { value: "proof", label: "Proof" },
            { value: "output", label: "Output" },
            { value: "tries", label: "Tries", count: tries.length },
          ]}
        />
      </div>
      <div className="cp-b">
        {tab === "proof" && <Rows key={`${v.run}:${first ?? ""}`} rows={rows} open={firstOpen} />}
        {tab === "output" && <OutputTab v={v} name={name} wide={wide} />}
        {tab === "tries" && (
          <div className="cp-tries">
            <AgentCheckpoints
              max={MAX_TRIES}
              leftWords={v.phase === "verified" || v.phase === "needs" ? `${MAX_TRIES - tries.length} ${MAX_TRIES - tries.length === 1 ? "try" : "tries"} left · not needed` : `${MAX_TRIES - tries.length} ${MAX_TRIES - tries.length === 1 ? "try" : "tries"} left · used only if this one is sent back`}
              points={tries.map(({ v: t, at: ts }, i): Checkpoint => {
                const tf = testsFact(t);
                const rf = reviewFact(t);
                const wf = walkFact(t);
                const back = t.sent ? events.find((e) => (e.lane ?? MAIN_LANE) === lane && e.body.type === "instruction" && e.body.verify === t.run) : undefined;
                const bad = t.checks.find((c) => c.ran && !c.ok);
                return {
                  n: t.try,
                  t: PHASE_TONE[t.phase],
                  word: PHASE_WORD[t.phase],
                  at: at(ts),
                  who: (
                    <>
                      {tool && <EngineMark tool={tool} size={13} />}
                      <span>{name}</span>
                    </>
                  ),
                  fact: [t.commit, `${num(t.files.length + (t.more ?? 0))} ${t.files.length + (t.more ?? 0) === 1 ? "file" : "files"}`].filter(Boolean).join(" · "),
                  lines: [
                    { t: tf.tone === "none" ? "none" : (tf.tone as Tone), s: `Tests: ${tf.text}${bad?.failing?.[0] ? ` · ${bad.failing[0]}` : ""}` },
                    ...(t.review ? [{ t: (rf.tone === "none" ? "none" : rf.tone) as Tone, s: `Review${t.review.name ? ` by ${t.review.name}` : ""}: ${low(rf.text)}` }] : []),
                    ...((t.walks ?? []).length ? [{ t: (wf.tone === "none" ? "none" : wf.tone) as Tone, s: wf.text }] : []),
                  ],
                  ...(t.sent ? { sent: `Sent back by Friday ${bad ? "with the failure" : blockingIssues(t.review).length ? "with the review" : "to run the checks"}${back ? ` · ${at(back.ts)}` : ""}` } : {}),
                  ...(t.phase === "verified" && i === tries.length - 1 ? { counts: true } : {}),
                  ...(t.run !== v.run ? { actions: <Button size="sm" variant="ghost" onClick={() => onOpenRun(t.run)}>Open try {t.try}</Button> } : {}),
                };
              })}
            />
          </div>
        )}
      </div>
      {next && (
        <footer className={`cp-ft ${next.tone ?? ""}`} aria-label="Next">
          <div className="cp-ft-n">
            <span className="cp-ft-k">Next</span>
            <span className="cp-ft-x">{busy || next.text}</span>
          </div>
          {(next.main || next.alt) && (
            <div className="cp-ft-a">
              {next.alt}
              <span className="cp-sp" />
              {next.main}
            </div>
          )}
        </footer>
      )}
    </div>
  );
}

/** Files as a tree by top folder, folded when asked; the rest counted. */
function FilesTree({ files, more, id, folded }: { files: readonly { path: string; add: number; del: number }[]; more: number; id: string; folded?: boolean }) {
  const items = useMemo((): TreeNode[] => {
    // By top folder; when one folder holds them all, by the folder under it ("src/backtest/"), so many files still read in groups.
    const group = (depth: number) => {
      const by = new Map<string, typeof files[number][]>();
      for (const f of files) {
        const parts = f.path.split("/");
        const top = parts.length > depth ? `${parts.slice(0, depth).join("/")}/` : parts.length > 1 ? `${parts.slice(0, -1).join("/")}/` : "";
        by.set(top, [...(by.get(top) ?? []), f]);
      }
      return by;
    };
    let by = group(1);
    for (let d = 2; d <= 3 && by.size === 1 && files.length > 8; d++) by = group(d);
    const leaf = (f: typeof files[number], base: string): TreeNode => ({ id: `${id}:${f.path}`, label: base ? f.path.slice(base.length) : f.path, icon: <Icon name="file" size={13} />, meta: `+${num(f.add)}${f.del ? ` −${num(f.del)}` : ""}` });
    const out: TreeNode[] = [];
    for (const [top, fs] of [...by].sort((a, b) => b[1].length - a[1].length)) {
      if (!top || fs.length === 1) out.push(...fs.map((f) => leaf(f, "")));
      else out.push({ id: `${id}:${top}`, label: top, icon: <Icon name="folder" size={13} />, meta: `${fs.length} files`, children: fs.map((f) => leaf(f, top)) });
    }
    if (more) out.push({ id: `${id}:more`, label: `${num(more)} more not listed`, icon: <Icon name="file" size={13} /> });
    return out;
  }, [files, more, id]);
  if (!items.length) return <p className="cp-mu cp-sm">None.</p>;
  return <TreeView items={items} aria-label={id === "tools" ? "Files the agent didn't write" : "Changed files"} className="cp-tv" defaultExpanded={folded || items.length > 3 ? [] : items.filter((i) => i.children).map((i) => i.id)} />;
}

/** Output: every command as a row with its exit and time (Tool Calls Network), then the changed files. */
function OutputTab({ v, name, wide }: { v: VerdictBody; name: string; wide: boolean }) {
  const calls: NetworkCall[] = [];
  for (const c of v.checks) {
    const who = c.stepsBy ? `Run by Friday for ${c.stepsBy}, step by step` : c.by === "agent" ? `Run by ${name} in its turn` : "Run by Friday";
    if (c.steps?.length) {
      for (const [i, s] of c.steps.entries()) calls.push({ id: `${c.kind}:${i}`, what: s.what, cmd: s.cmd, ...(s.ran && s.exit !== undefined ? { exit: s.exit } : {}), ...(s.ms !== undefined ? { time: took(s.ms), ms: s.ms } : {}), by: `${who} · last lines`, log: linesOf(s.out, 10), ...(s.what === "Run the tests" && c.passed !== undefined ? { fact: countsFact({ ...c, ok: !s.exit, ran: true }) } : {}) } as NetworkCall & { ms?: number });
      continue;
    }
    const all = lastLines(c.tail, 80);
    const n = all ? all.split("\n").length : 0;
    calls.push({ id: c.kind, what: (c.line ?? c.command) === c.command ? stepName(c.command) : `${c.kind === "tests" ? "Tests" : cap(c.kind)} in one command`, fact: countsFact(c), cmd: c.line ?? c.command, ...(c.ran && c.exit !== undefined ? { exit: c.exit } : c.ran ? { exit: c.ok ? 0 : 1 } : {}), ...(c.ms !== undefined ? { time: took(c.ms), ms: c.ms } : {}), by: `${who} · last lines`, log: linesOf(all, 10), ...(n > 10 ? { more: { words: `Show all ${n} lines`, lines: linesOf(all, 80) } } : {}) } as NetworkCall & { ms?: number });
  }
  // The waterfall: each call after the one before, by its time.
  const total = calls.reduce((s, c) => s + ((c as { ms?: number }).ms ?? 0), 0);
  let t = 0;
  for (const c of calls) {
    const ms = (c as { ms?: number }).ms ?? 0;
    if (total) Object.assign(c, { start: (t / total) * 100, len: (ms / total) * 100 });
    t += ms;
  }
  const bad = calls.find((c) => c.exit !== undefined && c.exit !== 0);
  const tools = v.tools ?? [];
  const toolsMore = v.toolsMore ?? 0;
  const lines = v.lines ?? v.files.reduce((a, f) => ({ add: a.add + f.add, del: a.del + f.del }), { add: 0, del: 0 });
  const n = v.files.length + (v.more ?? 0);
  return (
    <div className="cp-op">
      {calls.length ? (
        <ToolCallsNetwork calls={calls} wide={wide} open={bad?.id} head={<><span>Commands</span><span className="cp-mu">{calls.length}{total ? ` · ${took(total)}` : ""}</span></>} />
      ) : (
        <p className="cp-mu">Nothing has printed anything yet.</p>
      )}
      {(v.walks ?? [])
        .filter((w) => w.console.length || w.network.length)
        .map((w) => (
          <section key={w.width} className="cp-sec" aria-label={`The ${w.width} walk's console and network`}>
            <h5 className="cp-h">
              Walk · {w.width} <span className="cp-mu">{`${w.console.length} console · ${w.network.length} network`}</span>
            </h5>
            <Log lines={[...w.console.map((c) => ({ s: `[${clock(c.atMs)}] console  ${c.text}${c.where ? ` (${c.where})` : ""}`, k: "bad" as const })), ...w.network.map((x) => ({ s: `[${clock(x.atMs)}] ${x.method} ${x.url} → ${x.status || "failed"}`, k: "bad" as const }))]} />
          </section>
        ))}
      <div className="cp-op-h files">
        <span>Changed files</span>
        <span className="cp-mu">
          {num(n)} by {name} · +{num(lines.add)} −{num(lines.del)}
        </span>
      </div>
      <FilesTree files={v.files} more={v.more ?? 0} id="out" />
      {(tools.length > 0 || toolsMore > 0) && (
        <>
          <div className="cp-op-h files sub">
            <span>Not by {name}</span>
            <span className="cp-mu">{num(tools.length + toolsMore)} files · tools and config</span>
          </div>
          <FilesTree files={tools} more={toolsMore} id="tools" folded />
        </>
      )}
    </div>
  );
}

const WALK_SOURCE: Record<string, string> = {
  plan: "Friday wrote this walk from what you asked, what the agent said and the change.",
  e2e: "Friday wrote this walk from the project's own e2e test for this page.",
  diff: "Friday wrote this walk from the words the change added to the page.",
  template: "Nothing better was there to go on, so this walk only opens the page.",
  kept: "A walk kept in the repo.",
  "done-when": "Friday wrote this walk from what you said done means.",
};

/** The walk, large: the video with its steps under it (beside it when wide), the picked step's expected and saw, console and network. */
function WalkBody({ v, sid, invite, wide, again, busy }: { v: VerdictBody; sid: string; invite: string; wide: boolean; again: (() => void) | null | false | undefined; busy: boolean }) {
  const walks = (v.walks ?? []).filter((w) => w.ok !== null);
  const [width, setWidth] = useState<WalkWidth>((walks.find((w) => w.ok === false) ?? walks[0])!.width);
  const w = walks.find((x) => x.width === width) ?? walks[0]!;
  const fail = failedStep(w);
  const [pick, setPick] = useState<{ n: number; at: number } | null>(null);
  const step = (pick ? w.steps.find((s) => s.n === pick.n) : undefined) ?? fail;
  const [yaml, setYaml] = useState(false);
  return (
    <div className={`cp-wk${wide ? " wide" : ""}`}>
      <div className="cp-wk-top">
        {/* The player has its own Desktop / Phone switch; the steps follow the width it shows. */}
        <span className="cp-sp" />
        <span className="cp-mu cp-mono cp-sm cp-ell">{w.url}</span>
      </div>
      <div className="cp-wk-b">
        {/* No video kept (the walk was a check): the frame it broke on stands in for it. */}
        {!walks.some((x) => x.video) && w.frame && <img className="cp-wk-still" src={fileUrl(sid, invite, w.frame)} alt={fail ? `The moment step ${fail.n} failed` : "The page as the walk left it"} />}
        <WalkPlayer sid={sid} invite={invite} walks={walks} width={w.width} big seek={pick ? { ms: w.steps.find((s) => s.n === pick.n)?.atMs ?? 0, at: pick.at } : undefined} onStep={(n, wd) => (wd !== width && (setWidth(wd), setPick(null)), setPick((p) => (p?.n === n ? p : { n, at: 0 })))} />
        <ol className="cp-wk-s" aria-label="Walk steps">
          {w.steps.map((s) => {
            const on = step?.n === s.n;
            return (
              <li key={s.n}>
                <button type="button" className={`cp-wk-r${on ? " on" : ""}${s.state === "failed" ? " bad" : ""}`} disabled={s.state === "skipped"} onClick={() => setPick({ n: s.n, at: Date.now() })}>
                  <span className="cp-wk-n">{s.n}</span>
                  <span className="cp-wk-w">{s.title.replace(/^Typed (.+) into .+$/, "Typed $1")}</span>
                  <span className="cp-wk-at">{s.state === "skipped" ? "–" : clock(s.atMs)}</span>
                </button>
                {on && (s.expected || s.saw) && (
                  <div className={`cp-wk-saw${s.state === "failed" ? " bad" : ""}`}>
                    {s.expected && <>Expected “{s.expected}”. </>}
                    {s.saw && <>Saw “{s.saw}”.</>}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
      <div className="cp-wk-f">
        <span>Console</span>
        <b className={w.console.length ? "rd" : ""}>{w.console.length ? `${w.console.length} ${w.console.length === 1 ? "error" : "errors"}` : "clean"}</b>
        <i>·</i>
        <span>Network</span>
        <b className={w.network.length ? "rd" : ""}>{w.network.length ? `${w.network.length} failed` : "none failed"}</b>
        {w.flaky && (
          <>
            <i>·</i>
            <span>failed once, passed walked again</span>
          </>
        )}
      </div>
      {(w.console[0] || w.network[0]) && <Log lines={[...w.console.slice(0, 3).map((c) => ({ s: `${c.text}${c.where ? `  ${c.where}` : ""}`, k: "bad" as const })), ...w.network.slice(0, 3).map((x) => ({ s: `${x.method} ${x.url} → ${x.status || "failed"}${x.body ? `  ${x.body}` : ""}`, k: "bad" as const }))]} />}
      {!walks.some((x) => x.width === "phone") && w.ok === false && <p className="cp-mu cp-sm">Phone width: after desktop passes.</p>}
      <div className="cp-note">
        {v.walk?.yaml && <LinkButton onClick={() => setYaml(!yaml)}>{yaml ? "Hide the walk as written" : "The walk as written"}</LinkButton>}
        {again && (
          <LinkButton onClick={again} disabled={busy}>
            {busy ? "Walking…" : "Walk again"}
          </LinkButton>
        )}
      </div>
      {yaml && v.walk?.yaml && (
        <div className="cp-yaml">
          <p className="cp-mu cp-sm">{WALK_SOURCE[v.walk.source ?? "plan"]} It runs again as written on the next try.</p>
          <CodeBlock code={v.walk.yaml} language="yaml" filename={`.friday/walks/${walkSlug(v.walk.name ?? "walk")}.yaml`} />
        </div>
      )}
    </div>
  );
}

