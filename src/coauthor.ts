import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Friday as a co-author on the commits made through it (Arun, 2026-12-07: "look into adding a friday collaborator thing too"), as
 * Claude Code and Cursor are: a Co-authored-by line whose email belongs to Friday's GitHub account, so the repo's Contributors list
 * shows Friday. On unless the person turns it off (Settings › Agents), kept in ~/.friday/git.json.
 */
// The email must be verified on Friday's own GitHub account for GitHub to show it as a contributor. TODO(arun): the real one.
export const FRIDAY_COAUTHOR = "Friday <agent@tryfridaywork.com>";
export const FRIDAY_TRAILER = `Co-authored-by: ${FRIDAY_COAUTHOR}`;

const file = () => join(process.env.FRIDAY_HOME || join(homedir(), ".friday"), "git.json");
let cached: { at: number; on: boolean } | null = null;

/** Whether commits carry Friday's line: read again at most every few seconds, so the setting takes effect without a restart. */
export function coauthorOn(now = Date.now()): boolean {
  if (cached && now - cached.at < 5_000) return cached.on;
  let on = true;
  try {
    on = (JSON.parse(readFileSync(file(), "utf8")) as { coauthor?: boolean }).coauthor !== false;
  } catch {
    // No file yet: on.
  }
  cached = { at: now, on };
  return on;
}
export const forgetCoauthor = () => void (cached = null);
export const coauthorFile = file;

/** A commit message with Friday's line at its end, once: as a trailer, after a blank line. */
export function withFridayTrailer(message: string, on = coauthorOn()): string {
  const m = message.trimEnd();
  if (!on || !m || new RegExp(`^co-authored-by:\\s*friday\\b`, "im").test(m)) return m;
  // Already ends in trailers (another Co-authored-by, Signed-off-by): Friday's joins them, no blank line between.
  const last = m.split("\n").at(-1) ?? "";
  return /^[A-Za-z-]+: .+/.test(last) && m.includes("\n\n") ? `${m}\n${FRIDAY_TRAILER}` : `${m}\n\n${FRIDAY_TRAILER}`;
}

/** For the agents' own commits: one line in what Friday tells them about their lane. */
export const coauthorNote = () => (coauthorOn() ? ` End every git commit message you write with the line "${FRIDAY_TRAILER}" (after any other co-author lines).` : "");
