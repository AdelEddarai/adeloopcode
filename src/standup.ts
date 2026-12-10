/**
 * Standup in one press (spec 26, item 8; Arun, 2026-12-09): yesterday's shipped work, what's in flight and what's blocked, written
 * from the person's real commits, pull requests and sessions, ready to paste. No model call: it says only what the record says, so
 * it is instant, free and never invents a line. Pure; the runner reads git and gh (runner/eng.ts), the page adds the sessions.
 */

export interface StandupCommit {
  sha: string;
  subject: string;
  at: number;
  repo: string;
  branch?: string;
}

export interface StandupPr {
  number: number;
  title: string;
  repo: string;
  url: string;
  state: "open" | "merged" | "closed";
  draft?: boolean;
  createdAt?: number;
  mergedAt?: number;
  /** Changes asked for, checks red, or waiting on review for long. */
  checks?: "failing" | "passing" | "pending" | "none";
  review?: "changes" | "approved" | "waiting";
}

export interface StandupSession {
  title: string;
  state: "working" | "needs" | "done" | "failed";
  at: number;
  /** What it waits on, when it does. */
  waiting?: string;
}

export interface Standup {
  since: number;
  yesterday: string[];
  today: string[];
  blocked: string[];
}

const DAY = 86_400_000;

/** Where "yesterday" starts: the last working day's morning (a Monday's is Friday's), in the person's own day. */
export function standupSince(now: number, tzOffsetMin = 0): number {
  const local = new Date(now - tzOffsetMin * 60_000);
  const startToday = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + tzOffsetMin * 60_000;
  const dow = local.getUTCDay();
  const back = dow === 1 ? 3 : dow === 0 ? 2 : 1;
  return startToday - back * DAY;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim().replace(/\.$/, "");
const repoName = (r: string) => r.split("/").pop() || r;

export function standupOf(i: { commits: StandupCommit[]; prs: StandupPr[]; sessions?: StandupSession[]; since: number; now: number }): Standup {
  const yesterday: string[] = [];
  const today: string[] = [];
  const blocked: string[] = [];
  const multi = new Set([...i.commits.map((c) => c.repo), ...i.prs.map((p) => p.repo)]).size > 1;
  const where = (repo: string) => (multi ? ` (${repoName(repo)})` : "");
  // Shipped: merged pull requests first, then commits not already in one of them (matched by title), grouped per branch.
  const merged = i.prs.filter((p) => p.state === "merged" && (p.mergedAt ?? 0) >= i.since);
  for (const p of merged) yesterday.push(`Merged #${p.number} ${clean(p.title)}${where(p.repo)}`);
  const opened = i.prs.filter((p) => p.state === "open" && (p.createdAt ?? 0) >= i.since);
  for (const p of opened) yesterday.push(`Opened #${p.number} ${clean(p.title)}${p.draft ? " (draft)" : ""}${where(p.repo)}`);
  const titles = new Set(i.prs.map((p) => clean(p.title).toLowerCase()));
  const loose = i.commits.filter((c) => c.at >= i.since && !titles.has(clean(c.subject).toLowerCase()) && !/^(Merge|Revert "Merge)\b/.test(c.subject) && !/^(wip|fixup!|squash!)/i.test(c.subject));
  const byBranch = new Map<string, StandupCommit[]>();
  for (const c of loose) {
    const k = `${c.repo}|${c.branch ?? ""}`;
    byBranch.set(k, [...(byBranch.get(k) ?? []), c]);
  }
  for (const list of byBranch.values()) {
    const first = list[0]!;
    if (list.length <= 2) for (const c of list) yesterday.push(`${clean(c.subject)}${where(c.repo)}`);
    else yesterday.push(`${clean(first.subject)}, and ${list.length - 1} more commits${first.branch ? ` on ${first.branch}` : ""}${where(first.repo)}`);
  }
  for (const s of (i.sessions ?? []).filter((s) => s.state === "done" && s.at >= i.since)) if (!yesterday.some((y) => y.toLowerCase().includes(clean(s.title).toLowerCase()))) yesterday.push(clean(s.title));
  // In flight: open pull requests, then sessions still working.
  for (const p of i.prs.filter((p) => p.state === "open")) {
    const why = p.review === "changes" ? "changes asked for" : p.checks === "failing" ? "checks failing" : "";
    if (why) blocked.push(`#${p.number} ${clean(p.title)}: ${why}${where(p.repo)}`);
    else today.push(`#${p.number} ${clean(p.title)}${p.draft ? ", in draft" : p.review === "approved" ? ", approved, merging" : p.review === "waiting" ? ", in review" : ""}${where(p.repo)}`);
  }
  for (const s of (i.sessions ?? []).filter((s) => s.state === "working")) today.push(clean(s.title));
  for (const s of (i.sessions ?? []).filter((s) => s.state === "needs" || s.state === "failed")) blocked.push(`${clean(s.title)}${s.waiting ? `: ${clean(s.waiting)}` : s.state === "failed" ? ": didn't finish" : ""}`);
  const uniq = (l: string[]) => [...new Set(l)].slice(0, 8);
  return { since: i.since, yesterday: uniq(yesterday), today: uniq(today), blocked: uniq(blocked) };
}

/** As pasted into a chat: three short lists, "Nothing" where one is empty. */
export function standupText(s: Standup, o: { yesterdayWord?: string } = {}): string {
  const list = (l: string[]) => (l.length ? l.map((x) => `- ${x}`).join("\n") : "- Nothing");
  return [`${o.yesterdayWord ?? "Yesterday"}`, list(s.yesterday), "", "Today", list(s.today), "", "Blocked", s.blocked.length ? list(s.blocked) : "- Nothing"].join("\n");
}

/** "Yesterday", or "Friday" on a Monday: what the first list is called. */
export function yesterdayWord(since: number, now: number): string {
  return now - since > 1.5 * DAY ? new Date(since).toLocaleDateString("en-US", { weekday: "long" }) : "Yesterday";
}
