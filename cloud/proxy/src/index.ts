import { signProxyHeaders } from "./sign.js";

/**
 * ACode auth proxy (Cloudflare Worker, deploy later with Wrangler — an
 * install step for the owner, see deploy/acode-brain/README.md).
 *
 * Sits on the brain's public hostname (e.g. app.acode.example) in front of
 * the ACode brain (BRAIN_URL, never public):
 *   1. Drops any client-supplied x-acode-* headers (anti-spoofing).
 *   2. Asks the dashboard for the Better Auth session (cookie forwarded).
 *   3. No session → 401 for /api/*, redirect to dashboard sign-in otherwise.
 *   4. Signs identity headers with ACODE_CLOUD_SECRET (shared with the brain,
 *      src/cloud/proxy-auth.ts) and forwards the request untouched otherwise.
 */
export interface ProxyEnv {
  /** Dashboard origin, e.g. https://acode.example (no trailing slash needed). */
  DASHBOARD_URL: string;
  /** Brain origin, e.g. http://127.0.0.1:8080 on the same VM (never public). */
  BRAIN_URL: string;
  /** Shared HMAC secret (same value as the brain's ACODE_CLOUD_SECRET). */
  ACODE_CLOUD_SECRET: string;
}

function unauthenticated(request: Request, dashboard: string): Response {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) {
    return Response.json({ error: "Sign in required" }, { status: 401 });
  }
  return Response.redirect(`${dashboard}/sign-in`, 302);
}

export default {
  async fetch(request: Request, env: ProxyEnv): Promise<Response> {
    const dashboard = env.DASHBOARD_URL.replace(/\/$/, "");

    const sessionRes = await fetch(`${dashboard}/api/auth/get-session`, {
      headers: { cookie: request.headers.get("cookie") ?? "" },
    }).catch(() => null);
    const body = (await sessionRes?.json().catch(() => null)) as {
      user?: { id?: string; name?: string; email?: string };
    } | null;
    const user = body?.user;
    if (!sessionRes?.ok || !user?.id) return unauthenticated(request, dashboard);

    const headers = new Headers(request.headers);
    for (const key of [...headers.keys()]) {
      if (key.startsWith("x-acode-")) headers.delete(key);
    }
    const signed = await signProxyHeaders(env.ACODE_CLOUD_SECRET, {
      id: user.id,
      name: user.name ?? "You",
      email: user.email ?? "",
    });
    for (const [name, value] of Object.entries(signed)) headers.set(name, value);

    const inUrl = new URL(request.url);
    const target = new URL(inUrl.pathname + inUrl.search, env.BRAIN_URL);
    const method = request.method.toUpperCase();
    return fetch(target, {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : request.body,
      redirect: "manual",
    });
  },
};
