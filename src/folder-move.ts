/**
 * A thread moved to another folder (Arun, 2026-12-06: dropping a thread on a folder's card in the sidebar, "Yes, ask first").
 *
 * What a session's folder is: the folder its coding agent's runner works in (EngineInfo.cwd, or a separate copy of `copyOf`). It
 * changes only by starting that lane's runner again there, as a new model or mode does (local-api.ts "start" with the same lane).
 * Two things follow, and the dialog says both:
 *
 * - Nothing is moved on the disk. The old folder keeps whatever is in it: uncommitted changes, a branch with commits not pushed,
 *   a copy Friday made. The thread just works somewhere else from its next message. Friday's storage tidy never deletes a copy
 *   with uncommitted work (runner/storage.ts), so a copy left behind with changes in it can't be lost by this.
 * - A coding tool's own conversation belongs to its folder (runner.ts resumeKey: Claude Code's resume is folder-bound, and so
 *   are the others'). In the new folder it starts a fresh one, and its first turn there is told what the thread has done so far
 *   (catchup.ts needsCatchUp: a lane in a folder it hasn't had a turn in is caught up). The thread's own history stays above.
 *
 * Refused, with the reason: a thread that is working right now (stopping it is the person's call, not a drag's), one with more
 * than one coding agent (each in its own folder, more than one move), one with no coding agent, and a move to where it already is.
 */

export interface FolderMoveFacts {
  /** The thread's name, as the sidebar shows it. */
  title: string;
  /** The folder it moves to, and what the sidebar calls it. */
  to: string;
  toName: string;
  /** Its coding agents: how many, and the main one's tool name ("Claude Code"), folder and copy. */
  agents: number;
  tool?: string;
  /** The folder its agent works in now (a copy's own folder, when it has one), and the folder that copy was made of. */
  cwd?: string;
  copyOf?: string;
  /** Working right now. */
  running: boolean;
  /** What git says of `cwd`: its branch, files changed or new, and commits its upstream doesn't have (or with none, on a branch of its own). */
  git?: { branch: string; changed: number; unpushed: number } | null;
  /** The home folder, said as ~ in the dialog's paths. */
  home?: string;
}

export type FolderMove =
  | { kind: "clean" | "work"; title: string; body: string; action: string; /** Start the lane again in a copy of its own there, as it had one here. */ copy: boolean }
  | { kind: "refused"; title: string; body: string };

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What moving would do, said as the dialog says it. Pure: the server gathers the facts (app.ts, /move-folder). */
export function planFolderMove(f: FolderMoveFacts): FolderMove {
  const title = `Move “${f.title}” to ${f.toName}?`;
  const refuse = (body: string): FolderMove => ({ kind: "refused", title: `“${f.title}” can't move to ${f.toName} now`, body });
  if (!f.agents || !f.cwd) return refuse("It has no coding agent working in a folder, so there's nothing to move.");
  if (f.agents > 1) return refuse(`It has ${f.agents} coding agents, each in its own folder. Moving them all at once isn't something Friday can do yet.`);
  if (f.running) return refuse(`${f.tool ?? "Its agent"} is working right now. Move it once it finishes, or stop it first.`);
  const home = f.copyOf ?? f.cwd;
  const home0 = f.home?.replace(/[\\/]+$/, "");
  const show = (p: string) => (home0 && p.startsWith(home0) && /^[\\/]/.test(p.slice(home0.length)) ? `~${p.slice(home0.length)}` : p);
  if (norm(home) === norm(f.to) || norm(f.cwd) === norm(f.to)) return refuse(`It already works in ${show(f.to)}.`);
  const to = show(f.to), cwd = show(f.cwd);
  const tool = f.tool ?? "Its coding agent";
  const copy = !!f.copyOf;
  const fresh = `${tool} starts a fresh conversation there, told what this thread has done so far; its history stays here.`;
  const there = copy ? `in a copy of its own made from ${to}` : `in ${to}`;
  const g = f.git;
  const work = copy || (!!g && (g.changed > 0 || g.unpushed > 0));
  if (!work) return { kind: "clean", title, body: `It works in ${to} from its next message. ${fresh}`, action: "Move", copy };
  const what = [g && g.changed ? plural(g.changed, "changed file") : "", g && g.unpushed ? `${plural(g.unpushed, "commit")} not pushed` : ""].filter(Boolean).join(" and ");
  const many = !!g && (g.changed > 1 || g.unpushed > 1 || (g.changed > 0 && g.unpushed > 0));
  const branch = g?.branch && g.branch !== "HEAD" ? ` on branch ${g.branch}` : "";
  const stays = copy ? `Its copy at ${cwd} stays as it is${branch}${what ? `, with its ${what}` : ""}.` : `Its ${what || "work"} ${many ? "stay" : "stays"}${branch} in ${cwd}.`;
  return { kind: "work", title, body: `${stays} Nothing is moved or deleted. It works ${there} from its next message. ${fresh}`, action: "Move", copy };
}
