/**
 * Spec 26's items 4 to 12 on this computer (Arun, 2026-12-09: "make this built and designed for… people in teams"): the repo's way
 * of working read from its files, its checks run, a push read before it goes, a pull request's threads and a teammate's pull request
 * read through the person's own gh, the standup's commits and pull requests, an alert traced to a commit, a revert drafted in a copy
 * of its own. Everything that reaches GitHub is something the person pressed (eng.reply, eng.post, eng.openRevert), and it is
 * written in the log of what went out (eng-log.ts). The decisions are the pure modules': repo-ways, pr-craft, prepush,
 * review-replies, review-others, standup, oncall.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { protectedIn, protectedOf, wayCommand, type OwnerRule } from "../repo-ways.js";
import type { CommitStyle } from "../commit-text.js";
import { readWays } from "./repo-ways.js";
import type { CheckRun } from "../pr-craft.js";
import { parseDiff, prepushFindings, type FindingKind, type OpenPr } from "../prepush.js";
import { fixCommitFor, openThreads, replyDraft, voiceOf, type RawComment } from "../review-replies.js";
import { prRefOf, reviewBrief, type PrInfo } from "../review-others.js";
import type { StandupCommit, StandupPr } from "../standup.js";
import { framesFromSentry, inRepo, parseAlert, revertDraft, suspectsOf, type Touch } from "../oncall.js";
import type { ReviewFinding } from "../types.js";
import { defaultBranch, gh, githubSlug, publish } from "./git.js";
import { git } from "./land.js";
import { engHome, logOut, readPrefs } from "./eng-log.js";

const str = (v: unknown, n = 400) => (typeof v === "string" ? v.slice(0, n) : "");
const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const ts = (s: unknown) => (typeof s === "string" ? Date.parse(s) || 0 : typeof s === "number" ? s : 0);

async function topOf(cwd: string): Promise<string> {
  if (!cwd || !path.isAbsolute(cwd)) throw new Error("Which folder?");
  const top = (await git(cwd, ["rev-parse", "--show-toplevel"]).catch(() => "")).trim();
  if (!top) throw new Error("That folder isn't a git repository.");
  return top;
}

async function slugOf(top: string): Promise<string> {
  // The URL as written: `remote get-url` gives it rewritten by any insteadOf, which can be a path on disk.
  const remote = (await git(top, ["config", "--get", "remote.origin.url"]).catch(() => "")).trim();
  return (remote && githubSlug(remote)) || "";
}

const readText = (p: string) => readFile(p, "utf8").then((s) => s, () => null);

/**
 * The repo's way of working as items 4 to 12 use it: item 3's reading (runner/repo-ways.ts readWays, the same answer every agent is
 * told), with the template's text, CODEOWNERS' rules, and the paths that wait for the person (repo-ways.ts protectedOf).
 */
export interface EngWays {
  root: string;
  repo: string;
  commands: { test?: string; lint?: string; typecheck?: string };
  template: string | null;
  commit: CommitStyle | null;
  owners: OwnerRule[];
  protected: string[];
}

export async function repoWays(cwd: string): Promise<EngWays> {
  const top = await topOf(cwd);
  const [read, own, prefs] = await Promise.all([readWays(top).catch(() => null), readText(path.join(top, ".friday", "protected")), readPrefs()]);
  const w = read?.ways;
  const cmd = (k: "test" | "lint" | "types") => wayCommand(w, k);
  return {
    root: top,
    repo: await slugOf(top),
    commands: { ...(cmd("test") ? { test: cmd("test") } : {}), ...(cmd("lint") ? { lint: cmd("lint") } : {}), ...(cmd("types") ? { typecheck: cmd("types") } : {}) },
    template: w?.template ? await readText(path.join(read!.root, w.template.path)) : null,
    commit: w?.commit ?? null,
    owners: w?.codeowners?.rules ?? [],
    protected: protectedOf(own, prefs.protected),
  };
}

/** One command in the repo, its whole process tree stopped at the limit; the last lines kept when it fails. */
function runCommand(cwd: string, command: string, ms: number): Promise<{ ok: boolean | null; tail: string; ms: number }> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    let out = "";
    const win = process.platform === "win32";
    const child = spawn(win ? "cmd.exe" : "/bin/sh", win ? ["/d", "/s", "/c", command] : ["-c", command], { cwd, env: { ...process.env, CI: "1", FORCE_COLOR: "0" }, detached: !win, windowsHide: true });
    const keep = (b: Buffer) => {
      out = (out + b.toString()).slice(-6000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => {
      try {
        if (win) spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true });
        else process.kill(-child.pid!, "SIGKILL");
      } catch {
        /* gone already */
      }
      resolve({ ok: null, tail: `Stopped after ${Math.round(ms / 1000)} s.`, ms: Date.now() - t0 });
    }, ms);
    child.on("error", (e) => (clearTimeout(timer), resolve({ ok: false, tail: e.message, ms: Date.now() - t0 })));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, tail: code === 0 ? "" : out.split(/\r?\n/).filter(Boolean).slice(-12).join("\n"), ms: Date.now() - t0 });
    });
  });
}

/** The repo's own checks (item 4): type-check, lint and tests, one after another, each capped. */
export async function runChecks(cwd: string): Promise<{ checks: CheckRun[] }> {
  const w = await repoWays(cwd);
  const cap = Math.min(600_000, Math.max(5_000, Number(process.env.FRIDAY_ENG_CHECK_MS) || 300_000));
  const list = (["typecheck", "lint", "test"] as const).filter((k) => w.commands[k]).map((k) => ({ name: k === "typecheck" ? "Types" : k === "lint" ? "Lint" : "Tests", command: w.commands[k]! }));
  const checks: CheckRun[] = [];
  for (const c of list) {
    const r = await runCommand(cwd, c.command, cap);
    checks.push({ ...c, ok: r.ok, ms: r.ms, ...(r.tail ? { tail: r.tail } : {}) });
  }
  return { checks };
}

/** What a push from this folder would send: committed past the base, and what's uncommitted (a Commit and push takes it too). */
async function pushDiff(top: string): Promise<string> {
  const upstream = (await git(top, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).catch(() => "")).trim();
  const def = await defaultBranch(top);
  const base = upstream || ((await git(top, ["rev-parse", "--verify", "-q", `refs/remotes/origin/${def}`]).catch(() => "")).trim() ? `origin/${def}` : "");
  const from = base ? (await git(top, ["merge-base", base, "HEAD"]).catch(() => "")).trim() : "";
  const tracked = await git(top, ["diff", "-U0", "--no-color", "--no-ext-diff", from || "HEAD"]).catch(() => "");
  // New files nobody added yet: read as all-added.
  const untracked = (await git(top, ["ls-files", "--others", "--exclude-standard"]).catch(() => "")).split("\n").filter(Boolean).slice(0, 200);
  const extra: string[] = [];
  for (const f of untracked) {
    const text = await readFile(path.join(top, f), "utf8").catch(() => "");
    if (text.includes("\u0000")) continue;
    const lines = text.split("\n").slice(0, 2000);
    extra.push(`diff --git a/${f} b/${f}\nnew file mode 100644\n--- /dev/null\n+++ b/${f}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join("\n")}`);
  }
  return [tracked, ...extra].join("\n");
}

/** Open pull requests in the repo that aren't the person's, with their files (item 7's overlap). */
const openCache = new Map<string, { at: number; list: OpenPr[] }>();
async function othersOpen(top: string, me: string): Promise<OpenPr[]> {
  // Asked again at most every two minutes: a push read twice in a row needn't ask GitHub twice.
  const had = openCache.get(top);
  if (had && Date.now() - had.at < 120_000 && !process.env.FAKE_GH_DIR) return had.list;
  const list = await othersOpenNow(top, me);
  openCache.set(top, { at: Date.now(), list });
  return list;
}
async function othersOpenNow(top: string, me: string): Promise<OpenPr[]> {
  const raw = await gh(top, ["pr", "list", "--state", "open", "--limit", "40", "--json", "number,title,url,author,files"]).catch(() => "[]");
  try {
    const list = JSON.parse(raw) as { number: number; title: string; url: string; author?: { login?: string }; files?: { path: string }[] }[];
    return list.filter((p) => (p.author?.login ?? "").toLowerCase() !== me.toLowerCase()).map((p) => ({ number: p.number, title: p.title, url: p.url, author: p.author?.login ?? "", files: (p.files ?? []).map((f) => f.path) }));
  } catch {
    return [];
  }
}

const whoAmI = async (top: string) => (await gh(top, ["api", "user", "--jq", ".login"]).catch(() => "")).trim();

/** Item 7: what this folder is about to push, read for what would embarrass. */
export async function prepush(p: { cwd: string; task?: string[]; quiet?: FindingKind[] }) {
  // A folder that isn't a repository (yet), or none: nothing would go up, so nothing to say. Read by the commit box on every change,
  // where a refusal was a 503 in the page's console on each one (found by the e2e at the v0.4.15 release check).
  const top = await topOf(p.cwd).catch(() => "");
  if (!top) return { findings: [], files: 0 };
  const [diff, w, me] = await Promise.all([pushDiff(top), repoWays(top), whoAmI(top)]);
  const files = parseDiff(diff);
  const openPrs = me || process.env.FAKE_GH_DIR ? await othersOpen(top, me) : [];
  const findings = prepushFindings({ files, ...(p.task?.length ? { task: p.task } : {}), openPrs, protected: w.protected, ...(p.quiet ? { quiet: p.quiet } : {}) });
  return { findings, files: files.length };
}

/** For a push Friday makes on its own: the protected files in it, which wait for the person (item 12). */
export async function protectedInPush(cwd: string): Promise<{ path: string; pattern: string }[]> {
  const top = await topOf(cwd);
  const w = await repoWays(top);
  const upstream = (await git(top, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).catch(() => "")).trim();
  const def = await defaultBranch(top);
  const base = upstream || `origin/${def}`;
  const names = (await git(top, ["diff", "--name-only", `${base}...HEAD`]).catch(() => "")).split("\n").filter(Boolean);
  return protectedIn(names, w.protected);
}

// ── item 5: your pull request's threads ─────────────────────────────

const prRoute = (url: string) => {
  const m = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(url);
  if (!m) throw new Error("That isn't a GitHub pull request link.");
  return { repo: m[1]!, number: Number(m[2]) };
};

const asList = (raw: string) => {
  try {
    const v = JSON.parse(raw || "[]") as unknown;
    return (Array.isArray(v) ? v.flat() : []) as Record<string, unknown>[];
  } catch {
    return [];
  }
};
const login = (u: unknown) => String((u as { login?: string } | null)?.login ?? "");

async function commentsOf(repo: string, n: number): Promise<RawComment[]> {
  const home = homedir();
  const [inline, convo, reviews] = await Promise.all([
    gh(home, ["api", `repos/${repo}/pulls/${n}/comments?per_page=100`]).catch(() => "[]"),
    gh(home, ["api", `repos/${repo}/issues/${n}/comments?per_page=100`]).catch(() => "[]"),
    gh(home, ["api", `repos/${repo}/pulls/${n}/reviews?per_page=100`]).catch(() => "[]"),
  ]);
  return [
    ...asList(inline).map((c) => ({ id: Number(c.id), ...(c.in_reply_to_id ? { inReplyTo: Number(c.in_reply_to_id) } : {}), author: login(c.user), body: String(c.body ?? ""), ...(c.path ? { path: String(c.path) } : {}), ...(c.line || c.original_line ? { line: Number(c.line ?? c.original_line) } : {}), at: ts(c.created_at), url: String(c.html_url ?? ""), where: "inline" as const })),
    ...asList(convo).map((c) => ({ id: Number(c.id), author: login(c.user), body: String(c.body ?? ""), at: ts(c.created_at), url: String(c.html_url ?? ""), where: "conversation" as const })),
    ...asList(reviews).map((c) => ({ id: Number(c.id), author: login(c.user), body: String(c.body ?? ""), at: ts(c.submitted_at), url: String(c.html_url ?? ""), where: "review" as const, state: String(c.state ?? "") })),
  ].filter((c) => c.id && c.author);
}

/** Item 5: the teammates' threads on the person's pull request that wait on them, each with a reply drafted. */
export async function prThreads(p: { url: string }) {
  const { repo, number } = prRoute(p.url);
  const home = homedir();
  const me = await whoAmI(home);
  const [all, commitsRaw] = await Promise.all([commentsOf(repo, number), gh(home, ["api", `repos/${repo}/pulls/${number}/commits?per_page=100`]).catch(() => "[]")]);
  const commits = await Promise.all(
    asList(commitsRaw)
      .slice(-15)
      .map(async (c) => {
        const sha = String(c.sha ?? "");
        const detail = asList(`[${await gh(home, ["api", `repos/${repo}/commits/${sha}`]).catch(() => "{}")}]`)[0] ?? {};
        const commit = (c.commit ?? {}) as { message?: string; committer?: { date?: string } };
        return { sha, subject: String(commit.message ?? "").split("\n")[0]!, at: ts(commit.committer?.date), files: asList(JSON.stringify(detail.files ?? [])).map((f) => String(f.filename ?? "")) };
      }),
  );
  const voice = voiceOf(all.filter((c) => c.author.toLowerCase() === me.toLowerCase()).map((c) => c.body));
  // Only what asks something of you and isn't answered: praise and a bot's word are no row (Arun, 2026-12-09: "a subtle hint").
  const threads = openThreads(all, me).filter((t) => !t.answered && t.asks);
  return { me, threads: threads.map((t) => ({ ...t, draft: replyDraft(t, fixCommitFor(t, commits), voice), fixed: fixCommitFor(t, commits) })) };
}

/** Item 5, on Send: one reply as the person, in the thread it answers. */
export async function prReply(p: { url: string; id: number; where: string; body: string }) {
  const { repo, number } = prRoute(p.url);
  const body = p.body.trim().slice(0, 8000);
  if (!body) throw new Error("Write the reply first.");
  const home = homedir();
  const route = p.where === "inline" ? `repos/${repo}/pulls/${number}/comments/${Math.floor(p.id)}/replies` : `repos/${repo}/issues/${number}/comments`;
  const r = asList(`[${await gh(home, ["api", "-X", "POST", route, "-f", `body=${body}`])}]`)[0] ?? {};
  await logOut({ kind: "reply", what: `Replied on ${repo}#${number}`, detail: body.slice(0, 200), url: String(r.html_url ?? p.url) });
  return { ok: true, url: String(r.html_url ?? "") };
}

// ── item 6: a teammate's pull request ───────────────────────────────

export async function reviewPr(p: { ref: string; cwd?: string; findings?: ReviewFinding[] }) {
  const ref = prRefOf(p.ref);
  if (!ref) throw new Error("Say which pull request: #491, owner/name#491 or its link.");
  const repo = ref.repo || (p.cwd ? await slugOf(await topOf(p.cwd)) : "");
  if (!REPO.test(repo)) throw new Error("Which repository? Pick a folder, or give owner/name#491.");
  const home = homedir();
  const view = asList(`[${await gh(home, ["pr", "view", String(ref.number), "--repo", repo, "--json", "number,title,body,author,url,headRefOid,baseRefName,additions,deletions,statusCheckRollup"])}]`)[0] ?? {};
  const diff = await gh(home, ["pr", "diff", String(ref.number), "--repo", repo]).catch(() => "");
  const me = await whoAmI(home);
  // The person's voice from their own recent review comments in this repo.
  const mine = asList(await gh(home, ["api", `repos/${repo}/pulls/comments?per_page=100&sort=created&direction=desc`]).catch(() => "[]"))
    .filter((c) => login(c.user).toLowerCase() === me.toLowerCase())
    .map((c) => String(c.body ?? ""));
  const pr: PrInfo = { number: Number(view.number ?? ref.number), title: String(view.title ?? ""), body: String(view.body ?? ""), author: login(view.author), url: String(view.url ?? `https://github.com/${repo}/pull/${ref.number}`), repo, head: String(view.headRefOid ?? ""), base: String(view.baseRefName ?? ""), additions: Number(view.additions ?? 0), deletions: Number(view.deletions ?? 0) };
  const roll = asList(JSON.stringify(view.statusCheckRollup ?? []));
  const checks = !roll.length ? "none" : roll.some((c) => /FAIL|ERROR/i.test(String(c.conclusion ?? c.state ?? ""))) ? "failing" : roll.some((c) => !c.conclusion && /PENDING|IN_PROGRESS|QUEUED/i.test(String(c.status ?? c.state ?? ""))) ? "pending" : "passing";
  const w = p.cwd ? await repoWays(p.cwd).catch(() => null) : null;
  const brief = reviewBrief(pr, parseDiff(diff), { voice: voiceOf(mine), ...(p.findings?.length ? { findings: p.findings } : {}), ...(w ? { protected: w.protected } : {}), checks });
  return { pr, brief };
}

/** Item 6, on Post: the comments the person kept, as one review from them, commented not approved. */
export async function postReview(p: { url: string; head?: string; body?: string; comments: { path?: string; line?: number; body: string }[] }) {
  const { repo, number } = prRoute(p.url);
  const keep = p.comments.filter((c) => c.body.trim()).slice(0, 30);
  if (!keep.length && !p.body?.trim()) throw new Error("Nothing to post.");
  const inline = keep.filter((c) => c.path && c.line).map((c) => ({ path: c.path, line: c.line, side: "RIGHT", body: c.body.slice(0, 4000) }));
  const loose = keep.filter((c) => !(c.path && c.line)).map((c) => (c.path ? `**${c.path}**: ${c.body}` : c.body));
  const payload = { event: "COMMENT", body: [p.body?.trim() ?? "", ...loose].filter(Boolean).join("\n\n"), comments: inline, ...(p.head ? { commit_id: p.head } : {}) };
  const file = path.join(tmpdir(), `friday-review-${randomUUID()}.json`);
  await writeFile(file, JSON.stringify(payload));
  const r = asList(`[${await gh(homedir(), ["api", "-X", "POST", `repos/${repo}/pulls/${number}/reviews`, "--input", file])}]`)[0] ?? {};
  await logOut({ kind: "review", what: `Posted ${keep.length} comment${keep.length === 1 ? "" : "s"} on ${repo}#${number}`, detail: keep.map((c) => c.body).join(" · ").slice(0, 200), url: String(r.html_url ?? p.url) });
  return { ok: true, url: String(r.html_url ?? p.url) };
}

// ── item 8: standup ─────────────────────────────────────────────────

export async function standupData(p: { folders: string[]; since: number }) {
  const home = homedir();
  const me = await whoAmI(home);
  const email = (await git(home, ["config", "--global", "user.email"]).catch(() => "")).trim();
  const commits: StandupCommit[] = [];
  const repos = new Set<string>();
  for (const f of p.folders.slice(0, 12)) {
    const top = await topOf(f).catch(() => "");
    if (!top) continue;
    const repo = (await slugOf(top)) || path.basename(top);
    repos.add(repo);
    const who = (await git(top, ["config", "user.email"]).catch(() => "")).trim() || email;
    if (!who) continue;
    const raw = await git(top, ["log", "--all", `--since=${new Date(p.since).toISOString()}`, `--author=${who}`, "--no-merges", "--format=%H%x1f%s%x1f%at%x1f%D", "-n", "60"]).catch(() => "");
    for (const l of raw.split("\n").filter(Boolean)) {
      const [sha, subject, at, refs] = l.split("\x1f");
      const branch = (refs ?? "").split(", ").map((r) => r.replace(/^HEAD -> /, "").replace(/^origin\//, "")).find((r) => r && !/^(tag:|HEAD$)/.test(r));
      if (!commits.some((c) => c.sha === sha)) commits.push({ sha: sha!, subject: subject ?? "", at: Number(at) * 1000, repo, ...(branch ? { branch } : {}) });
    }
  }
  const prs: StandupPr[] = [];
  if (me || process.env.FAKE_GH_DIR) {
    const raw = await gh(home, ["search", "prs", "--author", "@me", "--updated", `>=${new Date(p.since).toISOString().slice(0, 10)}`, "--limit", "40", "--json", "number,title,url,state,isDraft,createdAt,closedAt,repository"]).catch(() => "[]");
    for (const x of asList(raw)) {
      const repo = String((x.repository as { nameWithOwner?: string } | undefined)?.nameWithOwner ?? "");
      if (repos.size && repo && !repos.has(repo)) continue;
      const state = String(x.state ?? "").toLowerCase();
      prs.push({ number: Number(x.number), title: String(x.title ?? ""), repo, url: String(x.url ?? ""), state: state === "merged" ? "merged" : state === "closed" ? "closed" : "open", ...(x.isDraft ? { draft: true } : {}), createdAt: ts(x.createdAt), ...(state === "merged" ? { mergedAt: ts(x.closedAt) } : {}) });
    }
    // Where the open ones stand: review asked for changes, checks red.
    await Promise.all(
      prs
        .filter((x) => x.state === "open" && REPO.test(x.repo))
        .slice(0, 10)
        .map(async (x) => {
          const v = asList(`[${await gh(home, ["pr", "view", String(x.number), "--repo", x.repo, "--json", "reviewDecision,statusCheckRollup"]).catch(() => "{}")}]`)[0] ?? {};
          const roll = asList(JSON.stringify(v.statusCheckRollup ?? []));
          x.checks = !roll.length ? "none" : roll.some((c) => /FAIL|ERROR/i.test(String(c.conclusion ?? c.state ?? ""))) ? "failing" : "passing";
          x.review = v.reviewDecision === "CHANGES_REQUESTED" ? "changes" : v.reviewDecision === "APPROVED" ? "approved" : "waiting";
        }),
    );
  }
  return { commits, prs };
}

// ── item 10: on-call ────────────────────────────────────────────────

async function sentryEvent(s: { base: string; org?: string; issue: string }): Promise<unknown | null> {
  const token = process.env.SENTRY_AUTH_TOKEN || (await readText(path.join(homedir(), ".sentryclirc")))?.match(/^\s*token\s*=\s*(\S+)/m)?.[1];
  if (!token) return null;
  const base = (process.env.FRIDAY_SENTRY_URL || s.base).replace(/\/$/, "");
  const r = await fetch(`${base}/api/0/issues/${encodeURIComponent(s.issue)}/events/latest/`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  return r?.ok ? r.json() : null;
}

export async function oncall(p: { text: string; cwd: string }) {
  const top = await topOf(p.cwd);
  const alert = parseAlert(p.text);
  let note = "";
  if (alert.sentry && !alert.frames.length) {
    const ev = await sentryEvent(alert.sentry);
    if (ev) {
      const got = framesFromSentry(ev);
      alert.frames = got.frames;
      if (got.title) alert.title = got.title;
      if (got.at) alert.at = got.at;
    } else note = "Sentry's issue couldn't be read: set SENTRY_AUTH_TOKEN on this computer, or paste the stack trace.";
  }
  const files = (await git(top, ["ls-files"]).catch(() => "")).split("\n").filter(Boolean);
  const frames = inRepo(alert.frames, files);
  const touches = new Map<string, Touch>();
  for (const f of frames.slice(0, 4)) {
    const log = await git(top, ["log", "-n", "12", "--since=30.days", "--no-merges", "--format=%H%x1f%s%x1f%an%x1f%ae%x1f%at", "--", f.path]).catch(() => "");
    for (const l of log.split("\n").filter(Boolean)) {
      const [sha, subject, author, email, at] = l.split("\x1f");
      const t = touches.get(sha!) ?? { sha: sha!, subject: subject ?? "", author: author ?? "", email: email ?? "", at: Number(at) * 1000, files: [] };
      if (!t.files.includes(f.path)) t.files.push(f.path);
      touches.set(sha!, t);
    }
    if (f.line) {
      const blame = await git(top, ["blame", "-L", `${f.line},${f.line}`, "--porcelain", "--", f.path]).catch(() => "");
      const sha = /^([0-9a-f]{40})/.exec(blame)?.[1];
      const t = sha && touches.get(sha);
      if (t) t.blamed = true;
    }
  }
  const w = await repoWays(top);
  const suspects = suspectsOf({ frames, touches: [...touches.values()], now: Date.now(), ...(alert.at ? { at: alert.at } : {}), owners: w.owners });
  return { alert, frames: frames.slice(0, 5), suspects, repo: w.repo, root: top, ...(note ? { note } : {}) };
}

/** A revert of the suspect commit, made in a copy of its own off the default branch: the person's folder is never touched. */
export async function draftRevert(p: { cwd: string; sha: string; alert: string; why?: string; subject?: string; author?: string; owners?: string[] }) {
  const top = await topOf(p.cwd);
  if (!/^[0-9a-f]{7,40}$/i.test(p.sha)) throw new Error("Which commit?");
  const def = await defaultBranch(top);
  await git(top, ["fetch", "-q", "origin", def], { timeout: 60_000 }).catch(() => "");
  const d = revertDraft({ sha: p.sha, subject: p.subject || (await git(top, ["log", "-1", "--format=%s", p.sha])).trim(), author: p.author || "", why: p.why || "Likely cause", ...(p.owners?.length ? { owners: p.owners.filter((o) => /^@[\w.\/-]+$/.test(o)).slice(0, 3) } : {}) }, { title: p.alert || "A production alert" });
  const dir = path.join(engHome(), "reverts", `${path.basename(top)}-${p.sha.slice(0, 7)}`);
  if (!existsSync(dir)) {
    await mkdir(path.dirname(dir), { recursive: true });
    const from = (await git(top, ["rev-parse", "--verify", "-q", `origin/${def}`]).catch(() => "")).trim() ? `origin/${def}` : def;
    await git(top, ["worktree", "add", "-q", "-B", d.branch, dir, from], { timeout: 120_000 });
    try {
      await git(dir, ["revert", "--no-edit", p.sha], { timeout: 60_000 });
    } catch (e) {
      await git(dir, ["revert", "--abort"]).catch(() => "");
      throw new Error(`It doesn't revert cleanly onto ${def}: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  const diffstat = (await git(dir, ["diff", "--shortstat", "HEAD~1", "HEAD"]).catch(() => "")).trim();
  return { ...d, dir, diffstat };
}

/** On Open PR: the revert's copy pushed and its pull request opened, as the person, as a draft for them to finish. */
export async function openRevert(p: { dir: string; title: string; body: string }) {
  if (!p.dir.startsWith(path.join(engHome(), "reverts"))) throw new Error("That isn't a revert Friday drafted.");
  const r = await publish(p.dir, { pr: true, title: p.title, body: p.body, draft: true });
  await logOut({ kind: "pr", what: `Opened a revert pull request`, detail: p.title, url: r.prUrl ?? "" });
  return r;
}

export { logOut };
export const engPrefsPath = () => path.join(engHome(), "eng.json");
export const sinceFor = (n: unknown) => (typeof n === "number" && n > 0 ? n : Date.now() - 86_400_000);
export const strList = (v: unknown, n = 200) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, n).map((x) => x.slice(0, 400)) : []);
export const strArg = str;
