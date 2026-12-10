/**
 * The session's agents and its latest check, for the browser side panel (Point at it's "To ▾", Ask to fix, Record a test): read off
 * the session's state and events by the tab that draws the panel (tab-bodies.tsx, Workbench.tsx).
 */
import { uniqueLaneName, type SessionState } from "../../session/projection.js";
import { MAIN_LANE, type SessionEvent } from "../../types.js";
import { defaultRecipient, type AgentRef } from "./panel-model.js";

export function panelAgents(state: SessionState): AgentRef[] {
  const ids = [MAIN_LANE, ...state.lanes.map((l) => l.id)];
  return ids
    .filter((id) => id === MAIN_LANE ? !!state.engines[MAIN_LANE] || !!state.options.agent || state.lanes.length === 0 : true)
    .map((id) => {
      const run = id === MAIN_LANE ? state.run : state.laneRuns[id];
      return { lane: id, name: uniqueLaneName(state, id), running: run?.status === "running", ...(run?.sinceAt ? { lastAt: run.sinceAt } : {}) };
    });
}

/** The driving agent's latest check (its proof.verdict's run) and how many clips its lane has, for Record a test. */
export function panelProof(agents: AgentRef[], events: readonly SessionEvent[]): { lane: string; run?: number; clips: number } {
  const lane = defaultRecipient(agents, MAIN_LANE);
  let run: number | undefined;
  let clips = 0;
  for (const e of events) {
    if ((e.lane ?? MAIN_LANE) !== lane) continue;
    if (e.body.type === "proof.verdict" && e.body.phase !== "checking") run = Math.max(run ?? 0, e.body.run);
    else if (e.body.type === "proof.clip") clips += 1;
  }
  return { lane, ...(run ? { run } : {}), clips };
}
