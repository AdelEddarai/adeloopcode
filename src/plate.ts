import type { InboxIssue } from "./issues.js";
import type { FoundItem } from "./found-work.js";
import type { PullRequest } from "./runner/workspace.js";

/**
 * What's on my plate (spec 26 item 2; Arun, 2026-12-09: "make this built and designed for… people in teams", then: "a subtle hint or
 * suggestion we don't want users to be annoyed with us"): the issues assigned to you, the PRs waiting on your review, your own PRs
 * with comments to answer or red CI, and a main branch that is broken, each with one button that hands it to an agent.
 *
 * Quiet on purpose: a few rows inside the quick start on Home, most pressing first, no badge, no count to clear, nothing that comes
 * back after it is put away. Read from this computer's own GitHub login (runner `plate`), Linear when the workspace has it. Pure: the
 * runner and the server gather, this decides the rows and the words each agent is given.
 */

export type PlateKind = "main" | "ci" | "comments" | "review" | "assigned";
/** The order rows are shown in: what blocks everybody, then what blocks you, then what others wait on, then your own work. */
const ORDER: Record<PlateKind, number> = { main: 0, ci: 1, comments: 2, review: 3, assigned: 4 };

export interface PlateRow {
  /** Stable across looks: what a put-away row is remembered by. Changes when the thing does (a new failure, a new comment). */
  id: string;
  kind: PlateKind;
  /** owner/name. */
  repo: string;
  title: string;
  /** The one muted line under the title: "#491 · checks failing", "#88 · asked 2 days ago". */
  sub: string;
  /** The button's word: Fix, Answer, Review, Start. */
  action: string;
  /** What the agent is given. */
  ask: string;
  url: string;
  /** Where the agent works: a PR's own branch, or a new branch named for it from the main branch. */
  branch: { on: string } | { new: string };
  /** A review only reads: it runs in Plan and posts nothing. */
  mode?: "plan";
  /** The folder of the repo on this computer, when there is one (filled by the runner). */
  folder?: string | null;
  /** The newest moment it changed, for the order within a kind. */
  at: number;
}

const ago = (iso: string | undefined, now: number): string => {
  const t = Date.parse(iso ?? "");
  if (!t) return "";
  const d = Math.floor((now - t) / 86_400_000);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
};

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .slice(0, 5)
    .join("-")
    .slice(0, 40)
    .replace(/-+$/, "");

/** Your own PRs: red CI, or review comments to answer. A draft still counts: its CI and comments are yours to deal with. */
function minePr(p: PullRequest, now: number): PlateRow | null {
  const failing = p.checks === "failing";
  const asked = p.review === "changes_requested" || (p.unresolved ?? 0) > 0;
  if (!failing && !asked) return null;
  const at = Date.parse(p.updatedAt) || now;
  if (failing) {
    const names = (p.failing ?? []).filter((c) => c.state === "failing").map((c) => c.name).slice(0, 3);
    return {
      id: `ci:${p.repo}#${p.number}:${p.head ?? p.updatedAt}`,
      kind: "ci",
      repo: p.repo,
      title: p.title,
      sub: `#${p.number} · ${names.length ? `${names.join(", ")} failing` : "checks failing"}`,
      action: "Fix",
      ask: `My pull request ${p.url} (branch ${p.branch}) has failing checks${names.length ? `: ${names.join(", ")}` : ""}. Read the failing runs' logs with gh (gh pr checks ${p.number}, then gh run view --log-failed), find the cause, fix it on this branch, and run the same checks here until they pass. Commit, but don't push: I'll look first. If the failure isn't in the code (a flaky runner, a secret), say so and change nothing.`,
      url: p.url,
      branch: { on: p.branch },
      at,
    };
  }
  const n = p.unresolved ?? 0;
  return {
    id: `comments:${p.repo}#${p.number}:${p.updatedAt}`,
    kind: "comments",
    repo: p.repo,
    title: p.title,
    sub: `#${p.number} · ${p.review === "changes_requested" ? "changes requested" : `${n} open ${n === 1 ? "comment" : "comments"}`}`,
    action: "Answer",
    ask: `Reviewers left comments on my pull request ${p.url} (branch ${p.branch}). Read every unresolved review comment (gh pr view ${p.number} --comments, and gh api for the review threads), make the changes they ask for on this branch, run the repo's checks, and commit, but don't push. Then draft a short reply to each comment saying what changed, for me to send. Don't post anything yourself.`,
    url: p.url,
    branch: { on: p.branch },
    at,
  };
}

/** A PR someone asked you to review: read only, Plan, nothing posted. */
function reviewPr(p: PullRequest, now: number): PlateRow | null {
  if (p.draft) return null;
  const at = Date.parse(p.requestedAt ?? p.updatedAt) || now;
  const size = p.additions + p.deletions;
  const when = ago(p.requestedAt ?? p.updatedAt, now);
  return {
    id: `review:${p.repo}#${p.number}:${p.head ?? p.updatedAt}`,
    kind: "review",
    repo: p.repo,
    title: p.title,
    sub: [`#${p.number}`, p.author ? `from ${p.author}` : "", size ? `${size} lines` : "", when ? `asked ${when}` : ""].filter(Boolean).join(" · "),
    action: "Review",
    ask: `Review pull request ${p.url} by ${p.author || "a teammate"} for me. Read the whole diff (gh pr diff ${p.number}) and the code around it. Give me: a two-line summary of what it does, the risks, the places to look at closely, and suggested review comments in my voice (short, specific, kind), each with its file and line. Don't change any code and don't post anything: I'll decide what to send.`,
    url: p.url,
    branch: { on: p.branch },
    mode: "plan",
    at,
  };
}

function assignedIssue(i: InboxIssue, now: number): PlateRow {
  const at = Date.parse(i.updatedAt) || now;
  const linear = i.source === "linear";
  const name = linear ? `${i.ref.toLowerCase()}-${slug(i.title)}` : `${i.number ?? ""}-${slug(i.title)}`;
  return {
    id: `assigned:${i.key}`,
    kind: "assigned",
    repo: i.repo ?? "",
    title: i.title,
    sub: [linear ? i.ref : `#${i.number}`, linear ? i.state : "", i.comments ? `${i.comments} ${i.comments === 1 ? "comment" : "comments"}` : "", ago(i.updatedAt, now) ? `updated ${ago(i.updatedAt, now)}` : ""].filter(Boolean).join(" · "),
    action: "Start",
    ask: linear
      ? `Work on Linear issue ${i.ref}: ${i.title}\n\n${i.body.trim().slice(0, 6000)}\n\n---\n${i.url}\nRead the code first and propose a plan before changing anything.`
      : `${i.url}\n\nThis issue is assigned to me. Read it and the code first, propose a plan, then make the change on this branch with tests, in the repo's own style, and run its checks. Commit, but don't push.`,
    url: i.url,
    branch: { new: `fix/${name}`.replace(/-+$/, "") },
    at,
  };
}

function brokenMain(f: FoundItem, now: number): PlateRow {
  return {
    id: `main:${f.id}`,
    kind: "main",
    repo: f.repo,
    title: f.title,
    sub: f.why,
    action: "Fix",
    ask: f.ask,
    url: f.url ?? "",
    branch: { new: `fix/${slug(f.title)}` },
    at: now,
  };
}

export interface PlateInput {
  mine?: PullRequest[];
  review?: PullRequest[];
  assigned?: InboxIssue[];
  /** Work found on the main branches of your repos (found-work.ts): only "broken" counts here. */
  found?: FoundItem[];
  /** Rows put away before, by id: they stay away until the thing changes. */
  away?: string[];
}

/** The plate, most pressing first, each thing once (a PR both red and commented is its red row). */
export function plateRows(o: PlateInput, now = Date.now()): PlateRow[] {
  const away = new Set(o.away ?? []);
  const rows: PlateRow[] = [];
  for (const f of o.found ?? []) if (f.kind === "broken") rows.push(brokenMain(f, now));
  for (const p of o.mine ?? []) {
    const r = minePr(p, now);
    if (r) rows.push(r);
  }
  const mineUrls = new Set((o.mine ?? []).map((p) => p.url));
  for (const p of o.review ?? []) {
    if (mineUrls.has(p.url)) continue;
    const r = reviewPr(p, now);
    if (r) rows.push(r);
  }
  for (const i of o.assigned ?? []) rows.push(assignedIssue(i, now));
  const seen = new Set<string>();
  return rows
    .filter((r) => !away.has(r.id) && !seen.has(r.url || r.id) && seen.add(r.url || r.id))
    .sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || b.at - a.at);
}

/** How many rows the quick start shows before the rest fold away. */
export const PLATE_SHOWN = 3;

/** The tile's mark for a row: what kind of thing it is, without a badge (icons.tsx names). */
export const PLATE_ICON: Record<PlateKind, "flag" | "gitPullRequest" | "message" | "eye" | "check"> = { main: "flag", ci: "gitPullRequest", comments: "message", review: "eye", assigned: "check" };
