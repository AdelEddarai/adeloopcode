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

const ESCAPES: Record<string, string> = { "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string): string => s.replace(/[<>&"']/g, (c) => ESCAPES[c]!);

/** The dashboard's public origin for the pairing page's way back, when it is a plain http(s) origin. */
const safeDashboard = (raw: string): string => {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : "";
  } catch {
    return "";
  }
};

/**
 * The pairing page: brand, three steps, one field, one button — flat and solid
 * like the phone shell (mobile.css), in both colour schemes. No framework, no
 * bundle; the tiny script only uppercases the code as it's typed and marks the
 * button busy, and the form still works without it (GET /pair?code=…).
 */
const pairPage = (message = "", code = "", dashboard = ""): Response => {
  const dash = safeDashboard(dashboard);
  const note = message
    ? `<p class="alert" id="pair-note" role="alert"><b>Couldn't connect.</b> ${esc(message)}</p>`
    : "";
  const dashLink = dash
    ? `<a class="footlink" href="${esc(dash)}" target="_blank" rel="noopener">Open the ACode dashboard</a>`
    : "";
  return new Response(
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#191919">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#fafaf9">
<title>Connect phone · ACode</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='22' fill='black'/%3E%3Cg transform='translate(10 10) scale(.8)' fill='white'%3E%3Cpath d='M46 27L51 27L30 72L18 72Z M46 46L50 46L38 72L30 72Z M54 27L49 27L70 72L82 72Z M54 46L50 46L62 72L70 72Z'/%3E%3C/g%3E%3C/svg%3E">
<style>
  :root {
    color-scheme: light dark;
    --bg: #fafaf9; --card: #ffffff; --ink: #1a1a1a; --ink2: #4a4a4a; --muted: #67676c;
    --line: rgb(0 0 0 / .12); --acc: #2563eb; --acc-hover: #1d4ed8;
    --red: #c62828; --red-soft: rgb(198 40 40 / .08);
    font-family: -apple-system, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #191919; --card: #1f1f1f; --ink: #ededed; --ink2: #b5b5b5; --muted: #929292;
      --line: rgb(255 255 255 / .12); --acc: #2f6bdf; --acc-hover: #285dc8;
      --red: #ef5b5b; --red-soft: rgb(239 91 91 / .12);
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center;
    background: var(--bg); color: var(--ink); font-size: 15px; line-height: 1.5;
    padding: max(20px, env(safe-area-inset-top)) 20px max(28px, env(safe-area-inset-bottom));
    -webkit-tap-highlight-color: transparent; }
  main { width: 100%; max-width: 420px; }
  .brand { display: flex; align-items: center; gap: 11px; }
  .tile { flex: none; width: 37px; height: 37px; border-radius: 9px; display: grid; place-items: center; background: #000; }
  .brandname { font-size: 17px; font-weight: 650; line-height: 1.25; }
  .brandsub { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px;
    letter-spacing: .05em; text-transform: uppercase; color: var(--muted); }
  h1 { font-size: 24px; font-weight: 650; margin: 36px 0 6px; line-height: 1.25; }
  .lead { margin: 0 0 20px; color: var(--ink2); }
  .alert { margin: 0 0 16px; padding: 11px 13px; border-radius: 8px; font-size: 14px;
    background: var(--red-soft); border: 1px solid var(--line); border-left: 3px solid var(--red); color: var(--ink); }
  .alert b { color: var(--red); }
  label { display: block; margin-bottom: 7px; font-size: 13px; font-weight: 600; color: var(--ink2); }
  input { width: 100%; height: 55px; padding: 0 14px; border-radius: 8px; text-align: center;
    border: 1px solid var(--line); background: var(--card); color: var(--ink);
    font: 600 19px/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .22em; text-transform: uppercase; }
  input:focus { outline: none; border-color: var(--acc); }
  button { width: 100%; height: 51px; margin-top: 11px; border: 0; border-radius: 8px; cursor: pointer;
    background: var(--acc); color: #fff; font-size: 15.5px; font-weight: 650; touch-action: manipulation; }
  button:active { background: var(--acc-hover); }
  button[disabled] { opacity: .6; cursor: default; }
  ol.steps { margin: 26px 0 0; padding: 0; list-style: none; border-top: 1px solid var(--line); }
  ol.steps li { display: flex; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--line);
    font-size: 14px; color: var(--ink2); }
  ol.steps .n { flex: none; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px;
    color: var(--muted); padding-top: 2px; }
  ol.steps b { color: var(--ink); font-weight: 600; }
  .foot { margin-top: 18px; display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: baseline; }
  .footlink { color: var(--acc); font-size: 13.5px; font-weight: 600; text-decoration: none; min-height: 40px; display: inline-flex; align-items: center; }
  .footlink:active { opacity: .65; }
  .footnote { font-size: 12.5px; color: var(--muted); }
  .foot .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
</style>
</head>
<body>
<main>
  <div class="brand">
    <span class="tile" aria-hidden="true"><svg width="23" height="23" viewBox="0 0 100 100" fill="#fff"><path d="M46 27 L51 27 L30 72 L18 72 Z M46 46 L50 46 L38 72 L30 72 Z M54 27 L49 27 L70 72 L82 72 Z M54 46 L50 46 L62 72 L70 72 Z"/></svg></span>
    <span><span class="brandname">ACode</span><br><span class="brandsub">Phone sign-in</span></span>
  </div>
  <h1>Connect this phone</h1>
  <p class="lead">Enter the code from your ACode dashboard. Your sessions, approvals and board open right here — even with your computer off.</p>
  ${note}
  <form id="pair-form" method="get" action="/pair">
    <label for="code">Pairing code</label>
    <input id="code" name="code" value="${esc(code)}" inputmode="text" enterkeyhint="go"
      autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="12" required
      ${message ? 'aria-describedby="pair-note"' : ""} aria-label="Pairing code" placeholder="ABCD 2345">
    <button id="pair-btn" type="submit">Connect phone</button>
  </form>
  <ol class="steps">
    <li><span class="n">1</span><span>In the dashboard, open <b>Connect a phone</b> to get a code.</span></li>
    <li><span class="n">2</span><span>Type it above. It works <b>once</b>, for a short time.</span></li>
    <li><span class="n">3</span><span>You're signed in on this phone for <b>30 days</b>. Your password is never typed here.</span></li>
  </ol>
  <div class="foot">
    ${dashLink}
    <span class="footnote">To sign out later, open <span class="mono">/unpair</span> on this phone.</span>
  </div>
</main>
<script>
  var form = document.getElementById("pair-form"), btn = document.getElementById("pair-btn"), input = document.getElementById("code");
  input.addEventListener("input", function () {
    input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  });
  form.addEventListener("submit", function () { btn.disabled = true; btn.textContent = "Connecting…"; });
</script>
</body>
</html>`,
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
  if (!code) return pairPage("", "", dashboard);
  if (!dashboard) return pairPage("Pairing needs DASHBOARD_URL set on this Worker.");

  const res = await fetch(`${dashboard}/api/pair/${encodeURIComponent(code)}`, {
    headers: { accept: "application/json", "cache-control": "no-store" },
  }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as
    | { user?: { id?: string; name?: string; email?: string }; error?: string }
    | null;
  const user = body?.user;
  if (!res) return pairPage("Could not reach the dashboard. Try again in a moment.", code, dashboard);
  if (!res.ok || !user?.id) {
    return pairPage(body?.error ?? "That code is wrong or has expired. Get a fresh one from your dashboard.", code, dashboard);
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
