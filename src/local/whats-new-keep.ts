import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * What's new after an update, kept beside the data rather than in the page (Arun, 2026-12-01: "enforce the whats new modal after
 * updating please because sometimes it is hidden after updating"). The page used to keep the last version it ran in its own storage
 * and wrote it on every start, so a start that never showed the sheet (a reload as the update landed, the welcome still up, the
 * window shut too soon) said "already on this version" and the notes never came; and page storage belongs to an address, which
 * changes with the port. Here: the release this data first ran under, written once, and the notes last put away, written only when
 * the person closes the sheet. The sheet is due while the notes are newer than both (client/whats-new.ts whatsNewDue).
 */
export interface WhatsNewKept {
  /** The release this data first ran under, or "older" for data from before this was kept (it ran some earlier release). */
  first: string;
  /** The release whose notes were last put away, or null. */
  shown: string | null;
}

/** A version as its release is tagged: 0.4.9-mine.202612011923 is 0.4.9. */
const releaseOf = (v: string) => v.trim().replace(/^v/, "").replace(/[-+].*$/, "");

/** Read as Friday starts: made with this release as the first when the data is new, "older" when the data was here already. */
export function keepWhatsNew(file: string, version: string, dataWasHere: boolean): WhatsNewKept {
  const had = readKept(file);
  if (had) return had;
  const kept: WhatsNewKept = { first: dataWasHere ? "older" : releaseOf(version), shown: null };
  write(file, kept);
  return kept;
}

export function readKept(file: string): WhatsNewKept | null {
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as Partial<WhatsNewKept>;
    return typeof v.first === "string" && v.first ? { first: v.first, shown: typeof v.shown === "string" ? v.shown : null } : null;
  } catch {
    return null;
  }
}

/** The sheet put away for these notes. */
export function keptShown(file: string, notes: string): WhatsNewKept | null {
  const had = readKept(file);
  if (!had) return null;
  const now = { ...had, shown: releaseOf(notes) };
  write(file, now);
  return now;
}

function write(file: string, v: WhatsNewKept): void {
  try {
    if (existsSync(path.dirname(file))) writeFileSync(file, JSON.stringify(v), { mode: 0o600 });
  } catch {
    // A read-only folder: the page's own record still holds.
  }
}
