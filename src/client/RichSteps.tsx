import { CheckIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { stepKind } from "../run-strip.js";
import { editCounts, editLines, searchHits, tailOf, testCounts, took } from "../rich-steps.js";
import { cn } from "@/lib/utils";
import { askedVerb, StepMark, type Step } from "./Response.js";
import { Shine } from "./shine.js";
import "./rich-steps.css";

/** A step's tool call as the log has it: what the richer step is drawn from (Activity.tsx sets it on each step). */
export interface RawCall {
  name: string;
  args: Record<string, unknown>;
  output: string;
  failed: boolean;
  /** From the call to its result. */
  ms?: number;
}

/**
 * A run's steps in Arun's own build (Arun, 2026-11-02: "tool calls and commands and stuff too", "they are collapsable and if it
 * is not like very important… it is closed by default"): each a line that says how it went, a command's time and whether it
 * passed, a test run's counts, an edit's lines in and out, a search's hits, and that opens to the thing itself: the terminal,
 * the counts and the failures, the diff, the files. Closed unless it needs looking at: a failed command, failing tests.
 */
export function RichSteps({ steps }: { steps: Step[] }) {
  return (
    <ol className="rsp-steps rs-steps">
      {steps.map((s) => (
        <RichStep key={s.id} s={s} />
      ))}
    </ol>
  );
}

/** The shell's own prompt before a command: PowerShell's and cmd's on Windows, where the commands run there. */
const PROMPT = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent) ? ">" : "$";

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** What a step's output and arguments say, read once per output: the chat redraws on every word an agent streams. */
function factsOf(raw: RawCall | undefined, kind: ReturnType<typeof stepKind>) {
  if (!raw) return { tests: null, edit: null, hits: null };
  return {
    tests: kind === "test" ? testCounts(raw.output) : null,
    edit: kind === "edit" ? editCounts(raw.args) : null,
    hits: kind === "search" ? searchHits(raw.output) : null,
  };
}
type Facts = ReturnType<typeof factsOf>;

function RichStep({ s }: { s: Step }) {
  // Set in Arun's own build (Activity.tsx, a @mine line), so not on Step in the source this is typechecked in too.
  const raw = (s as Step & { raw?: RawCall }).raw;
  const kind = stepKind(s);
  const facts = useMemo(() => factsOf(raw, kind), [s.id, raw?.output, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const tests = facts.tests;
  const failing = (s.fails?.length ?? 0) > 0 || (tests?.failed ?? 0) > 0;
  const important = s.state === "failed" || failing;
  const [open, setOpen] = useState(important);
  const [why, setWhy] = useState(false);
  const body = raw ? <Body s={s} raw={raw} kind={kind} /> : null;
  const has = !!body && s.state !== "running" && s.state !== "waiting";
  return (
    <li id={`step-${s.id}`} className={cn("rsp-step rs-step", s.state, `k-${kind}`, open && has && "open")}>
      <div className="rsp-step-line">
        <button type="button" className="rsp-step-row" disabled={!has} aria-expanded={has ? open : undefined} onClick={() => setOpen((x) => !x)}>
          <StepMark mark={s.mark} />
          <Shine on={s.state === "running"} className="rsp-verb">
            {s.state === "waiting" ? askedVerb(s.verb) : s.verb}
          </Shine>
          {s.target && <code className="rsp-chip">{clip(s.target, 72)}</code>}
          <Summary s={s} raw={raw} kind={kind} facts={facts} />
          {has && <ChevronRightIcon className="rs-chev size-3.5" aria-hidden="true" />}
        </button>
        {(s.thought || s.onAsk) && (
          <button type="button" className="rsp-why" aria-expanded={why} title="Why did it do that?" onClick={() => setWhy((x) => !x)}>
            Why?
          </button>
        )}
      </div>
      {why && (
        <div className="rsp-step-why">
          {s.thought ? <p>{clip(s.thought, 600)}</p> : <p className="muted">No reasoning was recorded for this step.</p>}
          {s.onAsk && (
            <button type="button" className="rsp-text-btn" onClick={s.onAsk}>
              Ask the agent to explain this step
            </button>
          )}
        </div>
      )}
      {has && open && <div className="rs-body">{body}</div>}
      {s.raise}
    </li>
  );
}

/** What the row says on its right: how it went, in a word or a number. */
function Summary({ s, raw, kind, facts }: { s: Step; raw?: RawCall; kind: ReturnType<typeof stepKind>; facts: Facts }) {
  const tests = facts.tests;
  if (s.state === "waiting") return <span className="rsp-step-flag quiet">didn't run</span>;
  if (s.state === "running") return <span className="rs-sum muted">running…</span>;
  if (!raw) return s.state === "failed" ? <span className="rsp-step-flag">failed</span> : null;
  const time = raw.ms !== undefined && raw.ms >= 300 ? <span className="rs-time">{took(raw.ms)}</span> : null;
  if (kind === "test" && tests)
    return (
      <span className="rs-sum">
        <span className={cn("rs-pill", tests.failed ? "bad" : "good")}>{tests.failed ? `${tests.failed} failed` : `${tests.passed} passed`}</span>
        {tests.failed > 0 && tests.passed > 0 && <span className="rs-count">{tests.passed} passed</span>}
        {time}
      </span>
    );
  if (kind === "run" || kind === "test")
    return (
      <span className="rs-sum">
        <span className={cn("rs-pill", s.state === "failed" ? "bad" : "good")}>{s.state === "failed" ? <XIcon className="size-3" /> : <CheckIcon className="size-3" />}</span>
        {time}
      </span>
    );
  if (kind === "edit") {
    const c = facts.edit;
    return c ? (
      <span className="rs-sum">
        {c.added > 0 && <span className="rs-add">+{c.added}</span>}
        {c.removed > 0 && <span className="rs-del">−{c.removed}</span>}
        {s.state === "failed" && <span className="rsp-step-flag">failed</span>}
      </span>
    ) : null;
  }
  if (kind === "search") {
    const h = facts.hits;
    return h?.total ? <span className="rs-sum muted">{`${h.total} ${h.total === 1 ? "hit" : "hits"}${h.files.length > 1 ? ` · ${h.files.length}${h.files.length === 8 ? "+" : ""} files` : ""}`}</span> : null;
  }
  return s.state === "failed" ? <span className="rsp-step-flag">failed</span> : null;
}

/**
 * A step's call drawn as what it is, for its card in the turn's tool group (run-line.tsx; spec 18 phase 2, Arun, 2026-11-30: "full
 * capabilites to do anything in the chat"): a command's terminal, a test run's counts and failures, an edit's lines, a search's
 * files. Null for the kinds that have nothing better than their arguments and output.
 */
export function StepBody({ s }: { s: Step }) {
  const raw = useMemo<RawCall | null>(() => (s.call ? { name: s.call.name, args: s.call.args, output: s.call.output, failed: s.state === "failed", ...(s.call.ms !== undefined ? { ms: s.call.ms } : {}) } : null), [s.call, s.state]);
  if (!raw) return null;
  return <Body s={s} raw={raw} kind={stepKind(s)} />;
}

/** ANSI colour escapes in a command's output: stripped for the terminal block (it has its own colours). */
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

/** The step opened: what the call did, drawn as what it is. */
function Body({ s, raw, kind }: { s: Step; raw: RawCall; kind: ReturnType<typeof stepKind> }) {
  const [copied, setCopied] = useState(false);
  const t = useMemo(() => tailOf(stripAnsi(raw.output)), [raw.output]);
  const counts = useMemo(() => (kind === "test" ? testCounts(raw.output) : null), [raw.output, kind]);
  const hits = useMemo(() => (kind === "search" ? searchHits(raw.output) : null), [raw.output, kind]);
  if (kind === "run" || kind === "test") {
    const tests = counts;
    return (
      <>
        {tests && (
          <ul className="rs-tiles">
            <li className="good">
              <b>{tests.passed}</b> passed
            </li>
            <li className={tests.failed ? "bad" : ""}>
              <b>{tests.failed}</b> failed
            </li>
            {tests.skipped > 0 && (
              <li>
                <b>{tests.skipped}</b> skipped
              </li>
            )}
            {raw.ms !== undefined && raw.ms >= 300 && (
              <li>
                <b>{took(raw.ms)}</b> took
              </li>
            )}
          </ul>
        )}
        {s.fails && s.fails.length > 0 && (
          <ul className="rs-fails" aria-label="Failing tests">
            {s.fails.map((f) => (
              <li key={f}>
                <XIcon className="size-3" />
                {f}
              </li>
            ))}
          </ul>
        )}
        <div className={`rs-term${s.state === "failed" ? " bad" : ""}`}>
          <div className="rs-term-cmd">
            <span aria-hidden="true">{PROMPT}</span>
            <span>{s.target}</span>
            {(s.state === "failed" || (raw.ms !== undefined && raw.ms >= 300)) && <span className="rs-term-meta">{s.state === "failed" ? "failed" : took(raw.ms!)}</span>}
            <button
              type="button"
              className="rs-term-copy"
              aria-label={copied ? "Copied" : "Copy command and output"}
              title={copied ? "Copied" : "Copy command and output"}
              onClick={() => {
                void navigator.clipboard?.writeText(`${PROMPT} ${s.target ?? ""}\n${stripAnsi(raw.output)}`).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1400);
                });
              }}
            >
              {copied ? <CheckIcon className="size-3.5" /> : <span aria-hidden="true" style={{ fontSize: 11 }}>⧉</span>}
            </button>
          </div>
          <pre className="rs-term-out">
            {t.before > 0 && <span className="rs-term-more">{`… ${t.before} lines before\n`}</span>}
            {t.lines.join("\n") || "(no output)"}
          </pre>
        </div>
      </>
    );
  }
  if (kind === "edit") {
    const e = editLines(raw.args);
    if (!e) return null;
    return (
      <div className="rs-diff">
        {e.path && <div className="rs-diff-path">{e.path}</div>}
        <pre>
          {e.old.map((l, i) => (
            <span key={`o${i}`} className="del">{`- ${l}\n`}</span>
          ))}
          {e.new.map((l, i) => (
            <span key={`n${i}`} className="add">{`+ ${l}\n`}</span>
          ))}
          {e.more > 0 && <span className="rs-term-more">{`… ${e.more} more lines`}</span>}
        </pre>
        {raw.failed && raw.output && <p className="rs-err">{clip(raw.output.trim(), 300)}</p>}
      </div>
    );
  }
  if (kind === "search") {
    const h = hits!;
    if (!h.files.length) return <pre className="rs-plain">{tailOf(raw.output, 20).lines.join("\n") || "(nothing found)"}</pre>;
    return (
      <ul className="rs-files">
        {h.files.map((f) => (
          <li key={f.path}>
            <code>{f.path}</code>
            <span>{f.hits}</span>
          </li>
        ))}
      </ul>
    );
  }
  if (!raw.output.trim()) return null;
  return <pre className="rs-plain">{tailOf(raw.output, 24).lines.join("\n")}</pre>;
}
