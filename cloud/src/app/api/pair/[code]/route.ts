import { createHash } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { pairingCodes, user } from "@/lib/schema";

/**
 * Trades a pairing code for the account it belongs to (called by the auth
 * proxy, not by a browser). Codes are single-use: the update claims the row
 * atomically, so two phones racing the same code get exactly one session.
 *
 * No session cookie is needed here — that is the point: on a no-domain deploy
 * the phone cannot bring the dashboard's cookie to the app origin.
 */
export const dynamic = "force-dynamic";

const hash = (code: string): string => createHash("sha256").update(code).digest("hex");

export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  if (!db) return Response.json({ error: "No database configured" }, { status: 503 });

  const { code } = await ctx.params;
  const clean = String(code ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (clean.length < 6 || clean.length > 12) return Response.json({ error: "Invalid code" }, { status: 400 });

  const claimed = await db
    .update(pairingCodes)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(pairingCodes.codeHash, hash(clean)),
        isNull(pairingCodes.usedAt),
        gt(pairingCodes.expiresAt, new Date()),
      ),
    )
    .returning({ userId: pairingCodes.userId });

  const row = claimed[0];
  if (!row) return Response.json({ error: "Invalid or expired code" }, { status: 404 });

  const found = (
    await db
      .select({ id: user.id, name: user.name, email: user.email })
      .from(user)
      .where(eq(user.id, row.userId))
  )[0];
  if (!found) return Response.json({ error: "Invalid or expired code" }, { status: 404 });

  return Response.json({ user: found }, { headers: { "cache-control": "no-store" } });
}
