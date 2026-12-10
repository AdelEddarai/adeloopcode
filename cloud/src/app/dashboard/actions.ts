"use server";

import { headers } from "next/headers";
import { and, eq, isNull } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { apiTokens, machines } from "@/lib/schema";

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
