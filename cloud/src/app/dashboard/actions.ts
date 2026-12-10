"use server";

import { headers } from "next/headers";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, isNull, lt } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { apiTokens, machines, pairingCodes } from "@/lib/schema";

/** Unambiguous alphabet (no 0/O/1/I/L): easy to read from a screen and type on a phone. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_MINUTES = 10;

/** A fresh pairing code: 8 characters, single use, good for ten minutes. */
const makeCode = (): string => {
  let code = "";
  for (const byte of randomBytes(8)) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return code;
};

/**
 * Mint a single-use pairing code for the signed-in account.
 * The phone types it at the app's own origin (`/pair`), which trades it for a
 * session cookie there — the only way to sign in when the dashboard and the
 * app are on different free hosts (no custom domain). Codes are stored hashed.
 */
export async function createPairCode(): Promise<{ code: string; expiresAt: string; minutes: number } | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || !db) return null;

  // Keep the table small: this account's expired codes are useless.
  await db
    .delete(pairingCodes)
    .where(and(eq(pairingCodes.userId, session.user.id), lt(pairingCodes.expiresAt, new Date())));

  const code = makeCode();
  const expiresAt = new Date(Date.now() + CODE_MINUTES * 60_000);
  await db.insert(pairingCodes).values({
    id: randomUUID(),
    userId: session.user.id,
    codeHash: createHash("sha256").update(code).digest("hex"),
    expiresAt,
  });
  return { code, expiresAt: expiresAt.toISOString(), minutes: CODE_MINUTES };
}

/**
 * Revoke a machine token (owner only, idempotent).
 * The linked machine stops authenticating as soon as it next checks in.
 */
export async function revokeToken(formData: FormData): Promise<void> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || !db) return;

  const id = String(formData.get("id") ?? "");
  if (!id) return;

  await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(apiTokens.id, id),
        eq(apiTokens.userId, session.user.id),
        isNull(apiTokens.revokedAt),
      ),
    );
}

/** Revoke every active token of the signed-in user (disconnect all machines at next check-in). */
export async function revokeAllTokens(): Promise<void> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || !db) return;

  await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.userId, session.user.id), isNull(apiTokens.revokedAt)));
}

/**
 * Delete a connected computer (owner only) and revoke the token it minted
 * from, so the machine cannot quietly re-register on its next connect.
 */
export async function deleteMachine(formData: FormData): Promise<void> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session || !db) return;

  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const rows = await db
    .select()
    .from(machines)
    .where(and(eq(machines.id, id), eq(machines.userId, session.user.id)));
  const machine = rows[0];
  if (!machine) return;

  await db.delete(machines).where(eq(machines.id, machine.id));
  if (machine.apiTokenId) {
    await db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.id, machine.apiTokenId), eq(apiTokens.userId, session.user.id)));
  }
}
