import { homedir } from "node:os";
import type { PrComment } from "../pr-commands.js";
import { gh } from "./git.js";

/**
 * The GitHub side of `/friday` in pull request comments (pr-commands.ts), through the gh this computer is signed in with: the
 * comments on a repository's pull requests since a time, who may write to it, a pull request's branch, and the reactions and the
 * one reply, posted as the person.
 */

let login: Promise<string> | null = null;
const me = () => (login ??= gh(homedir(), ["api", "user", "--jq", ".login"]).then((s) => s.trim(), () => ((login = null), "")));

const rows = (s: string) => {
  const v = JSON.parse(s || "[]") as unknown;
  return (Array.isArray(v) ? v : []).filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
};
const who = (u: unknown) => String((u as { login?: unknown } | null)?.login ?? "");
const prOf = (url: string) => Number(/\/pull\/(\d+)/.exec(url)?.[1] ?? 0);

/** The comments on pull requests in a repository since `since` (ms): the conversation's and those on lines of the diff. */
export async function prComments(repo: string, since: number): Promise<{ me: string; comments: PrComment[] } | { error: string }> {
  try {
    const iso = new Date(since).toISOString();
    const [issue, review, login] = await Promise.all([
      gh(homedir(), ["api", `repos/${repo}/issues/comments?since=${iso}&per_page=100`]),
      gh(homedir(), ["api", `repos/${repo}/pulls/comments?since=${iso}&per_page=100`]).catch(() => "[]"),
      me(),
    ]);
    const out: PrComment[] = [];
    for (const c of rows(issue)) {
      const url = String(c.html_url ?? "");
      // Issues' comments come too: marked, for Ticket → PR (`/friday` on an issue starts its ticket, ship-loop.ts).
      const onIssue = !url.includes("/pull/") && /\/issues\/\d+/.test(url);
      if (!url.includes("/pull/") && !onIssue) continue;
      out.push({ id: Number(c.id), kind: "issue", repo, pr: onIssue ? Number(/\/issues\/(\d+)/.exec(url)?.[1] ?? 0) : prOf(url), author: who(c.user), body: String(c.body ?? "").slice(0, 6000), url, at: Date.parse(String(c.created_at ?? "")) || 0, ...(onIssue ? { onIssue: true } : {}) });
    }
    for (const c of rows(review)) {
      const url = String(c.html_url ?? "");
      const line = Number(c.line ?? c.original_line ?? 0);
      out.push({ id: Number(c.id), kind: "review", repo, pr: prOf(url) || prOf(String(c.pull_request_url ?? "").replace("/pulls/", "/pull/")), author: who(c.user), body: String(c.body ?? "").slice(0, 6000), url, at: Date.parse(String(c.created_at ?? "")) || 0, ...(c.path ? { path: String(c.path) } : {}), ...(line ? { line } : {}) });
    }
    // Only what was written after `since` (GitHub's since is by update), oldest first.
    return { me: login, comments: out.filter((c) => c.pr > 0 && c.at >= since).sort((a, b) => a.at - b.at) };
  } catch (e) {
    const m = (e as Error).message || "";
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { error: "GitHub's gh isn't installed on this computer." };
    if (/auth login|not logged|authentication/i.test(m)) return { error: "This computer's gh isn't signed in to GitHub (gh auth login)." };
    if (/Not Found|404/i.test(m)) return { error: `GitHub has no repository ${repo} that this computer can see.` };
    return { error: m.slice(0, 300) || "GitHub didn't answer." };
  }
}

export type PrAct =
  | { do: "permission"; repo: string; login: string }
  | { do: "view"; repo: string; pr: number }
  | { do: "react"; repo: string; kind: "issue" | "review"; comment: number; content: string }
  | { do: "unreact"; repo: string; kind: "issue" | "review"; comment: number; reaction: number }
  | { do: "reply"; repo: string; pr: number; body: string; inReplyTo?: number };

const base = (repo: string, kind: "issue" | "review") => `repos/${repo}/${kind === "review" ? "pulls" : "issues"}/comments`;

/** One GitHub call for a `/friday` job, as the person. */
export async function prAct(a: PrAct): Promise<Record<string, unknown>> {
  const home = homedir();
  switch (a.do) {
    case "permission": {
      const p = await gh(home, ["api", `repos/${a.repo}/collaborators/${a.login}/permission`, "--jq", ".permission"]).catch(() => "none");
      return { permission: p.trim() || "none" };
    }
    case "view": {
      const v = JSON.parse(await gh(home, ["pr", "view", String(a.pr), "--repo", a.repo, "--json", "number,title,url,headRefName,baseRefName,body,isCrossRepository,state"])) as Record<string, unknown>;
      return { number: Number(v.number), title: String(v.title ?? ""), url: String(v.url ?? ""), branch: String(v.headRefName ?? ""), base: String(v.baseRefName ?? ""), body: String(v.body ?? "").slice(0, 6000), fork: v.isCrossRepository === true, state: String(v.state ?? "") };
    }
    case "react": {
      const r = JSON.parse(await gh(home, ["api", "-X", "POST", `${base(a.repo, a.kind)}/${a.comment}/reactions`, "-f", `content=${a.content}`])) as { id?: unknown };
      return { id: Number(r.id ?? 0) };
    }
    case "unreact":
      await gh(home, ["api", "-X", "DELETE", `${base(a.repo, a.kind)}/${a.comment}/reactions/${a.reaction}`]);
      return { ok: true };
    case "reply": {
      // A reply on a line of the diff stays in that line's thread; else one comment in the conversation.
      const args = a.inReplyTo ? ["api", "-X", "POST", `repos/${a.repo}/pulls/${a.pr}/comments/${a.inReplyTo}/replies`, "-f", `body=${a.body}`] : ["api", "-X", "POST", `repos/${a.repo}/issues/${a.pr}/comments`, "-f", `body=${a.body}`];
      const r = JSON.parse(await gh(home, args)) as { html_url?: unknown };
      return { url: String(r.html_url ?? "") };
    }
  }
}
