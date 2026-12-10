/**
 * Signed identity headers for the ACode brain — WebCrypto twin of
 * src/cloud/proxy-auth.ts (root app, Node crypto). The payload format must
 * stay identical: `${ts}\n${id}\n${name}\n${email}\n${provider}`, HMAC-SHA256
 * hex, name/email encodeURIComponent'd. test/cloud-proxy-sign.test.ts
 * asserts both implementations produce the same signature.
 */
export interface ProxyUser {
  id: string;
  name: string;
  email: string;
  provider?: string;
}

const PROVIDERS = new Set(["google", "github", "dev", "email"]);

export async function signProxyHeaders(
  secret: string,
  user: ProxyUser,
  now = Date.now(),
): Promise<Record<string, string>> {
  const provider = user.provider && PROVIDERS.has(user.provider) ? user.provider : "email";
  const payload = `${now}\n${user.id}\n${user.name}\n${user.email}\n${provider}`;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return {
    "x-acode-user-id": user.id,
    "x-acode-user-name": encodeURIComponent(user.name),
    "x-acode-user-email": encodeURIComponent(user.email),
    "x-acode-provider": provider,
    "x-acode-ts": String(now),
    "x-acode-sig": hex,
  };
}
