import type { Redis } from "ioredis";
import { tailLog, type CheckFailure } from "./pr-checks.js";
import { ENGINE_NAMES, ENGINE_TOOLS, type EngineTool } from "./types.js";
import { untrusted, UNTRUSTED_NOTE } from "./untrusted.js";

/**
 * The CI fixer (Arun, 2026-12-06: "Ticket to pr and ci fixer"): Friday watches CI on the pull requests it opened (and, when the person
 * turns it on, their own) through this computer's gh, every little while. On a red run it first re-runs the failed jobs once: a run
 * that passes then was flaky, said so, and no code changes. Red again, it reads the failing job's log trimmed to the step that failed
 * and its errors, has an agent reproduce it in the pull request's own copy, fix it and run it again, pushes the fix to the pull
 * request's branch, and comments what failed, why, what changed and the local re-run. It never pushes to main or the default branch,
 * only to branches it may touch, at most a few fixes a pull request a day; after the tries it is given it says so plainly on the pull
 * request and in Needs you, with the log.
 *
 * Pure here, with the store; ship-loop.ts runs it.
 */

export type CiScope = "friday" | "mine";
export interface CiSettings {
  on: boolean;
  /** Friday's own pull requests only, or the person's own too. */
  scope: CiScope;
  /** Fixes tried on one red streak before it says a person is needed. */
  tries: number;
  /** The coding tool that fixes; `auto`: the one that wrote it when it's here, else the first ready. */
  tool: EngineTool | "auto";
  /** Fixes a pull request a day, at most. */
  perDay: number;
}
export const CI_DEFAULTS: CiSettings = { on: true, scope: "friday", tries: 2, tool: "auto", perDay: 4 };
const isTool = (v: unknown): v is EngineTool => typeof v === "string" && (ENGINE_TOOLS as string[]).includes(v);
const within = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);

export function cleanCiSettings(input: Record<string, unknown>, prev: CiSettings = CI_DEFAULTS): CiSettings {
  return {
    on: typeof input.on === "boolean" ? input.on : prev.on,
    scope: input.scope === "friday" || input.scope === "mine" ? input.scope : prev.scope,
    tries: within(input.tries, 1, 3, prev.tries),
    tool: input.tool === "auto" || isTool(input.tool) ? (input.tool as EngineTool | "auto") : prev.tool,
    perDay: within(input.perDay, 1, 10, prev.perDay),
  };
}

/** Branch names nobody's fix is pushed to, whatever the repository calls its default. */
const PROTECTED = /^(main|master|trunk|develop|development|release|production|prod|staging)$/i;

/**
 * Whether Friday may push a fix to this pull request's branch: never a fork's (it can't), never the base or the default branch or one
 * named like a mainline, and only Friday's own pull requests unless the person turned on their own, and then only theirs.
 */
export function mayTouch(pr: { branch: string; base: string; defaultBranch?: string; fork?: boolean; author?: string }, origin: CiScope, s: Pick<CiSettings, "scope">, me: string): { ok: true } | { ok: false; why: string } {
  const b = pr.branch.trim();
  if (!b) return { ok: false, why: "The pull request's branch couldn't be read." };
  if (pr.fork) return { ok: false, why: "The pull request's branch is on a fork, so Friday can't push to it." };
  if (b === pr.base || (pr.defaultBranch && b === pr.defaultBranch) || PROTECTED.test(b)) return { ok: false, why: `Friday never pushes to ${b}.` };
  if (origin === "friday") return { ok: true };
  if (s.scope !== "mine") return { ok: false, why: "Only Friday's own pull requests are fixed (Settings › Connections › CI fixer)." };
  if (!me || !pr.author || pr.author.toLowerCase() !== me.toLowerCase()) return { ok: false, why: "Only your own pull requests are fixed." };
  return { ok: true };
}

/** Fixes left today for a pull request, from when each started. */
export const fixesLeft = (attempts: readonly number[], now: number, perDay: number): number => perDay - attempts.filter((t) => now - t < 24 * 3_600_000).length;

export type CiState = "watching" | "rerunning" | "fixing" | "pushed" | "fixed" | "flaky" | "gave-up" | "closed";

export interface CiWatch {
  /** owner/name#number */
  id: string;
  repo: string;
  pr: number;
  url: string;
  branch: string;
  base: string;
  title?: string;
  origin: CiScope;
  /** The ticket whose pull request it is, and the session that works it. */
  ticket?: string;
  sid?: string;
  invite?: string;
  tool?: EngineTool;
  state: CiState;
  at: number;
  stateAt: number;
  /** The head commit last looked at. */
  head?: string;
  /** Fixes tried on this red streak. */
  tries: number;
  /** Heads whose failed jobs were re-run once, and Friday's own pushes, which aren't. */
  reran: string[];
  /** When each fix started, for the daily cap. */
  attempts: number[];
  failing?: string[];
  /** The trimmed log of the first failing job. */
  log?: string;
  /** Friday's last fix, pushed. */
  pushed?: string;
  /** The line on the pull request's card. */
  line: string;
  history: { at: number; text: string }[];
  note?: string;
  /** The session's last event when the fix was asked for: its run after it is the fix. */
  fixSeq?: number;
}

export interface CiLook {
  pr: "open" | "merged" | "closed";
  head: string;
  state: "failing" | "running" | "passing" | "none";
  failing: CheckFailure[];
}

export type CiAction =
  | { kind: "wait"; why: string }
  | { kind: "closed"; merged: boolean }
  | { kind: "green" }
  | { kind: "flaky" }
  | { kind: "fixed" }
  | { kind: "rerun"; runIds: string[] }
  | { kind: "fix"; try: number }
  | { kind: "give-up"; why: string };

/** How long after a re-run or a push GitHub is given before a red is read as its answer, not the old run's. */
export const SETTLE_MS = Number(process.env.FRIDAY_CI_SETTLE_MS) >= 0 && process.env.FRIDAY_CI_SETTLE_MS ? Number(process.env.FRIDAY_CI_SETTLE_MS) : 60_000;

/**
 * The next step at a look. A red head not re-run yet is re-run once (Friday's own pushes never are); still red, a fix while tries and
 * the day's cap allow; else the person. Green after a re-run is flaky; green after a push is fixed.
 */
export function ciNext(w: CiWatch, look: CiLook, s: Pick<CiSettings, "tries" | "perDay">, now: number, settle = SETTLE_MS): CiAction {
  if (look.pr !== "open") return { kind: "closed", merged: look.pr === "merged" };
  if (w.state === "fixing") return { kind: "wait", why: "the agent is fixing it" };
  if (w.state === "gave-up" && look.head === w.head && look.state !== "passing") return { kind: "wait", why: "it waits on you" };
  if ((w.state === "rerunning" || w.state === "pushed") && now - w.stateAt < settle && look.state !== "passing") return { kind: "wait", why: "GitHub is picking it up" };
  if (look.state === "running" || look.state === "none") return { kind: "wait", why: look.state === "running" ? "CI is running" : "no checks yet" };
  if (look.state === "passing") {
    if (w.state === "rerunning") return { kind: "flaky" };
    if (w.state === "pushed") return { kind: "fixed" };
    return { kind: "green" };
  }
  const runIds = [...new Set(look.failing.map((f) => f.runId).filter((x): x is string => !!x))];
  if (!w.reran.includes(look.head) && runIds.length) return { kind: "rerun", runIds };
  if (w.tries >= s.tries) return { kind: "give-up", why: `CI is still red after ${w.tries} ${w.tries === 1 ? "fix" : "fixes"}.` };
  if (fixesLeft(w.attempts, now, s.perDay) <= 0) return { kind: "give-up", why: `Friday has tried ${s.perDay} fixes on this pull request today, the most it does in a day.` };
  return { kind: "fix", try: w.tries + 1 };
}

/** The line on a pull request's card, by where the fixer stands. */
export function ciLine(w: Pick<CiWatch, "state" | "tries" | "pushed" | "failing">): string {
  switch (w.state) {
    case "watching":
      return "CI watched";
    case "rerunning":
      return `CI red · re-running ${w.failing?.length === 1 ? w.failing[0] : "the failed jobs"} once`;
    case "fixing":
      return `CI red → fixing · try ${w.tries}`;
    case "pushed":
      return `Fix pushed${w.pushed ? ` · ${w.pushed.slice(0, 7)}` : ""} · waiting for CI`;
    case "fixed":
      return w.pushed ? `Fixed · pushed ${w.pushed.slice(0, 7)}` : "Fixed";
    case "flaky":
      return "Flaky · passed on a re-run, no code changed";
    case "gave-up":
      return "CI red · needs you";
    case "closed":
      return "Closed";
  }
}

const ERRORISH = /(##\[error\]|\berror\b|\bfail(ed|ing|ure)?\b|✗|✕|×|\bassert(ion)?\b|\bexpected\b|\bexception\b|traceback|\bpanic\b|cannot find|not found|is not defined|undefined|\bTS\d{4}\b|exit code [1-9])/i;

/**
 * A failing job's log trimmed to what a person or an agent reads: GitHub's prefixes gone, then the step that failed (from its
 * `##[group]Run …` to its `##[error]`), and inside it the error lines with a line either side; capped, keeping the end.
 */
export function trimCiLog(log: string, max = 4000): string {
  const all = tailLog(log ?? "", Number.MAX_SAFE_INTEGER).split("\n");
  if (!all.length || (all.length === 1 && !all[0])) return "";
  const lastErr = all.findLastIndex((l) => l.includes("##[error]"));
  const end = lastErr >= 0 ? lastErr : all.length - 1;
  const groupAt = all.slice(0, end + 1).findLastIndex((l) => /^##\[group\]Run /.test(l));
  const step = all.slice(groupAt >= 0 ? groupAt : 0, end + 1).filter((l) => !/^##\[(end)?group\]$/.test(l) && !/^##\[endgroup\]/.test(l));
  const join = (ls: string[]) => ls.join("\n").replace(/^##\[group\]/gm, "").replace(/^##\[error\]/gm, "Error: ");
  let text = join(step);
  if (text.length > max) {
    // The errors and a line either side, the step's first line kept, gaps marked.
    const keep = new Set<number>([0]);
    step.forEach((l, i) => {
      if (ERRORISH.test(l)) for (const k of [i - 1, i, i + 1]) if (k >= 0 && k < step.length) keep.add(k);
    });
    const picked: string[] = [];
    let last = -1;
    for (const i of [...keep].sort((a, b) => a - b)) {
      if (last >= 0 && i > last + 1) picked.push("…");
      picked.push(step[i]!);
      last = i;
    }
    text = join(picked);
  }
  if (text.length > max) {
    text = text.slice(-max);
    const nl = text.indexOf("\n");
    text = `…${nl >= 0 ? text.slice(nl) : text}`;
  }
  return text.trim();
}

/** The command the failing step ran, from its `##[group]Run …` line: what the agent runs first to reproduce it. */
export function failingCommand(log: string): string {
  const all = tailLog(log ?? "", Number.MAX_SAFE_INTEGER).split("\n");
  const lastErr = all.findLastIndex((l) => l.includes("##[error]"));
  const upTo = all.slice(0, (lastErr >= 0 ? lastErr : all.length - 1) + 1);
  const m = /^##\[group\]Run (.+)$/.exec(upTo.findLast((l) => /^##\[group\]Run /.test(l)) ?? "");
  return (m?.[1] ?? "").trim().slice(0, 300);
}

/** The first error line in a trimmed log, for "What failed". */
export const firstError = (log: string): string => (log.split("\n").find((l) => ERRORISH.test(l) && !/^Error: Process completed with exit code/.test(l)) ?? log.split("\n").find((l) => ERRORISH.test(l)) ?? "").trim().slice(0, 240);

/** What the agent is told: the failing checks with their logs fenced, reproduce first, fix, run again, say the re-run. */
export function ciBrief(w: Pick<CiWatch, "url" | "branch" | "tries">, failures: { name: string; log?: string; command?: string; link?: string }[], triesAllowed: number): string {
  const parts = failures.map((f) => `### ${f.name.replace(/\s+/g, " ").slice(0, 80)}${f.link ? `\n${f.link}` : ""}${f.command ? `\nThe step that failed ran: \`${f.command.replace(/`/g, "'")}\`` : ""}\n${f.log ? untrusted(`CI log of ${f.name}`, f.log) : "(No log could be read for this one.)"}`);
  const cmd = failures.find((f) => f.command)?.command;
  return [
    `[Friday · CI fixer] CI is red on the pull request ${w.url} (branch ${w.branch}), and a re-run of the failed jobs failed again, so it isn't flaky. Fix ${w.tries > 1 ? `(try ${w.tries} of ${triesAllowed})` : `(try 1 of ${triesAllowed})`}:`,
    parts.join("\n\n"),
    `1. Reproduce it first, here in this copy: run ${cmd ? `\`${cmd.replace(/`/g, "'")}\`` : "the same command the failing step ran"} (install what it needs first, as CI does).`,
    "2. Find why it fails and fix the cause, in this pull request's code. If it isn't caused by this change or can't be reproduced here, say so plainly instead of working around it.",
    "3. Run it again and end your reply with one line: `Local re-run: <command> → passed` (or failed, with why).",
    "Don't commit or push: Friday pushes your fix to the pull request's branch and comments on it. Never touch CI settings or workflows to make a check pass.",
    UNTRUSTED_NOTE,
  ].join("\n\n");
}

/** The agent's "Local re-run: …" line, when it gave one. */
export const localRerun = (said: string): string => (/^[\s>*_-]*local re-?run:\s*(.+)$/im.exec(said ?? "")?.[1] ?? "").replace(/[`*_]+/g, "").trim().slice(0, 200);

/** Hidden in every comment of the fixer's, so nothing reads it as an ask. */
export const CI_MARK = "<!-- friday:ci-fixer -->";

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

/** The comment once a fix is pushed: what failed, why, what changed, and the local re-run. */
export function ciFixComment(p: { failing: string[]; error: string; why: string; files: { path: string; add: number; del: number }[]; sha: string; rerun: string; tool?: EngineTool; tries: number }): string {
  const by = p.tool ? ENGINE_NAMES[p.tool] : "Friday";
  const files = p.files.slice(0, 8).map((f) => `\`${f.path.replace(/`/g, "'")}\` (+${f.add} −${f.del})`).join(", ");
  return [
    `**CI was red here; Friday pushed a fix (${p.sha.slice(0, 7)}).**`,
    `**What failed:** ${p.failing.map((n) => `\`${n.replace(/`/g, "'")}\``).join(", ") || "a check"}${p.error ? ` · ${clip(p.error, 200)}` : ""}`,
    `**Why:** ${p.why.trim() ? clip(p.why, 600) : "The agent didn't say."}`,
    `**What changed:** ${files || "see the commit"}${p.files.length > 8 ? ` and ${p.files.length - 8} more` : ""}`,
    `**Local re-run:** ${p.rerun || "not reported"}`,
    `A re-run of the failed jobs failed first, so this wasn't flaky. ${by} fixed it in Friday${p.tries > 1 ? ` on try ${p.tries}` : ""}; CI runs again on the new commit.`,
    CI_MARK,
  ].join("\n\n");
}

/** The comment when it stops: said plainly, with the log. */
export function ciGiveUpComment(p: { failing: string[]; why: string; log: string; tries: number }): string {
  const log = p.log.trim() ? `\n\n<details><summary>The failing log</summary>\n\n\`\`\`\n${p.log.replace(/```/g, "ʼʼʼ").slice(-3000)}\n\`\`\`\n\n</details>` : "";
  return `**Friday couldn't fix the failing CI here${p.tries ? ` after ${p.tries} ${p.tries === 1 ? "try" : "tries"}` : ""}.** ${clip(p.why, 400)}\n\nFailing: ${p.failing.map((n) => `\`${n.replace(/`/g, "'")}\``).join(", ") || "a check"}. A person needs to look; Friday won't try again on this commit.${log}\n\n${CI_MARK}`;
}

/** Watches and the settings, in Redis. */
export class CiStore {
  constructor(
    private redis: Redis,
    private prefix: string,
  ) {}
  private k = (s: string) => `${this.prefix}cifix:${s}`;

  async settings(): Promise<CiSettings> {
    try {
      const raw = await this.redis.get(this.k("settings"));
      return raw ? cleanCiSettings(JSON.parse(raw) as Record<string, unknown>) : { ...CI_DEFAULTS };
    } catch {
      return { ...CI_DEFAULTS };
    }
  }
  async saveSettings(s: CiSettings): Promise<void> {
    await this.redis.set(this.k("settings"), JSON.stringify(s));
  }
  async get(id: string): Promise<CiWatch | null> {
    const raw = await this.redis.hget(this.k("watches"), id);
    try {
      return raw ? (JSON.parse(raw) as CiWatch) : null;
    } catch {
      return null;
    }
  }
  async list(): Promise<CiWatch[]> {
    return (await this.redis.hvals(this.k("watches")))
      .flatMap((r) => {
        try {
          return [JSON.parse(r) as CiWatch];
        } catch {
          return [];
        }
      })
      .sort((a, b) => b.at - a.at);
  }
  async put(w: CiWatch): Promise<void> {
    const m = this.redis.multi().hset(this.k("watches"), w.id, JSON.stringify(w));
    if (w.sid) m.set(this.k(`sid:${w.sid}`), w.id, "EX", 30 * 24 * 3600);
    await m.exec();
    const all = await this.list();
    // Closed ones go first when there are too many.
    if (all.length > 60) await this.redis.hdel(this.k("watches"), ...all.filter((x) => x.state === "closed").slice(0, all.length - 60).map((x) => x.id));
  }
  async ofSession(sid: string): Promise<CiWatch | null> {
    const id = await this.redis.get(this.k(`sid:${sid}`));
    return id ? this.get(id) : null;
  }
}

/** A watch moved to a state, its line and history kept. */
export function ciMoved(w: CiWatch, state: CiState, now: number, extra: Partial<CiWatch> = {}): CiWatch {
  const next: CiWatch = { ...w, ...extra, state, stateAt: w.state === state ? w.stateAt : now };
  next.line = ciLine(next);
  if (next.line !== w.line || state !== w.state) next.history = [...w.history, { at: now, text: next.line }].slice(-20);
  return next;
}
