import { ENGINE_NAMES, MAIN_LANE, type SessionEvent } from "./types.js";
import { driverOf, runOf, type SessionState } from "./session/projection.js";

/**
 * A person's message handed to the turn running now (a steer, engine/hub.ts) that the agent hasn't come to yet: the coding tool
 * takes it at its next step, and a step can be a 15-minute shell command. The log says it was delivered, so it stood in the feed
 * like any message read while the agent went on with its step for minutes more (Arun, 2026-12-06: "can you also add a send now
 * button under the text to send the message right now instead of queuing as well").
 *
 * Waiting: delivered by a steer in the run under way on `lane`, by a person, with no word from the agent on that lane since (its
 * next words come after it has read it), and not put back in the queue (the tool couldn't take it). `cut`: someone pressed Send
 * now for it already, and the step is being cut short.
 */
export interface SteerWait {
  seq: number;
  cut: boolean;
}

export function steerWaiting(events: readonly SessionEvent[], lane: string): SteerWait[] {
  const mine = events.filter((e) => (e.lane ?? MAIN_LANE) === lane);
  const start = mine.findLastIndex((e) => e.body.type === "run.started");
  if (start < 0) return [];
  const humans = new Set(events.flatMap((e) => (e.body.type === "instruction" && e.actor.kind === "human" && !e.body.mesh && !e.body.peer ? [e.seq] : [])));
  let out: SteerWait[] = [];
  for (const e of mine.slice(start + 1)) {
    const b = e.body;
    if (b.type === "run.ended") return [];
    if (b.type === "instructions.delivered" && b.steer) {
      for (const seq of b.seqs) if (humans.has(seq) && !out.some((w) => w.seq === seq)) out.push({ seq, cut: false });
    } else if (b.type === "agent.message") out = [];
    else if (b.type === "instructions.requeued") out = out.filter((w) => !b.seqs.includes(w.seq));
    else if (b.type === "run.interrupt") out = out.map((w) => ({ ...w, cut: true }));
  }
  return out;
}

/**
 * Why Send now can't be pressed for such a message now, said beside it, or null when it can: its tool offline (nothing can be cut
 * short until it is back), the agent waiting on a person (cutting that turn short only drops its question), or somebody else
 * driving the agent (the queue's own rule: only its driver cuts a step short).
 */
export function sendNowBlocked(state: SessionState, lane: string, meId: string): string | null {
  const eng = state.engines[lane];
  if (eng?.tool && !eng.online) return `Waits until ${ENGINE_NAMES[eng.tool]} reconnects`;
  if (runOf(state, lane).status === "waiting_for_human" || state.openQuestions?.[lane] || state.approvals?.[lane]) return "Answer its question first";
  const driver = driverOf(state, lane);
  if (driver?.id !== meId) return `${driver?.name.split(/\s+/)[0] ?? "Whoever drives it"} decides when`;
  return null;
}
