/**
 * Small clock labels for the phone shell (bubble timestamps, list ages).
 * Pure and timezone-local, like every other clock in the product.
 */

/** "09:05" local time for an event timestamp; "" when there is none. */
export function clock(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Short age for list rows: "now", "5m", "2h", "3d"; "" when unknown. */
export function agoShort(at: number, now = Date.now()): string {
  if (!Number.isFinite(at) || at <= 0) return "";
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 45) return "now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}
