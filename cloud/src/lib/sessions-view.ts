/**
 * Reading a session's name and age out of the archive (dashboard lists).
 * The archive stores whole session events as JSON (`acode_session_events.raw`);
 * the first `session.created` carries the title the person gave it.
 */

/** The title a stored event announced at creation, or null for any other event. */
export function titleFromEventRaw(raw: string): string | null {
  try {
    const event = JSON.parse(raw) as { body?: { type?: unknown; title?: unknown } };
    if (event?.body?.type !== "session.created") return null;
    const title = typeof event.body.title === "string" ? event.body.title.trim() : "";
    return title ? title.slice(0, 140) : null;
  } catch {
    return null;
  }
}

/** First title among a session's stored events (they are read oldest first). */
export function firstTitle(raws: readonly string[]): string | null {
  for (const raw of raws) {
    const title = titleFromEventRaw(raw);
    if (title) return title;
  }
  return null;
}

/** Short, friendly age for a list: "just now", "5m ago", "3h ago", "2d ago", else a date. */
export function ago(atMs: number, now = Date.now()): string {
  if (!Number.isFinite(atMs) || atMs <= 0) return "unknown";
  const seconds = Math.max(0, Math.round((now - atMs) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(atMs).toLocaleDateString();
}
