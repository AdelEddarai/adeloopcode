import { useState, type KeyboardEvent } from "react";
import { pickGoal } from "../goal-tool.js";
import { fmtNum, type Goal, type GoalStep } from "../teammate-goals.js";
import { api } from "./api.js";
import { NEEDS_WORDS } from "./goal-ui.js";
import type { Identity } from "./storage.js";
import { mateOn, refreshTeam, useTeamNow } from "./Teammates.js";

/**
 * A crew mate's suggested next steps toward its goal, as a card under the reply that suggested them (Arun, 2026-11-30, the "owns"
 * mock): numbered rows, each saying how it will be done or why it waits; the ones it is on or has done with a badge, the ones that
 * wait for the person with Edit and a button that says go, and one it only suggested with Skip and Do it. A go is the person's own
 * message to the mate (app.ts, /goals/:id/steps/:step), and answers the go-ahead that step needs once, so they aren't asked twice.
 * Where each stands is read from the mate's record now, so a step done since shows Done.
 */
export function GoalSteps({ identity, lane, asked }: { identity: Identity; lane: string; asked: { goal: string; texts: string[] }[] }) {
  // Drawn again as the crew's record changes: a step done since shows Done.
  useTeamNow();
  const m = mateOn(lane);
  if (!m?.goals?.length) return null;
  const cards = asked.flatMap((a) => {
    const g = pickGoal(m.goals!, a.goal);
    if (!g) return [];
    const steps = a.texts.flatMap((t) => g.steps.filter((s) => s.text.toLowerCase() === t).slice(-1));
    return steps.length ? [{ g, steps }] : [];
  });
  if (!cards.length) return null;
  return (
    <div className="gl-cards">
      {cards.map(({ g, steps }) => (
        <StepsCard key={g.id} identity={identity} mate={m.id} g={g} steps={steps} />
      ))}
    </div>
  );
}

function StepsCard({ identity, mate, g, steps }: { identity: Identity; mate: string; g: Goal; steps: GoalStep[] }) {
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [err, setErr] = useState("");
  const free = steps.filter((s) => !s.needs).length;
  const act = async (s: GoalStep, what: "go" | "skip" | "edit", text?: string) => {
    setBusy(s.id);
    setErr("");
    try {
      await api(identity, `/api/teammates/${mate}/goals/${g.id}/steps/${s.id}`, { method: "POST", body: JSON.stringify({ act: what, ...(text !== undefined ? { text } : {}) }), headers: { "Content-Type": "application/json" } });
      await refreshTeam(identity);
      if (what === "edit") setEditing(null);
    } catch (e) {
      setErr((e as Error).message || "That didn't go through. Try again.");
    } finally {
      setBusy("");
    }
  };
  const keys = (s: GoalStep) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") (e.preventDefault(), setEditing(null));
    if (e.key === "Enter" && editing?.text.trim()) (e.preventDefault(), void act(s, "edit", editing.text.trim()));
  };
  return (
    <section className="gl-steps" aria-label={`Next steps for ${g.title}`}>
      <header className="gl-steps-head">
        <b>Next steps</b>
        {((what) => (
          <span className="gl-steps-for" title={g.title}>
            for {what}
          </span>
        ))(g.target !== undefined ? `${fmtNum(g.target)}${g.unit ? ` ${g.unit}` : ""}` : g.title)}
        <span className="gl-sp" />
        <span className="gl-steps-count">{free === steps.length ? (steps.length === 1 ? "Needs nothing from you" : "None need anything from you") : `${free} of ${steps.length} need nothing from you`}</span>
      </header>
      <ol className="gl-rows">
        {steps.map((s, i) => {
          const waits = s.state === "waiting" || (s.state === "suggested" && !!s.needs);
          const sub = waits && s.needs ? `${NEEDS_WORDS[s.needs]}, so it waits for your go` : s.go ? "You said go" : s.why;
          return (
            <li key={s.id} className="gl-row" data-state={s.state}>
              <span className="gl-n" aria-hidden="true">
                {i + 1}
              </span>
              <span className="gl-row-main">
                {editing?.id === s.id ? (
                  <input className="gl-edit" aria-label="The step" value={editing.text} autoFocus maxLength={200} onChange={(e) => setEditing({ id: s.id, text: e.target.value })} onKeyDown={keys(s)} onBlur={() => setEditing(null)} />
                ) : (
                  <b>{s.text}</b>
                )}
                {sub && <small>{sub}</small>}
              </span>
              <span className="gl-row-acts">
                {s.state === "doing" ? (
                  <span className="gl-badge blue live">Doing</span>
                ) : s.state === "done" ? (
                  <span className="gl-badge green">✓ Done</span>
                ) : s.state === "declined" ? (
                  <span className="gl-badge gray">Skipped</span>
                ) : (
                  <>
                    {waits ? (
                      <button type="button" className="btn small ghost" disabled={!!busy} onMouseDown={(e) => e.preventDefault()} onClick={() => setEditing(editing?.id === s.id ? null : { id: s.id, text: s.text })}>
                        Edit
                      </button>
                    ) : (
                      <button type="button" className="btn small ghost" disabled={!!busy} onClick={() => void act(s, "skip")}>
                        Skip
                      </button>
                    )}
                    <button type="button" className="btn small primary" disabled={!!busy} onClick={() => void act(s, "go")}>
                      {busy === s.id ? "Sending…" : waits ? s.button || "Go ahead" : "Do it"}
                    </button>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {err && (
        <p className="gl-said" role="alert">
          {err}
        </p>
      )}
    </section>
  );
}
