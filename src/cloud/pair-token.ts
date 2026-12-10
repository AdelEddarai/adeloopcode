import { createHmac, timingSafeEqual } from "node:crypto";
import type { Provider } from "../identity-types.js";

/**
 * ACode web session tickets (no-domain deploys).
 *
 * Without a custom domain the dashboard (…netlify.app / …workers.dev) and the
 * app (…onrender.com / a Worker) are different sites: browsers will not send
 * the dashboard's cookie to the app, so the auth proxy cannot ask the
 * dashboard who is signed in. Instead the phone pairs once with a short code
 * from the dashboard, and the proxy mints this ticket into its own first-party
 * cookie. Every later request is verified locally — no cross-site cookies, no
 * dashboard round trip per request.
 *
 * Format (must stay byte-identical to cloud/proxy/src/ticket.ts, which is the
 * WebCrypto twin; test/cloud-pair.test.ts asserts it):
 *   v1.<base64url(json)>.<hmac-sha256-hex of "v1.<base64url(json)>">
 * json = {"u":"<userId>","n":"<name>","e":"<email>","p":"<provider>","x":<expMs>}
 */
export interface TicketUser {
  id: string;
  name: string;
  email: string;
  provider?: Provider;
}

export interface Ticket {
  user: TicketUser;
  expiresAt: number;
}

const PROVIDERS = new Set<string>(["google", "github", "dev", "email"]);

/** Provider as it travels in the ticket: known values only, else email. */
export function ticketProvider(raw?: string): string {
  const p = (raw ?? "").trim().toLowerCase();
  return PROVIDERS.has(p) ? p : "email";
}

/** The exact JSON both implementations must produce (keys and order fixed). */
export function ticketJson(user: TicketUser, expiresAt: number): string {
  const js = (v: string) => JSON.stringify(v);
  return `{"u":${js(user.id)},"n":${js(user.name)},"e":${js(user.email)},"p":${js(ticketProvider(user.provider))},"x":${Math.floor(expiresAt)}}`;
}

const DEFAULTS = { ttlMs: 30 * 24 * 60 * 60_000 };

/** Mint a web session ticket (proxy side; also used by tests and tooling). */
export function signTicket(
  secret: string,
  user: TicketUser,
  ttlMs = DEFAULTS.ttlMs,
  now = Date.now(),
): string {
  const body = `v1.${Buffer.from(ticketJson(user, now + ttlMs), "utf8").toString("base64url")}`;
  const sig = createHmac("sha256", secret).update(body).digest("hex");
  return `${body}.${sig}`;
}

/** Verify a ticket: signature, shape and expiry. Anything off resolves to null. */
export function verifyTicket(secret: string, token: string, now = Date.now()): Ticket | null {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3 || parts[0] !== "v1" || !parts[1] || !/^[0-9a-f]{64}$/i.test(parts[2])) return null;

  const body = `v1.${parts[1]}`;
  const expected = createHmac("sha256", secret).update(body).digest("hex");
  const a = Buffer.from(parts[2].toLowerCase(), "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  let claims: { u?: unknown; n?: unknown; e?: unknown; p?: unknown; x?: unknown };
  try {
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as typeof claims;
  } catch {
    return null;
  }
  if (typeof claims.u !== "string" || !claims.u || typeof claims.x !== "number" || !Number.isFinite(claims.x)) return null;
  if (claims.x <= now) return null;

  return {
    user: {
      id: claims.u,
      name: typeof claims.n === "string" && claims.n ? claims.n : "You",
      email: typeof claims.e === "string" ? claims.e : "",
      provider: ticketProvider(typeof claims.p === "string" ? claims.p : undefined) as Provider,
    },
    expiresAt: claims.x,
  };
}
