import { createHmac, timingSafeEqual } from "node:crypto";
import type http from "node:http";
import type { Account, Provider } from "../identity-types.js";

/**
 * Who a cloud request is for (ACode M2): the auth proxy in front of the brain
 * (dashboard session check — Cloudflare Worker or reverse proxy, see
 * cloud/README.md) signs these headers with ACODE_CLOUD_SECRET; the brain
 * verifies and turns them into the Account every route scopes by. Direct
 * browser calls without a valid signature resolve to nobody (routes refuse).
 *
 * Header values name/email are encodeURIComponent'd by the signer.
 */
export interface ProxyUser {
  id: string;
  name: string;
  email: string;
  provider?: Provider;
}

const PROVIDERS = new Set<string>(["google", "github", "dev", "email"]);

function payload(ts: number, u: { id: string; name: string; email: string; provider: string }): string {
  return `${ts}\n${u.id}\n${u.name}\n${u.email}\n${u.provider}`;
}

/** Sign the proxy identity headers (auth proxy side; also used by tests). */
export function signProxyHeaders(secret: string, user: ProxyUser, now = Date.now()): Record<string, string> {
  const provider = user.provider && PROVIDERS.has(user.provider) ? user.provider : "email";
  const ts = String(now);
  const sig = createHmac("sha256", secret).update(payload(now, { ...user, provider })).digest("hex");
  return {
    "x-acode-user-id": user.id,
    "x-acode-user-name": encodeURIComponent(user.name),
    "x-acode-user-email": encodeURIComponent(user.email),
    "x-acode-provider": provider,
    "x-acode-ts": ts,
    "x-acode-sig": sig,
  };
}

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? (v[0] ?? "") : (v ?? ""));

const decode = (v: string): string => {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};

/** An `identity` for createApp: the signed-in account from verified proxy headers, else null. */
export function proxyIdentity(
  secret: string,
  maxAgeMs = 60_000,
): (req: http.IncomingMessage) => Promise<Account | null> {
  return async (req) => {
    const h = req.headers;
    const id = first(h["x-acode-user-id"]).trim();
    const ts = Number(first(h["x-acode-ts"]));
    const sig = first(h["x-acode-sig"]).trim().toLowerCase();
    if (!id || !sig || !Number.isFinite(ts) || Math.abs(Date.now() - ts) > maxAgeMs) return null;

    const providerRaw = first(h["x-acode-provider"]).trim().toLowerCase();
    const provider: Provider = PROVIDERS.has(providerRaw) ? (providerRaw as Provider) : "email";
    const name = decode(first(h["x-acode-user-name"])).trim();
    const email = decode(first(h["x-acode-user-email"])).trim();

    const expected = createHmac("sha256", secret).update(payload(ts, { id, name, email, provider })).digest("hex");
    const a = Buffer.from(sig, "hex");
    const b = Buffer.from(expected, "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

    return {
      id,
      provider,
      providerId: id,
      email,
      name: name || "You",
      createdAt: 0,
      lastSeenAt: Date.now(),
    };
  };
}
