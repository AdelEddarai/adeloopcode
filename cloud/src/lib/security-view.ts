/**
 * Small labels for the security page (active sessions) and token list —
 * pure formatting, kept out of the components so they are unit-testable.
 */

/** "Windows · Chrome" from a user agent; "Unknown device" when it says nothing. */
export function deviceLabel(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  const os = /Windows/i.test(ua)
    ? "Windows"
    : /Android/i.test(ua)
      ? "Android"
      : /iPhone|iPad|iPod/i.test(ua)
        ? "iPhone/iPad"
        : /Macintosh|Mac OS X/i.test(ua)
          ? "Mac"
          : /Linux/i.test(ua)
            ? "Linux"
            : "";
  const browser = /Edg\//i.test(ua)
    ? "Edge"
    : /Firefox\//i.test(ua)
      ? "Firefox"
      : /Chrome\//i.test(ua)
        ? "Chrome"
        : /Safari\//i.test(ua)
          ? "Safari"
          : "";
  const bits = [os, browser].filter(Boolean);
  return bits.length ? bits.join(" · ") : "Unknown device";
}

/** How a machine token's expiry reads in a list. */
export function tokenExpiryLabel(expiresAt: Date | null | undefined, now = Date.now()): string {
  if (!expiresAt) return "never expires";
  return expiresAt.getTime() <= now ? `expired ${expiresAt.toLocaleDateString()}` : `expires ${expiresAt.toLocaleDateString()}`;
}
