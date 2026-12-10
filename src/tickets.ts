import type { Redis } from "ioredis";
import { ENGINE_NAMES, type EngineTool } from "./types.js";
import { untrusted, UNTRUSTED_NOTE } from "./untrusted.js";

/**
 * Ticket → PR (Arun, 2026-12-06: engineers and a security company's co-founder are trying Friday, and he picked "Ticket to pr and ci
 * fixer" as what helps people "build and ship faster"): one flow from an issue to a reviewed, proven pull request the person approves.
 *
 * A GitHub issue (a link, or owner/name#12) or, in Arun's own build, a Linear issue (a link or ENG-42) is read with its title, text,
 * labels and comments; Friday writes a short plan card from it (what, the files it names, Done when from its acceptance criteria);
 * on Start a session works it on friday/<issue>-<slug> in its own copy; the check Friday already runs after every run (the verdict,
 * its cross-tool review and the fix rounds it sends back) decides; a proven change opens a pull request through the person's own gh
 * with a body that says what changed, what was checked and who reviewed it, closing the issue; a comment goes back on the ticket. The
 * person merges, by pressing Merge: never Friday by itself.
 *
 * Pure here, with the store; ship-loop.ts runs it, runner/ship-gh.ts makes the GitHub calls through this computer's gh.
 */

export type TicketSource = "github" | "linear";

export interface TicketRef {
  source: TicketSource;
  /** "owner/name#12" or "ENG-42": shown, and what a ticket is found again by. */
  key: string;
  url?: string;
  /** GitHub: owner/name and the number. */
  repo?: string;
  number?: number;
  /** Linear: the issue's identifier (ENG-42). */
  id?: string;
}

const GITHUB_URL = /https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)\b/i;
const GITHUB_SHORT = /^([\w.-]{1,100})\/([\w.-]{1,100})#(\d{1,7})$/;
const LINEAR_URL = /https?:\/\/linear\.app\/[\w-]+\/issue\/([A-Za-z][A-Za-z0-9]{0,9}-\d{1,7})\b/i;
const LINEAR_ID = /^([A-Za-z][A-Za-z0-9]{0,9}-\d{1,7})$/;

/**
 * A ticket named in some text: a GitHub issue link anywhere in it, or owner/name#12 alone; with `linear` (Arun's own build, Linear
 * connected), a Linear issue link anywhere, or an identifier like ENG-42 alone. A pull request link is not a ticket.
 */
export function parseTicketRef(text: string, o: { linear?: boolean } = {}): TicketRef | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  const g = GITHUB_URL.exec(t);
  if (g) {
    const repo = `${g[1]}/${g[2]}`;
    const number = Number(g[3]);
    return { source: "github", key: `${repo}#${number}`, url: `https://github.com/${repo}/issues/${number}`, repo, number };
  }
  const s = GITHUB_SHORT.exec(t);
  if (s && !s[1]!.includes("..") && !s[2]!.includes("..")) {
    const repo = `${s[1]}/${s[2]}`;
    const number = Number(s[3]);
    return { source: "github", key: `${repo}#${number}`, url: `https://github.com/${repo}/issues/${number}`, repo, number };
  }
  if (!o.linear) return null;
  const l = LINEAR_URL.exec(t);
  if (l) return { source: "linear", key: l[1]!.toUpperCase(), id: l[1]!.toUpperCase(), url: l[0] };
  const i = LINEAR_ID.exec(t);
  if (i) return { source: "linear", key: i[1]!.toUpperCase(), id: i[1]!.toUpperCase() };
  return null;
}

/** Whether the whole text is a ticket and nothing else: what the box starts as a ticket rather than a task in words. */
export const isBareTicket = (text: string, o: { linear?: boolean } = {}): boolean => {
  const t = (text ?? "").trim();
  return !!t && !/\s/.test(t) && !!parseTicketRef(t, o);
};

export interface Ticket extends TicketRef {
  title: string;
  body: string;
  labels: string[];
  comments: { author: string; body: string }[];
  state: "open" | "closed";
  /** Linear: the issue's own id (not its identifier), for a comment back. */
  nodeId?: string;
  /** Linear: the team's key, for its folder. */
  team?: string;
}

export interface TicketPlan {
  /** What it asks, in a sentence or two. */
  what: string;
  /** Files it names, likely touched. */
  files: string[];
  /** Done when: from its acceptance criteria, its checklist, or what it says should happen. */
  doneWhen: string[];
  /** Independent parts it lists, when it lists two or more: offered as "Split across N agents". */
  parts: string[];
}

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
const lines = (s: string) => s.replace(/\r\n/g, "\n").split("\n");
const BULLET = /^\s*(?:[-*+]|\d{1,2}[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/;
const CHECKBOX = /^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/;
const HEADING = /^\s*(?:#{1,6}\s+|\*\*)(.+?)(?:\*\*)?:?\s*$/;
const DONE_HEAD = /^(acceptance criteria|done when|definition of done|expected( behaviou?r| result)?|success criteria|requirements?)\b/i;
const PARTS_HEAD = /^(tasks?|parts?|todo|to do|steps|subtasks?|work items?)\b/i;
const FILE = /(?:^|[\s(`'"])((?:[\w@.-]+\/)*[\w@.-]+\.(?:tsx?|jsx?|mjs|cjs|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|php|vue|svelte|css|scss|html|md|json|ya?ml|toml|sql|sh))(?=$|[\s)`'",.:;])/g;

/** The bullet lines under the first heading matching `head`, until the next heading. */
function section(body: string, head: RegExp): string[] {
  const out: string[] = [];
  let inside = false;
  for (const l of lines(body)) {
    const h = HEADING.exec(l);
    if (h && !BULLET.test(l)) {
      if (inside) break;
      inside = head.test(h[1]!.trim());
      continue;
    }
    if (!inside) continue;
    const b = BULLET.exec(l);
    if (b) out.push(clip(b[1]!, 200));
  }
  return out;
}

/** Paths it names, in order, once each: in the body first, then the comments. */
export function filesNamed(texts: string[], max = 8): string[] {
  const seen = new Set<string>();
  for (const t of texts) {
    for (const m of t.matchAll(FILE)) {
      const f = m[1]!.replace(/^\.\//, "");
      // A version number or a domain isn't a file; a file needs a name before its extension.
      if (/^\d+(\.\d+)+$/.test(f) || /^(www\.|https?)/.test(f) || f.startsWith(".")) continue;
      seen.add(f);
      if (seen.size >= max) return [...seen];
    }
  }
  return [...seen];
}

/**
 * The plan card, read from the ticket (Arun's spec: "a short plan card (what, files likely touched, Done when derived from acceptance
 * criteria)"): Done when from an acceptance-criteria section, else its checklist, else its expected-behaviour lines, else that it does
 * what the title says; the tests passing is always last. Its parts are a checklist or a Tasks section of two or more items.
 */
export function ticketPlan(t: Pick<Ticket, "title" | "body" | "comments">): TicketPlan {
  const body = t.body ?? "";
  const prose = lines(body)
    .filter((l) => l.trim() && !HEADING.test(l) && !BULLET.test(l) && !/^\s*(```|>)/.test(l))
    .join(" ");
  const what = clip(prose || t.title, 240);
  const boxes = lines(body).flatMap((l) => ((m) => (m ? [clip(m[2]!, 200)] : []))(CHECKBOX.exec(l)));
  const accept = section(body, DONE_HEAD);
  const repro = /steps to reproduce|to reproduce/i.test(body);
  const done = accept.length ? accept : boxes.length ? boxes : repro ? ["The steps in the issue no longer reproduce the problem"] : [`${clip(t.title, 140)}, as the issue describes`];
  const doneWhen = [...done.slice(0, 6), "The project's tests pass"];
  const listed = section(body, PARTS_HEAD);
  const parts = (listed.length >= 2 ? listed : boxes.length >= 2 ? boxes : []).slice(0, 4);
  return { what, files: filesNamed([body, ...t.comments.map((c) => c.body)]), doneWhen, parts };
}

/** The ticket's branch: friday/<number or identifier>-<slug of its title>, as the label intake names one (github-issue.ts issueBranch). */
export function ticketBranch(t: Pick<TicketRef, "source" | "number" | "id" | "key">, title: string): string {
  const head = t.source === "github" && t.number ? String(t.number) : (t.id ?? t.key).toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  return `friday/${head}${slug ? `-${slug}` : ""}`;
}

/** What the session is told: the ticket fenced as someone else's words, the plan, and what it may and may not do. */
export function ticketBrief(t: Ticket, plan: TicketPlan, o: { split?: number; extra?: string } = {}): string {
  const said = untrusted(
    `${t.source === "github" ? "GitHub" : "Linear"} issue ${t.key}`,
    [`${t.title}`, t.body.trim() || "(The issue has no description.)", ...t.comments.slice(0, 8).map((c) => `Comment by ${c.author || "someone"}:\n${c.body.trim()}`)].join("\n\n"),
  );
  const parts = [
    `[Friday] Work this ticket into a pull request: ${t.key}${t.url ? ` (${t.url})` : ""}.`,
    o.extra ? `What the person added: ${o.extra}` : "",
    said,
    `The plan Friday read from it:\n- What: ${plan.what}${plan.files.length ? `\n- Files it names: ${plan.files.join(", ")}` : ""}\n- Done when:\n${plan.doneWhen.map((d) => `  - ${d}`).join("\n")}`,
    o.split && plan.parts.length >= 2
      ? `It has ${Math.min(o.split, plan.parts.length)} independent parts. Post them on the session's task board, one task each, so ${Math.min(o.split, plan.parts.length)} agents work them side by side in their own copies, then bring their work together here before you finish:\n${plan.parts.map((p, i) => `${i + 1}. ${p}`).join("\n")}`
      : "",
    "You're in a copy of the repository on the ticket's own branch. Make the change, keep it to what the ticket asks, add or update tests, and run them. Don't commit, push or open a pull request yourself: once Friday's check and a second agent's review pass, Friday commits, pushes and opens it for the person to merge. End with a short summary a reviewer can read: what you changed and anything to check.",
    UNTRUSTED_NOTE,
  ];
  return parts.filter(Boolean).join("\n\n");
}

export type TicketStage = "planning" | "building" | "checking" | "reviewing" | "pr" | "merged" | "needs" | "closed";
export const STAGE_ORDER: TicketStage[] = ["planning", "building", "checking", "reviewing", "pr", "merged"];
export const STAGE_WORD: Record<TicketStage, string> = { planning: "Planning", building: "Building", checking: "Checking", reviewing: "Reviewing", pr: "PR open", merged: "Merged", needs: "Needs you", closed: "Closed" };

export interface TicketJob {
  id: string;
  ref: TicketRef;
  title: string;
  plan: TicketPlan;
  stage: TicketStage;
  /** When it was made, and when it came to its stage. */
  at: number;
  stageAt: number;
  history: { stage: TicketStage; at: number }[];
  /** Where it came from: the box, ⌘K or the Tickets list, `/friday` on the issue, the friday label, Linear. */
  origin: "box" | "palette" | "comment" | "label" | "linear";
  /** The folder its copy is made from; the repository (owner/name) its pull request opens in. */
  folder?: string;
  repo?: string;
  branch: string;
  tool?: EngineTool;
  sid?: string;
  invite?: string;
  /** Asked to split across this many agents. */
  split?: number;
  /** Extra words with the ask (`/friday …` on the issue). */
  extra?: string;
  prUrl?: string;
  prNumber?: number;
  /** The check's word for the work and who reviewed it, as the pull request says them. */
  verdict?: string;
  reviewedBy?: string;
  /** Rounds of the person's "Ask for changes". */
  changes?: number;
  /** The run whose verdict was acted on, so one verdict opens or pushes once. */
  actedOn?: number;
  commented?: boolean;
  /** Why it waits on the person, or what went wrong. */
  note?: string;
  /** The issue comment that asked, to react on (`/friday` on an issue). */
  comment?: { id: number; repo: string };
  /** Linear: the issue's own id, for the comment back. */
  nodeId?: string;
  /** The person asked for changes after the pull request opened: the checked fix is pushed to it. */
  pendingPush?: boolean;
}

/** The stage, moved: kept in its history once per move. */
export function moved(j: TicketJob, stage: TicketStage, now: number, note?: string): TicketJob {
  if (j.stage === stage && note === undefined) return j;
  const { note: _old, ...rest } = j;
  return { ...rest, stage, stageAt: now, history: j.stage === stage ? j.history : [...j.history, { stage, at: now }].slice(-30), ...(note ? { note } : {}) };
}

/** The verdict's phase as the ticket's stage while it is being checked: reviewing once the review stage runs. */
export function checkingStage(stages: { key: string; state: string }[] | undefined): TicketStage {
  return stages?.some((s) => s.key === "review" && s.state === "running") ? "reviewing" : "checking";
}

/** What a settled check means for the ticket: a pull request (proven, or nothing could prove it), or the person. */
export function afterVerdict(phase: string, sent: boolean): "pr" | "needs" | "fixing" | "wait" {
  if (phase === "checking") return "wait";
  if (sent) return "fixing";
  if (phase === "verified" || phase === "unproven") return "pr";
  return "needs";
}

const VERDICT_WORD: Record<string, string> = { verified: "Verified", unproven: "Not proven", failed: "Failed", needs: "Needs you" };
export const verdictWord = (phase: string): string => VERDICT_WORD[phase] ?? phase;

/** The card's line: "PR #12 ready · Verified · reviewed by Codex". */
export function readyLine(j: Pick<TicketJob, "prNumber" | "verdict" | "reviewedBy" | "stage">): string {
  const n = j.prNumber ? `PR #${j.prNumber}` : "PR";
  const head = j.stage === "merged" ? `${n} merged` : `${n} ready`;
  return [head, j.verdict, j.reviewedBy ? `reviewed by ${j.reviewedBy}` : ""].filter(Boolean).join(" · ");
}

export interface PrBodyParts {
  summary: string;
  files: { path: string; add: number; del: number }[];
  checks: { name: string; ok: boolean | null; note?: string }[];
  review?: { by: string; verdict: string; summary?: string; issues: number };
  clip?: string;
  link?: string;
}

/**
 * The pull request's body: the summary, the ticket it closes (GitHub reads "Closes #N" to close it on merge; a Linear issue is linked
 * by its identifier, which Linear's GitHub link reads), what changed file by file, the check's results, the review, and the clip when
 * one was recorded. Only what happened is said: a section with nothing behind it is left out.
 */
export function ticketPrBody(j: Pick<TicketJob, "ref" | "title" | "plan" | "repo" | "verdict">, p: PrBodyParts): string {
  const out: string[] = [];
  const closes = j.ref.source === "github" ? (j.repo && j.ref.repo && j.repo.toLowerCase() !== j.ref.repo.toLowerCase() ? `Closes ${j.ref.repo}#${j.ref.number}` : `Closes #${j.ref.number}`) : `Fixes ${j.ref.key}`;
  out.push(`## Summary\n${p.summary.trim() ? clip(p.summary, 1200) : clip(j.plan.what, 600)}\n\n${closes}`);
  if (j.plan.doneWhen.length) out.push(`## Done when\n${j.plan.doneWhen.map((d) => `- ${d}`).join("\n")}`);
  if (p.files.length) {
    const rows = p.files.slice(0, 15).map((f) => `- \`${f.path.replace(/`/g, "'")}\` (+${f.add} −${f.del})`);
    out.push(`## What changed\n${rows.join("\n")}${p.files.length > 15 ? `\n- …and ${p.files.length - 15} more` : ""}`);
  }
  const checks = p.checks.length ? p.checks.map((c) => `- ${c.ok === true ? "✅" : c.ok === false ? "❌" : "➖"} ${c.name}${c.note ? ` · ${c.note}` : ""}`).join("\n") : "";
  if (checks || j.verdict) out.push(`## Checks\n${j.verdict ? `Friday's check: **${j.verdict}**${checks ? "\n" : ""}` : ""}${checks}`);
  if (p.review) out.push(`## Review\nReviewed by ${p.review.by}: ${p.review.verdict}${p.review.issues ? ` (${p.review.issues} finding${p.review.issues === 1 ? "" : "s"} fixed or left low)` : ""}.${p.review.summary ? `\n\n${clip(p.review.summary, 600)}` : ""}`);
  if (p.clip) out.push(`## Before and after\n${p.clip}`);
  out.push(`---\nOpened by Friday from ${j.ref.key}${p.link ? ` · [the session](${p.link})` : ""}. Merging is yours.`);
  return out.join("\n\n").slice(0, 30_000);
}

/** The comment back on the ticket, once its pull request is open. */
export function ticketComment(j: Pick<TicketJob, "prUrl" | "prNumber" | "verdict" | "reviewedBy" | "tool">): string {
  const by = j.tool ? ENGINE_NAMES[j.tool] : "Friday";
  const facts = [j.verdict ? `Check: ${j.verdict}` : "", j.reviewedBy ? `reviewed by ${j.reviewedBy}` : ""].filter(Boolean).join(" · ");
  return `Pull request${j.prNumber ? ` #${j.prNumber}` : ""} is open for this: ${j.prUrl}${facts ? `\n\n${facts}.` : ""}\n\n${by} worked it in Friday. Nothing merges until a person merges it.\n\n${TICKET_MARK}`;
}
/** Hidden in Friday's comment on a ticket, so it is never read as an ask. */
export const TICKET_MARK = "<!-- friday:ticket -->";

export interface TicketSettings {
  /** Start a ticket's work as soon as its plan is read, rather than waiting for Start. */
  autoStart: boolean;
}
export const TICKET_DEFAULTS: TicketSettings = { autoStart: false };
export function cleanTicketSettings(input: Record<string, unknown>, prev: TicketSettings = TICKET_DEFAULTS): TicketSettings {
  return { autoStart: typeof input.autoStart === "boolean" ? input.autoStart : prev.autoStart };
}

/** Tickets and their settings, kept in Redis: the last hundred. */
export class TicketStore {
  constructor(
    private redis: Redis,
    private prefix: string,
  ) {}
  private k = (s: string) => `${this.prefix}tickets:${s}`;

  async settings(): Promise<TicketSettings> {
    try {
      const raw = await this.redis.get(this.k("settings"));
      return raw ? cleanTicketSettings(JSON.parse(raw) as Record<string, unknown>) : { ...TICKET_DEFAULTS };
    } catch {
      return { ...TICKET_DEFAULTS };
    }
  }
  async saveSettings(s: TicketSettings): Promise<void> {
    await this.redis.set(this.k("settings"), JSON.stringify(s));
  }
  async get(id: string): Promise<TicketJob | null> {
    const raw = await this.redis.hget(this.k("jobs"), id);
    try {
      return raw ? (JSON.parse(raw) as TicketJob) : null;
    } catch {
      return null;
    }
  }
  async list(): Promise<TicketJob[]> {
    return (await this.redis.hvals(this.k("jobs")))
      .flatMap((r) => {
        try {
          return [JSON.parse(r) as TicketJob];
        } catch {
          return [];
        }
      })
      .sort((a, b) => b.at - a.at);
  }
  async put(j: TicketJob): Promise<void> {
    const m = this.redis.multi().hset(this.k("jobs"), j.id, JSON.stringify(j)).set(this.k(`key:${j.ref.key.toLowerCase()}`), j.id, "EX", 90 * 24 * 3600);
    if (j.sid) m.set(this.k(`sid:${j.sid}`), j.id, "EX", 90 * 24 * 3600);
    await m.exec();
    const all = await this.list();
    if (all.length > 100) await this.redis.hdel(this.k("jobs"), ...all.slice(100).map((x) => x.id));
  }
  /** The ticket already made for this issue, while it isn't closed: a second ask for it opens the same one. */
  async ofKey(key: string): Promise<TicketJob | null> {
    const id = await this.redis.get(this.k(`key:${key.toLowerCase()}`));
    const j = id ? await this.get(id) : null;
    return j && j.stage !== "closed" ? j : null;
  }
  async ofSession(sid: string): Promise<TicketJob | null> {
    const id = await this.redis.get(this.k(`sid:${sid}`));
    return id ? this.get(id) : null;
  }
  async remove(id: string): Promise<void> {
    await this.redis.hdel(this.k("jobs"), id);
  }
}
