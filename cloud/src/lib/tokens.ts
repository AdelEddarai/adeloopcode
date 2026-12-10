import { createHash, randomBytes } from "node:crypto";

/** Machine/API tokens (dashboard-issued, pasted once into the desktop app). */
export const TOKEN_PREFIX = "acode_live_";

/** Create a new plain token. Shown to the user once; only its hash is stored. */
export function generateToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

/** SHA-256 hex digest — the only form of a token that is ever persisted. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Display form for lists, e.g. "acode_live_AbC…". Safe to show: not the token itself. */
export function tokenDisplayPrefix(token: string): string {
  return token.slice(0, 16) + "…";
}
