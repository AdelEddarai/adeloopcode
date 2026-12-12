/**
 * Shaping the model-usage ledger for the Models page charts: calls per day
 * per catalogue model (stacked bars), and the colour each model keeps
 * everywhere (catalogue cards, legend, totals).
 */

export interface UsageRow {
  model: string;
  at: number;
}

export interface DaySeries {
  label: string;
  counts: Record<string, number>;
}

const PALETTE = [
  "bg-emerald-500",
  "bg-teal-500",
  "bg-amber-500",
  "bg-sky-500",
  "bg-violet-500",
  "bg-rose-500",
] as const;

export function modelColor(index: number): string {
  return PALETTE[Math.abs(index) % PALETTE.length]!;
}

/** Calls per day per model over the last `days` days (oldest first, today last). Unknown models are ignored. */
export function dailySeries(rows: readonly UsageRow[], modelIds: readonly string[], days = 14, now = Date.now()): DaySeries[] {
  const DAY = 86_400_000;
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const known = new Set(modelIds);
  const out: DaySeries[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const counts: Record<string, number> = {};
    for (const id of modelIds) counts[id] = 0;
    out.push({ label: new Date(start.getTime() - i * DAY).toLocaleDateString(undefined, { weekday: "narrow" }), counts });
  }
  for (const r of rows) {
    if (!known.has(r.model) || !Number.isFinite(r.at) || r.at <= 0 || r.at > now) continue;
    const idx = days - 1 + Math.floor((r.at - start.getTime()) / DAY);
    if (idx >= 0 && idx < days) {
      const day = out[idx]!;
      day.counts[r.model] = (day.counts[r.model] ?? 0) + 1;
    }
  }
  return out;
}

export interface ModelTotals {
  model: string;
  calls: number;
  prompt: number;
  completion: number;
  total: number;
}

/** Per-model totals from ledger rows (tokens included when present). */
export function usageTotals(rows: readonly (UsageRow & { prompt?: number; completion?: number; total?: number })[]): ModelTotals[] {
  const by = new Map<string, ModelTotals>();
  for (const r of rows) {
    const t = by.get(r.model) ?? { model: r.model, calls: 0, prompt: 0, completion: 0, total: 0 };
    t.calls++;
    t.prompt += finite(r.prompt);
    t.completion += finite(r.completion);
    t.total += finite(r.total);
    by.set(r.model, t);
  }
  return [...by.values()].sort((a, b) => b.calls - a.calls);
}

const finite = (v: number | undefined): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
