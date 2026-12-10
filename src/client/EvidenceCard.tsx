/**
 * The check under a finished run's reply (verdict.ts): one line, as the kit's Tool Call Card draws a call (components/affect
 * tool-call-card.tsx; Arun, 2026-12-02: "the test check card thing needs to be very compact and simple as well too please utilize
 * thee affectUi components"). Its mark (turning while it checks, a tick, a cross, a question), the verdict in a word or two
 * ("Verified", "2 tests failed", "Not proven", "Needs you"), what decides it in a muted line ("44 tests pass · 2 files",
 * "Amp: 3 issues", "said tests pass, none ran"), how long it took and a chevron. Pressed, it folds open to a short body: the
 * failing tests by name, the reviewer's issues (IssueItem.tsx, folded), the scope and the tries a line each, and a small footer:
 * Open check (the side panel, VerifyPane.tsx), Get a review (ReviewWith.tsx) and Fix it on Needs you. Every verdict starts folded;
 * a failure's line says what failed.
 */
import { useEffect, useId, useMemo, useState } from "react";
import type { SessionEvent } from "../types.js";
import { expectedGot } from "../test-proof.js";
import { testFailures, type TestFailure } from "../test-failures.js";
import { blockingIssues, checkCounts, extraParts, issueParts, ladderOf, MAX_TRIES, stageLabel, took, triesWords, verdictFacts, verdictWords, type StageKey, type VerdictBody, type VerifyCheck, type VerifyStage } from "../verdict.js";
import { EngineMark } from "./BrandMarks.js";
import { claimWords } from "../claims.js";
import { Icon } from "./icons.js";
import { IssueItem } from "./IssueItem.js";
import { ReviewWith } from "./ReviewWith.js";
import { showVerify } from "./verify-open.js";
import { fileUrl } from "./api.js";
import { WalkPlayer, StepMark } from "./WalkPlayer.js";
import { clock, failedStep } from "../walk-read.js";
import type { WalkResult } from "../walk.js";
import { MAIN_LANE } from "../types.js";
import { checkStateOf, fixItText } from "../check-state.js";
import "./verify.css";

type Mark = "ok" | "bad" | "warn" | "live" | "wait" | "back";
/** A row's mark, as the mock draws them: a tinted disc with its sign, a turning ring, or a dashed circle for what's left. */
export function VMark({ m }: { m: Mark }) {
  if (m === "live") return <span className="vf-mark live" aria-label="Running" />;
  if (m === "wait") return <span className="vf-mark wait" aria-label="Not yet" />;
  return (
    <span className={`vf-mark ${m}`} aria-hidden="true">
      <Icon name={m === "ok" ? "check" : m === "bad" ? "x" : m === "back" ? "refresh" : "help"} size={10} />
    </span>
  );
}

/** A clock for a stage under way, a tick a second. */
export function Since({ at }: { at: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return <>{`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`}</>;
}

export const CHECK_LABEL: Record<VerifyCheck["kind"], string> = { tests: "Ran the tests", build: "Built it", types: "Checked the types", lint: "Ran the linter" };

export function checkMark(c: VerifyCheck): Mark {
  return !c.ran ? "wait" : c.ok ? "ok" : "bad";
}
export function stageMark(s: VerifyStage): Mark {
  return s.state === "running" ? "live" : s.state === "done" ? "ok" : s.state === "failed" ? "bad" : "wait";
}

/** A check's failing tests, test by test: read as it ended (test-failures.ts), or from its tail for a run kept before that. */
export function failuresOfCheck(c: VerifyCheck): TestFailure[] {
  return c.failures ?? (c.ran && !c.ok && c.kind === "tests" ? testFailures(c.tail) : []);
}

/** "2 tests failed", "44 tests pass": a check in its own words. */
export function checkTitle(c: VerifyCheck): string {
  if (!c.ran) return c.unsure ? "Not proven" : `Couldn't run ${c.kind === "tests" ? "the tests" : "it"}`;
  if (c.kind !== "tests") return c.ok ? CHECK_LABEL[c.kind] : c.kind === "build" ? "The build failed" : c.kind === "lint" ? "The linter failed" : "The types don't check";
  if (!c.ok) {
    const n = c.failed || failuresOfCheck(c).length || c.failing?.length || 0;
    return n ? `${n} ${n === 1 ? "test" : "tests"} failed` : "The tests failed";
  }
  return c.passed !== undefined ? `${c.passed} ${c.passed === 1 ? "test passes" : "tests pass"}` : "The tests pass";
}

/** The checks in the order that decides the verdict: what failed first, then what passed, then what couldn't run. */
const rank = (c: VerifyCheck) => (c.ran && !c.ok ? 0 : c.ran ? 1 : 2);

/** A failing test's name, for the line: the first one read, or the first the runner named. */
const firstFailing = (c: VerifyCheck): string | undefined => failuresOfCheck(c)[0]?.name ?? c.failing?.[0];

/** The line's two parts: the verdict in a word or two, and what decides it. */
export function verdictLine(v: VerdictBody, running?: VerifyStage): { word: string; sum: string; tone: "pass" | "warn" | "fail" | "live" } {
  const w = verdictWords(v);
  const bad = [...v.checks].sort((a, b) => rank(a) - rank(b)).find((c) => c.ran && !c.ok);
  const issues = blockingIssues(v.review);
  const who = v.review?.name ?? "Review";
  const issuesWords = issues.length ? `${who}: ${issues.length} ${issues.length === 1 ? "issue" : "issues"}` : "";
  const unbacked = v.claim && !v.claim.backed ? v.claim : null;
  const join = (...p: (string | undefined | false)[]) => p.filter(Boolean).join(" · ");
  switch (v.phase) {
    case "checking": {
      // "Walking checkout · step 3 of 4": the stage under way, and where it is among the check's own steps.
      const steps = v.stages.filter((s) => s.key !== "claims" && s.key !== "scope");
      const at = running ? steps.indexOf(steps.find((s) => s.key === running.key)!) + 1 : 0;
      const step = at > 0 && steps.length > 1 && `step ${at} of ${steps.length}`;
      // Another agent reading it (the run's own review, or one a person started from Review with): "Reviewing", the word every place
      // says (verdictWords), who reads it on the line.
      if (w.text === "Reviewing") return { word: w.text, sum: join(v.review?.name && `${v.review.name} is reviewing`, step), tone: "live" };
      const what = running ? (running.key === "walk" && running.note ? running.note : stageLabel(running)) : "Reading what it did";
      return { word: v.try > 1 ? `Checking try ${v.try}` : "Checking", sum: join(what, step), tone: "live" };
    }
    case "verified":
      return { word: "Verified", sum: join(verdictFacts(v), v.review?.verdict === "right" && `${who} found nothing`, v.try > 1 && `try ${v.try} of ${MAX_TRIES}`), tone: "pass" };
    case "unproven":
      return { word: "Not proven", sum: join(unbacked ? `said ${claimWords(unbacked.kind)}, none ran` : (v.why ?? "nothing could prove it"), v.sent && "sent back"), tone: "warn" };
    case "failed":
      if (bad) return { word: checkTitle(bad), sum: join(firstFailing(bad), issuesWords, v.sent && "sent back"), tone: "fail" };
      if (issues.length) return { word: `${who} found ${issues.length === 1 ? "an issue" : `${issues.length} issues`}`, sum: join(issueParts(issues[0]!.text).title, v.sent && "sent back"), tone: "fail" };
      return { word: "Failed", sum: join(v.why, v.sent && "sent back"), tone: "fail" };
    default:
      // "2 of 26 tests fail after 3 tries" (2026-12-05 mock), where the counts are known.
      if (bad?.kind === "tests" && bad.failed && bad.passed !== undefined)
        return { word: "Needs you", sum: join(`${bad.failed} of ${bad.failed + bad.passed} tests fail after ${v.try} ${v.try === 1 ? "try" : "tries"}`, issuesWords), tone: w.tone };
      return { word: "Needs you", sum: join(`${v.try} ${v.try === 1 ? "try" : "tries"} failed`, bad ? checkTitle(bad).toLowerCase() : issuesWords || (v.why ?? "")), tone: w.tone };
  }
}

/** The person who sent a run back with Fix it (fixItText), by name, when one did: the lane's next message, before its next run, in those words. */
export function fixedBy(events: readonly SessionEvent[], lane: string, endSeq: number): string | null {
  const st = checkStateOf(events, lane, endSeq);
  const v = st.v;
  if (!v || v.sent || v.phase === "verified" || v.phase === "checking") return null;
  const text = fixItText(st);
  if (!text) return null;
  for (const e of events) {
    if (e.seq <= endSeq || (e.lane ?? MAIN_LANE) !== lane) continue;
    if (e.body.type === "run.started") return null;
    if (e.body.type === "instruction" && e.actor.kind === "human") return e.body.text.trim() === text.trim() ? e.actor.name || "You" : null;
  }
  return null;
}

/** Under the reply's one card: how many times Friday sent this chain back, in words (verdict.ts triesWords), never a try's number. */
export function TriesLine({ v, events, lane, agent }: { v: VerdictBody; events: readonly SessionEvent[]; lane: string; agent: string }) {
  const ladder = useMemo(() => ladderOf(events, lane, v).map((x) => x.v), [events, lane, v]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sent back by a person's Fix it, not Friday: the card says that too, as it lands.
  const by = useMemo(() => fixedBy(events, lane, v.run), [events, lane, v]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = triesWords(v, ladder, agent, by);
  return t ? (
    <p className="turn-tries">
      <Icon name="refresh" size={12} />
      {t}
    </p>
  ) : null;
}

/** Who reviews, offered where the review is: for the session's owner, on this computer (ReviewWith.tsx). */
type ReviewPick = { invite: string; onError?: ((msg: string) => void) | undefined };

export function EvidenceCard({ v, events, lane, sid, invite, agent, onCheckPage, onFix, pick, startOpen = false }: {
  v: VerdictBody;
  /** Open from the start: the lane's newest run, the head of its one card under the reply (2026-12-05 mock). Older ones fold. */
  startOpen?: boolean;
  /** For the walk's video and frame (the session's files). */
  invite?: string | undefined;
  events: readonly SessionEvent[];
  lane: string;
  sid: string;
  /** The agent's name, for "sent back to Claude Code". */
  agent: string;
  /** The Changes panel, on this run's change (kept for callers; the side panel has it). */
  onOpenChanges?: (() => void) | undefined;
  /** A proof clip of the page it changed: only where proof clips are on. */
  onCheckPage?: (() => void) | undefined;
  /** Needs you: ask the same agent once more to fix the first failure (Fix it), for someone who can steer it. */
  onFix?: (() => void) | undefined;
  /** Review with: the invite to ask with, for the session's owner on this computer. */
  pick?: ReviewPick | undefined;
}) {
  const id = useId();
  const [open, setOpen] = useState(startOpen);
  // Drawn once first opened, and kept: a long chat holds many of these, nearly all of them folded.
  const [drawn, setDrawn] = useState(startOpen);
  // A newer run took its place as the newest: it folds to its line, as older ones are. A check that turned out failed opens.
  useEffect(() => {
    setOpen(startOpen);
    if (startOpen) setDrawn(true);
  }, [startOpen]);
  const openPanel = (stage?: StageKey) => showVerify(sid, { lane, run: v.run, ...(stage ? { stage } : {}) });
  const running = v.stages.filter((s) => (s.state === "running" || s.state === "waiting") && s.key !== "claims" && s.key !== "scope");
  const now = running.find((s) => s.state === "running");
  const line = verdictLine(v, now);
  const ms = v.phase === "checking" ? undefined : [...v.checks.map((c) => c.ms), v.review?.ms, ...(v.walks ?? []).map((w) => w.ms)].reduce<number | undefined>((t, m) => (m === undefined ? t : (t ?? 0) + m), undefined);
  const toggle = () => (setDrawn(true), setOpen(!open));
  // The walk's thumbnail on the line: the failing frame, else the first moment of the video.
  const shown = (v.walks ?? []).find((w) => w.ok === false && w.frame) ?? (v.walks ?? []).find((w) => w.video && w.ok !== null);
  const steps = v.stages.filter((s) => s.key !== "claims" && s.key !== "scope");
  const doneN = steps.filter((s) => s.state !== "waiting" && s.state !== "running").length;
  return (
    <section className={`evc is-${line.tone}`} data-open={open || undefined} aria-label={`Check: ${line.word}. ${line.sum}`}>
      <div className="evc-top">
      <button type="button" className="evc-head" aria-expanded={open} aria-controls={`${id}-body`} onClick={toggle}>
        <span className="evc-mark" aria-hidden="true">
          {line.tone === "live" ? <span className="evc-spin" /> : <Icon name={line.tone === "pass" ? "check" : line.tone === "fail" ? "x" : "help"} size={10} />}
        </span>
        <span className="evc-main">
          <span className="evc-word">{line.word}</span>
          {line.sum && <span className="evc-sum" title={line.sum}>{line.sum}</span>}
        </span>
        {shown && invite && (
          <span className="evc-thumb" aria-hidden="true">
            {shown.ok === false && shown.frame ? <img src={fileUrl(sid, invite, shown.frame)} alt="" /> : <video src={`${fileUrl(sid, invite, shown.video!)}#t=0.6`} muted preload="metadata" />}
          </span>
        )}
        <span className="evc-time">{v.phase === "checking" ? now?.at ? <Since at={now.at} /> : "" : took(ms)}</span>
        <svg className="evc-chev" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M3.5 5.25 6 7.75l2.5-2.5" />
        </svg>
      </button>
      {/* The whole check, in the side panel (it was "Open check" at the card's foot). */}
      <button type="button" className="evc-details" onClick={() => openPanel()}>
        Details
      </button>
      </div>
      {v.phase === "checking" && steps.length > 0 && (
        <div className="evc-bar" aria-hidden="true">
          <i style={{ width: `${Math.max(6, Math.round(((doneN + 0.5) / (steps.length + 0.5)) * 100))}%` }} />
        </div>
      )}
      <div className="evc-body" id={`${id}-body`} inert={!open}>
        <div className="evc-clip">{drawn && <Body v={v} events={events} lane={lane} sid={sid} invite={invite} agent={agent} running={running} openPanel={openPanel} onFix={onFix} onCheckPage={onCheckPage} pick={pick} />}</div>
      </div>
    </section>
  );
}

function Body({ v, events, lane, sid, invite, agent, running, openPanel, onFix, onCheckPage, pick }: { v: VerdictBody; events: readonly SessionEvent[]; lane: string; sid: string; invite?: string | undefined; agent: string; running: VerifyStage[]; openPanel: (stage?: StageKey) => void; onFix?: (() => void) | undefined; onCheckPage?: (() => void) | undefined; pick?: ReviewPick | undefined }) {
  const unbacked = v.claim && !v.claim.backed ? v.claim : null;
  const checks = [...v.checks].sort((a, b) => rank(a) - rank(b));
  const r = v.review;
  const issues = r?.verdict ? [...blockingIssues(r), ...(r.issues ?? []).filter((i) => !blockingIssues(r).includes(i))] : [];
  const reviewStage = v.stages.find((s) => s.key === "review");
  const extra = r?.verdict ? (r.extra ?? []).map(extraParts) : [];
  const judged = !!r?.verdict && r.matchesAsk !== undefined;
  const nFiles = v.files.length + (v.more ?? 0);
  const files = nFiles ? `${nFiles.toLocaleString("en-US")} ${nFiles === 1 ? "file" : "files"}` : "";
  const walks = v.walks ?? [];
  const video = invite && walks.some((w) => w.video && w.ok !== null);
  const tests = checks.find((c) => c.kind === "tests" && c.ran && c.ok);
  const walkBad = walks.find((w) => w.ok === false);
  const [issuesOpen, setIssuesOpen] = useState(false);
  return (
    <div className="evc-sections">
      {/* The evidence first (spec 19 mock): the walk's video, its steps and what it saw. */}
      {video && <WalkPlayer sid={sid} invite={invite!} walks={walks} facts={tests ? [checkTitle(tests)] : []} onOpen={() => openPanel("walk")} />}
      {walkBad && v.sent && <SentBack v={v} events={events} lane={lane} sid={sid} invite={invite} agent={agent} w={walkBad} />}
      <ul className="evc-rows">
        {unbacked && (
          <li className="evc-row">
            <VMark m="warn" />
            <span className="evc-what">
              It said {claimWords(unbacked.kind)}; nothing in its turn ran {unbacked.kind === "tests" ? "them" : "it"}
            </span>
          </li>
        )}
        {checks.map((c, i) => (
          <CheckRow key={`${c.kind}-${i}`} c={c} />
        ))}
        <WalkRows v={v} />
        {running
          .filter((s) => s.key !== "review" || s.state === "running")
          .filter((s) => !checks.some((c) => c.kind === s.key))
          .map((s) => (
            <li key={s.key} className={`evc-row${s.state === "waiting" ? " dim" : ""}`}>
              <VMark m={stageMark(s)} />
              <span className={`evc-what${s.state === "running" ? " vf-live" : ""}`}>
                {s.key === "review" && r?.name ? `${r.name} is reviewing` : stageLabel(s)}
                {s.note && <code className="vf-cmd"> {s.note}</code>}
              </span>
              <span className="evc-side">{s.state === "running" && s.at ? <Since at={s.at} /> : ""}</span>
            </li>
          ))}
        {r?.verdict ? (
          <li className="evc-row">
            <VMark m={blockingIssues(r).length ? "bad" : "ok"} />
            <span className="evc-what">
              {/* Its issues fold into one line with how bad they are, opened with a press (2026-12-05 mock: "Amp found 3 issues"). */}
              {issues.length > 0 ? (
                <button type="button" className="evc-iss-toggle" aria-expanded={issuesOpen} onClick={() => setIssuesOpen((o) => !o)}>
                  {r.tool && <EngineMark tool={r.tool} size={13} />}
                  <span>
                    {r.name ?? "Another agent"} found {issues.length === 1 ? "an issue" : `${issues.length} issues`}
                  </span>
                  {(["high", "medium", "low", "nit"] as const).map((sev) => ((n) => (n ? <span key={sev} className={`evc-sev ${sev}`}>{n} {sev}</span> : null))(issues.filter((i) => (i.severity ?? "low") === sev).length))}
                  <Icon name="chevronRight" size={12} className="evc-iss-car" />
                </button>
              ) : (
                <span className="vf-who">
                  {r.tool && <EngineMark tool={r.tool} size={13} />}
                  Reviewed by {r.name ?? "another agent"}, no issues
                </span>
              )}
              {issues.length > 0 && issuesOpen && (
                <span className="evc-issues">
                  {issues.slice(0, 3).map((i, k) => (
                    <IssueItem key={k} issue={i} lane={lane} />
                  ))}
                  {issues.length > 3 && (
                    <button type="button" className="evc-more" onClick={() => openPanel("review")}>
                      +{issues.length - 3} more
                    </button>
                  )}
                </span>
              )}
            </span>
            <span className="evc-side">{took(r.ms)}</span>
          </li>
        ) : reviewStage && reviewStage.state !== "running" && reviewStage.state !== "waiting" ? (
          <li className="evc-row dim">
            <VMark m="wait" />
            <span className="evc-what">{r?.skipped ?? reviewStage.note ?? "Not reviewed"}</span>
          </li>
        ) : null}
        {(extra.length > 0 || judged) && (
          <li className="evc-row">
            <VMark m={extra.length || !r!.matchesAsk ? "warn" : "ok"} />
            <span className="evc-what">
              {extra.length ? `Changed more than you asked · ${extra.length} ${extra.length === 1 ? "area" : "areas"}` : r!.matchesAsk ? "Changed only what you asked" : "Not quite what was asked"}
              {files && <span className="evc-muted"> · {files}</span>}
            </span>
          </li>
        )}
        {v.notChecked.length > 0 && v.phase !== "checking" && (
          <li className="evc-row dim">
            <VMark m="wait" />
            <span className="evc-what">Not checked: {v.notChecked.join(", ")}</span>
          </li>
        )}
      </ul>
      <div className="evc-foot">
        {pick && <ReviewWith sid={sid} invite={pick.invite} lane={lane} v={v} {...(pick.onError ? { onError: pick.onError } : {})} />}
        {onCheckPage && v.ui && (
          <button type="button" className="evc-btn" onClick={onCheckPage}>
            Check the page too
          </button>
        )}
        <span className="evc-sp" />
        {onFix && (
          <button type="button" className="btn small primary evc-fix" onClick={onFix}>
            <Icon name="wrench" size={13} />
            Fix it
          </button>
        )}
      </div>
    </div>
  );
}

/** One check as a line: its words, its command quiet beside them, then the tests that failed by name with what they expected and got. */
function CheckRow({ c }: { c: VerifyCheck }) {
  const failedTests = c.kind === "tests" && c.ran && !c.ok;
  const fails = failedTests ? failuresOfCheck(c) : [];
  const egTail = failedTests && !fails.length ? expectedGot(c.tail) : null;
  const named: { name: string; eg: string }[] = fails.length
    ? fails.map((f) => ({ name: f.name, eg: f.expected !== undefined ? `expected ${f.expected}, got ${f.got}` : "" }))
    : failedTests
      ? (c.failing ?? []).map((n, i) => ({ name: n, eg: i === 0 && egTail ? `expected ${egTail.expected}, got ${egTail.got}` : "" }))
      : [];
  const total = Math.max(c.failed ?? 0, named.length);
  return (
    <li className={`evc-row${!c.ran ? " dim" : ""}`}>
      <VMark m={checkMark(c)} />
      <span className="evc-what">
        <span className="vf-t">{checkTitle(c)}</span>
        <code className="vf-cmd" title={c.ran ? c.command : checkCounts(c)}>
          {" "}
          {c.ran ? c.command : checkCounts(c)}
        </code>
        {named.length > 0 && (
          <ul className="evc-fails" aria-label="Failing tests">
            {named.slice(0, 3).map((t, k) => (
              <li key={k}>
                <span className="evc-fname" title={t.name}>
                  {t.name}
                </span>
                {t.eg && <span className="evc-eg">{t.eg}</span>}
              </li>
            ))}
            {total > 3 && <li className="evc-n">+{total - 3} more</li>}
          </ul>
        )}
      </span>
      <span className="evc-side">{took(c.ms)}</span>
    </li>
  );
}


/** The walk as rows: each width walked, a line each; or why there was none ("No walk: nothing on screen changed"). */
function WalkRows({ v }: { v: VerdictBody }) {
  const walks = v.walks ?? [];
  if (!walks.length) {
    if (!v.walk?.why || v.phase === "checking") return null;
    return (
      <li className="evc-row dim">
        <VMark m="wait" />
        <span className="evc-what">No walk: {v.walk.why.replace(/^./, (c) => c.toLowerCase())}</span>
      </li>
    );
  }
  const label = v.walk?.label ?? "the page";
  return (
    <>
      {walks.map((w) => (
        <li key={w.width} className={`evc-row${w.ok === null ? " dim" : ""}`}>
          <VMark m={w.ok === true ? "ok" : w.ok === false ? "bad" : "wait"} />
          <span className="evc-what">
            <span className="vf-t">{w.ok === null ? `Couldn't walk ${label}` : w.ok ? `Walked ${label}` : `The walk of ${label} failed`}</span>
            <span className="evc-muted">
              {" "}
              · {w.width === "phone" ? "phone" : "desktop"}
              {w.ok === null ? ` · ${w.why ?? ""}` : ` · ${w.steps.filter((s) => s.state === "ok").length} of ${w.steps.length} steps`}
              {w.flaky ? " · was flaky once" : w.ok === false && w.attempts > 1 ? " · failed twice" : ""}
            </span>
          </span>
          <span className="evc-side">{took(w.ms)}</span>
        </li>
      ))}
    </>
  );
}

/** What went back to the agent for a failed walk, folded (spec 19 mock frame 3): the line, then the message with its frame. */
export function SentBack({ v, events, lane, sid, invite, agent, w }: { v: VerdictBody; events: readonly SessionEvent[]; lane: string; sid: string; invite?: string | undefined; agent: string; w: WalkResult }) {
  const [open, setOpen] = useState(false);
  const sent = events.find((e) => (e.lane ?? MAIN_LANE) === lane && e.body.type === "instruction" && e.body.verify === v.run);
  const text = sent?.body.type === "instruction" ? sent.body.text : "";
  const frame = sent?.body.type === "instruction" ? sent.body.attachments?.find((a) => a.type.startsWith("image/")) : undefined;
  const fail = failedStep(w);
  // The tries: this one and the one it started, as chips.
  const next = events.findLast((e) => (e.lane ?? MAIN_LANE) === lane && e.body.type === "proof.verdict" && e.body.root === v.root && e.body.try === v.try + 1);
  const fixing = !next || (next.body.type === "proof.verdict" && next.body.phase === "checking");
  return (
    <>
      <div className="wkb" data-open={open || undefined}>
        <button type="button" className="wkb-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="send" size={13} />
          <span>Sent back to {agent}{frame ? " with the frame" : ""}</span>
          <span className="wkb-try">
            try {v.try + 1} of {MAX_TRIES}
          </span>
          <svg className="evc-chev" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M3.5 5.25 6 7.75l2.5-2.5" />
          </svg>
        </button>
        {open && (
          <div className="wkb-text" aria-label="The message sent back">
            {text.split(/\n(?=The frame at )/)[0]}
            {frame && invite && (
              <>
                {"\n"}
                <span className="wkb-frame">
                  <img src={fileUrl(sid, invite, frame.id)} alt="" />
                  {frame.name}
                </span>
                {"\n"}
              </>
            )}
            {text.includes("\nThe frame at ") ? text.slice(text.indexOf("\n", text.indexOf("\nThe frame at ") + 1)) : ""}
          </div>
        )}
      </div>
      <ul className="wkt" aria-label="Tries">
        <li>
          <StepMark s={{ state: "failed" }} />
          Try {v.try}
          {fail ? ` · step ${fail.n}` : ""}
          {fail ? <span className="evc-muted"> at {clock(fail.atMs)}</span> : null}
        </li>
        <li>
          {fixing ? <span className="vf-mark live" aria-label="Running" /> : <StepMark s={{ state: next?.body.type === "proof.verdict" && next.body.phase === "verified" ? "ok" : "failed" }} />}
          Try {v.try + 1} · {fixing ? `${agent} is fixing it` : next?.body.type === "proof.verdict" ? verdictWords(next.body).text : ""}
        </li>
      </ul>
    </>
  );
}
