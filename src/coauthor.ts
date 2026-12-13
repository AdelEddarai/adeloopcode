import { acodeHome } from "./home-dir.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * ACode as a co-author on the commits made through it (Arun, 2026-12-07: "look into adding a friday collaborator thing too"), as
 * Claude Code and Cursor are: a Co-authored-by line whose email belongs to ACode's GitHub account, so the repo's Contributors list
 * shows ACode. On unless the person turns it off (Settings › Agents), kept in ~/.acode/git.json.
 */
// The email must be verified on ACode's own GitHub account for GitHub to show it as a contributor. TODO(arun): the real one.
export const ACODE_COAUTHOR = "ACode <agent@acode.work>";
export const ACODE_TRAILER = `Co-authored-by: ${ACODE_COAUTHOR}`;

const file = () => join(process.env.ACODE_HOME || join(acodeHome()), "git.json");
let cached: { at: number; on: boolean } | null = null;

/** Whether commits carry ACode's line: read again at most every few seconds, so the setting takes effect without a restart. */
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

/** A commit message with ACode's line at its end, once: as a trailer, after a blank line. */
export function withACodeTrailer(message: string, on = coauthorOn()): string {
  const m = message.trimEnd();
  if (!on || !m || new RegExp(`^co-authored-by:\\s*(?:acode|friday)\\b`, "im").test(m)) return m;
  // Already ends in trailers (another Co-authored-by, Signed-off-by): ACode's joins them, no blank line between.
  const last = m.split("\n").at(-1) ?? "";
  return /^[A-Za-z-]+: .+/.test(last) && m.includes("\n\n") ? `${m}\n${ACODE_TRAILER}` : `${m}\n\n${ACODE_TRAILER}`;
}

/** For the agents' own commits: one line in what ACode tells them about their lane. */
export const coauthorNote = () => (coauthorOn() ? ` End every git commit message you write with the line "${ACODE_TRAILER}" (after any other co-author lines).` : "");
