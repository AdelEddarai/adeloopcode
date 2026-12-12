import { signProxyHeaders } from "./sign.js";
import { mintTicket, verifyTicket, type TicketUser } from "./ticket.js";

/**
 * ACode auth proxy (Cloudflare Worker — free plan, no custom domain needed;
 * deploy with Wrangler, see deploy/free-no-cards.md).
 *
 * Sits on the app's public hostname in front of the ACode brain (BRAIN_URL,
 * never public):
 *   1. Drops any client-supplied x-acode-* headers (anti-spoofing).
 *   2. Who is this? Two ways, in order:
 *      a. `acode_web` cookie — a signed session ticket this Worker minted
 *         after the phone paired. Works across sites, so it is the only path
 *         that works without a custom domain.
 *      b. The dashboard's own Better Auth cookie, asked of
 *         `${DASHBOARD_URL}/api/auth/get-session` — only meaningful when the
 *         dashboard and app share a domain (or on localhost).
 *   3. No identity → 401 for /api/*, else the pairing page (`/pair`).
 *   4. Signs identity headers with ACODE_CLOUD_SECRET (shared with the brain,
 *      src/cloud/proxy-auth.ts) and forwards the request untouched otherwise.
 *
 * Pairing: the dashboard shows a short single-use code; the phone opens
 * `${APP_URL}/pair`, types it, and the Worker trades it at
 * `${DASHBOARD_URL}/api/pair/<code>` for a ticket. No cross-site cookies.
 */
export interface ProxyEnv {
  /** Dashboard origin, e.g. https://acode-dash.netlify.app (no trailing slash needed). */
  DASHBOARD_URL: string;
  /** Brain origin, e.g. http://127.0.0.1:8080 on the same VM (never public). */
  BRAIN_URL: string;
  /** Shared HMAC secret (same value as the brain's ACODE_CLOUD_SECRET). */
  ACODE_CLOUD_SECRET: string;
  /** Days a paired phone stays signed in (default 30). */
  ACODE_TICKET_DAYS?: string;
}

const COOKIE = "acode_web";
const DEFAULT_DAYS = 30;

/** The phone's service worker (served at /sw.js on the app origin): shows pushes, opens the session on tap. */
const SW_SOURCE = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let data = { title: "ACode", body: "Something needs you", url: "/" };
  try { data = Object.assign(data, e.data.json()); } catch (err) {}
  e.waitUntil(self.registration.showNotification(data.title, { body: data.body, icon: "/favicon.svg", data: { url: data.url } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    for (const c of cs) { if ("navigate" in c) { c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
`;

const cookieValue = (request: Request, name: string): string | null => {
  const raw = request.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
};

const redirect = (location: string, headers: Record<string, string> = {}): Response =>
  new Response(null, { status: 302, headers: { location, ...headers } });

const ticketDays = (env: ProxyEnv): number => {
  const n = Number(env.ACODE_TICKET_DAYS);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 365) : DEFAULT_DAYS;
};

const sessionCookie = (ticket: string, days: number, secure: boolean): string =>
  `${COOKIE}=${encodeURIComponent(ticket)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86_400}` +
  (secure ? "; Secure" : "");

/** The pairing page: one field, one button. No framework, no bundle. */
const pairPage = (message = ""): Response => {
  const note = message
    ? `<p class="note" role="alert">${message.replace(/[<>&"]/g, "")}</p>`
    : `<p class="hint">In the ACode dashboard, press “Connect a phone” to get a code.</p>`;
  return new Response(
    `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pair your phone · ACode</title>
<style>
  :root { color-scheme: dark light }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
    font: 16px/1.5 system-ui, -apple-system, Segoe UI, sans-serif;
    background: #0a0a0a; color: #fafafa; padding: 24px }
  main { width: 100%; max-width: 380px }
  h1 { font-size: 24px; margin: 0 0 8px }
  p { margin: 0 0 20px; color: #a1a1aa }
  input { width: 100%; box-sizing: border-box; padding: 16px; border-radius: 14px;
    border: 1px solid #3f3f46; background: transparent; color: inherit;
    font: 600 22px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
    letter-spacing: .28em; text-transform: uppercase; text-align: center }
  input:focus { outline: none; border-color: #fafafa }
  button { width: 100%; margin-top: 12px; padding: 15px; border: 0; border-radius: 999px;
    background: #fafafa; color: #0a0a0a; font-weight: 600; font-size: 16px }
  .note { margin: 0 0 16px; padding: 12px 14px; border-radius: 12px;
    background: #450a0a; color: #fca5a5 }
  .hint { font-size: 14px }
</style>
<main>
  <h1>Pair your phone</h1>
  ${note}
  <form method="get" action="/pair">
    <input name="code" inputmode="text" autocomplete="one-time-code"
      autocapitalize="characters" spellcheck="false" maxlength="12" required
      aria-label="Pairing code" placeholder="ABCD2345">
    <button type="submit">Connect</button>
  </form>
</main>`,
    { status: message ? 400 : 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
};

/** Ask the dashboard's Better Auth session (only works when cookies are shared). */
const dashboardUser = async (dashboard: string, request: Request): Promise<TicketUser | null> => {
  if (!dashboard) return null;
  const res = await fetch(`${dashboard}/api/auth/get-session`, {
    headers: { cookie: request.headers.get("cookie") ?? "" },
  }).catch(() => null);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as { user?: { id?: string; name?: string; email?: string } } | null;
  const user = body?.user;
  return user?.id ? { id: user.id, name: user.name ?? "You", email: user.email ?? "" } : null;
};

/** Trade a pairing code for a long-lived ticket (single use, decided by the dashboard). */
const pair = async (request: Request, url: URL, env: ProxyEnv, dashboard: string): Promise<Response> => {
  const code = (url.searchParams.get("code") ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (!code) return pairPage();
  if (!dashboard) return pairPage("Pairing needs DASHBOARD_URL set on this Worker.");

  const res = await fetch(`${dashboard}/api/pair/${encodeURIComponent(code)}`, {
    headers: { accept: "application/json", "cache-control": "no-store" },
  }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as
    | { user?: { id?: string; name?: string; email?: string }; error?: string }
    | null;
  const user = body?.user;
  if (!res) return pairPage("Could not reach the dashboard. Try again in a moment.");
  if (!res.ok || !user?.id) {
    return pairPage(body?.error ?? "That code is wrong or has expired. Get a fresh one from your dashboard.");
  }

  const days = ticketDays(env);
  const ticket = await mintTicket(
    env.ACODE_CLOUD_SECRET,
    { id: user.id, name: user.name ?? "You", email: user.email ?? "" },
    days * 86_400_000,
  );
  return redirect("/", { "set-cookie": sessionCookie(ticket, days, url.protocol === "https:") });
};

export default {
  async fetch(request: Request, env: ProxyEnv): Promise<Response> {
    const dashboard = (env.DASHBOARD_URL ?? "").replace(/\/$/, "");
    const url = new URL(request.url);

    if (url.pathname === "/pair") return pair(request, url, env, dashboard);
    if (url.pathname === "/unpair") {
      return redirect("/", { "set-cookie": sessionCookie("", 0, url.protocol === "https:") });
    }
    if (url.pathname === "/sw.js") {
      return new Response(SW_SOURCE, { headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" } });
    }

    // A linked machine (src/local/cloud-link.ts on the desktop) dials /link
    // with its machine token in the query — not a browser session, so no
    // ticket or dashboard cookie. Forward it untouched (spoofed x-acode-*
    // are still stripped below, the machine-token header itself exempted);
    // the brain verifies the token itself. The same passthrough carries a
    // linked desktop's ready-model completions (x-acode-machine-token).
    const machineLink = url.pathname === "/link" || !!request.headers.get("x-acode-machine-token");

    // Who is asking: our own ticket first (works across sites), then the
    // dashboard's cookie (same-domain setups only).
    const ticket = cookieValue(request, COOKIE);
    const user = (ticket ? (await verifyTicket(env.ACODE_CLOUD_SECRET, ticket))?.user : null) ?? (await dashboardUser(dashboard, request));

    if (!user && !machineLink) {
      if (url.pathname.startsWith("/api/")) return Response.json({ error: "Sign in required" }, { status: 401 });
      return redirect("/pair");
    }

    const headers = new Headers(request.headers);
    for (const key of [...headers.keys()]) {
      if (key.startsWith("x-acode-") && key !== "x-acode-machine-token") headers.delete(key);
    }
    if (!machineLink && user) {
      const signed = await signProxyHeaders(env.ACODE_CLOUD_SECRET, user);
      for (const [name, value] of Object.entries(signed)) headers.set(name, value);
    }

    const target = new URL(url.pathname + url.search, env.BRAIN_URL);
    const method = request.method.toUpperCase();

    // A machine's link and the phone's live updates are WebSockets: Workers
    // need the upgraded socket handed back explicitly, not the response body.
    if ((request.headers.get("upgrade") ?? "").toLowerCase() === "websocket") {
      const res = await fetch(target, { headers });
      const socket = (res as Response & { webSocket?: unknown }).webSocket;
      if (!socket) return new Response("The brain did not accept the connection.", { status: 502 });
      return new Response(null, { status: 101, webSocket: socket } as ResponseInit);
    }

    return fetch(target, {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : request.body,
      redirect: "manual",
    });
  },
};
