// Agent Lanes (affectUI Pro, rebuilt in the clean style from its public docs; no Pro source fetched), as the Captains page's v5 mock
// drew it (Friday Work HQ/product/designs/captains-goals/mock-v5/src/lanes.tsx): a lane per agent on one time axis, tasks growing
// into "now", the question pinned on its block. Friday's rules on top of the original: grey for work, red only for a failed try,
// amber only for what needs you; no agent colours on the blocks (the faces carry who), and the estimate to finish drawn as a dashed
// tail after "now". Times are real (ms); the axis reads this computer's clock.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { hhmm } from "../../captains-model.js";

export type LaneStatus = "done" | "running" | "failed" | "handed" | "waiting";
export type LaneAgent = { id: string; name: string; model?: string; face: ReactNode; tag?: "needs" | "idle" };
export type LaneTask = {
  id: string;
  agentId: string;
  title: string;
  meta?: string;
  status: LaneStatus;
  start: number;
  end?: number;
  est?: number;
  handoffTo?: string;
  ask?: { at: number; q: string };
};

const Glyph = ({ s }: { s: LaneStatus }) =>
  s === "done" ? (
    <svg className="ln-g" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2.6 6.3l2.2 2.2 4.6-4.9" />
    </svg>
  ) : s === "failed" ? (
    <svg className="ln-g bad" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3.5 3.5l5 5M8.5 3.5l-5 5" />
    </svg>
  ) : s === "handed" ? (
    <svg className="ln-g" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2.5 6h6.5M6.8 3.6L9.2 6 6.8 8.4" />
    </svg>
  ) : (
    <span className={`ln-live${s === "waiting" ? " need" : ""}`} aria-hidden="true" />
  );

const WORD: Record<LaneStatus, string> = { done: "done", running: "working", failed: "failed", handed: "handed on", waiting: "needs you" };

export function AgentLanes({
  agents,
  tasks,
  from,
  to,
  now,
  ticks,
  selected,
  onSelect,
  onAsk,
  title = "Agents",
  summary,
  compact,
  nowLabel = "now",
}: {
  agents: LaneAgent[];
  tasks: LaneTask[];
  from: number;
  to: number;
  now?: number;
  ticks: number[];
  selected?: string | null;
  onSelect?: (t: LaneTask) => void;
  /** The pin on a block that asks you: pressed, the question opens where it is answered (the Review sheet). */
  onAsk?: (t: LaneTask) => void;
  title?: string;
  summary?: ReactNode;
  compact?: boolean;
  nowLabel?: string;
}) {
  const tracks = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(0);
  useEffect(() => {
    const el = tracks.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const span = Math.max(1, to - from);
  const x = (m: number) => Math.max(0, Math.min(100, ((m - from) / span) * 100));
  const rowH = compact ? 36 : 44;
  const laneOf = (id: string) => agents.findIndex((a) => a.id === id);
  const hands = tasks.filter((t) => t.handoffTo && t.end).map((t) => ({ a: t, b: tasks.find((u) => u.id === t.handoffTo) })).filter((h): h is { a: LaneTask; b: LaneTask } => !!h.b);
  const nowIn = now != null && now < to;
  const tickPx = ticks.length > 1 ? ((x(ticks[1]!) - x(ticks[0]!)) / 100) * (W || 720) : Infinity;
  const labelEvery = Math.max(1, Math.ceil(44 / Math.max(1, tickPx)));
  return (
    <div className={`ln${compact ? " compact" : ""}`} data-testid="agent-lanes">
      {!compact && (
        <div className="ln-bar">
          <b>{title}</b>
          {summary && <span className="ln-sum">{summary}</span>}
        </div>
      )}
      <div className="ln-body" style={{ ["--rowh" as string]: `${rowH}px` }}>
        <div className="ln-whos">
          {agents.map((a) => (
            <div className="ln-who" key={a.id}>
              {a.face}
              <span className="ln-nm">
                <span className="n">{a.name}</span>
                {a.tag === "needs" ? <span className="m need">Needs you</span> : a.model && <span className="m">{a.model}</span>}
              </span>
              {a.tag === "idle" && <span className="ln-tag">Idle</span>}
            </div>
          ))}
          <div className="ln-axis-pad" />
        </div>
        <div className="ln-tracks" ref={tracks} style={nowIn ? { ["--nowx" as string]: `${x(now!)}%` } : undefined} data-now={nowIn ? "" : undefined}>
          {ticks.map((t) => (
            <i key={t} className="ln-grid" style={{ left: `${x(t)}%` }} />
          ))}
          {agents.map((a) => (
            <div className="ln-track" key={a.id} role="list" aria-label={a.name}>
              {tasks
                .filter((t) => t.agentId === a.id)
                .map((t) => {
                  const end = t.end ?? now ?? to;
                  // A running task spans its estimate: solid up to now, dashed after it, so its name has room.
                  const stop = (t.status === "running" || t.status === "waiting") && t.est && t.est > end ? t.est : end;
                  const w = Math.max(x(stop) - x(t.start), 0.6);
                  const px = (w / 100) * (W || 720);
                  const narrow = px < 74;
                  const fill = stop > end ? ((end - t.start) / (stop - t.start)) * 100 : 100;
                  return (
                    <div key={t.id} role="listitem" className="ln-slot">
                      <button
                        type="button"
                        className={`ln-blk ${t.status}${selected === t.id ? " sel" : ""}${narrow ? " nar" : ""}${px < 48 ? " tiny" : ""}${px < 170 ? " nom" : ""}${fill < 100 ? " est" : ""}`}
                        // Never a sliver: at least its mark's width, its name in the tooltip when there's no room for it.
                        style={{ left: `${x(t.start)}%`, width: `max(${w}%, 24px)` }}
                        data-task={t.id}
                        aria-current={onSelect && selected === t.id ? "true" : undefined}
                        aria-label={`${a.name}: ${t.title}, ${WORD[t.status]}, ${hhmm(t.start)} to ${t.end ? hhmm(t.end) : "now"}${t.est && !t.end ? `, about ${hhmm(t.est)}` : ""}`}
                        title={narrow || px < 170 ? `${t.title}${t.meta ? ` · ${t.meta}` : ""}` : undefined}
                        onClick={() => onSelect?.(t)}
                      >
                        {fill < 100 && <i className="ln-fill" style={{ width: `${fill}%` }} />}
                        <Glyph s={t.status} />
                        <span className="ln-t">{t.title}</span>
                        {t.meta && <span className="ln-m">{t.meta}</span>}
                      </button>
                      {t.ask && (
                        <button type="button" className="ln-pin" style={{ left: `${x(t.ask.at)}%` }} aria-label={`Question from ${a.name}: ${t.ask.q}`} title={t.ask.q} onClick={() => onAsk?.(t)}>
                          <i />
                        </button>
                      )}
                    </div>
                  );
                })}
            </div>
          ))}
          {W > 0 && hands.length > 0 && (
            <svg className="ln-hands" width={W} height={agents.length * rowH} aria-hidden="true">
              {hands.map(({ a, b }) => {
                const x1 = (x(a.end!) / 100) * W;
                const x2 = (x(b.start) / 100) * W + 2;
                const top = laneOf(a.agentId) < laneOf(b.agentId);
                const y1 = laneOf(a.agentId) * rowH + rowH / 2 + (top ? 9 : -9);
                const y2 = laneOf(b.agentId) * rowH + rowH / 2 + (top ? -15 : 15);
                const mx = Math.max(x1, x2) + 16;
                return (
                  <g key={a.id}>
                    <path d={`M${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2 + 6} ${y2}`} />
                    <circle cx={x1} cy={y1} r="2.2" />
                  </g>
                );
              })}
            </svg>
          )}
          {nowIn && (
            <div className="ln-now" style={{ left: `${x(now!)}%` }} aria-hidden="true">
              <span>{nowLabel}</span>
            </div>
          )}
          <div className="ln-axis">
            {/* Labels at least 44px apart, so narrow lanes never read "17:0017:10". */}
            {ticks.filter((_, i) => i % labelEvery === 0).map((t, i) => (
              <span key={t} style={{ left: `${x(t)}%` }} className={i === 0 && x(t) < 4 ? "first" : ""}>
                {hhmm(t)}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
