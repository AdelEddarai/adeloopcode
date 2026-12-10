import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * A crew or a handoff as a link (Arun, 2026-11-28: "local builds send their work to each other easily with a link"), the Friday
 * side of share-drop.ts. The text is encrypted here with a key made for it (AES-256-GCM); only the ciphertext goes to the share
 * relay, and the key rides in the link after the #, which a browser never sends anywhere. Whoever has the link has the key; the
 * relay never does.
 *
 * The relay is Friday's own at share.tryfridaywork.com, on a subdomain apart from the hosted Friday Team, or one you run yourself
 * (relay-main.ts) named by FRIDAY_SHARE.
 */

export const DEFAULT_SHARE = "https://share.tryfridaywork.com";
export const shareBase = (): string =>
  (process.env.FRIDAY_SHARE?.trim() || DEFAULT_SHARE).replace(/\/+$/, "");
export type ShareKind = "crew" | "handoff";

type Fetch = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: Uint8Array;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(k: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
  json(): Promise<unknown>;
}>;

/** iv (12 bytes), tag (16), then the ciphertext. */
export function seal(text: string, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

export function unseal(data: Buffer, key: Buffer): string {
  const d = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  d.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([d.update(data.subarray(28)), d.final()]).toString(
    "utf8",
  );
}

/** Encrypts `text`, leaves it on the relay, and gives back the link. */
export async function makeLink(
  text: string,
  kind: ShareKind,
  o: { once?: boolean; days?: number; base?: string; fetch?: Fetch } = {},
): Promise<{ url: string; expires: number } | string> {
  const base = (o.base ?? shareBase()).replace(/\/+$/, "");
  const key = randomBytes(32);
  let res;
  try {
    res = await (o.fetch ?? (fetch as unknown as Fetch))(`${base}/api/drop`, {
      method: "POST",
      headers: {
        "content-type": "application/octet-stream",
        "x-friday-kind": kind,
        "x-friday-days": String(o.days ?? 7),
        ...(o.once ? { "x-friday-once": "1" } : {}),
      },
      body: seal(text, key),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return "Couldn't reach Friday's share service. Check the connection, or save it as a file instead.";
  }
  const got = (await res.json().catch(() => ({}))) as {
    id?: string;
    expires?: number;
    error?: string;
  };
  if (!res.ok || !got.id)
    return (
      got.error ??
      `The share service answered ${res.status}. Save it as a file instead.`
    );
  return {
    url: `${base}/s/${got.id}#${key.toString("base64url")}`,
    expires: got.expires ?? 0,
  };
}

/** A share link, if `text` is one: where to fetch it, and its key. */
export function parseLink(
  text: string,
): { base: string; id: string; key: Buffer } | null {
  const m = text
    .trim()
    .match(
      /^(https?:\/\/[^\s/]+(?:\/[^\s#]*?)?)\/s\/([A-Za-z0-9_-]{22})#([A-Za-z0-9_-]{43})$/,
    );
  if (!m) return null;
  const key = Buffer.from(m[3]!, "base64url");
  return key.length === 32 ? { base: m[1]!, id: m[2]!, key } : null;
}

/**
 * Fetches and decrypts a link. Only from the share relay Friday is set to use (or a link whose address matches it): a link is
 * something pasted, and Friday shouldn't be made to fetch from wherever one points.
 */
export async function openLink(
  text: string,
  o: { base?: string; fetch?: Fetch } = {},
): Promise<{ kind: ShareKind; text: string } | string> {
  const l = parseLink(text);
  if (!l) return "That isn't a Friday share link.";
  const base = (o.base ?? shareBase()).replace(/\/+$/, "");
  if (l.base.toLowerCase() !== base.toLowerCase())
    return `That link is from ${new URL(l.base).host}, not the share service this Friday uses (${new URL(base).host}).`;
  let res;
  try {
    res = await (o.fetch ?? (fetch as unknown as Fetch))(
      `${base}/api/drop/${l.id}`,
      { signal: AbortSignal.timeout(30_000) },
    );
  } catch {
    return "Couldn't reach Friday's share service. Check the connection and try again.";
  }
  if (!res.ok)
    return (
      ((await res.json().catch(() => ({}))) as { error?: string }).error ??
      `The share service answered ${res.status}.`
    );
  const kind = res.headers.get("x-friday-kind");
  if (kind !== "crew" && kind !== "handoff")
    return "That link isn't a crew or a handoff.";
  try {
    return { kind, text: unseal(Buffer.from(await res.arrayBuffer()), l.key) };
  } catch {
    return "That link's key doesn't open it. Check you copied the whole link, including the part after #.";
  }
}
