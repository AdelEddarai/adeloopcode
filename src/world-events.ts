/**
 * What happens in the world, as crew mates' wakes read it (Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7
 * READY AGENTS"; spec 24 wave 3, "It hears the world"): a GitHub repository's events (comments, reviews), Linear's issues and
 * comments, a Slack channel's messages, each as items with a key, who did it, a title and the words, so a wake fires once per item
 * and only on what its filter asks for. No Node and no network here: mate-wakes.ts asks, this reads the answers.
 */

/** One thing that happened, as a wake reads it. */
export interface WorldItem {
  /** Kept once seen: a wake fires on keys it hasn't seen. */
  key: string;
  /** Who did it: a GitHub login, a Linear or Slack name. */
  who: string;
  /** One line: "Dana commented on #42: Fix the login page". */
  title: string;
  /** What was said, a few thousand characters at most. */
  body: string;
  url: string;
}

// ── Filters ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A filter's words: plain words every one of which must be there, and "from:" names, any one of which did it. */
export function filterWords(filter: string | undefined): { words: string[]; from: string[] } {
  const words: string[] = [];
  const from: string[] = [];
  for (const raw of (filter ?? "").toLowerCase().match(/"[^"]+"|\S+/g) ?? []) {
    const w = raw.replace(/^"|"$/g, "").trim();
    if (!w) continue;
    if (w.startsWith("from:") && w.length > 5) from.push(w.slice(5).replace(/^@/, ""));
    else words.push(w);
  }
  return { words, from };
}

/** Whether an item passes a wake's filter: every word in its title or words, and, given any, one of the "from:" names did it. */
export function passes(item: Pick<WorldItem, "who" | "title" | "body">, filter: string | undefined): boolean {
  const { words, from } = filterWords(filter);
  if (from.length && !from.some((f) => item.who.toLowerCase().includes(f))) return false;
  const text = `${item.title}\n${item.body}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

// ── GitHub ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A repository's event as GitHub's events API gives it (GET repos/{owner}/{repo}/events), as much as a wake reads. */
export interface RepoEvent {
  id: string;
  type: string;
  actor?: { login?: string };
  created_at?: string;
  payload?: {
    action?: string;
    issue?: { number?: number; title?: string; html_url?: string; pull_request?: unknown; user?: { login?: string } };
    pull_request?: { number?: number; title?: string; html_url?: string; user?: { login?: string } };
    comment?: { body?: string; html_url?: string; path?: string; user?: { login?: string } };
    review?: { body?: string | null; state?: string; html_url?: string; user?: { login?: string } };
  };
}

const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? "").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const REVIEW_WORDS: Record<string, string> = { approved: "approved", changes_requested: "asked for changes on", commented: "reviewed" };

/**
 * The comments or reviews in a repository's events, oldest first: a comment on an issue or pull request (IssueCommentEvent, and a
 * pull request's line comments, PullRequestReviewCommentEvent), or a review (PullRequestReviewEvent). What `me` (this computer's gh)
 * did itself never wakes anyone: a mate's own reply on GitHub would wake it again.
 */
export function repoEventItems(events: readonly RepoEvent[], kind: "comment" | "review", repo: string, me = ""): WorldItem[] {
  const mine = (who: string) => !!me && who.toLowerCase() === me.toLowerCase();
  const out: WorldItem[] = [];
  for (const e of events) {
    const p = e.payload ?? {};
    const who = e.actor?.login ?? "";
    if (!e.id || mine(who)) continue;
    if (kind === "comment" && e.type === "IssueCommentEvent" && p.action === "created" && p.issue && p.comment) {
      const what = p.issue.pull_request ? "pull request" : "issue";
      out.push({ key: `ev:${e.id}`, who, title: `@${who} commented on ${what} #${p.issue.number} in ${repo}: ${clip(p.issue.title, 120)}`, body: clip(p.comment.body, 3000), url: p.comment.html_url ?? p.issue.html_url ?? "" });
    } else if (kind === "comment" && e.type === "PullRequestReviewCommentEvent" && p.action === "created" && p.pull_request && p.comment) {
      out.push({ key: `ev:${e.id}`, who, title: `@${who} commented on ${p.comment.path ? `${p.comment.path} in ` : ""}pull request #${p.pull_request.number} in ${repo}: ${clip(p.pull_request.title, 120)}`, body: clip(p.comment.body, 3000), url: p.comment.html_url ?? p.pull_request.html_url ?? "" });
    } else if (kind === "review" && e.type === "PullRequestReviewEvent" && p.pull_request && p.review) {
      const verb = REVIEW_WORDS[(p.review.state ?? "").toLowerCase()] ?? "reviewed";
      out.push({ key: `ev:${e.id}`, who, title: `@${who} ${verb} pull request #${p.pull_request.number} in ${repo}: ${clip(p.pull_request.title, 120)}`, body: clip(p.review.body, 3000), url: p.review.html_url ?? p.pull_request.html_url ?? "" });
    }
  }
  // GitHub lists newest first.
  return out.reverse();
}

/** The route a GitHub wake asks, conditionally, to know whether anything changed: the repository's events, or its runs for CI. */
export const githubRoute = (repo: string, event: string) => (event === "ci" ? `repos/${repo}/actions/runs?per_page=20` : `repos/${repo}/events?per_page=50`);

// ── Linear ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Linear's issues and comments since a time, as the wake's one query answers (linearQuery). */
export interface LinearNews {
  viewer?: { id: string; name?: string };
  issues?: { nodes: { id: string; identifier: string; title: string; url: string; description?: string | null; createdAt: string; updatedAt: string; assignee?: { id: string; name?: string } | null; creator?: { name?: string } | null; team?: { key?: string } | null }[] };
  comments?: { nodes: { id: string; body: string; url?: string; createdAt: string; user?: { id?: string; name?: string } | null; issue?: { identifier: string; title: string; url: string; assignee?: { id: string } | null; team?: { key?: string } | null } | null }[] };
}

/**
 * The one query a Linear wake asks each minute: what changed since `since`, nothing more, so a quiet minute is a short empty
 * answer. Assigned: issues assigned to the person updated since. Comment: comments made since on issues assigned to them. New: issues
 * made since, in a team if named.
 */
export function linearQuery(event: "assigned" | "comment" | "new", team?: string, person?: string): string {
  // Signed in as Friday's Linear app, "me" is the app: the person is named by their id (LinearConfig.me) instead.
  const mine = person && /^[\w-]{1,64}$/.test(person) ? `{ id: { eq: "${person}" } }` : "{ isMe: { eq: true } }";
  const teamFilter = team ? `, team: { key: { eq: "${team.replace(/[^A-Z0-9]/g, "")}" } }` : "";
  const issue = "id identifier title url description createdAt updatedAt assignee { id name } creator { name } team { key }";
  if (event === "comment") return `query($since: DateTimeOrDuration!) { viewer { id name } comments(first: 25, filter: { createdAt: { gt: $since }, issue: { assignee: ${mine}${teamFilter} } }) { nodes { id body url createdAt user { id name } issue { identifier title url assignee { id } team { key } } } } }`;
  if (event === "assigned") return `query($since: DateTimeOrDuration!) { viewer { id name } issues(first: 25, filter: { updatedAt: { gt: $since }, assignee: ${mine}${teamFilter} }) { nodes { ${issue} } } }`;
  return `query($since: DateTimeOrDuration!) { viewer { id name } issues(first: 25, filter: { createdAt: { gt: $since }${teamFilter} }) { nodes { ${issue} } } }`;
}

/** What a Linear answer holds for a wake, oldest first. An issue assigned is keyed by who it is assigned to, so a reassignment back counts again. */
export function linearItems(d: LinearNews, event: "assigned" | "comment" | "new", person?: string): WorldItem[] {
  const me = person || d.viewer?.id || "";
  // What the token's own user wrote (a mate's reply through it) never wakes anyone.
  const self = d.viewer?.id ?? "";
  if (event === "comment")
    return (d.comments?.nodes ?? [])
      .filter((c) => !self || c.user?.id !== self)
      .map((c) => ({ key: `lc:${c.id}`, who: c.user?.name ?? "", title: `${c.user?.name ?? "Someone"} commented on ${c.issue?.identifier ?? "an issue"}: ${clip(c.issue?.title, 120)}`, body: clip(c.body, 3000), url: c.url ?? c.issue?.url ?? "" }))
      .reverse();
  return (d.issues?.nodes ?? [])
    .filter((i) => event === "new" || (!!i.assignee && (!me || i.assignee.id === me)))
    .map((i) => ({ key: event === "new" ? `li:${i.id}` : `la:${i.id}:${i.assignee?.id ?? ""}`, who: i.creator?.name ?? "", title: `${i.identifier}: ${clip(i.title, 140)}${event === "assigned" ? " is assigned to you" : ""}`, body: clip(i.description, 3000), url: i.url }))
    .reverse();
}

// ── Slack ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A channel's message as conversations.history gives it, as much as a wake reads. */
export interface SlackMessage {
  ts: string;
  text?: string;
  user?: string;
  bot_id?: string;
  subtype?: string;
  user_name?: string;
}

/** A channel's messages since the last look, oldest first: people's own words only (no joins, edits or bots, Friday's own included). */
export function slackItems(messages: readonly SlackMessage[], channel: string, names: (id: string) => string = (id) => id): WorldItem[] {
  return messages
    .filter((m) => m.ts && !m.bot_id && (!m.subtype || m.subtype === "thread_broadcast") && (m.text ?? "").trim())
    .map((m) => {
      const who = m.user_name || (m.user ? names(m.user) : "");
      return { key: `sl:${m.ts}`, who, title: `${who || "Someone"} in #${channel}: ${clip((m.text ?? "").split("\n")[0], 120)}`, body: clip(m.text, 3000), url: "" };
    })
    .sort((a, b) => Number(a.key.slice(3)) - Number(b.key.slice(3)));
}

/** A wake's news from items: the reason (the chat's label) and what happened, said as the first item, and how many more. */
export function newsOf(items: readonly WorldItem[], source: string): { reason: string; what: string } {
  const first = items[0]!;
  const reason = items.length === 1 ? first.title : `${items.length} new in ${source}`;
  const what = items
    .slice(0, 8)
    .map((i) => `${i.title}${i.url ? `\n${i.url}` : ""}${i.body ? `\n${i.body}` : ""}`)
    .join("\n\n");
  return { reason, what: items.length > 8 ? `${what}\n\n(${items.length - 8} more)` : what };
}
