// Root Cause Tree (affectUI Pro, rebuilt by hand from its public docs, clean style; no Pro source fetched), laid flat for a side
// panel: a failure split into its parts down one rail, each confirmed (passed), ruled the cause (exited non-zero), or not known,
// with the cause's evidence as its last lines. The Check panel uses it for one command line's steps (check-panel v2, frame 2).
import type { ReactNode } from "react";
import { Log, Mark, type LogLine, type Tone } from "./check-parts.js";

export type RootCausePart = {
  /** The part in plain words: "Run the tests". */
  what: string;
  /** What it ran or where, small and grey under it. */
  detail?: string;
  t: Tone;
  /** One fact beside its name: "254 passed · 8 skipped", "exit 1". */
  fact?: string;
  /** Its time: "3m 41s". */
  time?: string;
  /** Its evidence, shown under it: the cause's last lines. */
  log?: LogLine[];
};

export function RootCauseTree({ parts, lead, foot, label = "Steps" }: { parts: RootCausePart[]; lead?: ReactNode; foot?: ReactNode; label?: string }) {
  return (
    <div className="cp-rct">
      {lead && <p className="cp-rct-lead">{lead}</p>}
      <ol className="cp-rct-l" aria-label={label}>
        {parts.map((p, i) => (
          <li key={i} className={`cp-rct-s ${p.t}`}>
            <span className="cp-rct-rail">
              <Mark t={p.t} label={p.t === "ok" ? "Passed" : p.t === "bad" ? "Exited non-zero" : p.t === "none" ? "Not recorded" : undefined} />
            </span>
            <div className="cp-rct-m">
              <div className="cp-rct-1">
                <span className="cp-rct-w">{p.what}</span>
                {p.fact && <span className={`cp-rct-f ${p.t}`}>{p.fact}</span>}
                <span className="cp-sp" />
                {p.time && <span className="cp-rct-ms">{p.time}</span>}
              </div>
              {p.detail && (
                <code className="cp-rct-cmd" title={p.detail}>
                  {p.detail}
                </code>
              )}
              {p.log && <Log lines={p.log} />}
            </div>
          </li>
        ))}
      </ol>
      {foot && <div className="cp-rct-foot">{foot}</div>}
    </div>
  );
}
