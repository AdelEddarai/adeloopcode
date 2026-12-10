import { rankComputers, toolName, type MachineFacts, type PlaceAsk, type PlaceCandidate, type Placement } from "./placement.js";

/**
 * Your computers as one pool of agent slots (Arun, 2026-12-06: "tailscale multi machine orchestration"; the orchestration report's
 * "one scheduler across tools, plans, this Mac, hosts and sandboxes", its step 6 "send individual agents to hosts").
 *
 * placement.ts ranks computers for one run by what each has now. This adds how many agents each may take at once, so work queued by a
 * Captain's split, a hub or a batch can be spread over them instead of piling onto this computer:
 *
 * - each computer has a cap (Auto from its cores and memory, or one the person set), less the agents already running there;
 * - this computer keeps a reserve free for the person's own work (1 by default);
 * - a computer the person said no to never gets work, and one without the repo cloned isn't offered work in that repo (a lane there
 *   works in its own clone, fetched first: nothing is copied over the link);
 * - a coding tool out of its plan window is no slot (placement.ts), and nothing here ever weighs one person's sign-in against
 *   another's: every computer in the pool is this person's own, paired by them, and runs only its own sign-ins (account-safety-own-plan).
 *
 * Pure: the server places with it, the page draws with it.
 */

export interface MachinePolicy {
  /** Friday may send work there. Off: only what the person starts there by hand runs there. */
  allow: boolean;
  /** Agents at once there; null or absent is Auto (autoCap). */
  cap?: number | null;
}

export interface PoolSettings {
  /** Queued agent work (a Captain's parts, a hub's tasks) goes to whichever of your computers has room, not only this one. */
  spread: boolean;
  /** Slots this computer keeps free for what you start yourself. */
  reserve: number;
  /** A computer going offline mid-run: its runs wait for it, or are handed to another computer after `handoffAfterMin`. */
  offline: "wait" | "handoff";
  handoffAfterMin: number;
  /** Each computer's own rule, by its id ("" is this one). */
  machines: Record<string, MachinePolicy>;
}

export const POOL_DEFAULTS: PoolSettings = { spread: false, reserve: 1, offline: "wait", handoffAfterMin: 10, machines: {} };
export const CAP_MAX = 16;
export const HANDOFF_AFTER = [5, 10, 30, 60] as const;

const int = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);

/** Settings as they were saved or sent, made safe: anything unknown is the default. */
export function cleanPool(raw: unknown): PoolSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const machines: Record<string, MachinePolicy> = {};
  const m = r.machines && typeof r.machines === "object" ? (r.machines as Record<string, unknown>) : {};
  for (const [id, v] of Object.entries(m).slice(0, 100)) {
    if (!/^([0-9a-f]{16})?$/.test(id) || !v || typeof v !== "object") continue;
    const p = v as Record<string, unknown>;
    const cap = p.cap === null || p.cap === undefined ? null : int(p.cap, 0, CAP_MAX, 0);
    machines[id] = { allow: p.allow !== false, ...(cap !== null ? { cap } : {}) };
  }
  return {
    spread: r.spread === true,
    reserve: int(r.reserve, 0, 4, POOL_DEFAULTS.reserve),
    offline: r.offline === "handoff" ? "handoff" : "wait",
    handoffAfterMin: (HANDOFF_AFTER as readonly number[]).includes(Number(r.handoffAfterMin)) ? Number(r.handoffAfterMin) : POOL_DEFAULTS.handoffAfterMin,
    machines,
  };
}

/** A computer's own rule: what was set, else allowed on Auto. */
export const policyOf = (s: PoolSettings, id: string): MachinePolicy => s.machines[id] ?? { allow: true };

/**
 * Agents a computer takes at once on Auto: one for every two cores and every 4 GB of memory, whichever is fewer, 1 to 8. Each agent is
 * a coding tool plus its worktree's dev server and tests; a laptop with 8 cores and 16 GB takes 4. Unknown (an older Friday): 2.
 */
export function autoCap(f: MachineFacts | null | undefined): number {
  if (!f) return 2;
  return Math.max(1, Math.min(8, Math.floor(f.cpus / 2), Math.floor(f.memGb / 4)));
}

export interface PoolMachine extends PlaceCandidate {
  /** This computer, where Friday runs. */
  here?: boolean;
  /** Agents Friday knows it has running there now (its own count of lanes), when the computer's facts are older. */
  running?: number;
}

export interface Slots {
  cap: number;
  /** Set by the person, not Auto. */
  set: boolean;
  used: number;
  /** Kept free for the person (this computer only). */
  reserved: number;
  free: number;
}

export function slotsOf(m: PoolMachine, s: PoolSettings): Slots {
  const p = policyOf(s, m.id);
  const set = typeof p.cap === "number";
  const cap = set ? p.cap! : autoCap(m.facts);
  const used = Math.max(m.facts?.agents ?? 0, m.running ?? 0);
  const reserved = m.here ? s.reserve : 0;
  return { cap, set, used, reserved, free: Math.max(0, cap - used - reserved) };
}

export interface PoolAsk extends PlaceAsk {
  /** The repo must be cloned there already (a lane on another computer works in its clone). This computer has the folder itself. */
  needRepo?: boolean;
  /** Computers to leave out (the one that went offline, say). */
  not?: string[];
}

export interface PoolPick extends Placement {
  here: boolean;
  free: number;
}

const sameRepo = (a: string, b: string) => {
  const x = a.toLowerCase(), y = b.toLowerCase();
  return x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`);
};

/** Where a repo is cloned on a computer, by what its facts say: the folder, or null. */
export function repoOn(f: MachineFacts | null | undefined, repo: string): string | null {
  return f?.repos.find((r) => sameRepo(r.name, repo))?.path ?? null;
}

/** Every computer ranked for one more agent, best first, each that can't take it after, with why not. */
export function rankPool(list: PoolMachine[], ask: PoolAsk, s: PoolSettings): PoolPick[] {
  const byId = new Map(list.map((m) => [m.id, m]));
  return rankComputers(list, ask).map((p): PoolPick => {
    const m = byId.get(p.id)!;
    const here = !!m.here;
    const slots = slotsOf(m, s);
    const no = (not: string): PoolPick => ({ ...p, score: -1, ok: false, why: [], not, here, free: slots.free });
    if (ask.not?.includes(p.id)) return no("Left out");
    if (!policyOf(s, p.id).allow && !here) return no("You turned off sending work here");
    if (!p.ok) return { ...p, here, free: slots.free };
    if (ask.repo && ask.needRepo && !here && !repoOn(m.facts, ask.repo)) return no(`${ask.repo.split("/").pop()} isn't cloned there`);
    if (slots.free <= 0) return no(slots.cap === 0 ? "Set to take no agents" : `All ${slots.cap} slot${slots.cap === 1 ? "" : "s"} busy`);
    // Room counts: an idle computer with four free slots before a busy one with one.
    return { ...p, score: p.score + slots.free * 4, why: [...p.why, `${slots.free} free`], here, free: slots.free };
  }).sort((a, b) => Number(b.ok) - Number(a.ok) || b.score - a.score);
}

/** The computer that should take one more agent now, or null when none has room (the work waits for a slot). */
export function pickMachine(list: PoolMachine[], ask: PoolAsk, s: PoolSettings): PoolPick | null {
  const [top] = rankPool(list, ask, s);
  return top?.ok ? top : null;
}

/**
 * Where each of `n` parts goes (a Captain's split, a hub's tasks, a batch): one at a time, each to the best computer with a slot left,
 * so they spread by room rather than all landing on the top one. Null for a part with nowhere to go now (it waits for a slot).
 */
export function spread(n: number, list: PoolMachine[], ask: PoolAsk, s: PoolSettings): (string | null)[] {
  const taken = new Map<string, number>();
  const out: (string | null)[] = [];
  for (let i = 0; i < n; i++) {
    const now = list.map((m) => ({ ...m, running: Math.max(m.facts?.agents ?? 0, m.running ?? 0) + (taken.get(m.id) ?? 0) }));
    const pick = pickMachine(now, ask, s);
    out.push(pick?.id ?? null);
    if (pick) taken.set(pick.id, (taken.get(pick.id) ?? 0) + 1);
  }
  return out;
}

/**
 * A run on a computer that went offline, `offlineMs` ago: it waits for that computer (and carries on when it is back, as a dropped
 * link's run always has), or, when the person chose hand-off and another computer can take it, goes there after their wait.
 */
export function offlineStep(offlineMs: number, s: PoolSettings, canHand: boolean): "wait" | "handoff" {
  return s.offline === "handoff" && canHand && offlineMs >= s.handoffAfterMin * 60_000 ? "handoff" : "wait";
}

/** A computer's slots in a few words: "2 of 4 free", "Busy (4 of 4)", "Off". */
export function slotsWords(sl: Slots, allow = true): string {
  if (!allow) return "Not sent work";
  if (sl.cap === 0) return "Takes no agents";
  return sl.free > 0 ? `${sl.free} of ${sl.cap} free` : `Busy, ${sl.used} of ${sl.cap}`;
}

/** Why nothing could take it, in one line, from the ranked computers. */
export function noRoom(ranked: PoolPick[], ask: PoolAsk): string {
  const reasons = ranked.filter((p) => !p.ok && p.not).map((p) => `${p.name}: ${p.not}`);
  const what = ask.tool ? toolName(ask.tool) : "an agent";
  return reasons.length ? `No computer has room for ${what} now (${reasons.slice(0, 3).join("; ")}).` : `None of your computers can run ${what} now.`;
}
