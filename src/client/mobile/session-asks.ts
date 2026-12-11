import type { SessionEvent } from "../../types.js";
import { ENGINE_TOOLS, type EngineTool } from "../../types.js";

/** A permission ask still waiting in a session (engine.approval, types.ts). */
export interface PendingApproval {
  id: string;
  lane?: string;
  scope: "commands" | "turn";
  items: string[];
  why?: string;
  guard?: string;
}

/**
 * The newest unanswered engine.approval among these events, if any. An ask
 * is answered by an instruction carrying the same id. Only the newest is
 * returned (the session state holds one open ask per lane, and the phone
 * card shows one at a time; the Needs You list covers the rest).
 */
export function pendingApproval(events: readonly SessionEvent[]): PendingApproval | null {
  const answered = new Set<string>();
  let pending: PendingApproval | null = null;
  for (const ev of events) {
    const b = ev.body as {
      type?: unknown;
      id?: unknown;
      approval?: { id?: unknown } | undefined;
      scope?: unknown;
      items?: unknown;
      why?: unknown;
      guard?: unknown;
    };
    if (b.type === "instruction" && b.approval && typeof b.approval.id === "string") answered.add(b.approval.id);
    if (b.type === "engine.approval" && typeof b.id === "string" && b.id) {
      pending = {
        id: b.id,
        ...(ev.lane ? { lane: ev.lane } : {}),
        scope: b.scope === "commands" ? "commands" : "turn",
        items: Array.isArray(b.items) ? b.items.filter((x): x is string => typeof x === "string") : [],
        ...(typeof b.why === "string" && b.why ? { why: b.why } : {}),
        ...(typeof b.guard === "string" && b.guard ? { guard: b.guard } : {}),
      };
    }
  }
  return pending && !answered.has(pending.id) ? pending : null;
}

/** The coding tool this session reserved (latest engine.expected), if any — for the header chip. */
export function latestEngine(events: readonly SessionEvent[]): EngineTool | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const b = events[i]!.body as { type?: unknown; tool?: unknown };
    if (b.type === "engine.expected" && typeof b.tool === "string" && (ENGINE_TOOLS as readonly string[]).includes(b.tool)) {
      return b.tool as EngineTool;
    }
  }
  return null;
}
