/**
 * Reading a run's verdict, light enough for the chat's first load (verdict.ts holds how one is made; the reply only needs to find and
 * name it). Re-exported from verdict.ts.
 */
import { MAIN_LANE, type SessionEvent } from "./types.js";

type VerdictBody = Extract<SessionEvent["body"], { type: "proof.verdict" }>;

/**
 * How long a check may go without a word before it is taken as stopped: every stage keeps the verdict as it starts and as it ends,
 * and the longest a stage runs is a check command's ten minutes (agent-mesh.ts CHECK_SECONDS). A verdict left on Checking longer
 * than this was cut short (ACode quit or restarted mid-check, a walk that never answered): the check audit, 2026-12-06, found
 * three left on "Walking the home page" for good, and the panel went on saying "Checking" with a clock.
 */
export const STALE_MS = 15 * 60_000;
export const STOPPED_WHY = "the check stopped before it finished (ACode was closed or restarted)";

/**
 * A verdict as it reads now: one still Checking past STALE_MS since its last word reads as stopped, Not proven, its stages under
 * way marked stopped. `at` is when it was kept.
 */
export function settled(v: VerdictBody, at: number, now = Date.now()): VerdictBody {
  if (v.phase !== "checking" || !(now - at > STALE_MS)) return v;
  return { ...v, phase: "unproven", why: STOPPED_WHY, stopped: true, stages: (v.stages ?? []).map((s) => (s.state === "running" || s.state === "waiting" ? { ...s, state: "skipped" as const, note: "stopped" } : s)) };
}

/**
 * A verdict kept by an older ACode, made whole where it can be read safely (the check audit, 2026-12-06): lists it never had are
 * empty, numbers it never had are the run's own. Changes the event in place and returns it; any other event as it is.
 */
export function tolerateVerdict<E extends { body: { type: string } }>(e: E): E {
  if (e.body.type !== "proof.verdict") return e;
  const b = e.body as unknown as Record<string, unknown>;
  for (const k of ["stages", "checks", "files", "notChecked"]) if (!Array.isArray(b[k])) b[k] = [];
  if (b.walks !== undefined && !Array.isArray(b.walks)) delete b.walks;
  const run = Number(b.run) || 0;
  if (typeof b.root !== "number") b.root = run;
  if (typeof b.try !== "number" || !(Number(b.try) >= 1)) b.try = 1;
  if (typeof b.claims !== "number") b.claims = 0;
  if (typeof b.where !== "string") b.where = "This computer";
  if (typeof b.started !== "number") b.started = 0;
  if (!["checking", "verified", "unproven", "failed", "needs"].includes(String(b.phase))) b.phase = "unproven";
  for (const c of b.checks as Record<string, unknown>[]) {
    if (typeof c.tail !== "string") c.tail = "";
    if (typeof c.command !== "string") c.command = "";
    if (typeof c.ran !== "boolean") c.ran = c.ok !== undefined;
    if (typeof c.ok !== "boolean") c.ok = false;
    if (c.by === "friday") c.by = "acode"; // a check kept by an older ACode, before the rename
    if (c.by !== "agent" && c.by !== "acode") c.by = "agent";
  }
  for (const w of (b.walks as Record<string, unknown>[] | undefined) ?? []) for (const k of ["steps", "console", "network"]) if (!Array.isArray(w[k])) w[k] = [];
  if (b.review && typeof b.review === "object") {
    const r = b.review as Record<string, unknown>;
    if (r.issues !== undefined && !Array.isArray(r.issues)) r.issues = [];
  }
  return e;
}

/** The latest verdict of one run (its run.ended), or null when it has none; a check cut short reads as stopped (settled). */
export function verdictOf(events: readonly SessionEvent[], lane: string, endSeq: number, now = Date.now()): VerdictBody | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.seq <= endSeq) break;
    if (e.body.type === "proof.verdict" && e.body.run === endSeq && (e.lane ?? MAIN_LANE) === lane) return settled(e.body, e.ts, now);
  }
  return null;
}

/** Whether another agent is reading the change now: a check's review stage under way (verdict.ts reviewStage). */
const reviewing = (v: { phase: VerdictBody["phase"]; stages?: readonly { key: string; state: string }[] }): boolean => v.phase === "checking" && !!v.stages?.some((s) => s.key === "review" && s.state === "running");

/**
 * The verdict's pill: its words and how it reads. While another agent reads the change it is "Reviewing", here and so everywhere
 * that reads these words (Arun, 2026-12-05: "make sure the check is dynamic"), not "Checking" over a review a person just started.
 */
export function verdictWords(v: Pick<VerdictBody, "phase" | "try"> & { stages?: readonly { key: string; state: string }[] }): { text: string; tone: "pass" | "warn" | "fail" | "live" } {
  switch (v.phase) {
    case "checking":
      return { text: reviewing(v) ? "Reviewing" : "Checking", tone: "live" };
    case "verified":
      return { text: "Verified", tone: "pass" };
    case "unproven":
      return { text: "Not proven", tone: "warn" };
    case "failed":
      return { text: "Failed", tone: "fail" };
    default:
      return { text: `Needs you · ${v.try} ${v.try === 1 ? "try" : "tries"} failed`, tone: "warn" };
  }
}

const indexes = new WeakMap<readonly SessionEvent[], { m: Map<string, VerdictBody>; until: number }>();
/**
 * Every run's latest verdict, by `${lane}:${run}`, read once per list of events: a long chat asks for each of its runs. Read again
 * once a check in it would go stale, so one cut short stops reading as Checking even when nothing new comes in.
 */
export function verdictIndex(events: readonly SessionEvent[], now = Date.now()): Map<string, VerdictBody> {
  const held = indexes.get(events);
  if (held && now < held.until) return held.m;
  const latest = new Map<string, { v: VerdictBody; at: number }>();
  for (const e of events) if (e.body.type === "proof.verdict") latest.set(`${e.lane ?? MAIN_LANE}:${e.body.run}`, { v: e.body, at: e.ts });
  // A check a newer turn overtook says nothing under its reply (spec 22): the newer turn's is the one that counts.
  for (const [k, x] of latest) if (x.v.dropped) latest.delete(k);
  const m = new Map<string, VerdictBody>();
  let until = Number.POSITIVE_INFINITY;
  for (const [k, { v, at }] of latest) {
    m.set(k, settled(v, at, now));
    if (v.phase === "checking" && now - at <= STALE_MS) until = Math.min(until, at + STALE_MS + 1);
  }
  indexes.set(events, { m, until });
  return m;
}
