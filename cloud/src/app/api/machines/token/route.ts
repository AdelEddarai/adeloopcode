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
 * Body (optional JSON): { name?: string }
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

  const body = (await req.json().catch(() => ({}))) as { name?: unknown };
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 80)
      : "My computer";

  const token = generateToken();
  const id = randomUUID();
  await db.insert(apiTokens).values({
    id,
    userId: session.user.id,
    name,
    tokenHash: hashToken(token),
    tokenPrefix: tokenDisplayPrefix(token),
  });

  return NextResponse.json({ id, token, name }, { status: 201 });
}
