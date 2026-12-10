import { latestPlan } from "../left-off.js";
import { runOf, type SessionState } from "../session/projection.js";
import type { SessionEvent } from "../types.js";
import { focusAgent } from "./agentFocus.js";
import { useNow } from "./presence.js";
import "./crew-room-work.css";
import { Face, mateOn, mateStatus, plainDoing } from "./Teammates.js";

/**
 * A task one crew mate hands another, as one card in the room that updates in place, the way OpenBot shows a task (Arun,
 * 2026-11-18: "Build all three", then "add back the steps thing instead of the mate panel"): each working mate's own reply keeps
 * its shimmering step line, and the card says where the handed task stands.
 */

const elapsed = (since: number, now: number) => {
  const s = Math.max(0, Math.round((now - since) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};

export type TaskStatus = { word: string; how: string };

/**
 * A task one mate gave another, as one line in the room that updates in place (Arun, 2026-11-30: "make crew rooms feel more
 * interconnected and coordinated"): who handed it to whom, what it is, and where it stands (working, waiting on you, done).
 * Pressed, that mate's own chat. Its step line is in the mate's own reply; this line says only that the work moved between them.
 */
export function TaskCard({ state, events, lane, toName, title, status, from, fromLane, fromName }: { state: SessionState; events: readonly SessionEvent[]; lane: string; toName: string; title: string; status: TaskStatus; from: { seq: number; ts: number }; fromLane?: string; fromName?: string }) {
  const now = useNow(status.how === "work" ? 1000 : 30_000);
  const m = mateOn(lane);
  const f = fromLane ? mateOn(fromLane) : null;
  const waiting = !!state.approvals[lane] || !!state.openQuestions?.[lane] || runOf(state, lane).status === "waiting_for_human";
  const plan = status.how === "work" || waiting ? latestPlan(events as SessionEvent[], lane) : [];
  const done = plan.filter((s) => s.done).length;
  const step = m && status.how === "work" ? plainDoing(mateStatus(m, { sid: state.id, lane }).line) : "";
  const how = waiting ? "needs" : status.how;
  const pill = waiting ? "Needs you" : status.how === "work" ? `Working · ${elapsed(from.ts, now).replace(/ \d+s$/, "")}` : status.word;
  const tip = [title, plan.length ? `${done} of ${plan.length} steps` : "", step].filter(Boolean).join(" · ");
  return (
    <button type="button" className="tline" data-how={how} onClick={() => focusAgent(state.id, lane)} title={tip} aria-label={`${toName}: ${title}. ${pill}. Open ${toName}'s chat`}>
      {f && fromName && (
        <>
          <Face seed={f.look ?? f.name} size={16} />
          <b>{fromName}</b>
          <span className="tline-arrow" aria-hidden="true">→</span>
        </>
      )}
      {m && <Face seed={m.look ?? m.name} size={16} />}
      <b>{toName}</b>
      <span className="tline-title">{title}</span>
      <span className="tline-pill">{pill}</span>
    </button>
  );
}
