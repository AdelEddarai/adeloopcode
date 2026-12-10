import { RISKS } from "./code-review.js";
import { prepushFindings, type DiffFile } from "./prepush.js";
import { riskOf } from "./review-risk.js";
import { inVoice, type Voice } from "./review-replies.js";
import type { ReviewFinding } from "./types.js";

/**
 * Reviewing others' pull requests faster (spec 26, item 6; Arun, 2026-12-09): "Review #491" gives what it does in a few lines, its
 * risks, the files worth reading closely and why, and comments suggested in your own voice, each one yours to keep, change or drop.
 * Nothing is posted until you press Post. Read from the pull request and its diff alone (no model call); your own coding agent's
 * findings, when you ask it to read the change too (Code Review's Agent review), join the suggestions.
 */

export interface PrInfo {
  number: number;
  title: string;
  body: string;
  author: string;
  url: string;
  repo: string;
  head?: string;
  base?: string;
  additions: number;
  deletions: number;
}

export interface Suggested {
  path?: string;
  line?: number;
  body: string;
  /** Why it is suggested, for the row: "Debug line", "No test", an agent's title. */
  kind: string;
}

export interface ReviewBrief {
  summary: string[];
  risks: string[];
  lookAt: { path: string; why: string }[];
  suggested: Suggested[];
  level: "high" | "medium" | "low";
}

const TEST = /(^|\/)(test|tests|__tests__|spec|e2e)\/|\.(test|spec)\.[a-z]+$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$/i;
const GENERATED = /(^|\/)(dist|build|vendor|node_modules|__generated__|generated)\/|\.lock$|-lock\.(json|yaml)$|\.min\.(js|css)$|\.snap$|\.pb\.go$/i;
const CODE = /\.(m?[jt]sx?|py|go|rb|rs|java|kt|swift|php|cs|c|cc|cpp|h|scala|ex|exs)$/i;

const firstSentence = (s: string) => {
  const t = s
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^#{1,6}\s/.test(l) && !/^[-*]\s*\[[ xX]\]/.test(l))
    .join(" ");
  const m = /^(.{12,220}?[.!?])(\s|$)/.exec(t);
  return (m?.[1] ?? t.slice(0, 200)).trim();
};

const areaOf = (p: string) => {
  const parts = p.split("/");
  return parts.length > 2 && /^(src|lib|app|packages|apps|internal|pkg)$/.test(parts[0]!) ? `${parts[0]}/${parts[1]}` : parts.length > 1 ? parts[0]! : "the root";
};

export function reviewBrief(pr: PrInfo, files: DiffFile[], o: { voice: Voice; findings?: ReviewFinding[]; protected?: string[]; checks?: "passing" | "failing" | "pending" | "none" }): ReviewBrief {
  const real = files.filter((f) => !GENERATED.test(f.path));
  const tests = files.filter((f) => TEST.test(f.path));
  const code = real.filter((f) => CODE.test(f.path) && !TEST.test(f.path));
  const areas = [...new Set(real.map((f) => areaOf(f.path)))];
  // What it does: its own first sentence (the author's words, said as theirs), then what the diff says it touches.
  const said = firstSentence(pr.body);
  const summary = [
    said ? `${pr.author} says: “${said}”` : "",
    `${files.length} file${files.length === 1 ? "" : "s"}, +${pr.additions} −${pr.deletions}, in ${areas.slice(0, 3).join(", ")}${areas.length > 3 ? ` and ${areas.length - 3} more` : ""}.`,
    code.length ? (tests.length ? `Changes tests alongside (${tests.length} file${tests.length === 1 ? "" : "s"}).` : "No tests changed with it.") : "",
  ].filter(Boolean);
  const risk = riskOf({ files: files.map((f) => ({ path: f.path, additions: f.added.length, deletions: f.removed, status: f.status })), lines: pr.additions + pr.deletions, fileCount: files.length, ...(o.checks ? { checks: o.checks } : {}), ...(o.findings?.length ? { findings: o.findings } : {}), ...(code.length && !tests.length ? { tests: "none" as const } : {}) });
  // The files to read closely: sensitive paths first, then the biggest hand-written code.
  const lookAt: { path: string; why: string }[] = [];
  for (const f of real) {
    const hit = RISKS.find(([, re]) => re.test(f.path));
    if (hit && !/Dependencies/.test(hit[0])) lookAt.push({ path: f.path, why: hit[0] });
  }
  for (const f of [...code].sort((a, b) => b.added.length + b.removed - (a.added.length + a.removed))) {
    if (lookAt.length >= 4) break;
    if (lookAt.some((l) => l.path === f.path) || f.added.length + f.removed < 15) continue;
    lookAt.push({ path: f.path, why: f.status === "added" ? `New, ${f.added.length} lines` : `Most of the change, +${f.added.length} −${f.removed}` });
  }
  // Suggested comments: only what the diff shows for sure, in the person's voice; low ones marked "nit" if they write that.
  const nit = (s: string) => (o.voice.nit ? `nit: ${s.charAt(0).toLowerCase()}${s.slice(1)}` : s);
  const suggested: Suggested[] = [];
  for (const f of prepushFindings({ files })) {
    if (f.kind === "secret") suggested.push({ path: f.path, ...(f.line ? { line: f.line } : {}), kind: "Possible key", body: inVoice("This looks like a key or token. Can it come from the environment instead, and be rotated?", o.voice) });
    else if (f.kind === "conflict") suggested.push({ path: f.path, ...(f.line ? { line: f.line } : {}), kind: "Conflict marker", body: inVoice("A merge conflict marker is still here.", o.voice) });
    else if (f.kind === "debug") suggested.push({ path: f.path, ...(f.line ? { line: f.line } : {}), kind: "Debug line", body: inVoice(nit("Leftover debug line?"), o.voice) });
  }
  for (const f of real) {
    const todo = f.added.find((a) => /\b(TODO|FIXME|XXX|HACK)\b/.test(a.text));
    if (todo && suggested.length < 8) suggested.push({ path: f.path, line: todo.n, kind: "New TODO", body: inVoice(nit("Is there an issue for this TODO, or should it land with the change?"), o.voice) });
  }
  if (code.length && !tests.length && pr.additions >= 20) suggested.push({ kind: "No test", body: inVoice("Could this get a test? Nothing under test changes with it.", o.voice) });
  for (const x of o.findings ?? []) suggested.push({ ...(x.path ? { path: x.path } : {}), ...(x.line ? { line: x.line } : {}), kind: x.title.slice(0, 60), body: inVoice(x.severity === "low" ? nit(`${x.title}. ${x.detail}`) : `${x.title}. ${x.detail}`, o.voice) });
  return { summary, risks: risk.reasons.slice(0, 4), lookAt: lookAt.slice(0, 4), suggested: suggested.slice(0, 10), level: risk.level };
}

/** "#491", "491", "owner/name#491" or a pull request link, read; the repo of a bare number is the folder's. */
export function prRefOf(text: string): { repo?: string; number: number } | null {
  const t = text.trim().replace(/^review\s+/i, "");
  const link = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(t);
  if (link) return { repo: link[1]!, number: Number(link[2]) };
  const full = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(t);
  if (full) return { repo: full[1]!, number: Number(full[2]) };
  const bare = /^#?(\d{1,7})$/.exec(t);
  return bare ? { number: Number(bare[1]) } : null;
}
