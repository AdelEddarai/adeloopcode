import type { SessionState } from "../session/projection.js";
import { MAIN_LANE, type EngineInfo } from "../types.js";

/**
 * The lane the thread's band and environment speak for: the main one, or the agent its work was handed on to since, as after
 * Continue on… (spec 21: the band said "This computer" after the work had moved to another computer), followed while the agent it
 * went to is there. With no hand-off and the main one gone quiet, the agent that is online.
 */
export function placeLane(state: Pick<SessionState, "engines" | "handedTo">): string {
  const main = state.engines[MAIN_LANE] ? MAIN_LANE : (Object.keys(state.engines)[0] ?? MAIN_LANE);
  let lane = main;
  const seen = new Set([lane]);
  for (let next = state.handedTo?.[lane]; next && !seen.has(next) && state.engines[next]?.tool; next = state.handedTo?.[lane]) seen.add((lane = next));
  if (lane !== main || state.engines[main]?.online) return lane;
  return Object.keys(state.engines).find((k) => state.engines[k]?.online && state.engines[k]?.tool) ?? main;
}

/**
 * The computer it runs on, as the band says it: another of yours by the name it has here (`named`, the one the lane and the move
 * use), else its own; this one as "This computer"; a teammate's as theirs.
 */
export function placeName(engine: Pick<EngineInfo, "hostId" | "hostName" | "computer" | "machine"> | undefined, me: string, upload = false, named?: (id: string) => string | undefined): string {
  if (!engine) return upload ? "Uploaded folder" : "No computer";
  if (engine.hostId !== me) return `${engine.hostName.split(/\s+/)[0]}'s computer`;
  return engine.computer ? named?.(engine.computer) || engine.machine || "Your other computer" : "This computer";
}
