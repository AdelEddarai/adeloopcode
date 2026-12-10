// Agent Trail (affectUI Pro, rebuilt in the clean style from its public docs; no Pro source fetched), as the Captains page's v5 mock
// drew it (captains-goals/mock-v5/src/trail.tsx): one task's steps as a quiet trail. Done steps carry their time, the running one
// a clock and its live sub-steps, a failed try is the one red mark, a step that waits on you gets the amber disc. A step with
// sub-steps folds open or closed.
import { useEffect, useState, type ReactNode } from "react";
import type { TrailState, TrailStep } from "../../captains-model.js";

const Mark = ({ s }: { s: TrailState }) => (
  <span className={`tr-mk ${s}`} aria-hidden="true">
    {s === "done" && (
      <svg viewBox="0 0 12 12">
        <path d="M3 6.2l2 2 4-4.4" />
      </svg>
    )}
    {s === "failed" && (
      <svg viewBox="0 0 12 12">
        <path d="M4 4l4 4M8 4l-4 4" />
      </svg>
    )}
    {s === "waiting" && (
      <svg viewBox="0 0 12 12">
        <path d="M5 4v4M7 4v4" />
      </svg>
    )}
  </span>
);

/** "8m 12s" counting up from `since`, once a second. */
function Clock({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  const h = Math.floor(s / 3600);
  // "12m 10s", never "12:10", which reads as a time of day beside the steps' clock times (the audit, 2026-12-04).
  return <span className="tr-d">{h ? `${h}h ${Math.floor((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`}</span>;
}

export function AgentTrail({ title, agent, meta, steps, end, label }: { title: string; agent: ReactNode; meta?: ReactNode; steps: TrailStep[]; end?: ReactNode; label?: string }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(steps.filter((s) => s.state === "running" || s.state === "waiting").map((s) => s.id)));
  const done = steps.filter((s) => s.state === "done").length;
  return (
    <section className="trl" aria-label={label ?? title} data-testid="agent-trail">
      <header className="trl-h">
        {agent}
        <b className="trl-t">{title}</b>
        <span className="trl-n" aria-label={`${done} of ${steps.length} steps done`}>
          {done}/{steps.length}
        </span>
        {meta && <span className="trl-meta">{meta}</span>}
        <span className="cps-sp" />
        {end}
      </header>
      <ol className="trl-l">
        {steps.map((s, i) => {
          const can = !!s.substeps?.length;
          const isOpen = can && open.has(s.id);
          const row = (
            <>
              <Mark s={s.state} />
              <span className={`tr-tt${s.state === "pending" ? " mu" : ""}`}>{s.title}</span>
              {s.state === "running" && s.status && <span className="tr-st">{s.status}</span>}
              {s.state === "waiting" && <span className="tr-need">Needs you</span>}
              {s.state === "failed" && <span className="tr-bad">Failed</span>}
              <span className="cps-sp" />
              {s.state === "running" && s.since ? <Clock since={s.since} /> : null}
              {s.duration && <span className="tr-d">{s.duration}</span>}
            </>
          );
          return (
            <li key={s.id} className={`tr-s ${s.state}${i === steps.length - 1 ? " last" : ""}`} aria-current={s.state === "running" ? "step" : undefined}>
              {can ? (
                <button
                  type="button"
                  className="tr-row"
                  aria-expanded={isOpen}
                  onClick={() =>
                    setOpen((o) => {
                      const n = new Set(o);
                      if (n.has(s.id)) n.delete(s.id);
                      else n.add(s.id);
                      return n;
                    })
                  }
                >
                  {row}
                </button>
              ) : (
                <div className="tr-row">{row}</div>
              )}
              {s.note && <div className={`tr-note${s.state === "failed" ? " bad" : ""}`}>{s.note}</div>}
              {isOpen && (
                <ul className="tr-subs">
                  {s.substeps!.map((u, j) => (
                    <li key={j} className={`tr-sub ${u.state ?? "done"}`} aria-current={u.state === "running" ? "step" : undefined}>
                      <i />
                      <span className={`tt${u.state === "pending" ? " mu" : ""}`}>{u.title}</span>
                      <span className="cps-sp" />
                      {u.detail && <span className="dt">{u.detail}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
