import { ENGINE_NAMES, type EngineTool } from "../../types.js";

/**
 * Race in Code's column (Arun, 2026-11-19, wave 2: "Race the tools: the same ask to two or three coding tools at once, compare, keep
 * the best"). The engine is Agents' own (Race.tsx: a lane per racer in a checkout of its own, scored by race-score.ts); this is the
 * part that is Code's: who races by default, what a row says, and what Compare asks the IDE to open.
 */

/** Two to three: a column is 280-640px wide, and each racer is a copy of the folder and a tool running. */
export const RACE_MIN = 2;
export const RACE_MAX = 3;

/**
 * Who races when the person has not picked: the tool the box is on first, then the others they have signed in, up to three. Fewer
 * than two are ready: whoever there is (the button says it takes two).
 */
export function defaultRacers(ready: EngineTool[], current: EngineTool | ""): EngineTool[] {
  const first = current && ready.includes(current) ? [current] : [];
  return [...first, ...ready.filter((t) => t !== current)].slice(0, RACE_MAX);
}

/** The picks as they stand once one is toggled: kept in the order they were made, never more than three. */
export function toggleRacer(picked: EngineTool[], tool: EngineTool): EngineTool[] {
  if (picked.includes(tool)) return picked.filter((t) => t !== tool);
  return picked.length >= RACE_MAX ? picked : [...picked, tool];
}

/** The race's chat, named for its tab: what was asked, with a mark that it is a race. */
export function raceTitle(ask: string): string {
  const line = ask.trim().split("\n")[0]!.trim();
  return `Race: ${line.length > 48 ? `${line.slice(0, 47).trimEnd()}…` : line || "the tools"}`;
}

/** "Claude Code, Codex and Cursor": the racers in words. */
export function racerNames(tools: EngineTool[]): string {
  const names = tools.map((t) => ENGINE_NAMES[t]);
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** A run's time, short: "42s", "3m 05s". */
export function raceTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

/** Tokens, short: "820", "3.4k", "21k". Null for a tool on its owner's own plan, which doesn't say. */
export function raceTokens(n: number | null): string {
  if (n === null) return "";
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k tokens` : `${n} tokens`;
}

/** One fact on a racer's line, and the state colour it wears, if any (Cobalt: green passed, red failed, amber needs you). */
export interface RaceFact {
  text: string;
  tone?: "ok" | "bad" | "warn";
}

/** A racer as its row reads it: where its run stands, what it is doing now, and what it has to show. */
export interface RacerNow {
  status: string;
  /** What it is doing this moment ("Editing README.md"), while it works. */
  doing?: string | null;
  /** Why it stopped, when it stopped on an error. */
  error?: string;
  files: number;
  added: number;
  removed: number;
  tests: "pass" | "fail" | "none";
  /** Its red flags in words ("Turned a test off"): the first is said. */
  flags: string[];
  seconds: number;
}

/** An error in a few words: its first line, cut where raw output starts ("API Error: 500 {…}" is "API Error: 500"), short. */
function shortError(e: string | undefined): string {
  const line = (e ?? "").trim().split("\n")[0]!.trim().replace(/\s*[[{<].*$/, "").replace(/[:\s]+$/, "");
  if (!line || /\bat \S+:\d+|node:internal|^\w*Error$/.test(line)) return "an error";
  return line.length > 56 ? `${line.slice(0, 55).trimEnd()}…` : line;
}

/**
 * A racer's one line under its name, as live as its run (Arun, 2026-12-08: "fix and rework the race agents in the IDE"): while it
 * works, the step it is on and its clock; done, what it changed, its tests and how long it took; stopped, why. "Tests not run" is
 * left out (the absence says it), and so are tokens (the row's title has them).
 */
export function racerLine(r: RacerNow): RaceFact[] {
  const out: RaceFact[] = [];
  // One file is the usual case and says itself: "+13 −0"; more are counted, "3 files +20 −4". The column is 280px at its narrowest.
  const changes = r.files ? `${r.files > 1 ? `${r.files} files ` : ""}+${r.added} −${r.removed}` : "";
  if (r.status === "running") {
    out.push({ text: r.doing?.trim() || "Working" });
    if (changes) out.push({ text: changes });
  } else if (r.status === "error") {
    out.push({ text: `Stopped: ${shortError(r.error)}`, tone: "bad" });
    if (changes) out.push({ text: changes });
  } else if (r.status === "waiting_for_human") {
    out.push({ text: "Needs you", tone: "warn" });
    if (changes) out.push({ text: changes });
  } else {
    if (r.status === "paused") out.push({ text: "Paused" });
    out.push({ text: changes || "No changes" });
    if (r.tests === "pass") out.push({ text: "Tests passed", tone: "ok" });
    else if (r.tests === "fail") out.push({ text: "Tests failed", tone: "bad" });
  }
  if (r.flags[0]) out.push({ text: r.flags[0], tone: "bad" });
  if (r.seconds > 0) out.push({ text: raceTime(r.seconds) });
  return out;
}

/** A finished attempt, as much as the lead's reason needs (race-score.ts Racer). */
interface Scored {
  id: string;
  name: string;
  tests: "pass" | "fail" | "none";
  red: number;
  added: number;
  removed: number;
}

/**
 * Why the evidence leans to one racer, in three or four words, the same order race-score.ts weighs it: no red flags where the others
 * have some, then the only passing tests, then the smallest change. Its full sentence is the row's title.
 */
export function leadReason(all: Scored[], lean: string | null): string {
  const w = all.find((a) => a.id === lean);
  if (!w) return "";
  const others = all.filter((a) => a !== w);
  if (others.some((o) => o.red > w.red)) return w.red ? "fewest red flags" : "no red flags";
  if (w.tests === "pass" && others.every((o) => o.tests !== "pass")) return "tests passed";
  if (w.tests !== "fail" && others.some((o) => o.tests === "fail")) return "no failing tests";
  return "smallest change";
}

/**
 * The race's line under its title: how many are still at it while they work, then which one the evidence leans to and why, or that
 * it is the person's call. Kept as short as the rows' own lines.
 */
export function raceHeadLine(o: { total: number; working: number; failed: number; lead?: { name: string; why: string } | null; changed: number }): string {
  if (o.working) return o.working === o.total ? `${o.total} tools on one ask` : `${o.working} of ${o.total} still working`;
  if (!o.changed) return o.failed === o.total ? "None of them finished" : "None of them changed anything";
  if (o.lead) return `${o.lead.name} leads · ${o.lead.why}`;
  return o.changed === 1 ? "One has changes to keep" : "No clear winner · compare them";
}

/** What Compare sends the IDE: that racer's checkout, the folder's branch it forked from, and a name for the diff's tab. */
export function compareDetail(dir: string, base: string | undefined, racer: string): { dir: string; base?: string; label: string } {
  return { dir, ...(base ? { base } : {}), label: `Race · ${racer}` };
}

/** Where the kept racer's changes landed, in a line: "Kept Claude Code. 2 files are in the folder." */
export function keptNote(name: string, files: number, conflicts: number): string {
  const n = `${files} file${files === 1 ? "" : "s"}`;
  return conflicts ? `Kept ${name}. ${n} are in the folder; ${conflicts} ${conflicts === 1 ? "has" : "have"} conflict marks to settle.` : `Kept ${name}. ${n} ${files === 1 ? "is" : "are"} in the folder.`;
}

/** The line after Keep when the log already says how many files came over: which tool, and that the other copies are gone. */
export function keptShort(name: string): string {
  return `Kept ${name}. The other copies are gone.`;
}
