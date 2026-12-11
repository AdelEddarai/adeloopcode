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

export interface DayBucket {
  /** Weekday letter for the chart axis. */
  label: string;
  count: number;
}

/**
 * Sessions per day over the last `days` days (oldest first, today last) for
 * the dashboard activity chart. Future, zero and junk timestamps are ignored.
 */
export function bucketDays(atList: readonly number[], days = 14, now = Date.now()): DayBucket[] {
  const DAY = 86_400_000;
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const out: DayBucket[] = [];
  for (let i = days - 1; i >= 0; i--) {
    out.push({ label: new Date(start.getTime() - i * DAY).toLocaleDateString(undefined, { weekday: "narrow" }), count: 0 });
  }
  for (const at of atList) {
    if (!Number.isFinite(at) || at <= 0 || at > now) continue;
    const idx = days - 1 + Math.floor((at - start.getTime()) / DAY);
    if (idx >= 0 && idx < days) out[idx]!.count++;
  }
  return out;
}
