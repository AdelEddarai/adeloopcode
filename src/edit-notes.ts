/**
 * Notes for the story diffs (ADE redesign, frame 1; Arun, 2026-12-06, asked how they should be written: "smaller model"). A story card
 * says in a short title and one sentence what an edit changed and why, with a note per hunk. Its words come from the agent's own message
 * when it explains the edit (ade.ts storyWords, free); for the rest of a turn's edits, one call to the coding tool's fast model
 * (cheapModel, lean), batched per turn, capped, and cached, so a card is drawn at once without notes and they arrive after. Never
 * blocks the feed; nothing at all when there is no cheap model here, or the session spent its hour's allowance.
 */
import type { StoryBatch } from "./ade.js";
import { batchDiff, hunkCount } from "./ade.js";

export interface NoteJob {
  key: string;
  files: string[];
  diff: string;
  hunks: number;
}
export interface EditNotes {
  title: string;
  why: string;
  hunks: string[];
}

/** At most this many edits in one call, this much diff in all, and this many calls a session an hour. */
export const NOTES_CAP = { batches: 6, chars: 9_000, perHour: 12 } as const;

export const NOTES_SYSTEM =
  "You write the notes beside code edits in a coding session's chat, for people who watch the work. For each edit give a title of 2 to 6 plain words saying what it does now (\"Seats now set the price\", not \"Update plan.ts\"), one sentence of what changed and why (under 25 words), and one short note per hunk (under 18 words) in plain words. No file names in the title, no markdown. Answer with JSON only: {\"edits\":[{\"key\":\"…\",\"title\":\"…\",\"why\":\"…\",\"hunks\":[\"…\"]}]}.";

/** The jobs for a turn's batches, the first few, each diff cut so the whole stays within the cap. */
export function noteJobs(batches: readonly StoryBatch[], cap = NOTES_CAP): NoteJob[] {
  const take = batches.slice(0, cap.batches);
  const each = Math.max(400, Math.floor(cap.chars / Math.max(1, take.length)));
  return take.map((b) => ({ key: b.key, files: b.files, diff: batchDiff(b, each), hunks: hunkCount(b) }));
}

export function notesPrompt(jobs: readonly NoteJob[], ask?: string): string {
  return [
    ask ? `The person asked: ${ask.slice(0, 400)}` : "",
    "Edits, each with its key:",
    ...jobs.map((j) => `\n[key ${j.key}] ${j.files.join(", ")} (${j.hunks} hunk${j.hunks === 1 ? "" : "s"})\n${j.diff}`),
  ]
    .filter(Boolean)
    .join("\n");
}

/** The model's answer read: notes by key, only for keys asked, each cut to size, hunks padded or cut to the hunks there are. */
export function parseNotes(text: string, jobs: readonly NoteJob[]): Record<string, EditNotes> {
  const at = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (at < 0 || end <= at) return {};
  let j: { edits?: unknown };
  try {
    j = JSON.parse(text.slice(at, end + 1)) as { edits?: unknown };
  } catch {
    return {};
  }
  const out: Record<string, EditNotes> = {};
  const cut = (s: unknown, n: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n) : "");
  for (const e of Array.isArray(j.edits) ? j.edits : []) {
    const o = (e ?? {}) as Record<string, unknown>;
    const job = jobs.find((x) => x.key === String(o.key ?? ""));
    if (!job) continue;
    const title = cut(o.title, 60);
    if (!title) continue;
    const hunks = (Array.isArray(o.hunks) ? o.hunks : []).slice(0, job.hunks).map((h) => cut(h, 140));
    out[job.key] = { title, why: cut(o.why, 220), hunks };
  }
  return out;
}

/** Calls a session may make for notes: NOTES_CAP.perHour in any hour. */
export class NotesBudget {
  private spent = new Map<string, number[]>();
  constructor(private perHour: number = NOTES_CAP.perHour) {}
  take(sid: string, now = Date.now()): boolean {
    const was = (this.spent.get(sid) ?? []).filter((t) => now - t < 3600_000);
    if (was.length >= this.perHour) return this.spent.set(sid, was), false;
    was.push(now);
    this.spent.set(sid, was);
    return true;
  }
}

/**
 * Notes for a turn's edits that the agent didn't explain: one call, or none (no edits, no cheap model, the budget spent, a bad
 * answer). Cached by `cacheKey`, so a turn is asked about once however many people open it; a failed call is cached as nothing.
 */
export class EditNoter {
  private cache = new Map<string, Promise<Record<string, EditNotes>>>();
  constructor(private budget = new NotesBudget()) {}
  notes(sid: string, cacheKey: string, jobs: readonly NoteJob[], ask: ((q: { system: string; prompt: string }) => Promise<string>) | null, said?: string): Promise<Record<string, EditNotes>> {
    const had = this.cache.get(cacheKey);
    if (had) return had;
    if (!jobs.length || !ask) return Promise.resolve({});
    if (!this.budget.take(sid)) return Promise.resolve({});
    const p = ask({ system: NOTES_SYSTEM, prompt: notesPrompt(jobs, said) })
      .then((text) => parseNotes(text, jobs))
      .catch(() => ({}));
    this.cache.set(cacheKey, p);
    // Kept for the session's life in this process, a few hundred turns at most.
    if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value!);
    return p;
  }
}
