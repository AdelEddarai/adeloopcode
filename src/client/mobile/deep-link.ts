/**
 * Deep links from the dashboard: `https://<app>/?sid=<session>` opens that
 * session on the phone. Kept pure so the parsing is testable.
 */
export function wantedSid(search: string): string | null {
  let sid: string | null = null;
  try {
    sid = new URLSearchParams(search).get("sid");
  } catch {
    return null;
  }
  const clean = (sid ?? "").trim();
  return clean ? clean : null;
}
