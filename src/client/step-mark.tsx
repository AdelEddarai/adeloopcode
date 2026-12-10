import type { ReactNode } from "react";
import { Spinner } from "./components/affect/spinner.js";

/**
 * A step's or a gate's mark and row, for Land it and Release (LandPage.tsx, ReleasePage.tsx): Friday's own, drawn in the affectUI
 * kit's style (its Spinner, its 16px marks, hairline rows) rather than the kit's paid Agent Loop or Approval Gates. One mark per
 * state: a green check in a soft disc, the kit's spinner while it runs, a dashed ring waiting, an amber "!" on you, a red × failed,
 * a lock for the gate that waits on your word.
 */
export type MarkState = "pass" | "run" | "wait" | "ask" | "fail" | "lock" | "skip" | "stop";

export function StepMark({ state, label }: { state: MarkState; label?: string }) {
  const name = label ?? WORDS[state];
  if (state === "run") return <Spinner size={14} className="sm-mark is-run" label={name} />;
  return (
    <span className={`sm-mark is-${state}`} role="img" aria-label={name}>
      {state === "pass" && (
        <svg viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r="8" className="sm-disc" />
          <path d="M4.8 8.3l2.1 2.1 4.3-4.6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {state === "fail" && (
        <svg viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r="8" className="sm-disc" />
          <path d="M5.5 5.5l5 5m0-5l-5 5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      )}
      {state === "ask" && (
        <svg viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r="8" className="sm-disc" />
          <path d="M8 4.4v4.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="8" cy="11.4" r="1.05" fill="currentColor" />
        </svg>
      )}
      {state === "lock" && (
        <svg viewBox="0 0 16 16" aria-hidden>
          <rect x="3.5" y="7" width="9" height="6.5" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M5.6 7V5.2a2.4 2.4 0 014.8 0V7" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      )}
      {(state === "wait" || state === "skip" || state === "stop") && (
        <svg viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeDasharray={state === "wait" ? "2.2 2.2" : undefined} />
          {state === "stop" && <rect x="5.6" y="5.6" width="4.8" height="4.8" rx="1" fill="currentColor" />}
          {state === "skip" && <path d="M5.2 8h5.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />}
        </svg>
      )}
    </span>
  );
}

const WORDS: Record<MarkState, string> = { pass: "Passed", run: "Running", wait: "Waiting", ask: "Waiting on you", fail: "Failed", lock: "Locked", skip: "Skipped", stop: "Stopped" };

/** A row: the mark, a title over a quiet line, what goes under it, and something on the right (a time, a button). */
export function StepRow({ state, title, line, side, children, on, className, label }: { state: MarkState; title: ReactNode; line?: ReactNode; side?: ReactNode; children?: ReactNode; on?: boolean; className?: string; label?: string }) {
  return (
    <li className={`sm-row is-${state}${on ? " is-on" : ""}${className ? ` ${className}` : ""}`}>
      <StepMark state={state} label={label} />
      <div className="sm-body">
        <div className="sm-title">{title}</div>
        {line && <div className="sm-line">{line}</div>}
        {children}
      </div>
      {side !== undefined && side !== null && side !== false && <div className="sm-side">{side}</div>}
    </li>
  );
}
