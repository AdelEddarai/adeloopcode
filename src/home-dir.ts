import { existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Legacy names, adopted once at startup: a shell, systemd unit or launchd
 * plist written by an older ACode sets FRIDAY_* (FRIDAY_HOME, FRIDAY_SERVICE…);
 * copy each to its ACODE_* twin when the new name isn't set, so installs made
 * before the rename keep working untouched.
 */
export function adoptLegacyEnv(env: NodeJS.ProcessEnv = process.env): void {
  for (const k of Object.keys(env)) {
    if (!k.startsWith("FRIDAY_")) continue;
    const nu = "ACODE_" + k.slice("FRIDAY_".length);
    if (env[nu] === undefined && env[k] !== undefined) env[nu] = env[k];
  }
}

/**
 * The data home (~/.acode): ACODE_HOME when set (adoptLegacyEnv has already
 * folded a legacy FRIDAY_HOME into it at the entries), else ~/.acode — moving
 * an existing ~/.acode over on first sight, so an upgrade keeps every session
 * and setting exactly where the new name expects them. If the move fails
 * (locked, raced), the old folder is used rather than losing the data.
 */
export function acodeHome(
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
  exists: (p: string) => boolean = existsSync,
  move: (from: string, to: string) => void = renameSync,
): string {
  const set = env.ACODE_HOME || env.FRIDAY_HOME;
  if (set) return set;
  const modern = join(home, ".acode");
  const legacy = join(home, ".friday");
  if (!exists(modern) && exists(legacy)) {
    try {
      move(legacy, modern);
    } catch {
      /* raced or locked: fall through to whichever folder is there */
    }
  }
  return exists(modern) || !exists(legacy) ? modern : legacy;
}
