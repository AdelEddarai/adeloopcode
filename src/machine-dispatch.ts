import path from "node:path";
import { pickMachine, rankPool, noRoom, repoOn, type PoolMachine, type PoolSettings } from "./machine-pool.js";
import { repoKey } from "./placement.js";

/**
 * Sending one agent to another of your computers (machine-pool.ts picks which): what it needs there, and why it can't go.
 *
 * A lane there works in that computer's own clone of the same repo, in a copy (worktree) on a branch of its own made from the branch
 * this computer is on, fetched from the remote first. Nothing is copied over the link: the repo has to be cloned there and the branch pushed, and when
 * either isn't, an agent sent there by hand is refused with what to do, and one the pool would have sent stays here.
 *
 * Its output comes back as any lane's does: its runner there attaches to this Friday's session through the paired link, so the
 * thread shows it live, Stop reaches it, and the checks Friday runs on its folder run there, where the code is.
 */

export type Git = (cwd: string, args: string[]) => Promise<string>;

export interface RepoHere {
  /** "acme/storefront" (placement.ts repoKey). */
  repo: string;
  remote: string;
  /** The branch this computer's folder is on; null when detached. */
  branch: string | null;
  /** That branch is on the remote too (as far as this computer last fetched). */
  pushed: boolean;
}

/** The repo a folder here is, as another computer would find it: null when it has no remote to fetch from. */
export async function repoHere(git: Git, cwd: string): Promise<RepoHere | null> {
  const remote = (await git(cwd, ["remote", "get-url", "origin"]).catch(() => "")).trim();
  if (!remote) return null;
  const head = (await git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")).trim();
  const branch = head && head !== "HEAD" && /^[\w./-]+$/.test(head) && !head.startsWith("-") ? head : null;
  const pushed = !!branch && !!(await git(cwd, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`]).catch(() => "")).trim();
  return { repo: repoKey(remote, path.basename(cwd)), remote, branch, pushed };
}

export type Placement =
  | { here: true; why?: string }
  | { here: false; id: string; name: string; why: string[]; cwd: string; aside?: { branch: string; base: string; fetch: true } }
  | { error: string };

/**
 * Where one agent working in `cwd` (a folder on this computer) should run. `machine`: a computer picked by hand (its id), "any" for
 * whichever has room, or unset for the pool's own choice, which is this computer unless spreading is on.
 */
export async function placeAgent(o: { list: PoolMachine[]; settings: PoolSettings; git: Git; cwd: string; tool?: string; machine?: string }): Promise<Placement> {
  const byHand = !!o.machine && o.machine !== "any";
  if (!byHand && o.machine !== "any" && !o.settings.spread) return { here: true };
  if (byHand && o.list.find((m) => m.id === o.machine)?.here) return { here: true };
  const folder = path.basename(o.cwd);
  const r = await repoHere(o.git, o.cwd);
  if (!r) return byHand ? { error: `${folder} has no git remote, so another computer can't fetch it. Push it to GitHub (or any remote) first.` } : { here: true, why: "no remote" };
  const ask = { ...(o.tool ? { tool: o.tool } : {}), repo: r.repo, needRepo: true };
  let id: string;
  if (byHand) {
    const m = o.list.find((x) => x.id === o.machine);
    if (!m) return { error: "That computer isn't one of yours any more. Pick another." };
    const [p] = rankPool([m], ask, o.settings);
    if (!p?.ok) {
      const fix = p?.not?.includes("isn't cloned") ? ` Clone it there (git clone ${r.remote}), or pick another computer.` : "";
      return { error: `${m.name} can't take it now: ${p?.not ?? "it isn't connected"}.${fix}` };
    }
    id = m.id;
  } else {
    const pick = pickMachine(o.list, ask, o.settings);
    if (!pick) return o.machine === "any" ? { error: noRoom(rankPool(o.list, ask, o.settings), ask) } : { here: true, why: "no room elsewhere" };
    if (pick.here) return { here: true };
    id = pick.id;
  }
  const m = o.list.find((x) => x.id === id)!;
  // Its base is the branch this computer is on, which that computer can only start from once it is pushed.
  if (r.branch && !r.pushed) return byHand || o.machine === "any" ? { error: `${r.branch} isn't pushed, so ${m.name} can't start from it. Push it, then send it again.` } : { here: true, why: "branch not pushed" };
  const cwd = repoOn(m.facts, r.repo)!;
  const [p] = rankPool([m], ask, o.settings);
  // A branch of its own there, from origin's copy of this one, fetched first: the branch itself may be checked out in that clone.
  const own = `friday/${(o.tool ?? "agent").replace(/[^\w-]/g, "")}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  return { here: false, id, name: m.name, why: p?.why ?? [], cwd, ...(r.branch ? { aside: { branch: own, base: `origin/${r.branch}`, fetch: true as const } } : {}) };
}

/** A remote run, as the local record keeps it (Settings › Devices › Remote runs): what went where, for whom, and what became of it. */
export interface RemoteRun {
  at: number;
  machine: string;
  name: string;
  what: "sent" | "stopped" | "handed" | "refused" | "paused" | "resumed";
  sid?: string;
  lane?: string;
  tool?: string;
  /** Who it ran for, or "Friday" for the pool's own choice. */
  by: string;
  note?: string;
}

/** A record entry, made safe to keep (bounded strings, no secrets: only names, ids and a short note). */
export function remoteRun(r: RemoteRun): RemoteRun {
  const s = (v: string | undefined, n: number) => (v ? v.slice(0, n) : undefined);
  return {
    at: r.at,
    machine: r.machine.slice(0, 20),
    name: r.name.slice(0, 60),
    what: r.what,
    by: r.by.slice(0, 60),
    ...(r.sid ? { sid: s(r.sid, 40)! } : {}),
    ...(r.lane ? { lane: s(r.lane, 40)! } : {}),
    ...(r.tool ? { tool: s(r.tool, 20)! } : {}),
    ...(r.note ? { note: s(r.note, 200)! } : {}),
  };
}
