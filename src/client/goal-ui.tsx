import type { GoAhead } from "../guardrails.js";
import { fmtNum, goalStatus, STATUS_WORDS, type Goal, type GoalStatus } from "../teammate-goals.js";
import "./goals.css";

/**
 * What a crew mate's goal looks like wherever it shows (its Goals page, MateGoals.tsx; the steps card in its chat, goal-cards.tsx):
 * its status as a badge, and its readings as a small line chart with the target dashed across it.
 */
const TONE: Record<GoalStatus, string> = { new: "gray", "on-track": "green", behind: "amber", reached: "green", done: "green", paused: "gray" };

export function StatusBadge({ g, now = Date.now() }: { g: Goal; now?: number }) {
  const st = goalStatus(g, now);
  return <span className={`gl-badge ${TONE[st]}`}>{STATUS_WORDS[st]}</span>;
}

/** Why a step waits for the person, from the go-ahead it needs: "Speaks for you, so it waits for your go". */
export const NEEDS_WORDS: Record<GoAhead, string> = {
  outside: "Speaks for you",
  ship: "Ships",
  delete: "Deletes what isn't its own",
  money: "Spends money",
  keys: "Touches keys or access",
  computer: "Changes your computer",
  takeover: "Needs you to sign in",
  safety: "Turns off a safety check",
  rule: "Your rule says ask",
};

const shortDay = (at: number) => new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });

/** Its readings as a line over time, the target dashed across where it falls in range; first and last day and the goal under it. */
export function GoalChart({ g, height = 84 }: { g: Goal; height?: number }) {
  const rs = g.readings;
  if (rs.length < 2) return null;
  const W = 320;
  const H = height;
  const t0 = rs[0]!.at;
  const t1 = rs.at(-1)!.at;
  const vals = rs.map((r) => r.value);
  const lo = Math.min(...vals, ...(g.target !== undefined ? [g.target] : []));
  const hi = Math.max(...vals, ...(g.target !== undefined ? [g.target] : []));
  const span = hi - lo || 1;
  const pad = 6;
  const x = (at: number) => (t1 === t0 ? 0 : ((at - t0) / (t1 - t0)) * W);
  const y = (v: number) => pad + (1 - (v - lo) / span) * (H - pad * 2);
  const pts = rs.map((r) => `${x(r.at).toFixed(1)},${y(r.value).toFixed(1)}`);
  return (
    <figure className="gl-chart" aria-label={`${g.title}: ${rs.length} readings, from ${fmtNum(rs[0]!.value)} to ${fmtNum(rs.at(-1)!.value)}`}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        {g.target !== undefined && <line className="gl-chart-goal" x1="0" x2={W} y1={y(g.target)} y2={y(g.target)} vectorEffect="non-scaling-stroke" />}
        <path className="gl-chart-area" d={`M0,${H} L${pts.join(" L")} L${W},${H} Z`} />
        <polyline className="gl-chart-line" points={pts.join(" ")} vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption>
        <span>{shortDay(t0)}</span>
        {g.target !== undefined && <span>Goal {fmtNum(g.target)}</span>}
        <span>{shortDay(t1)}</span>
      </figcaption>
    </figure>
  );
}
