import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { MachineTokenVerifier, VerifiedMachine } from "./links.js";

/**
 * Dev bridge for machine-token verification (M2b): a JSON file of
 * { tokenHash, userId, userName, machineId, machineName?, revoked? } entries
 * — the same SHA-256 hashing the dashboard uses (cloud/src/lib/tokens.ts),
 * so a token issued there verifies here unchanged. Production replaces this
 * with a Supabase lookup by tokenHash; the registry only sees the verdict.
 */
export interface TokenFileEntry {
  tokenHash: string;
  userId: string;
  userName: string;
  machineId: string;
  machineName?: string;
  revoked?: boolean;
}

/** SHA-256 hex — must stay identical to the dashboard's hashToken. */
export function hashMachineToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The file entry for a plain token (dev scripts/tests mint entries with this). */
export function tokenFileEntry(token: string, machine: Omit<TokenFileEntry, "tokenHash">): TokenFileEntry {
  return { ...machine, tokenHash: hashMachineToken(token) };
}

export function fileTokenVerifier(path: string): MachineTokenVerifier {
  return async (token: string): Promise<VerifiedMachine | null> => {
    let entries: TokenFileEntry[];
    try {
      entries = JSON.parse(readFileSync(path, "utf8")) as TokenFileEntry[];
    } catch {
      return null;
    }
    if (!Array.isArray(entries)) return null;
    const hash = hashMachineToken(token);
    const found = entries.find((e) => e && e.tokenHash === hash && !e.revoked);
    if (!found?.userId || !found.machineId) return null;
    return {
      userId: found.userId,
      userName: found.userName || "You",
      machineId: found.machineId,
      machineName: found.machineName,
    };
  };
}
