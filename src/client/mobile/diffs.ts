import type { DiffFile } from "../../types.js";

/**
 * Summarizing a change set (agent.diff events) for the phone: totals for the
 * card header, capped patch lines for one expanded file. Pure, so the shape
 * is testable without a DOM; junk numbers in a log read as zero.
 */

export interface DiffTotals {
  files: number;
  additions: number;
  deletions: number;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

export function diffTotals(files: readonly DiffFile[], moreCount = 0): DiffTotals {
  let additions = 0;
  let deletions = 0;
  for (const f of files) {
    additions += num(f.additions);
    deletions += num(f.deletions);
  }
  return { files: files.length + Math.max(0, Math.floor(moreCount) || 0), additions, deletions };
}

/** A file's row label: renames read `old → new`. */
export function fileLabel(f: DiffFile): string {
  return f.from ? `${f.from} → ${f.path}` : f.path;
}

/** The first `cap` lines of a patch, and how many more there are. */
export function patchLines(patch: string, cap = 60): { lines: string[]; cut: number } {
  const all = String(patch ?? "").split("\n");
  return { lines: all.slice(0, cap), cut: Math.max(0, all.length - cap) };
}
