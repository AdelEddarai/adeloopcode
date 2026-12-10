import { OTHER, parseSections, plainNote, SECTIONS, type SectionName } from "./mate-memory.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";

/**
 * A crew mate's day rolled over (Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY AGENTS"; spec 24 wave
 * 5, "It gets better over time"): at the end of its day, or once it has been quiet for a while after a long one, what it learned goes
 * into its MEMORY.md (mate-memory.ts sections, within the 6,000 characters it is read at, with history and undo), and it starts the
 * next day on a fresh conversation led by a short brief: yesterday in a few lines, what is still open, its goals. Long context
 * stops rotting and each turn's cost stays flat. One small-model call per mate per day at most, on its own tool's cheapest model
 * (Friday's own calls cheap and lean); without one, the day's own last words stand in and nothing is asked.
 *
 * This file decides and words it; app.ts reads the day, asks the model, writes the memory and starts the fresh conversation.
 */

/** Past this hour of its day a mate with work since its last rollover rolls over (once its turn is done). */
export const ROLL_HOUR = 23;
/** After a long day (this many turns), this long quiet in the evening is the end of its day. */
export const LONG_DAY_TURNS = 12;
export const QUIET_MS = 2 * 3_600_000;
/** A day it worked and never rolled over (the computer asleep at 23:00) rolls over this long into the next one's quiet. */
export const MISSED_QUIET_MS = 20 * 60_000;
/** What a day's transcript is cut to before the model reads it: lean, and the newest kept. */
export const DAY_CHARS = 12_000;

/** What the app keeps per mate (Redis): the day it last rolled over, when, the conversation it started, and that day's brief. */
export interface RollRecord {
  /** "YYYY-MM-DD", the person's day. */
  day: string;
  at: number;
  /** Its conversation's mark (startTeammate's keepAs): a new one each rollover. */
  epoch: string;
  /** The brief its fresh conversation starts with. */
  brief: string;
}

/** The person's day ("YYYY-MM-DD") and hour at `t`, in `tz`. */
export function dayOf(t: number, tz: string): { day: string; hour: number } {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(t);
  const get = (k: Intl.DateTimeFormatPartTypes) => p.find((x) => x.type === k)?.value ?? "";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) % 24 };
}

/**
 * Whether a mate's day rolls over now: it worked since the last rollover, isn't mid-turn, hasn't rolled over today, and either it is
 * late in the day, or it has been quiet a while after a long day, or the work was on an earlier day it never rolled over.
 */
export function rolloverDue(o: { now: number; tz: string; last: RollRecord | null; turns: number; lastActive: number; busy: boolean }): "late" | "long day" | "missed" | null {
  if (o.busy || o.turns === 0) return null;
  const today = dayOf(o.now, o.tz);
  if (o.last?.day === today.day) return null;
  const quiet = o.now - o.lastActive;
  if (dayOf(o.lastActive, o.tz).day !== today.day && quiet >= MISSED_QUIET_MS) return "missed";
  if (today.hour >= ROLL_HOUR && quiet >= 10 * 60_000) return "late";
  if (today.hour >= 18 && o.turns >= LONG_DAY_TURNS && quiet >= QUIET_MS) return "long day";
  return null;
}

/** The turns on a lane since `from`, and when it last did anything there. */
export function laneDay(events: readonly SessionEvent[], lane: string, from: number): { turns: number; lastActive: number } {
  let turns = 0;
  let lastActive = 0;
  for (const e of events) {
    if (e.ts <= from || (e.lane ?? MAIN_LANE) !== lane) continue;
    if (e.body.type === "run.ended") turns++;
    if (e.body.type === "run.ended" || e.body.type === "agent.message" || e.body.type === "instruction") lastActive = e.ts;
  }
  return { turns, lastActive };
}

/**
 * The day on a lane as the model reads it: who said what, oldest first, each a line or a few, clipped; the newest kept when it is
 * too long. Routines with nothing new (NO_UPDATE) and their asks left out.
 */
export function dayTranscript(events: readonly SessionEvent[], lane: string, from: number, name: string, max = DAY_CHARS): string {
  const lines: string[] = [];
  for (const e of events) {
    if (e.ts <= from || (e.lane ?? MAIN_LANE) !== lane) continue;
    const b = e.body;
    if (b.type === "instruction" && b.text.trim()) {
      const who = e.actor.kind === "human" ? "Person" : e.actor.kind === "system" ? "Friday" : e.actor.name;
      lines.push(`${who}: ${b.text.trim().replace(/\s+/g, " ").slice(0, 600)}`);
    } else if (b.type === "agent.message" && b.text.trim() && !/^\s*NO_UPDATE\W*$/.test(b.text)) lines.push(`${name}: ${b.text.trim().replace(/\s+/g, " ").slice(0, 900)}`);
  }
  let text = lines.join("\n");
  if (text.length > max) text = `(earlier in the day left out)\n${text.slice(-max).replace(/^[^\n]*\n/, "")}`;
  return text;
}

/** What the model is asked: lean, its answer JSON only. */
export function rolloverAsk(name: string, day: string, memory: string): { system: string; prompt: string } {
  return {
    system: `You keep a crew mate's notes between days. Read its day and its memory, and answer with JSON only, no fences: {"learned":{"About you":[],"People":[],"How we work":[],"Facts":[]},"summary":"","open":[]}. learned: at most 6 short new lines in all, each a lasting fact worth keeping for later days (how the person likes things, who is who, how work is done here, facts), never what is already in its memory, never what only mattered today. summary: the day in at most 3 sentences, what got done and where it stands. open: at most 5 things still to do, each a short line. Plain words.`,
    prompt: `[Friday rollover] ${name}'s day.\n\nIts memory now:\n${memory.trim() || "(empty)"}\n\nIts day:\n${day || "(nothing said)"}`,
  };
}

export interface RollAnswer {
  learned: Partial<Record<SectionName, string[]>>;
  summary: string;
  open: string[];
}

/** The model's answer read: its JSON, wherever in the text it is; null when there is none to read. */
export function parseRollover(text: string): RollAnswer | null {
  const at = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (at < 0 || end <= at) return null;
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(text.slice(at, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const lines = (v: unknown, n: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => plainNote(x).slice(0, 200)).filter(Boolean).slice(0, n) : []);
  const learned: RollAnswer["learned"] = {};
  const raw = (j.learned && typeof j.learned === "object" ? j.learned : {}) as Record<string, unknown>;
  let left = 6;
  for (const s of [...SECTIONS, OTHER] as SectionName[]) {
    const got = lines(raw[s], left);
    if (got.length) (learned[s] = got), (left -= got.length);
  }
  return { learned, summary: typeof j.summary === "string" ? j.summary.replace(/\s+/g, " ").trim().slice(0, 600) : "", open: lines(j.open, 5) };
}

/**
 * The memory with what was learned added under its sections, lines it already has (in any case or bullet) left out, kept within
 * `max` characters: past it, the oldest lines of the longest sections go first. The sections stay in their order.
 */
export function mergeMemory(md: string, learned: RollAnswer["learned"], max = 6000): string {
  const secs = parseSections(md, true);
  const have = new Set(secs.flatMap((s) => s.notes.map((n) => plainNote(n).toLowerCase())));
  const by = new Map(secs.map((s) => [s.name, [...s.notes]]));
  let added = 0;
  for (const [name, lines] of Object.entries(learned) as [SectionName, string[]][]) {
    for (const l of lines) {
      if (have.has(l.toLowerCase())) continue;
      have.add(l.toLowerCase());
      by.set(name, [...(by.get(name) ?? []), `- ${l}`]);
      added++;
    }
  }
  if (!added) return md;
  const render = () =>
    ([...SECTIONS, OTHER] as SectionName[])
      .filter((n) => (by.get(n)?.length ?? 0) > 0)
      .map((n) => `## ${n}\n${by.get(n)!.join("\n")}`)
      .join("\n\n") + "\n";
  let out = render();
  while (out.length > max) {
    const longest = [...by.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    if (!longest || longest[1].length <= 1) break;
    longest[1].shift();
    out = render();
  }
  return out;
}

/** How many lines the memory gained. */
export const linesAdded = (before: string, after: string) => Math.max(0, after.split("\n").filter((l) => /^\s*[-*+]\s/.test(l)).length - before.split("\n").filter((l) => /^\s*[-*+]\s/.test(l)).length);

/**
 * What a mate's fresh conversation starts with: yesterday in a few lines, what is still open, its goals. Told once, with its next
 * turn (the hub's preamble), never as a turn of its own.
 */
export function dayBrief(o: { name: string; day: string; summary: string; open: string[]; goals: string[] }): string {
  const parts = [`[Friday] A new day: this is a fresh conversation, so you don't have yesterday's in front of you. Your memory holds what you learned. Yesterday (${o.day}) in short: ${o.summary || "nothing to say."}`];
  if (o.open.length) parts.push(`Still open:\n${o.open.map((x) => `- ${x}`).join("\n")}`);
  if (o.goals.length) parts.push(`Your goals:\n${o.goals.map((x) => `- ${x}`).join("\n")}`);
  parts.push("Read your memory or your earlier chat (read_session) if you need more of yesterday.");
  return parts.join("\n\n");
}

/** Without a model: the day's summary from its own last words, and nothing learned (nothing is made up). */
export function plainSummary(events: readonly SessionEvent[], lane: string, from: number): string {
  const said = events.filter((e) => e.ts > from && (e.lane ?? MAIN_LANE) === lane && e.body.type === "agent.message" && e.body.text.trim() && !/^\s*NO_UPDATE\W*$/.test(e.body.text));
  return said
    .slice(-3)
    .map((e) => (e.body.type === "agent.message" ? e.body.text.trim().split("\n").find((l) => /\w/.test(l))?.replace(/[#*_`>]/g, "").trim().slice(0, 160) ?? "" : ""))
    .filter(Boolean)
    .join(" ");
}

/** A conversation's mark, short (startTeammate's keepAs stays within 40 characters): minutes since 2026 in base 36. */
export const epochOf = (t: number) => Math.max(0, Math.floor((t - Date.UTC(2026, 0, 1)) / 60_000)).toString(36);

/** The keepAs a mate's home chat conversation is kept by: its id, a cut where its chat was deleted, its day's mark once it rolled over. */
export const homeKeep = (id: string, cut?: number, epoch?: string) => (!epoch ? (cut ? `${id.slice(0, 30)}#${cut}` : id) : `${id.slice(0, 24)}${cut ? `#${cut}` : ""}~${epoch}`.slice(0, 40));
