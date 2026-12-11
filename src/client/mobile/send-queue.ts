/**
 * Messages typed while offline, kept per session in this browser and sent in
 * order once the brain answers again (M4: queued sends while offline).
 * Storage is injected so the shape is testable without a DOM.
 */
export interface QueuedMessage {
  text: string;
  at: number;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const keyFor = (sid: string): string => `acode.queue.${sid}`;

const MAX_QUEUED = 20;

export function loadQueue(storage: KeyValueStorage, sid: string): QueuedMessage[] {
  try {
    const raw = storage.getItem(keyFor(sid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: QueuedMessage[] = [];
    for (const m of parsed as { text?: unknown; at?: unknown }[]) {
      if (m && typeof m.text === "string" && m.text.trim()) {
        out.push({ text: m.text.slice(0, 7900), at: typeof m.at === "number" && Number.isFinite(m.at) ? m.at : 0 });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function saveQueue(storage: KeyValueStorage, sid: string, queue: readonly QueuedMessage[]): void {
  try {
    if (queue.length === 0) storage.removeItem?.(keyFor(sid));
    else storage.setItem(keyFor(sid), JSON.stringify(queue.slice(-MAX_QUEUED)));
  } catch {
    /* storage full or unavailable: the message simply isn't kept */
  }
}
