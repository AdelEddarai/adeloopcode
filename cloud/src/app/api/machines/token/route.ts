import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { apiTokens } from "@/lib/schema";
import { generateToken, hashToken, tokenDisplayPrefix } from "@/lib/tokens";

/**
 * POST /api/machines/token — issue a machine token for the signed-in user.
 * Returns the plain token ONCE; only its SHA-256 hash is stored.
 * Body (optional JSON): { name?: string, expiresInDays?: number }
 * expiresInDays 1..3650 sets an expiry (after which the token never
 * verifies again); absent/invalid means the token never expires.
 */
export async function POST(req: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }
  if (!db) {
    return NextResponse.json(
      { error: "Database not configured. Set DATABASE_URL (see README.md)." },
      { status: 503 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as { name?: unknown; expiresInDays?: unknown };
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 80)
      : "My computer";
  const days =
    typeof body.expiresInDays === "number" && Number.isFinite(body.expiresInDays) && body.expiresInDays >= 1 && body.expiresInDays <= 3650
      ? Math.floor(body.expiresInDays)
      : null;
  const expiresAt = days ? new Date(Date.now() + days * 86_400_000) : null;

  const token = generateToken();
  const id = randomUUID();
  await db.insert(apiTokens).values({
    id,
    userId: session.user.id,
    name,
    tokenHash: hashToken(token),
    tokenPrefix: tokenDisplayPrefix(token),
    expiresAt,
  });

  return NextResponse.json({ id, token, name, expiresAt: expiresAt?.toISOString() ?? null }, { status: 201 });
}
