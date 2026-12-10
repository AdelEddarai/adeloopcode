import { ownersOf, type OwnerRule } from "./repo-ways.js";

/**
 * On-call helper (spec 26, item 10; Arun, 2026-12-09): an alert, a stack trace or a Sentry link pasted, read for the files and lines
 * it points at, matched to the repo, and the commits that touched those lines lately ranked as the likely cause, each with its owner
 * (CODEOWNERS, else its author). A revert or a fix is drafted for the person to send: nothing goes up on its own. Pure: the runner
 * reads git and, with the person's own Sentry token, the issue (runner/eng.ts).
 */

export interface Frame {
  file: string;
  line?: number;
  fn?: string;
}

export interface Alert {
  title: string;
  frames: Frame[];
  sentry?: { base: string; org?: string; issue: string };
  /** When it started, if the alert says (ms). */
  at?: number;
}

const SENTRY = /(https?:\/\/[^/\s]*sentry[^/\s]*)\/(?:organizations\/([\w-]+)\/)?issues\/(\d+)/i;

/** Frames from the stack traces people paste: JavaScript, Python, Go, Ruby, Java and Rust, app code first, libraries left out. */
export function parseAlert(text: string): Alert {
  const frames: Frame[] = [];
  const push = (file: string, line?: string, fn?: string) => {
    const f = file.replace(/^file:\/\//, "").replace(/^webpack:\/\/\/?(\.\/)?/, "").replace(/\?.*$/, "");
    if (/node_modules|site-packages|dist-packages|\/usr\/lib|<anonymous>|^internal\/|^node:|\/gems\/|\/go\/pkg\/mod\/|\.cargo\/registry|^native$/.test(f)) return;
    if (!frames.some((x) => x.file === f && x.line === (line ? Number(line) : undefined))) frames.push({ file: f, ...(line ? { line: Number(line) } : {}), ...(fn ? { fn } : {}) });
  };
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    let m: RegExpExecArray | null;
    if ((m = /^at (?:async )?(?:(.+?) \()?(.+?):(\d+)(?::\d+)?\)?$/.exec(l))) push(m[2]!, m[3], m[1]);
    else if ((m = /^File "(.+?)", line (\d+)(?:, in (.+))?/.exec(l))) push(m[1]!, m[2], m[3]);
    else if ((m = /^at ([\w$.<>]+)\(([\w$]+\.(?:java|kt|scala)):(\d+)\)/.exec(l))) push(m[2]!, m[3], m[1]);
    else if ((m = /^(?:from )?([\w./-]+\.rb):(\d+)(?::in [`'](.+)')?/.exec(l))) push(m[1]!, m[2], m[3]);
    else if ((m = /^([\w./-]+\.go):(\d+)/.exec(l))) push(m[1]!, m[2]);
    else if ((m = /^(?:at )?([\w./-]+\.rs):(\d+)(?::\d+)?$/.exec(l))) push(m[1]!, m[2]);
    // A bare path and line anywhere in a message ("TypeError in src/csv.ts:14").
    else if ((m = /(?:^|\s)((?:[\w.-]+\/)+[\w.-]+\.[a-z]{1,5}):(\d+)/.exec(l))) push(m[1]!, m[2]);
  }
  const sm = SENTRY.exec(text);
  const firstLine = text.split(/\r?\n/).map((x) => x.trim()).find((x) => x && !/^https?:\/\//.test(x) && !/^at |^File "/.test(x)) ?? "";
  const when = /\b(20\d\d-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d)?(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?)/.exec(text);
  return {
    title: firstLine.slice(0, 200) || (sm ? `Sentry issue ${sm[3]}` : "The alert"),
    frames: frames.slice(0, 12),
    ...(sm ? { sentry: { base: sm[1]!, ...(sm[2] ? { org: sm[2] } : {}), issue: sm[3]! } } : {}),
    ...(when && !Number.isNaN(Date.parse(when[1]!)) ? { at: Date.parse(when[1]!.replace(" ", "T")) } : {}),
  };
}

/** Frames from Sentry's latest event of an issue (its JSON), app frames innermost first as a pasted trace reads. */
export function framesFromSentry(event: unknown): { title: string; frames: Frame[]; at?: number } {
  const e = (event ?? {}) as { title?: string; dateCreated?: string; entries?: { type?: string; data?: { values?: { stacktrace?: { frames?: { filename?: string; absPath?: string; lineNo?: number; function?: string; inApp?: boolean }[] } }[] } }[] };
  const frames: Frame[] = [];
  for (const entry of e.entries ?? []) {
    if (entry.type !== "exception") continue;
    for (const v of entry.data?.values ?? []) {
      const fs = (v.stacktrace?.frames ?? []).filter((f) => f.inApp !== false).reverse();
      for (const f of fs) if (f.filename || f.absPath) frames.push({ file: String(f.filename || f.absPath).replace(/^(app:\/\/\/|\.\/|~\/)/, ""), ...(f.lineNo ? { line: f.lineNo } : {}), ...(f.function ? { fn: f.function } : {}) });
    }
  }
  return { title: String(e.title ?? ""), frames: frames.slice(0, 12), ...(e.dateCreated ? { at: Date.parse(e.dateCreated) } : {}) };
}

/** A frame's file as the repo has it: the tracked path its own path ends with, the longest match first. */
export function inRepo(frames: Frame[], files: string[]): (Frame & { path: string })[] {
  const out: (Frame & { path: string })[] = [];
  for (const f of frames) {
    const parts = f.file.replace(/\\/g, "/").split("/").filter(Boolean);
    let hit: string | undefined;
    for (let k = parts.length; k >= 1 && !hit; k--) {
      const tail = parts.slice(-k).join("/");
      const found = files.filter((x) => x === tail || x.endsWith(`/${tail}`));
      if (found.length === 1 || (found.length > 1 && k >= 2)) hit = found[0];
    }
    if (hit && !out.some((o) => o.path === hit && o.line === f.line)) out.push({ ...f, path: hit });
  }
  return out;
}

export interface Touch {
  sha: string;
  subject: string;
  author: string;
  email?: string;
  at: number;
  /** The frame files it changed. */
  files: string[];
  /** It wrote the very line a frame points at (from blame). */
  blamed?: boolean;
}

export interface Suspect extends Touch {
  score: number;
  why: string;
  owners: string[];
}

const DAY = 86_400_000;

/** The commits most likely to have caused it: the one that wrote the failing line first, then recent changes to the top frame's file. */
export function suspectsOf(i: { frames: (Frame & { path: string })[]; touches: Touch[]; now: number; at?: number; owners?: OwnerRule[] }): Suspect[] {
  const rank = new Map(i.frames.map((f, k) => [f.path, k] as const));
  const before = i.at ?? i.now;
  const out: Suspect[] = [];
  for (const t of i.touches) {
    if (t.at > before + 60_000) continue;
    if (/^Revert "/.test(t.subject)) continue;
    const best = Math.min(...t.files.map((f) => rank.get(f) ?? 99));
    if (best === 99) continue;
    const age = (before - t.at) / DAY;
    const score = (t.blamed ? 6 : 0) + Math.max(0, 4 - best) + Math.max(0, 3 - age / 2);
    const top = i.frames[best]!;
    const why = t.blamed ? `Wrote ${top.path}${top.line ? `:${top.line}` : ""}, where it fails` : `Changed ${top.path} ${age < 1 ? "today" : `${Math.round(age)} day${Math.round(age) === 1 ? "" : "s"} before`}`;
    out.push({ ...t, score, why, owners: i.owners?.length ? ownersOf(i.owners, top.path) : [] });
  }
  return out.sort((a, b) => b.score - a.score || b.at - a.at).slice(0, 3);
}

/** Only worth saying when it is likely: a blamed line, or a change to the failing file within a week. */
export const strongSuspect = (s: Suspect | undefined): boolean => !!s && s.score >= 4;

/** The suspects worth showing: the strong ones close to the first; a blamed line leaves the rest unsaid. */
export const shownSuspects = (list: Suspect[]): Suspect[] => list.filter((s) => strongSuspect(s) && s.score >= (list[0]?.score ?? 0) - 2);

/** A revert as a pull request would carry it. */
export function revertDraft(s: Pick<Suspect, "sha" | "subject" | "author" | "why"> & { owners?: string[] }, alert: Pick<Alert, "title">): { branch: string; title: string; body: string } {
  // A CODEOWNERS owner is a GitHub handle to mention; a commit's author name isn't, so it is said, not @-ed.
  const cc = s.owners?.length ? `cc ${s.owners.slice(0, 2).join(" ")}` : s.author ? `Written by ${s.author}.` : "";
  return {
    branch: `friday/revert-${s.sha.slice(0, 7)}`,
    title: `Revert "${s.subject.replace(/"/g, "'").slice(0, 200)}"`,
    body: [`Reverts ${s.sha.slice(0, 12)}.`, "", `**Why:** ${alert.title}`, "", `${s.why}. Reverting it while the cause is fixed properly.`, ...(cc ? ["", cc] : [])].join("\n"),
  };
}

/** What a coding agent is asked when the person picks Fix instead of Revert. */
export function fixAsk(alert: Alert, s: Suspect | undefined, frames: (Frame & { path: string })[]): string {
  const where = frames.slice(0, 3).map((f) => `${f.path}${f.line ? `:${f.line}` : ""}${f.fn ? ` (${f.fn})` : ""}`);
  return [
    `Production alert: ${alert.title}`,
    where.length ? `It fails at ${where.join(", ")}.` : "",
    s ? `The likely cause is ${s.sha.slice(0, 7)} "${s.subject}" by ${s.author}: ${s.why.toLowerCase()}.` : "",
    "Find the cause, make the smallest fix, add a test that fails without it, and run the tests. Don't push.",
  ]
    .filter(Boolean)
    .join("\n");
}
