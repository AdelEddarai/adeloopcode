/**
 * Whether a session runs freehand (freehand.ts), apart from the rest so the app's page can ask it without the server's modules.
 */
import type { SessionOptions } from "./types.js";

type Opts = Pick<SessionOptions, "team" | "work" | "manager" | "byCaptain"> & { freehand?: boolean };

/**
 * Whether a session runs its coding tools freehand: its own switch when it has been set, else the person's default (Settings ›
 * Agents › Freehand). Only coding sessions: a crew's room and a Work session never do, and a Captain's own sessions take the default
 * only when switched on one by one, since a Captain's word is how their work starts.
 */
export function freehandOf(options: Partial<Opts> | undefined, byDefault = false): boolean {
  if (!options || options.team || options.work) return false;
  if (typeof options.freehand === "boolean") return options.freehand;
  if (options.manager || options.byCaptain) return false;
  return byDefault;
}
