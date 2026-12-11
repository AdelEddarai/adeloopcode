"use server";

import { headers } from "next/headers";
import { auth } from "@/lib/auth";

/** Revoke one signed-in session (never the current one). Owner-scoped by Better Auth itself. */
export async function revokeOneSession(formData: FormData): Promise<void> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return;

  const token = String(formData.get("token") ?? "");
  if (!token || token === session.session.token) return;

  await auth.api.revokeSession({ headers: await headers(), body: { token } }).catch(() => {});
}

/** Sign out everywhere else; this device stays signed in (Better Auth revokeSessions). */
export async function revokeOtherSessions(): Promise<void> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return;

  await auth.api.revokeSessions({ headers: await headers() }).catch(() => {});
}
