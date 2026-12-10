"use server";

import { headers } from "next/headers";
import { and, eq, isNull } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { apiTokens } from "@/lib/schema";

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
