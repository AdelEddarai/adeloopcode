import type { CommitStyle } from "./commit-text.js";
import { subjectInStyle } from "./repo-ways.js";

/**
 * PRs your reviewers like (spec 26, item 4; Arun, 2026-12-09: "I got a reputation to uphold"): before a pull request goes up, one
 * quiet line each for what a reviewer looks for: a small, focused diff (else an offer to split it into a stack), a description that
 * says why, what changed and how it was tested (in the repo's template when it has one), a picture for a UI change, a title in the
 * repo's commit style, and the repo's own checks passing. Failing checks don't block: the pull request is offered as a draft until
 * they pass (Arun, 2026-12-09: "a subtle hint or suggestion"). Pure; the form asks the runner to run the checks (runner/eng.ts).
 */

export type RowState = "ok" | "hint" | "bad" | "wait";

export interface CraftRow {
  key: "size" | "focus" | "story" | "picture" | "title" | "checks";
  state: RowState;
  text: string;
}

export interface CheckRun {
  name: string;
  command: string;
  ok: boolean | null;
  /** The last lines it printed, when it failed. */
  tail?: string;
  ms?: number;
}

/** Past this many changed lines, or this many unrelated areas, a reviewer would rather have a stack. */
export const BIG_LINES = 400;
export const MANY_AREAS = 3;

const UI = /\.(tsx|jsx|vue|svelte|css|scss|sass|less|html|swift|xib|storyboard)$/i;
const TEST = /(^|\/)(test|tests|__tests__|spec|e2e)\/|\.(test|spec)\.[a-z]+$/i;
const GENERATED = /(^|\/)(dist|build|vendor)\/|\.lock$|-lock\.(json|yaml)$|\.snap$/i;

const areaOf = (p: string) => {
  const parts = p.split("/");
  return parts.length > 2 && /^(src|lib|app|packages|apps)$/.test(parts[0]!) ? `${parts[0]}/${parts[1]}` : parts.length > 1 ? parts[0]! : ".";
};

/** The areas a change spreads over, tests, docs and lockfiles left out (they go with whatever they test). */
export function areasOf(files: { path: string }[]): string[] {
  return [...new Set(files.filter((f) => !TEST.test(f.path) && !GENERATED.test(f.path) && !/\.(md|mdx)$/i.test(f.path)).map((f) => areaOf(f.path)))];
}

/** Whether the body says why, what changed and how it was tested: by its headings or its words. */
export function storyOf(body: string): { why: boolean; what: boolean; tested: boolean } {
  const b = body.replace(/<!--[\s\S]*?-->/g, "");
  const filled = (rx: RegExp) => {
    const m = new RegExp(`^#{1,6}\\s*[^\\n]*${rx.source}[^\\n]*\\n+([\\s\\S]*?)(?=\\n#{1,6}\\s|(?![\\s\\S]))`, "im").exec(b);
    return m ? m[m.length - 1]!.replace(/^\s*[-*]\s*\[ \]\s.*$/gm, "").trim().length > 8 : false;
  };
  return {
    why: filled(/(why|motivation|context|problem|background)/) || /\b(because|so that|in order to|fixes #\d+|closes #\d+)\b/i.test(b),
    what: filled(/(what|changes|summary|description)/) || b.trim().split(/\n/).filter((l) => /^\s*[-*]\s+\S/.test(l)).length >= 1,
    tested: filled(/(test|verif|how)/) || /\b(tests? pass|ran (the )?tests|npm test|pytest|go test|cargo test|verified|checked by|screenshot)\b/i.test(b),
  };
}

export function craftRows(i: {
  files: { path: string; additions: number; deletions: number }[];
  title: string;
  body: string;
  style: CommitStyle | null;
  checks: CheckRun[] | null;
  /** The repo has check commands at all (repo-ways). */
  hasChecks: boolean;
  running?: boolean;
  /** Proof clips or pictures are in the description. */
  pictures: boolean;
}): CraftRow[] {
  const rows: CraftRow[] = [];
  const lines = i.files.filter((f) => !GENERATED.test(f.path)).reduce((n, f) => n + f.additions + f.deletions, 0);
  const areas = areasOf(i.files);
  if (lines > BIG_LINES || areas.length > MANY_AREAS) rows.push({ key: "size", state: "hint", text: lines > BIG_LINES ? `${lines} lines: easier to review as a stack` : `Spans ${areas.length} areas: easier to review as a stack` });
  else rows.push({ key: "size", state: "ok", text: `${lines} line${lines === 1 ? "" : "s"} in ${areas.length || 1} area${areas.length === 1 ? "" : "s"}` });
  const s = storyOf(i.body);
  const missing = [!s.why && "why", !s.what && "what changed", !s.tested && "how it was tested"].filter(Boolean) as string[];
  rows.push(missing.length ? { key: "story", state: "hint", text: `Description doesn't say ${missing.join(" or ")}` } : { key: "story", state: "ok", text: "Says why, what changed and how it was tested" });
  if (i.files.some((f) => UI.test(f.path)) && !i.pictures) rows.push({ key: "picture", state: "hint", text: "A UI change with no picture" });
  const styled = subjectInStyle(i.style, i.title, { files: i.files.map((f) => f.path) });
  if (styled !== i.title.trim()) rows.push({ key: "title", state: "hint", text: `This repo writes titles like “${styled}”` });
  if (!i.hasChecks) rows.push({ key: "checks", state: "ok", text: "No test or lint commands found in the repo" });
  else if (i.running) rows.push({ key: "checks", state: "wait", text: "Running the repo's checks" });
  else if (!i.checks) rows.push({ key: "checks", state: "hint", text: "The repo's checks haven't run" });
  else {
    const bad = i.checks.filter((c) => c.ok === false);
    rows.push(bad.length ? { key: "checks", state: "bad", text: `${bad.map((c) => c.name).join(" and ")} failing: opens as a draft` } : { key: "checks", state: "ok", text: `${i.checks.map((c) => c.name).join(", ")} pass` });
  }
  return rows;
}

/** Whether the pull request goes up ready for review: only when the repo's own checks have passed (or it has none). */
export const readyForReview = (hasChecks: boolean, checks: CheckRun[] | null): boolean => !hasChecks || (!!checks && checks.every((c) => c.ok !== false) && checks.length > 0);

/** A description in Friday's plain shape, for a repo with no template and a body that tells none of the story. */
export function plainBody(p: { why?: string; changes: string[]; tested: CheckRun[]; pictures?: string[] }): string {
  return [
    "## Why",
    p.why?.trim() || "_Say why this change is needed._",
    "",
    "## What changed",
    ...(p.changes.length ? p.changes.map((c) => `- ${c}`) : ["- "]),
    "",
    "## How it was tested",
    ...(p.tested.length ? p.tested.map((c) => `- \`${c.command}\`: ${c.ok ? "passed" : c.ok === false ? "failed" : "not run"}`) : ["- "]),
    ...(p.pictures?.length ? ["", "## Screenshots", ...p.pictures.map((u) => `![](${u})`)] : []),
  ].join("\n");
}
