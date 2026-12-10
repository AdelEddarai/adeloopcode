import type { Redis } from "ioredis";
import { ENGINE_NAMES, ENGINE_TOOLS, type EngineTool } from "./types.js";

/**
 * `/friday` in pull request comments (Arun, 2026-12-06, the Devin-inspired mock's item 6): a comment on a pull request that starts
 * `/friday <ask>` (`/friday fix this`, `/friday review`, `/friday explain …`, anything else a task in plain words) is picked up by
 * this computer's own `gh` looking every two minutes, so no webhook has to reach it. Friday reacts 👀 on the comment, starts a
 * session on the pull request's branch in a copy of its own (a review read-only, by a different tool than the one that wrote it; a
 * fix pushing a commit to the branch, never merging), then replies once, with what changed, the check's verdict and the way back,
 * and swaps 👀 for 👍 or 😕 (GitHub has no ✅ or ❌ reaction). No progress posts.
 *
 * Who can start work: only the person signed in to gh, by default; or, when they say so, anyone with write access to the
 * repository after the person's OK, held as a Permission in Needs you. Never anyone without write access. One job a pull request
 * at a time: a comment while one is going joins it (the same ask is noted once; another ask is passed on to it). Replies post
 * through the person's own gh login. Pure here, with the store; the server runs it (app.ts), the computer's gh does the GitHub
 * calls (runner/pr-comments.ts).
 */

export type PrVerb = "fix" | "review" | "explain" | "task";
export interface PrCommand {
  verb: PrVerb;
  /** The ask as written after `/friday` (the verb included, so "fix the failing check" stays whole). */
  text: string;
}

/** Hidden in every reply, so Friday never reads its own reply as an ask. */
export const REPLY_MARK = "<!-- friday:pr-command -->";

/**
 * A comment's `/friday` ask, or null. The first line that starts with `/friday` (a quote of someone else's ask, `> /friday …`, and
 * anything inside a code block don't count), with the lines after it as part of the ask.
 */
export function parsePrCommand(body: string): PrCommand | null {
  if (!body || body.includes(REPLY_MARK)) return null;
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const m = /^\s*\/friday(?:\s+(.*))?$/i.exec(line);
    if (!m) continue;
    const text = [m[1] ?? "", ...lines.slice(i + 1)].join("\n").trim().slice(0, 4000);
    if (!text) return { verb: "review", text: "review" };
    const first = text.split(/\s+/)[0]!.toLowerCase().replace(/[^a-z]/g, "");
    const verb: PrVerb = first === "fix" ? "fix" : first === "review" ? "review" : first === "explain" || first === "why" ? "explain" : "task";
    return { verb, text };
  }
  return null;
}

/** Whether an ask only reads (a review, an explanation) or changes the branch (a fix, a task). */
export const readOnly = (v: PrVerb): boolean => v === "review" || v === "explain";

export type PrWho = "me" | "write-ok";
export interface PrCommandSettings {
  on: boolean;
  /** Only the person signed in to gh, or people with write access after the person's OK. */
  who: PrWho;
  /** owner/name: the repositories it answers in. Empty while none is picked. */
  repos: string[];
  /** The tool for a review; `auto`: a ready one other than the tool that wrote the pull request. */
  reviewTool: EngineTool | "auto";
  /** The tool for a fix or task when the one that wrote the pull request isn't here; `auto`: the first ready one. */
  fixTool: EngineTool | "auto";
}

export const PR_COMMAND_DEFAULTS: PrCommandSettings = { on: false, who: "me", repos: [], reviewTool: "auto", fixTool: "auto" };
const isTool = (v: unknown): v is EngineTool => typeof v === "string" && (ENGINE_TOOLS as string[]).includes(v);
export const isRepo = (v: string): boolean => /^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(v) && !v.includes("..");

export function cleanPrSettings(input: Record<string, unknown>, prev: PrCommandSettings = PR_COMMAND_DEFAULTS): PrCommandSettings {
  const repos = Array.isArray(input.repos)
    ? [...new Set(input.repos.map((r) => (typeof r === "string" ? r.trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$|\/$/g, "") : "")).filter(isRepo))].slice(0, 30)
    : prev.repos;
  return {
    on: typeof input.on === "boolean" ? input.on : prev.on,
    who: input.who === "write-ok" || input.who === "me" ? input.who : prev.who,
    repos,
    reviewTool: input.reviewTool === "auto" || isTool(input.reviewTool) ? (input.reviewTool as EngineTool | "auto") : prev.reviewTool,
    fixTool: input.fixTool === "auto" || isTool(input.fixTool) ? (input.fixTool as EngineTool | "auto") : prev.fixTool,
  };
}

/** What happens to a comment's ask: start it, hold it for the person's OK, or let it be (said nowhere: nobody is answered who may not ask). */
export type PrPermission = "go" | "ask" | "ignore";
export function permissionFor(author: string, me: string, who: PrWho, write: boolean): PrPermission {
  if (me && author.toLowerCase() === me.toLowerCase()) return "go";
  if (who === "write-ok" && write) return "ask";
  return "ignore";
}
/** GitHub's word for what someone may do in a repository, as write access or not. */
export const canWrite = (permission: string): boolean => ["admin", "maintain", "write"].includes(permission.toLowerCase());

/** A comment on a pull request, as the computer's gh read it (runner/pr-comments.ts). */
export interface PrComment {
  id: number;
  /** A comment in the conversation, or one on a line of the diff. */
  kind: "issue" | "review";
  repo: string;
  pr: number;
  author: string;
  body: string;
  url: string;
  at: number;
  path?: string;
  line?: number;
  /** A comment on an issue, not a pull request: Ticket → PR takes its `/friday` (ship-loop.ts). */
  onIssue?: boolean;
}

export type PrJobState = "asking" | "working" | "done" | "failed" | "denied";
export interface PrJob {
  id: string;
  repo: string;
  pr: number;
  verb: PrVerb;
  text: string;
  author: string;
  /** The comment that started it, and any that joined it while it went. */
  comments: { id: number; kind: "issue" | "review"; author: string; url: string; text: string; path?: string; line?: number }[];
  state: PrJobState;
  at: number;
  sid?: string;
  invite?: string;
  tool?: EngineTool;
  ended?: number;
  /** When its run ended, waiting for the check's verdict before the one reply. */
  endedRun?: { at: number; outcome: "done" | "failed"; summary: string };
  replied?: boolean;
  note?: string;
}

/** What a new comment does with the job already going on its pull request: a new job, the same ask again, or a new ask for it. */
export function coalesce(active: PrJob | null | undefined, cmd: PrCommand): "new" | "same" | "follow-up" {
  if (!active || active.state === "done" || active.state === "failed" || active.state === "denied") return "new";
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[.!?]+$/, "").trim();
  if (active.verb === cmd.verb && norm(active.text) === norm(cmd.text)) return "same";
  if (active.verb === cmd.verb && readOnly(cmd.verb)) return "same";
  return "follow-up";
}

/** The coding tool that wrote a pull request, from what it says of itself (its Co-Authored-By line, "Generated with …"). */
export function authorToolOf(text: string): EngineTool | null {
  const t = text.toLowerCase();
  if (/claude code|co-authored-by: claude|anthropic\.com/.test(t)) return "claude";
  if (/\bcodex\b|openai/.test(t)) return "codex";
  if (/\bcursor\b/.test(t)) return "cursor";
  if (/\bcopilot\b/.test(t)) return "copilot";
  return null;
}

/**
 * Which coding tool takes the ask. A review: the person's pick when it is ready and isn't the tool that wrote the pull request,
 * else any ready one that isn't (a cross-tool review), else none. A fix or a task: the tool that wrote it when it is here, else the
 * person's pick, else the first ready one.
 */
export function toolFor(verb: PrVerb, s: Pick<PrCommandSettings, "reviewTool" | "fixTool">, authorTool: EngineTool | null, ready: EngineTool[]): EngineTool | null {
  if (readOnly(verb)) {
    const pick = s.reviewTool !== "auto" && ready.includes(s.reviewTool) && s.reviewTool !== authorTool ? s.reviewTool : null;
    return pick ?? ready.find((t) => t !== authorTool) ?? null;
  }
  if (authorTool && ready.includes(authorTool)) return authorTool;
  if (s.fixTool !== "auto" && ready.includes(s.fixTool)) return s.fixTool;
  return ready[0] ?? null;
}

/** What the session is told: the ask, where it was made, and what it may and may not do. */
export function prBrief(job: PrJob, pr: { title: string; url: string; branch: string; base?: string }): string {
  const c = job.comments[0]!;
  const where = c.path ? ` on ${c.path}${c.line ? `:${c.line}` : ""}` : "";
  const parts = [
    `[Friday] @${job.author} asked on pull request #${job.pr} in ${job.repo}, “${pr.title}”${where}:`,
    `> /friday ${job.text.replace(/\n/g, "\n> ")}`,
    `${pr.url}`,
    `You are in a copy of the repository on the pull request's branch, ${pr.branch}${pr.base ? ` (it goes into ${pr.base})` : ""}.`,
  ];
  if (job.verb === "review") parts.push("Review the pull request: read the change against what it says it does, run the tests if you can, and list what must change before it merges, each with its file and line. Change nothing.");
  else if (job.verb === "explain") parts.push("Answer the question from the code, briefly, pointing at files and lines. Change nothing.");
  else parts.push(`Do what was asked${c.path ? ", at that place in the code" : ""}. Keep the change to what was asked, run the tests, then commit it and push it to ${pr.branch} (git push). Never merge the pull request, never force-push, and never push to another branch.`);
  parts.push("Don't comment on the pull request or react to comments yourself: Friday replies once, for you. End with a short summary a reviewer can read on GitHub: what you changed (or found), and anything to check.");
  return parts.join("\n\n");
}

/** The one reply on the pull request: the result, the check's verdict, the way back to the session. */
export function prReply(job: PrJob, r: { outcome: "done" | "failed"; summary: string; verdict?: string; commit?: string; link?: string }): string {
  const tool = job.tool ? ENGINE_NAMES[job.tool] : "Friday";
  const head =
    r.outcome === "failed"
      ? `${tool} couldn't finish this.`
      : readOnly(job.verb)
        ? ""
        : r.commit
          ? `Pushed ${r.commit.slice(0, 8)} to the branch.`
          : "";
  const verdict = r.verdict && !readOnly(job.verb) ? `Check: ${r.verdict}.` : "";
  const body = r.summary.trim().slice(0, 3500);
  const quoted = `> /friday ${job.text.split("\n")[0]!.slice(0, 200)}${job.comments.length > 1 ? ` (and ${job.comments.length - 1} more)` : ""}`;
  return [quoted, [head, verdict].filter(Boolean).join(" "), body, r.link ? `[Open in Friday](${r.link}) · ${tool} on @${job.author}'s ask, through their own GitHub login.` : `${tool}, through @${job.author === "" ? "the owner" : job.author}'s own GitHub login.`, REPLY_MARK].filter(Boolean).join("\n\n");
}

/** Where `/friday` asks are kept: settings, what each repository's look has seen, and the jobs. */
export class PrCommandStore {
  constructor(
    private redis: Redis,
    private prefix: string,
  ) {}
  private k = (s: string) => `${this.prefix}prcmd:${s}`;

  async settings(): Promise<PrCommandSettings> {
    const raw = await this.redis.get(this.k("settings"));
    try {
      return raw ? cleanPrSettings(JSON.parse(raw) as Record<string, unknown>) : { ...PR_COMMAND_DEFAULTS };
    } catch {
      return { ...PR_COMMAND_DEFAULTS };
    }
  }
  async saveSettings(s: PrCommandSettings): Promise<void> {
    await this.redis.set(this.k("settings"), JSON.stringify(s));
  }

  /** When a repository was last looked at (comments after it are new), and how that look went; null before its first look. */
  async look(repo: string): Promise<{ since: number; at: number; note: string } | null> {
    const raw = await this.redis.get(this.k(`look:${repo}`));
    try {
      return raw ? (JSON.parse(raw) as { since: number; at: number; note: string }) : null;
    } catch {
      return null;
    }
  }
  async looked(repo: string, v: { since: number; at: number; note: string }): Promise<void> {
    await this.redis.set(this.k(`look:${repo}`), JSON.stringify(v), "EX", 60 * 24 * 3600);
  }
  /** A comment taken once: false when it was taken before (a second look, or a second node). */
  async take(repo: string, kind: string, id: number): Promise<boolean> {
    return (await this.redis.set(this.k(`seen:${repo}:${kind}:${id}`), "1", "EX", 30 * 24 * 3600, "NX")) === "OK";
  }

  async job(id: string): Promise<PrJob | null> {
    const raw = await this.redis.hget(this.k("jobs"), id);
    return raw ? (JSON.parse(raw) as PrJob) : null;
  }
  async jobs(): Promise<PrJob[]> {
    return (await this.redis.hvals(this.k("jobs"))).flatMap((r) => {
      try {
        return [JSON.parse(r) as PrJob];
      } catch {
        return [];
      }
    }).sort((a, b) => b.at - a.at);
  }
  async put(j: PrJob): Promise<void> {
    const m = this.redis.multi().hset(this.k("jobs"), j.id, JSON.stringify(j));
    const active = this.k(`active:${j.repo}#${j.pr}`);
    if (j.state === "asking" || j.state === "working") m.set(active, j.id);
    else if ((await this.redis.get(active)) === j.id) m.del(active);
    if (j.sid) m.set(this.k(`sid:${j.sid}`), j.id, "EX", 30 * 24 * 3600);
    await m.exec();
    // The last hundred kept.
    const all = await this.jobs();
    if (all.length > 100) await this.redis.hdel(this.k("jobs"), ...all.slice(100).map((x) => x.id));
  }
  async active(repo: string, pr: number): Promise<PrJob | null> {
    const id = await this.redis.get(this.k(`active:${repo}#${pr}`));
    return id ? this.job(id) : null;
  }
  async ofSession(sid: string): Promise<PrJob | null> {
    const id = await this.redis.get(this.k(`sid:${sid}`));
    return id ? this.job(id) : null;
  }
}
