// Crew mates hear the world (spec 24 wave 3; Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY AGENTS"):
// GitHub asked conditionally (a 304 reads nothing more), comments and reviews from a repository's events, Linear and Slack since the
// last look, and one filter for every kind of "When this happens…".
import assert from "node:assert/strict";
import test from "node:test";
import type { GithubLook } from "../src/automations.js";
import { linearWithKey, lookOnce, type LookDeps, type WakeSeen } from "../src/mate-wakes.js";
import { parseGhInclude } from "../src/runner/git.js";
import { cleanWake, describeWake, lookEvery, type WakeOn } from "../src/teammate-checkins.js";
import { filterWords, linearItems, linearQuery, passes, repoEventItems, slackItems, type RepoEvent } from "../src/world-events.js";

const look = (issues: number[]): GithubLook => ({ me: "ada", defaultBranch: "main", issues: issues.map((n) => ({ number: n, title: `Issue ${n}`, url: `https://github.com/acme/site/issues/${n}`, labels: [], author: "bea", body: n === 3 ? "the login page is broken" : "" })), prs: [], runs: [] });

test("a filter: every word, any order and case; from: names who did it", () => {
  assert.deepEqual(filterWords('login "sign in" from:@dana'), { words: ["login", "sign in"], from: ["dana"] });
  assert.equal(passes({ who: "dana", title: "Dana commented", body: "The Login page fails to sign in" }, "login \"sign in\""), true);
  assert.equal(passes({ who: "bea", title: "x", body: "login" }, "login from:dana"), false);
  assert.equal(passes({ who: "bea", title: "x", body: "y" }, ""), true);
  assert.equal(passes({ who: "bea", title: "x", body: "y" }, undefined), true);
});

test("triggers: the new GitHub events, Linear, Slack, a filter on any kind, an email's subject", () => {
  assert.deepEqual(cleanWake({ kind: "github", repo: "acme/site", event: "comment", filter: "  login   bug " }), { kind: "github", repo: "acme/site", event: "comment", filter: "login bug" });
  assert.deepEqual(cleanWake({ kind: "github", repo: "acme/site", event: "review" }), { kind: "github", repo: "acme/site", event: "review" });
  assert.deepEqual(cleanWake({ kind: "linear", event: "assigned", team: "eng" }), { kind: "linear", event: "assigned", team: "ENG" });
  assert.equal(cleanWake({ kind: "linear", event: "closed" }), null);
  assert.equal(cleanWake({ kind: "linear", event: "new", team: "a b" }), null);
  assert.deepEqual(cleanWake({ kind: "slack", channel: "#updates" }), { kind: "slack", channel: "updates" });
  assert.equal(cleanWake({ kind: "slack", channel: "up dates" }), null);
  assert.deepEqual(cleanWake({ kind: "app", server: "gmail", preset: "email", match: "*@acme.com", subject: 'invoice "Q4"' }), { kind: "app", server: "gmail", preset: "email", match: "*@acme.com", subject: "invoice Q4" });
  assert.deepEqual(cleanWake({ kind: "folder", filter: "invoice" }), { kind: "folder", filter: "invoice" });
  assert.equal(describeWake({ kind: "github", repo: "a/b", event: "comment", filter: "login" }), 'A comment on an issue or PR mentioning "login"');
  assert.equal(describeWake({ kind: "linear", event: "assigned", team: "ENG" }), "A Linear issue is assigned to you in ENG");
  assert.equal(describeWake({ kind: "slack", channel: "updates" }), "A message in #updates");
  assert.equal(describeWake({ kind: "app", server: "gmail", preset: "email", subject: "invoice" }), 'An email arrives about "invoice"');
  assert.equal(lookEvery({ kind: "github", repo: "a/b", event: "issue" }), 60_000, "every minute: free when nothing changed");
});

test("gh api -i read: its status, ETag, poll interval and body; a 304 has none", () => {
  const ok = parseGhInclude('HTTP/2.0 200 OK\r\nEtag: W/"abc"\r\nX-Poll-Interval: 60\r\n\r\n[{"id":"1"}]');
  assert.deepEqual(ok, { status: 200, etag: 'W/"abc"', body: [{ id: "1" }], poll: 60 });
  assert.deepEqual(parseGhInclude('HTTP/2.0 304 Not Modified\nEtag: W/"abc"\n\n'), { status: 304, etag: 'W/"abc"' });
  assert.equal(parseGhInclude("gh: not found"), null);
});

const ev = (id: string, type: string, who: string, payload: RepoEvent["payload"]): RepoEvent => ({ id, type, actor: { login: who }, payload });
const EVENTS: RepoEvent[] = [
  // Newest first, as GitHub lists them.
  ev("5", "PullRequestReviewEvent", "rex", { action: "created", review: { state: "changes_requested", body: "Rename the flag", html_url: "https://github.com/acme/site/pull/7#r1" }, pull_request: { number: 7, title: "Faster login" } }),
  ev("4", "IssueCommentEvent", "ada", { action: "created", issue: { number: 3, title: "Login broken" }, comment: { body: "On it" } }),
  ev("3", "PullRequestReviewCommentEvent", "dana", { action: "created", pull_request: { number: 7, title: "Faster login" }, comment: { body: "nit: typo", path: "src/login.ts" } }),
  ev("2", "IssueCommentEvent", "dana", { action: "created", issue: { number: 3, title: "Login broken", pull_request: undefined }, comment: { body: "Still broken on Safari", html_url: "https://github.com/acme/site/issues/3#c2" } }),
  ev("1", "PushEvent", "dana", {}),
];

test("a repository's events as comments and reviews, oldest first, never what this computer's own gh did", () => {
  const comments = repoEventItems(EVENTS, "comment", "acme/site", "ada");
  assert.deepEqual(comments.map((c) => c.key), ["ev:2", "ev:3"]);
  assert.equal(comments[0]!.title, "@dana commented on issue #3 in acme/site: Login broken");
  assert.equal(comments[1]!.title, "@dana commented on src/login.ts in pull request #7 in acme/site: Faster login");
  const reviews = repoEventItems(EVENTS, "review", "acme/site", "ada");
  assert.deepEqual(reviews.map((r) => r.title), ["@rex asked for changes on pull request #7 in acme/site: Faster login"]);
});

test("a GitHub wake asks conditionally: a 304 reads nothing more, a change reads the whole, a filter passes only its words", async () => {
  let watched = 0;
  let status = 200;
  let issues = [1, 2];
  const etags: string[] = [];
  const deps: LookDeps = {
    gh: async () => (watched++, look(issues)),
    ghGet: async (_route, etag) => (etags.push(etag), status === 304 ? { status: 304, etag: "" } : { status: 200, etag: `e${etags.length}`, body: [] }),
    tools: async () => [],
    call: async () => ({ text: "", isError: true }),
  };
  const on: WakeOn = { kind: "github", repo: "acme/site", event: "issue", filter: "login" };
  let now = 1_000_000;
  const first = await lookOnce(on, "Ivy", null, { ...deps, now: () => now });
  assert.equal(first.news, null, "the first look only notes what is there");
  assert.equal(first.seen.etag, "e1");
  assert.equal(watched, 1);
  // Nothing changed: GitHub says 304 and nothing more is read.
  status = 304;
  now += 60_000;
  const quiet = await lookOnce(on, "Ivy", first.seen, { ...deps, now: () => now });
  assert.equal(quiet.news, null);
  assert.equal(watched, 1, "a 304 reads nothing more");
  assert.equal(etags[1], "e1", "the last ETag is sent back");
  assert.equal(quiet.seen.etag, "e1", "and kept");
  // Something changed: the whole is read, and only the new issue that mentions "login" wakes Ivy; the other counts as seen.
  status = 200;
  issues = [1, 2, 3, 4];
  now += 60_000;
  const woke = await lookOnce(on, "Ivy", quiet.seen, { ...deps, now: () => now });
  assert.equal(watched, 2);
  assert.match(woke.news!.reason, /issue #3 in acme\/site/);
  assert.deepEqual(woke.seen.keys.sort(), ["issue:1", "issue:2", "issue:3", "issue:4"]);
  // However quiet the events say it is, the whole is read every quarter hour.
  status = 304;
  now += 16 * 60_000;
  await lookOnce(on, "Ivy", woke.seen, { ...deps, now: () => now });
  assert.equal(watched, 3);
});

test("a comment wake: woken by someone else's comment, with its words fenced as written outside", async () => {
  let body: RepoEvent[] = EVENTS.slice(1);
  const deps: LookDeps = { gh: async () => look([]), ghGet: async () => ({ status: 200, etag: "x", body }), ghMe: async () => "ada", tools: async () => [], call: async () => ({ text: "", isError: true }) };
  const on: WakeOn = { kind: "github", repo: "acme/site", event: "comment", filter: "safari" };
  const first = await lookOnce(on, "Ivy", null, deps);
  assert.equal(first.news, null);
  body = [ev("9", "IssueCommentEvent", "dana", { action: "created", issue: { number: 3, title: "Login broken" }, comment: { body: "Safari 18 too" } }), ev("8", "IssueCommentEvent", "bea", { action: "created", issue: { number: 3, title: "Login broken" }, comment: { body: "Chrome is fine" } }), ...EVENTS.slice(1)];
  const got = await lookOnce(on, "Ivy", first.seen, deps);
  assert.equal(got.news!.reason, "@dana commented on issue #3 in acme/site: Login broken");
  assert.match(got.news!.what, /Safari 18 too/);
  assert.doesNotMatch(got.news!.what, /Chrome is fine/, "what the filter passes over isn't news");
  assert.equal(got.news!.outside, true);
  // Seen once, never again.
  assert.equal((await lookOnce(on, "Ivy", got.seen, deps)).news, null);
});

test("Linear: one query since the last look, the person's issues, never the token's own comments", async () => {
  assert.match(linearQuery("assigned", "ENG"), /assignee: \{ isMe: \{ eq: true \} \}, team: \{ key: \{ eq: "ENG" \} \}/);
  assert.match(linearQuery("assigned", undefined, "user-1"), /assignee: \{ id: \{ eq: "user-1" \} \}/);
  const items = linearItems({ viewer: { id: "app" }, comments: { nodes: [{ id: "c2", body: "Done?", createdAt: "2", user: { id: "u2", name: "Dana" }, issue: { identifier: "ENG-4", title: "Invoices", url: "https://linear.app/x/ENG-4" } }, { id: "c1", body: "mine", createdAt: "1", user: { id: "app", name: "Friday" }, issue: null }] } }, "comment");
  assert.deepEqual(items.map((i) => i.title), ["Dana commented on ENG-4: Invoices"]);
  const calls: { since: unknown }[] = [];
  let nodes: unknown[] = [];
  const deps: LookDeps = {
    gh: async () => look([]),
    tools: async () => [],
    call: async () => ({ text: "", isError: true }),
    linear: async () => ({ gql: async <T,>(_q: string, v: Record<string, unknown>) => (calls.push({ since: v.since }), { viewer: { id: "me" }, issues: { nodes } } as T) }),
  };
  const on: WakeOn = { kind: "linear", event: "assigned" };
  const t0 = Date.parse("2026-12-08T09:00:00Z");
  const first = await lookOnce(on, "Ivy", null, { ...deps, now: () => t0 });
  assert.equal(first.news, null);
  nodes = [{ id: "i1", identifier: "ENG-9", title: "Fix the invoice export", url: "u", createdAt: "x", updatedAt: "y", assignee: { id: "me" } }];
  const got = await lookOnce(on, "Ivy", first.seen, { ...deps, now: () => t0 + 60_000 });
  assert.equal(got.news!.reason, "ENG-9: Fix the invoice export is assigned to you");
  assert.equal(calls[1]!.since, new Date(t0 - 60_000).toISOString(), "asked from the last look, with a minute's overlap");
  await assert.rejects(lookOnce(on, "Ivy", null, { ...deps, linear: async () => null }), /Linear isn't connected/);
});

test("Linear with a personal key: sent as it is, its refusal said plainly", async () => {
  const seen: Record<string, string>[] = [];
  const f = (async (_url: string, init: RequestInit) => (seen.push(init.headers as Record<string, string>), new Response(JSON.stringify({ data: { ok: 1 } }), { status: 200 }))) as unknown as typeof fetch;
  assert.deepEqual(await linearWithKey("lin_api_x", {}, f).gql("q", {}), { ok: 1 });
  assert.equal(seen[0]!.authorization, "lin_api_x");
  const no = (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(linearWithKey("bad", {}, no).gql("q", {}), /refused the key/);
});

test("Slack: a channel's people's messages since the last look, oldest first; the first look starts from now", async () => {
  assert.deepEqual(
    slackItems([{ ts: "2.0", text: "second", user: "U2" }, { ts: "1.0", text: "first", user: "U1" }, { ts: "1.5", text: "joined", subtype: "channel_join", user: "U3" }, { ts: "1.7", text: "bot", bot_id: "B1" }], "updates", (u) => (u === "U1" ? "Dana" : "Rex")).map((i) => i.title),
    ["Dana in #updates: first", "Rex in #updates: second"],
  );
  const asked: string[] = [];
  let messages: { ts: string; text: string; user: string }[] = [];
  const deps: LookDeps = { gh: async () => look([]), tools: async () => [], call: async () => ({ text: "", isError: true }), slack: async (_c, oldest) => (asked.push(oldest), { messages, name: () => "Dana" }) };
  const on: WakeOn = { kind: "slack", channel: "updates", filter: "release" };
  const first = await lookOnce(on, "Ivy", null, { ...deps, now: () => 1_700_000_000_000 });
  assert.equal(asked[0], "1700000000.000000");
  messages = [{ ts: "1700000050.000100", text: "Is the release out?", user: "U1" }, { ts: "1700000040.000100", text: "lunch?", user: "U1" }];
  const got = await lookOnce(on, "Ivy", first.seen, deps);
  assert.equal(got.news!.reason, "Dana in #updates: Is the release out?");
  assert.equal((got.seen as WakeSeen).since, "1700000050.000100", "the next look asks from the newest seen");
  await assert.rejects(lookOnce(on, "Ivy", null, { ...deps, slack: undefined }), /Slack isn't connected/);
});

test("a folder's or a page's news passes the filter too", async () => {
  const { mkdtemp, writeFile, utimes } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = await mkdtemp(path.join(tmpdir(), "wake-filter-"));
  const deps: LookDeps = { gh: async () => look([]), tools: async () => [], call: async () => ({ text: "", isError: true }) };
  const on: WakeOn = { kind: "folder", path: dir, filter: "invoice" };
  const first = await lookOnce(on, "Ivy", null, deps);
  const put = async (n: string) => {
    await writeFile(path.join(dir, n), "x");
    await utimes(path.join(dir, n), new Date(Date.now() - 10_000), new Date(Date.now() - 10_000));
  };
  await put("notes.txt");
  const skipped = await lookOnce(on, "Ivy", first.seen, deps);
  assert.equal(skipped.news, null);
  await put("invoice-12.pdf");
  assert.match((await lookOnce(on, "Ivy", skipped.seen, deps)).news!.reason, /invoice-12\.pdf landed/);
});
