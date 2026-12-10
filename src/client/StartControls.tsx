// What the new-session box calls each permission, and what each means: one set of words for the box's pill and the folder
// card's, so the two never say it differently (Friday Teams' StartControls.tsx, whose words these are). Teams also keeps the
// box's controls themselves here, shared with a channel's Start a session sheet and a task's "Hand to ▾"; the open-source
// edition has neither, so its controls stay in Code.tsx.
import type { EngineMode } from "../types.js";

/** The new-session box's last permission choice, on this computer. */
export const MODE_KEY = "friday.newSession.mode";
/** How the choice is named on the button and in the list. */
/**
 * Full access: everything unasked. A person's full mode is Full access: there is no Auto, held to the go-ahead list, between it and
 * Manual any more (Arun, 2026-11-30: "get rid of auto mode and only have full access"). Crew mates acting on their own keep the list.
 */
export const FULL_ACCESS = {
  name: "Full access",
  icon: "shield" as const,
  blurb: "Runs everything without asking: pushing, deploying, deleting, sending.",
};
export const MODE_NAME: Record<EngineMode, string> = { plan: "Read only", edits: "Edits", full: FULL_ACCESS.name };
/** Each permission's mark: reading only, editing, and Full access the shield (Code.tsx, ReachPill). */
export const MODE_ICON: Record<EngineMode, "eye" | "pencil" | "shield"> = { plan: "eye", edits: "pencil", full: "shield" };
export const MODE_BLURB: Record<EngineMode, string> = {
  plan: "Reads and proposes, and asks before it runs a command. Changes nothing.",
  edits: "Edits files, and asks before it runs a command.",
  full: FULL_ACCESS.blurb,
};
/** A permission kept from before Auto went: "bypass" (Full access) and "full" (Auto) are both Full access now. */
export const keptMode = (kept: string | null): EngineMode | null => (kept === "plan" || kept === "edits" ? kept : kept === "full" || kept === "bypass" ? "full" : null);
