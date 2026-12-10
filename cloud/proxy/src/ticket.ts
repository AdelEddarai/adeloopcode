/**
 * Web session tickets for the ACode auth proxy — WebCrypto twin of
 * src/cloud/pair-token.ts (root app, Node crypto). The format must stay
 * byte-identical: `v1.<base64url(json)>.<hmac-sha256-hex>`, json =
 * {"u","n","e","p","x"} with fixed key order. test/cloud-pair.test.ts
 * asserts both implementations produce the same ticket.
 *
 * Why tickets at all: on a no-domain deploy the dashboard and the app are
 * different sites, so the browser never sends the dashboard cookie to the app.
 * The phone pairs once with a short code, and this cookie keeps it signed in.
 */
export interface TicketUser {
  id: string;
  name: string;
  email: string;
  provider?: string;
}

export interface Ticket {
  user: TicketUser;
  expiresAt: number;
}

const PROVIDERS = new Set(["google", "github", "dev", "email"]);

export function ticketProvider(raw?: string): string {
  const p = (raw ?? "").trim().toLowerCase();
  return PROVIDERS.has(p) ? p : "email";
}

/** The exact JSON both implementations must produce (keys and order fixed). */
export function ticketJson(user: TicketUser, expiresAt: number): string {
  const js = (v: string) => JSON.stringify(v);
  return `{"u":${js(user.id)},"n":${js(user.name)},"e":${js(user.email)},"p":${js(ticketProvider(user.provider))},"x":${Math.floor(expiresAt)}}`;
}

const b64url = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromB64url = (text: string): string => {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
};

const hmacHex = async (secret: string, message: string): Promise<string> => {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

/** Same-time-safe comparison, in constant time over equal-length hex strings. */
const sameHex = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

export async function mintTicket(
  secret: string,
  user: TicketUser,
  ttlMs = 30 * 24 * 60 * 60_000,
  now = Date.now(),
): Promise<string> {
  const body = `v1.${b64url(ticketJson(user, now + ttlMs))}`;
  return `${body}.${await hmacHex(secret, body)}`;
}

export async function verifyTicket(secret: string, token: string, now = Date.now()): Promise<Ticket | null> {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3 || parts[0] !== "v1" || !parts[1] || !/^[0-9a-f]{64}$/i.test(parts[2])) return null;

  const body = `v1.${parts[1]}`;
  if (!sameHex(parts[2].toLowerCase(), await hmacHex(secret, body))) return null;

  let claims: { u?: unknown; n?: unknown; e?: unknown; p?: unknown; x?: unknown };
  try {
    claims = JSON.parse(fromB64url(parts[1])) as typeof claims;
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
      provider: ticketProvider(typeof claims.p === "string" ? claims.p : undefined),
    },
    expiresAt: claims.x,
  };
}
