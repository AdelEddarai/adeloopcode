import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * A crew mate's memory you can trust (Arun, 2026-11-30: "next is other stuff to truly enhance capabilities of these crew mates as
 * well like we did with artifacts"): its MEMORY.md kept in sections, every change it or the person makes kept as a snapshot with
 * who made it, so a change can be seen, undone, or the whole memory put back as it was yesterday; and read into its turns by
 * section when it grows past a page, so the newest of each part is read rather than only the file's tail.
 *
 * Kept beside the file, in the mate's own folder: `.memory/history/<id>.md` for each snapshot and `log.json` for the list. No
 * import from teammates.ts, which reads memory through this.
 */

/** The sections a mate files what it learns under, in this order; anything under another heading, or none, is Other. */
export const SECTIONS = ["About you", "People", "How we work", "Facts"] as const;
export const OTHER = "Other";
export type SectionName = (typeof SECTIONS)[number] | typeof OTHER;

/** What a mate is told about filing its memory, with the rest of its note on knowledge. */
export const SECTIONS_RULE = `Keep your memory in sections, each a "## " heading with short "- " lines under it: ${SECTIONS.map((s) => `## ${s}`).join(", ")} (anything else under ## ${OTHER}). About you is the person: how they like things done, their voice. People is who they work with. How we work is how things are done here. Facts are things worth knowing. Put each new line under the heading it belongs to.`;

export interface Section {
  name: SectionName;
  /** Its notes: a bullet with the indented lines that carry it on, or a plain line, each as one. */
  notes: string[];
}

const isHeading = (l: string) => /^#{1,6}\s+\S/.test(l);
const headingName = (l: string) => l.replace(/^#+\s*/, "").replace(/[*_`]/g, "").trim();
/** One of the four, matched loosely ("about you", "## How We Work:"), or Other. */
export function sectionOf(heading: string): SectionName {
  const h = headingName(heading).replace(/:$/, "").toLowerCase();
  return SECTIONS.find((s) => s.toLowerCase() === h) ?? OTHER;
}

/** The memory as its sections, in the order of SECTIONS then Other; only those with notes, and every one of the four when `all`. */
export function parseSections(md: string, all = false): Section[] {
  const by = new Map<SectionName, string[]>();
  let at: SectionName = OTHER;
  for (const line of md.replace(/\r\n/g, "\n").split("\n")) {
    if (!line.trim()) continue;
    if (isHeading(line)) {
      // A top heading over the whole file ("# Memory") says nothing of where a note goes.
      at = /^#\s/.test(line) && sectionOf(line) === OTHER ? at : sectionOf(line);
      continue;
    }
    const list = by.get(at) ?? [];
    if (/^\s{2,}\S/.test(line) && list.length) list[list.length - 1] += `\n${line}`;
    else list.push(line);
    by.set(at, list);
  }
  return ([...SECTIONS, OTHER] as SectionName[]).flatMap((name): Section[] => ((by.get(name)?.length || (all && name !== OTHER)) ? [{ name, notes: by.get(name) ?? [] }] : []));
}

/** A note as words: no bullet, no bold. */
export const plainNote = (n: string) => n.replace(/^\s*([-*+]|\d+[.)])\s+/, "").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();

/** The people a People section names, first word or two of each note that reads as a name ("Dana Ruiz runs ops" → "Dana"). */
export function peopleIn(notes: string[]): string[] {
  const out: string[] = [];
  for (const n of notes) {
    const m = /^([A-Z][\p{L}'’-]+)/u.exec(plainNote(n));
    if (m && !out.includes(m[1]!)) out.push(m[1]!);
  }
  return out;
}

/**
 * A memory as it is read into a turn, `max` characters at most. Up to that, all of it. Past it, with headings, every section's
 * heading and its newest notes, taken a note at a time from each in turn so no section is crowded out, and a word saying how many
 * older notes of which were left out; without headings, its newest part as before (teammates.ts memoryText, 2026-11-11 audit).
 */
export function memoryRead(m: string, max: number, file = "MEMORY.md"): string {
  if (m.length <= max) return m;
  const secs = parseSections(m);
  const headed = m.split("\n").some(isHeading);
  if (!headed || secs.length < 2) {
    const note = `[Friday] Your memory (${file}) is ${m.length.toLocaleString("en-US")} characters, over a page, so only its newest part is here. Tidy it: merge what repeats, drop what's stale, keep it under a page.\n\n`;
    const tail = m.slice(-(max - note.length));
    const cut = tail.indexOf("\n");
    return note + (cut >= 0 && cut < 400 ? tail.slice(cut + 1) : tail);
  }
  const room = max - 400 - secs.reduce((n, s) => n + s.name.length + 5, 0);
  const kept = secs.map(() => [] as string[]);
  let used = 0;
  let took = true;
  // A note at a time from each, newest first, until the page is full: a long Facts doesn't push About you out.
  for (let round = 0; took; round++) {
    took = false;
    secs.forEach((s, i) => {
      const n = s.notes[s.notes.length - 1 - round];
      if (n === undefined || used + n.length + 1 > room) return;
      kept[i]!.unshift(n);
      used += n.length + 1;
      took = true;
    });
  }
  const left = secs.map((s, i) => ({ name: s.name, n: s.notes.length - kept[i]!.length })).filter((x) => x.n > 0);
  const said = left.map((x) => `${x.n} older in ${x.name}`).join(", ");
  const head = `[Friday] Your memory (${file}) is ${m.length.toLocaleString("en-US")} characters, over a page: here is each section's newest part, and ${said} ${left.length === 1 && left[0]!.n === 1 ? "is" : "are"} left out. Tidy it: merge what repeats, drop what's stale, keep it under a page.`;
  return [head, ...secs.map((s, i) => `## ${s.name}\n${kept[i]!.join("\n")}`)].join("\n\n");
}

// ——— History ———

/** Who made a change: the mate in a turn, the person saving it in Friday, or an undo or restore the person asked for. */
export type ChangeBy = "mate" | "you" | "undo" | "restore";
export interface MemoryChange {
  id: string;
  at: number;
  by: ChangeBy;
  /** The lines it added, as words, the first few (all of them are in the snapshots). */
  added: string[];
  addedCount: number;
  removed: number;
  /** The sections the added lines went under. */
  sections: SectionName[];
  /** When it was undone, from its learned line or the list. */
  undone?: number;
  /** The first snapshot kept: what was there before history began, not a change anyone made. */
  baseline?: true;
}

export const MAX_CHANGES = 200;
const ADDED_KEPT = 12;
export const historyDir = (folder: string) => path.join(folder, ".memory", "history");
const logFile = (folder: string) => path.join(historyDir(folder), "log.json");
const snapFile = (folder: string, id: string) => path.join(historyDir(folder), `${id}.md`);
const memFile = (folder: string, file: string) => path.join(folder, file);

export async function readLog(folder: string): Promise<MemoryChange[]> {
  try {
    const v = JSON.parse(await readFile(logFile(folder), "utf8")) as unknown;
    return Array.isArray(v) ? (v as MemoryChange[]).filter((c) => c && typeof c.id === "string" && typeof c.at === "number") : [];
  } catch {
    return [];
  }
}
const writeLog = async (folder: string, log: MemoryChange[]) => {
  await mkdir(historyDir(folder), { recursive: true });
  await writeFile(logFile(folder), JSON.stringify(log));
};
export const snapshotOf = (folder: string, id: string): Promise<string | null> => readFile(snapFile(folder, id), "utf8").catch(() => null);

type Line = { kind: "same" | "add" | "del"; text: string };
/** Lines added and taken away from `a` to `b`, in order (an LCS; past a size, by which lines are in one and not the other). */
export function lineDiff(a: string, b: string): Line[] {
  const x = a.replace(/\r\n/g, "\n").split("\n").filter((l, i, all) => l || i < all.length - 1);
  const y = b.replace(/\r\n/g, "\n").split("\n").filter((l, i, all) => l || i < all.length - 1);
  if (x.length * y.length > 2_500_000) {
    const had = new Map<string, number>();
    for (const l of x) had.set(l, (had.get(l) ?? 0) + 1);
    const out: Line[] = [];
    for (const l of y) {
      const n = had.get(l) ?? 0;
      if (n) (had.set(l, n - 1), out.push({ kind: "same", text: l }));
      else out.push({ kind: "add", text: l });
    }
    for (const [l, n] of had) for (let i = 0; i < n; i++) out.push({ kind: "del", text: l });
    return out;
  }
  const dp = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) dp[i]![j] = x[i] === y[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: Line[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) (out.push({ kind: "same", text: x[i]! }), i++, j++);
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push({ kind: "del", text: x[i++]! });
    else out.push({ kind: "add", text: y[j++]! });
  }
  while (i < x.length) out.push({ kind: "del", text: x[i++]! });
  while (j < y.length) out.push({ kind: "add", text: y[j++]! });
  return out;
}

/** The section each line of `md` is under, by its index among the file's lines. */
function sectionsByLine(md: string): SectionName[] {
  let at: SectionName = OTHER;
  return md.replace(/\r\n/g, "\n").split("\n").map((l) => (isHeading(l) && !(/^#\s/.test(l) && sectionOf(l) === OTHER) ? (at = sectionOf(l)) : at));
}

/** What a change did, from the memory before it to after: the lines added (headings aside), how many went, and where. */
export function changeOf(before: string, after: string): Pick<MemoryChange, "added" | "addedCount" | "removed" | "sections"> {
  const d = lineDiff(before, after);
  const at = sectionsByLine(after);
  const added: string[] = [];
  const sections = new Set<SectionName>();
  let line = -1;
  let addedCount = 0;
  let removed = 0;
  for (const l of d) {
    if (l.kind !== "del") line++;
    if (!l.text.trim() || isHeading(l.text)) continue;
    if (l.kind === "add") {
      addedCount++;
      sections.add(at[line] ?? OTHER);
      if (added.length < ADDED_KEPT) added.push(plainNote(l.text).slice(0, 200));
    } else if (l.kind === "del") removed++;
  }
  return { added, addedCount, removed, sections: [...sections] };
}

const newId = (at: number) => `${at.toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * The memory as it is now, kept as a change by `by` when it differs from the last snapshot; null when it doesn't. The first time
 * there is no history, what is there is kept as the baseline and nothing is said of it (null). Callers hold the mate's memory lock.
 */
export async function recordChange(folder: string, by: ChangeBy, file = "MEMORY.md", now = Date.now()): Promise<MemoryChange | null> {
  const text = await readFile(memFile(folder, file), "utf8").catch(() => "");
  const log = await readLog(folder);
  const last = log.at(-1);
  const before = last ? await snapshotOf(folder, last.id) : null;
  if (last && before !== null && before === text) return null;
  const id = newId(now);
  await mkdir(historyDir(folder), { recursive: true });
  await writeFile(snapFile(folder, id), text);
  const c: MemoryChange = last && before !== null ? { id, at: now, by, ...changeOf(before, text) } : { id, at: now, by, added: [], addedCount: 0, removed: 0, sections: [], baseline: true };
  log.push(c);
  // The last 200 kept, their snapshots with them.
  const gone = log.length > MAX_CHANGES ? log.splice(0, log.length - MAX_CHANGES) : [];
  await writeLog(folder, log);
  for (const g of gone) await rm(snapFile(folder, g.id), { force: true }).catch(() => undefined);
  return c.baseline ? null : c;
}

/** History begun, with what is there now as its baseline, when it hasn't been: before a mate's first turn, so its first change shows. */
export async function ensureBaseline(folder: string, file = "MEMORY.md"): Promise<void> {
  if ((await readLog(folder)).length) return;
  await recordChange(folder, "mate", file);
}

/** The changes anyone made, newest first (the baseline left out). */
export async function changesOf(folder: string): Promise<MemoryChange[]> {
  return (await readLog(folder)).filter((c) => !c.baseline).reverse();
}

/** A change as lines added and taken away, against the snapshot before it, with the memory as it was after it. */
export async function changeDiff(folder: string, id: string): Promise<{ change: MemoryChange; diff: Line[]; text: string } | null> {
  const log = await readLog(folder);
  const i = log.findIndex((c) => c.id === id);
  if (i < 0) return null;
  const text = await snapshotOf(folder, id);
  if (text === null) return null;
  const before = i > 0 ? ((await snapshotOf(folder, log[i - 1]!.id)) ?? "") : "";
  return { change: log[i]!, diff: lineDiff(before, text), text };
}

/** The memory written back as it was after change `id`, kept as a change of its own. */
export async function restoreTo(folder: string, id: string, file = "MEMORY.md"): Promise<MemoryChange | string> {
  const text = await snapshotOf(folder, id);
  if (text === null) return "That version isn't kept any more.";
  await recordChange(folder, "mate", file);
  await writeFile(memFile(folder, file), text);
  return (await recordChange(folder, "restore", file)) ?? "It's already like that.";
}

/**
 * A change taken back. One that only added lines: those lines come out of the memory as it is now, wherever they are, so whatever
 * else changed since stays. One that also took lines away: put back as it was before it only while nothing has changed since; past
 * that it is refused, with History to put back a version instead.
 */
export async function undoChange(folder: string, id: string, file = "MEMORY.md"): Promise<MemoryChange | string> {
  const log = await readLog(folder);
  const i = log.findIndex((c) => c.id === id);
  if (i < 0 || log[i]!.baseline) return "That change isn't kept any more.";
  if (log[i]!.undone) return "That's already undone.";
  const after = await snapshotOf(folder, id);
  const before = i > 0 ? await snapshotOf(folder, log[i - 1]!.id) : "";
  if (after === null || before === null) return "That change isn't kept any more.";
  // Anything not yet kept goes in first, so it is in the history too.
  await recordChange(folder, "mate", file);
  const now = await readFile(memFile(folder, file), "utf8").catch(() => "");
  let next: string;
  if (!log[i]!.removed) {
    const adds = lineDiff(before, after).filter((l) => l.kind === "add" && l.text.trim() && !isHeading(l.text)).map((l) => l.text);
    const lines = now.replace(/\r\n/g, "\n").split("\n");
    let took = 0;
    for (const a of adds) {
      const at = lines.lastIndexOf(a);
      if (at >= 0) (lines.splice(at, 1), took++);
    }
    if (!took) return "Those lines aren't in its memory any more.";
    next = lines.join("\n");
  } else {
    if (now !== after) return "Its memory has changed since, so this can't be undone on its own. Put back an earlier version from History instead.";
    next = before;
  }
  await writeFile(memFile(folder, file), next);
  const c = await recordChange(folder, "undo", file);
  const fresh = await readLog(folder);
  const was = fresh.find((x) => x.id === id);
  if (was) (was.undone = Date.now()), await writeLog(folder, fresh);
  return c ?? "Nothing to undo.";
}
