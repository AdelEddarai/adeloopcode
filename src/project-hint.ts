import { traceInfo } from "./beside.js";

/**
 * The project a task is probably for, as a quiet suggestion (spec 26 item 1; Arun, 2026-12-09: "being able to automatically pick the
 * project folder", then "Starting work should not be controlling like it should be a subtle hint or suggestion we don't want users
 * to be annoyed with us say for example picking the wrong thing").
 *
 * So this never picks anything. It reads what was typed (a pasted GitHub link, a stack trace, a file path, a Linear, Jira or Sentry
 * link, a project named outright) and what is in front (the editor's or terminal's folder), and says at most one project, with a
 * few words on why, only when the signal is strong: an exact repo, a path inside exactly one project, a name said outright, or a
 * link of a kind the person sent to one project before. Anything unsure, two projects at once, or the project already picked: null,
 * and the box says nothing. The box (QuickStart.tsx, Code.tsx) shows it as one muted line that one press or Tab applies; ignored,
 * it goes with the text that raised it, and a kind of signal dismissed twice is not suggested again.
 *
 * Pure: the box asks the computer which of its projects hold a repo or a file (runner `hint.where`) and hands the answers in.
 */

/** What kind of thing raised the suggestion: what a dismissal is counted against. */
export type HintKind = "github" | "trace" | "path" | "tracker" | "name" | "front";

export interface Signals {
  /** owner/name of a pasted GitHub link (PR, issue, commit, file, repo). */
  repos: string[];
  /** Absolute paths in the text (a stack trace's frames, a pasted path). */
  abs: string[];
  /** Paths from a repo's root, `src/cart/total.ts`, as a trace or a message names them. */
  rel: string[];
  /** Whether the text reads as a stack trace. */
  trace: boolean;
  /** A Linear team, Jira project or Sentry project the text links to, as `linear:ENG`, `jira:PAY`, `sentry:payments-api`. */
  trackers: string[];
  /** Words in the text, lower-case, for a project named outright. */
  words: Set<string>;
}

const GITHUB = /https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?=[/#?\s)>\]"']|$)/gi;
const LINEAR = /https?:\/\/linear\.app\/[\w-]+\/issue\/([A-Z][A-Z0-9]{0,9})-\d+/gi;
const JIRA = /https?:\/\/[\w-]+\.atlassian\.net\/(?:browse|jira\/[^\s]*?selectedIssue=)\/?([A-Z][A-Z0-9]{0,9})-\d+/gi;
const SENTRY_Q = /https?:\/\/(?:[\w-]+\.)?sentry\.io\/[^\s]*?[?&]project=([\w-]+)/gi;
const SENTRY_P = /https?:\/\/(?:([\w-]+)\.)?sentry\.io\/(?:organizations\/([\w-]+)\/)?(?:projects|issues)\/([\w-]+)?/gi;
const ABS = /(?:^|[\s("'`=:])((?:\/(?:Users|home|private|var|opt|srv|workspace|code|src|app|mnt)\/[^\s:()'"`,]+)|(?:[A-Za-z]:\\[^\s:()'"`,]+))/g;
/** `src/cart/total.ts:12`, `./lib/a.py`, `app/models/user.rb:40:in`: a path with a folder and a file kind, outside a URL. */
const REL = /(?:^|[\s("'`])(?:\.\/)?((?:[\w@.-]+\/)+[\w.-]+\.[A-Za-z]{1,6})(?=[:\s)'"`,]|$)/g;

/** What the text says about where it belongs. */
export function signalsOf(text: string): Signals {
  const t = text.length > 60_000 ? text.slice(0, 60_000) : text;
  const repos: string[] = [];
  for (const m of t.matchAll(GITHUB)) {
    const slug = `${m[1]}/${m[2]}`.replace(/\.git$/, "");
    if (!/^(orgs|settings|notifications|marketplace|apps|features|topics|sponsors)\//i.test(slug) && !repos.includes(slug)) repos.push(slug);
  }
  const noUrls = t.replace(/https?:\/\/\S+/g, " ");
  const tr = traceInfo(t);
  const abs = [...new Set([...tr.paths, ...[...noUrls.matchAll(ABS)].map((m) => m[1]!)])].filter((p) => !/node_modules|site-packages|\/usr\/lib|\.rustup|\/go\/pkg/.test(p)).slice(0, 20);
  const rel = [...new Set([...noUrls.matchAll(REL)].map((m) => m[1]!).filter((p) => !p.startsWith("/") && !/node_modules|^\.\.\//.test(p) && !/^[\w-]+\.(com|org|io|dev|app|net)\//i.test(p)))].slice(0, 12);
  const trackers: string[] = [];
  const add = (k: string) => !trackers.includes(k) && trackers.push(k);
  for (const m of t.matchAll(LINEAR)) add(`linear:${m[1]!.toUpperCase()}`);
  for (const m of t.matchAll(JIRA)) add(`jira:${m[1]!.toUpperCase()}`);
  for (const m of t.matchAll(SENTRY_Q)) add(`sentry:${m[1]!.toLowerCase()}`);
  for (const m of t.matchAll(SENTRY_P)) if (m[3] && !/^\d+$/.test(m[3])) add(`sentry:${m[3].toLowerCase()}`);
  const words = new Set(noUrls.toLowerCase().split(/[^\p{L}\p{N}_.-]+/u).map((w) => w.replace(/^[.-]+|[.-]+$/g, "")).filter((w) => w.length >= 3));
  return { repos, abs, rel, trace: tr.looks, trackers, words };
}

/** Project names that are also everyday words in a task: never read as the project being named. */
const COMMON = new Set("test tests docs main home site blog code project projects work demo example examples sample app apps web server client frontend backend mobile shared common utils core api lib libs src tools scripts infra config data notes playground sandbox scratch temp tmp friday".split(" "));

export interface HintProject {
  name: string;
  path: string;
}

/** What the computer said about the signals: which project holds each repo, and which projects hold each path from a root. */
export interface Where {
  /** owner/name → the project folder that is a clone of it, or null when there is none here. */
  repos?: Record<string, string | null>;
  /** A path from a root → the project folders that have that file. */
  files?: Record<string, string[]>;
}

/** What the person taught it: a tracker key sent to a project before, and how often each kind was dismissed. */
export interface Learned {
  /** `linear:ENG` → the project folder the person started that kind of link in. */
  keys: Record<string, string>;
  /** Dismissals by kind. Two, and that kind is not suggested again. */
  dismissed: Partial<Record<HintKind, number>>;
}
export const NO_LEARNED: Learned = { keys: {}, dismissed: {} };
export const DISMISS_LIMIT = 2;

export interface Hint {
  path: string;
  name: string;
  kind: HintKind;
  /** A few words: "from the stack trace", "from the PR link", "your editor's folder". */
  why: string;
}
/** A repo the text links to that isn't on this computer: offered to clone, quietly, the same way. */
export interface CloneHint {
  clone: string;
  kind: "github";
  why: string;
}

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
/** The deepest project holding a path. */
function holder(projects: HintProject[], p: string): HintProject | undefined {
  const f = norm(p);
  return [...projects].sort((a, b) => b.path.length - a.path.length).find((x) => f === norm(x.path) || f.startsWith(`${norm(x.path)}/`));
}

/** The one project a set of answers points at, or undefined when they point at none or at more than one. */
function one(paths: (string | undefined | null)[]): string | undefined {
  const set = new Set(paths.filter((p): p is string => !!p).map(norm));
  if (set.size !== 1) return undefined;
  return paths.find((p): p is string => !!p && norm(p) === [...set][0]);
}

/**
 * The suggestion, or null. `current` is the folder the box has now (the person's pick or its usual default): a hint for it is no hint.
 * `front` is the folder of the editor or terminal in front, when Beside you read one.
 */
export function hintFor(o: { text: string; projects: HintProject[]; current?: string | null; front?: string | null; where?: Where; learned?: Learned }): Hint | CloneHint | null {
  const learned = o.learned ?? NO_LEARNED;
  const quiet = (k: HintKind) => (learned.dismissed[k] ?? 0) >= DISMISS_LIMIT;
  const s = signalsOf(o.text);
  const byPath = (p: string) => o.projects.find((x) => norm(x.path) === norm(p)) ?? { name: p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p, path: p };
  const found: { path: string; kind: HintKind; why: string }[] = [];
  // A GitHub link names its repo exactly.
  if (s.repos.length) {
    const here = s.repos.map((r) => o.where?.repos?.[r]);
    const p = one(here);
    if (p) found.push({ path: p, kind: "github", why: /\/pull\/\d+/.test(o.text) ? "from the PR link" : /\/issues\/\d+/.test(o.text) ? "from the issue link" : "from the GitHub link" });
    else if (s.repos.length === 1 && o.where?.repos && o.where.repos[s.repos[0]!] === null && !quiet("github")) return { clone: s.repos[0]!, kind: "github", why: "isn't on this computer" };
  }
  // Absolute paths: the project that holds them all.
  if (s.abs.length) {
    const p = one(s.abs.map((a) => holder(o.projects, a)?.path));
    if (p) found.push({ path: p, kind: s.trace ? "trace" : "path", why: s.trace ? "from the stack trace" : "from the path" });
  }
  // Paths from a root: only when exactly one project has them.
  if (s.rel.length && o.where?.files) {
    const hits = s.rel.map((r) => o.where!.files![r] ?? []);
    const any = hits.filter((h) => h.length);
    if (any.length && any.every((h) => h.length === 1)) {
      const p = one(any.map((h) => h[0]));
      if (p) found.push({ path: p, kind: s.trace ? "trace" : "path", why: s.trace ? "from the stack trace" : `has ${s.rel.find((r, i) => hits[i]!.length)!.split("/").pop()}` });
    }
  }
  // A tracker link the person sent to one project before.
  for (const k of s.trackers) {
    const p = learned.keys[k];
    if (p && o.projects.some((x) => norm(x.path) === norm(p))) found.push({ path: p, kind: "tracker", why: `your ${k.split(":")[1]} ${k.startsWith("linear") ? "issues" : k.startsWith("jira") ? "tickets" : "errors"} go here` });
  }
  // A Sentry project or a word that is exactly one project's name.
  const named = o.projects.filter((x) => x.name.length >= 4 && !COMMON.has(x.name.toLowerCase()) && (s.words.has(x.name.toLowerCase()) || s.trackers.includes(`sentry:${x.name.toLowerCase()}`)));
  if (named.length === 1) found.push({ path: named[0]!.path, kind: "name", why: "named in the task" });
  // The editor or terminal in front.
  const fp = o.front ? holder(o.projects, o.front)?.path : undefined;
  if (fp) found.push({ path: fp, kind: "front", why: "where your editor is" });
  // What the text says outranks what is in front; within the text, every strong signal must agree.
  const text = found.filter((f) => f.kind !== "front");
  const pick = text.length ? (one(text.map((f) => f.path)) ? text[0] : undefined) : found[0];
  if (!pick || quiet(pick.kind)) return null;
  if (o.current && norm(o.current) === norm(pick.path)) return null;
  const p = byPath(pick.path);
  return { path: p.path, name: p.name, kind: pick.kind, why: pick.why };
}

/** The tracker keys in a text: what is learned when a task with them is started in a project. */
export const trackerKeys = (text: string): string[] => signalsOf(text).trackers;

/** A start remembered: each tracker key in its text now goes to the project it was started in. Kept to the newest 200. */
export function learnStart(l: Learned, text: string, project: string): Learned {
  const keys = { ...l.keys };
  for (const k of trackerKeys(text)) {
    delete keys[k];
    keys[k] = project;
  }
  const entries = Object.entries(keys);
  return { ...l, keys: Object.fromEntries(entries.slice(-200)) };
}

/** A suggestion dismissed: counted against its kind. Applied: that kind's count starts over. */
export function learnAnswer(l: Learned, kind: HintKind, how: "dismissed" | "applied"): Learned {
  const n = how === "dismissed" ? (l.dismissed[kind] ?? 0) + 1 : 0;
  return { ...l, dismissed: { ...l.dismissed, [kind]: n } };
}

/**
 * The folder a start uses: the person's own (or the box's usual one) unless they pressed the suggestion. A suggestion is never applied
 * by itself, however sure (Arun, 2026-12-09: "we don't want users to be annoyed with us say for example picking the wrong thing").
 */
export const folderToUse = (current: string | null | undefined, hint: Hint | CloneHint | null, pressed: boolean): string | null => (pressed && hint && "path" in hint ? hint.path : (current ?? null));
