import { useCallback, useEffect, useState } from "react";
import { packSteps, LEAD, type WorkflowView } from "../team-workflow-model.js";
import { api } from "./api.js";
import { pollWhileShown } from "./app-push.js";
import { Icon } from "./icons.js";
import type { Identity } from "./storage.js";
import { Face, useTeamNow } from "./Teammates.js";
import "./workflow-embed.css";

/**
 * A crew workflow a crew mate built or changed in this reply (workflow-reply.ts), as a card under it: its name, its steps' faces in
 * order and how many, Building while the turn goes, and Open, which takes the person to its canvas to watch it land (Arun,
 * 2026-11-30: "show the agents actually working and components appearing real time instead of just code being written"). The result
 * card he likes: a tile, a title, a facts line, small actions.
 */
export function WorkflowCards({ identity, names, live }: { identity: Identity; names: string[]; /** The turn is still going. */ live: boolean }) {
  const team = useTeamNow();
  const [list, setList] = useState<WorkflowView[] | null>(null);
  const load = useCallback(() => void api<{ workflows: WorkflowView[] }>(identity, "/api/workflows").then((r) => setList(r.workflows), () => {}), [identity]);
  useEffect(() => pollWhileShown(load, { every: live ? 3000 : 30_000, on: ["workflows"] }), [load, live]);
  const cards = names.flatMap((n) => list?.filter((w) => w.name.toLowerCase() === n.toLowerCase()).slice(0, 1) ?? []);
  if (!cards.length) return null;
  const mate = (id: string) => (id === LEAD ? null : (team?.teammates.find((m) => m.id === id) ?? null));
  return (
    <div className="wfe-list" role="list" aria-label="Workflows it built">
      {cards.map((w) => {
        const steps = packSteps(w.steps);
        const faces = steps.flatMap((s) => (s.mate ? [s.mate] : [])).filter((m, i, all) => all.indexOf(m) === i).slice(0, 5);
        return (
          <div key={w.id} className="wfe" role="listitem">
            <span className="wfe-tile" aria-hidden="true">
              <Icon name="diagram" size={16} />
            </span>
            <span className="wfe-text">
              <b>{w.name}</b>
              <span className="wfe-facts">
                <span className="wfe-faces">
                  {faces.map((id) => ((m) => (m ? <Face key={id} seed={m.look ?? m.name} size={14} label={m.name} /> : <span key={id} className="wfe-lead" title="The lead" />))(mate(id)))}
                </span>
                {steps.length ? `${steps.length} step${steps.length === 1 ? "" : "s"}` : "No steps yet"} · {w.says.trigger}
              </span>
            </span>
            {live && <span className="wfe-live">Building</span>}
            <button type="button" className="wfe-open" onClick={() => dispatchEvent(new CustomEvent("friday:open-workflow", { detail: w.id }))}>
              Open
            </button>
          </div>
        );
      })}
    </div>
  );
}
