// Agent Checkpoints (affectUI Pro, rebuilt by hand from its public docs, clean style; no Pro source fetched): one rail, each attempt a
// checkpoint card on it, what was sent back between them, the one that counts marked, and the attempts left. The Check panel's Tries
// (check-panel v2, frame 6).
import type { ReactNode } from "react";
import { Badge } from "../affect/badge.js";
import { Icon } from "../../icons.js";
import { Mark, type Tone } from "./check-parts.js";

export type Checkpoint = {
  n: number;
  t: Tone;
  word: string;
  at: string;
  who?: ReactNode;
  fact?: string;
  lines: { t: Tone; s: string }[];
  /** What happened after it: "Sent back by Friday with the failing test · 1:14 AM". */
  sent?: string;
  counts?: boolean;
  actions?: ReactNode;
};

export function AgentCheckpoints({ points, max, leftWords }: { points: Checkpoint[]; max: number; leftWords?: string }) {
  const left = Math.max(0, max - points.length);
  return (
    <div className="cp-tz">
      <div className="cp-tz-strip" role="img" aria-label={`${points.length} of ${max} tries used`}>
        {Array.from({ length: Math.max(max, points.length) }, (_, i) => {
          const p = points[i];
          return (
            <span key={i} className={`cp-tz-dot ${p ? p.t : "none"}`}>
              <Mark t={p ? p.t : "none"} />
              <span>Try {i + 1}</span>
            </span>
          );
        })}
      </div>
      <ol className="cp-tz-l" aria-label="Tries">
        {points.map((p) => (
          <li key={p.n} className={`cp-tz-c ${p.t}${p.counts ? " counts" : ""}`}>
            <span className="cp-tz-rail">
              <Mark t={p.t} />
            </span>
            <div className="cp-tz-card">
              <div className="cp-tz-1">
                <b>Try {p.n}</b>
                <span className={`cp-tz-w ${p.t}`}>{p.word}</span>
                {p.counts && <Badge size="sm">The one that counts</Badge>}
                <span className="cp-sp" />
                <span className="cp-mu cp-sm">{p.at}</span>
              </div>
              {(p.who || p.fact) && (
                <div className="cp-tz-2">
                  {p.who}
                  {p.who && p.fact && <i>·</i>}
                  {p.fact && <span>{p.fact}</span>}
                </div>
              )}
              {p.lines.length > 0 && (
                <ul className="cp-tz-ls">
                  {p.lines.map((l, j) => (
                    <li key={j}>
                      <Mark t={l.t} />
                      <span>{l.s}</span>
                    </li>
                  ))}
                </ul>
              )}
              {p.actions && <div className="cp-tz-act">{p.actions}</div>}
            </div>
            {p.sent && (
              <div className="cp-tz-sent">
                <Icon name="refresh" size={12} />
                {p.sent}
              </div>
            )}
          </li>
        ))}
        {left > 0 && (
          <li className="cp-tz-c left">
            <span className="cp-tz-rail">
              <Mark t="none" />
            </span>
            <div className="cp-tz-left">{leftWords ?? `${left} ${left === 1 ? "try" : "tries"} left`}</div>
          </li>
        )}
      </ol>
    </div>
  );
}
