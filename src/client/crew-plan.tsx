import { useEffect, useMemo, useState } from "react";
import type { RoomPlan, RoomStep } from "../artifacts.js";
import { doingNow } from "../activity-line.js";
import { runOf, type SessionState } from "../session/projection.js";
import type { SessionEvent } from "../types.js";
import { Icon } from "./icons.js";
import { teamColour } from "./teammate-block.js";
import { Face, mateOn } from "./Teammates.js";
import "./crew-plan.css";

/**
 * The room's plan, over its chat (Arun, 2026-11-30: "we need to make crew rooms feel more interconnected and coordinated as well"):
 * one goal and its steps, each a mate's, kept by the mates (artifacts.ts room_plan). Where each step stands is read live off its
 * mate, never written: working with its step line, waiting on you, done, or up next. Folds to one line.
 */

const planTick = (events: readonly SessionEvent[]) => {
  let n = 0;
  for (const e of events) if (e.body.type === "tool.result" && /(?:^|__)room_plan$/.test(e.body.name)) n++;
  return n;
};

type Stand = { word: string; how: "done" | "work" | "needs" | "next" | "later" };

function standOf(st: RoomStep, plan: RoomPlan, state: SessionState, events: readonly SessionEvent[]): Stand {
  if (st.done) return { word: "Done", how: "done" };
  const run = runOf(state, st.lane).status;
  if (run === "waiting_for_human" || !!state.approvals[st.lane] || !!state.openQuestions?.[st.lane]) return { word: "Waiting on you", how: "needs" };
  if (run === "running") return { word: doingNow(events as SessionEvent[], st.lane)?.text ?? "Working", how: "work" };
  const first = plan.steps.find((x) => !x.done);
  return first?.id === st.id ? { word: "Up next", how: "next" } : { word: "Later", how: "later" };
}

export function RoomPlanStrip({ sid, invite, state, events }: { sid: string; invite: string; state: SessionState; events: readonly SessionEvent[] }) {
  const tick = useMemo(() => planTick(events), [events, events.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [plan, setPlan] = useState<RoomPlan | null>(null);
  const key = `mpa.plan-open.${sid}`;
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(key) !== "0";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    let off = false;
    void fetch(`/api/sessions/${encodeURIComponent(sid)}/room-plan?invite=${encodeURIComponent(invite)}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ plan: RoomPlan | null }>) : { plan: null }))
      .then((r) => !off && setPlan(r.plan))
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [sid, invite, tick]);
  if (!plan?.steps.length) return null;
  const act = (body: { act: "done" | "undone" | "clear"; step?: string }) =>
    void fetch(`/api/sessions/${encodeURIComponent(sid)}/room-plan?invite=${encodeURIComponent(invite)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then((r) => r.json() as Promise<{ plan: RoomPlan | null }>)
      .then((r) => setPlan(r.plan))
      .catch(() => {});
  const done = plan.steps.filter((x) => x.done).length;
  const all = done === plan.steps.length;
  const toggle = () => {
    setOpen((o) => {
      try {
        localStorage.setItem(key, o ? "0" : "1");
      } catch {
        /* a private window: open each time */
      }
      return !o;
    });
  };
  const lanes = [...new Set(plan.steps.map((x) => x.lane))];
  return (
    <section className="rplan" data-open={open || undefined} data-all={all || undefined} aria-label="The room's plan">
      <div className="rplan-head">
        <button type="button" className="rplan-goal" aria-expanded={open} onClick={toggle}>
          <Icon name={all ? "check" : "flag"} size={14} />
          <b>{plan.goal}</b>
          <span className="rplan-count">
            {done} of {plan.steps.length} done
          </span>
          {!open && (
            <span className="rplan-bar" aria-hidden="true">
              <i style={{ width: `${Math.round((done / plan.steps.length) * 100)}%` }} />
            </span>
          )}
        </button>
        <span className="rplan-faces" aria-hidden="true">
          {lanes.slice(0, 5).map((l) => {
            const m = mateOn(l);
            return m ? <Face key={l} seed={m.look ?? m.name} size={18} /> : null;
          })}
        </span>
        <button type="button" className="icon-btn tiny" aria-label={open ? "Fold the plan" : "Show the plan"} onClick={toggle}>
          <Icon name={open ? "chevronUp" : "chevronDown"} size={14} />
        </button>
        {/* Taken off the room whenever you like, done or not (Arun, 2026-12-08: "be able to remove this in the header"). The mates'
            work goes on; only the plan goes, until one of them sets a new one. */}
        <button type="button" className="icon-btn tiny" aria-label="Remove the plan" title="Remove the plan" onClick={() => act({ act: "clear" })}>
          <Icon name="x" size={14} />
        </button>
      </div>
      {open && (
        <ol className="rplan-steps">
          {plan.steps.map((st) => {
            const s = standOf(st, plan, state, events);
            const m = mateOn(st.lane);
            return (
              <li key={st.id} className="rplan-step" data-how={s.how} style={{ ["--who" as string]: m ? teamColour(m.look ?? m.name) : "var(--ink-3)" }}>
                <span className="rplan-step-top">
                  {m ? <Face seed={m.look ?? m.name} size={14} label={st.name} /> : null}
                  <b title={st.title}>{st.title}</b>
                  <button type="button" className="rplan-tick" aria-label={st.done ? `Mark ${st.title} not done` : `Mark ${st.title} done`} aria-pressed={!!st.done} onClick={() => act({ act: st.done ? "undone" : "done", step: st.id })}>
                    <Icon name="check" size={11} />
                  </button>
                </span>
                <span className={`rplan-step-word${s.how === "work" ? " shimmer-text" : ""}`} title={s.word}>
                  {s.how === "done" ? `Done${st.done?.by && st.done.by !== st.name ? ` · ${st.done.by} checked` : ""}` : s.how === "work" ? s.word : `${st.name} · ${s.word.toLowerCase()}`}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
