/**
 * Context switches without the cost (spec 26 item 9; Arun, 2026-12-09: "make this built and designed for… people in teams"). Park a
 * task: its chat, branch, folder and agent stay exactly as they are, what you had half-typed is kept with it, and it waits on Home.
 * Fix the urgent thing in a fresh copy (the parked work's uncommitted changes are never under it), then Resume: the chat opens, your
 * words are back in the box, and one quiet line offers to have the agent say where things stood and carry on.
 *
 * Nothing is stopped or sent by parking: an agent mid-turn finishes its turn, and the carry-on is a press. Pure: the record lives on
 * the chat's recents row (storage.ts RecentSession.park), shared by the main window and the ⌘⇧Space box.
 */

export interface Park {
  at: number;
  /** The branch and folder it was on, as the recents row had them. */
  branch?: string;
  path?: string;
  /** It works in a copy of its own (a worktree), so the folder itself is free. */
  worktree?: boolean;
  /** The words left in its box, kept in case the box's own draft is lost. */
  draft?: string;
}

/** Back from parked: set on Resume, read by the chat's line, gone after it is answered or an hour. */
export interface Back {
  at: number;
  parkedAt: number;
  branch?: string;
}

type Row = { sid: string; title: string; alias?: string; invite: string; repos?: { path?: string; branch?: string; worktree?: boolean; cwd?: string }[]; park?: Park; back?: Back };

/** The record for a chat parked now. */
export function parkOf(r: Row, draft: string, now = Date.now()): Park {
  const repo = r.repos?.[0];
  const d = draft.trim();
  return { at: now, ...(repo?.branch ? { branch: repo.branch } : {}), ...(repo?.path ? { path: repo.path } : {}), ...(repo?.worktree ? { worktree: true } : {}), ...(d ? { draft: d.slice(0, 8000) } : {}) };
}

/** Parked chats, the most recently parked first. */
export const parkedOf = <T extends Row>(rows: T[]): T[] => rows.filter((r) => r.park).sort((a, b) => b.park!.at - a.park!.at);

const since = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
};

/** The one muted line under a parked chat's title: "Parked 2 h ago · fix/refunds · a draft kept". */
export function parkedLine(p: Park, now = Date.now()): string {
  return [`Parked ${since(now - p.at)}`, p.branch, p.draft ? "your draft kept" : ""].filter(Boolean).join(" · ");
}

/**
 * A park that keeps a folder from being stood in: a parked chat that works in the folder itself (not a copy) has its uncommitted
 * work there. A new start in that folder then goes in a copy of its own, so the parked work stays exactly as it was.
 */
export function parkedIn<T extends Row>(rows: T[], folder: string | undefined | null): T | undefined {
  if (!folder) return undefined;
  const n = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return rows.find((r) => r.park && !r.park.worktree && r.park.path && n(r.park.path) === n(folder));
}

/** Resume: the row's park cleared, and the back line set. */
export function resumed<T extends Row>(r: T, now = Date.now()): T & { back?: Back } {
  const { park, ...rest } = r;
  return { ...rest, ...(park ? { back: { at: now, parkedAt: park.at, ...(park.branch ? { branch: park.branch } : {}) } } : {}) } as T & { back?: Back };
}

/** The back line shows for an hour after Resume, until answered. */
export const showBack = (b: Back | undefined, now = Date.now()): boolean => !!b && now - b.at < 3_600_000;

/** What Carry on sends: the agent says where things stood, then carries on from there, on the same branch. */
export function carryOnText(b: Back): string {
  return `I'm back on this after a break${b.branch ? ` (we're on ${b.branch})` : ""}. In two or three lines, say where things stand: what's done, what's half done, and the next step. Then carry on from exactly there.`;
}
