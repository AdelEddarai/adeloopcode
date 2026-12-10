// Spec 26 items 4 to 12 on this computer (runner/eng.ts), with real git repositories, a bare one standing in for GitHub's, and the
// stand-in gh (e2e/fixtures/fake-gh.mjs, FAKE_GH_DIR): a push read first, a push Friday makes on its own held for a protected path,
// the repo's checks, a pull request's threads and a reply sent, a teammate's pull request read and comments posted, the standup's
// commits and pull requests, an alert traced to the commit that wrote the failing line, and its revert drafted then opened. Nothing
// here reaches the real GitHub: a made-up token in the environment, the system's git config left out, HOME a fresh folder.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const work = mkdtempSync(path.join(tmpdir(), "friday-engb-"));
const fake = path.join(work, "gh-state");
const bin = path.join(work, "bin");
mkdirSync(fake);
mkdirSync(bin);
const FAKE_GH = path.resolve(import.meta.dirname, "..", "e2e", "fixtures", "fake-gh.mjs");
writeFileSync(path.join(bin, "gh"), `#!/bin/sh\nexec "${process.execPath}" "${FAKE_GH}" "$@"\n`);
chmodSync(path.join(bin, "gh"), 0o755);
Object.assign(process.env, {
  PATH: `${bin}${path.delimiter}${process.env.PATH}`,
  FAKE_GH_DIR: fake,
  HOME: path.join(work, "home"),
  FRIDAY_HOME: path.join(work, "friday"),
  GITHUB_TOKEN: "test-token-not-real",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Ada",
  GIT_AUTHOR_EMAIL: "ada@example.com",
  GIT_COMMITTER_NAME: "Ada",
  GIT_COMMITTER_EMAIL: "ada@example.com",
});
mkdirSync(process.env.HOME!, { recursive: true });
writeFileSync(path.join(process.env.HOME!, ".gitconfig"), "[user]\n\tname = Ada\n\temail = ada@example.com\n[init]\n\tdefaultBranch = main\n");

const eng = await import("../src/runner/eng.js");
const { readRepo } = await import("../src/runner/repo-read.js");
const { readLog } = await import("../src/runner/eng-log.js");

const REPO = "acme/site";
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8", env: process.env }).trim();
const put = (dir: string, rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), text);
};
const posted = () => (existsSync(path.join(fake, "posted.json")) ? (JSON.parse(readFileSync(path.join(fake, "posted.json"), "utf8")) as { method: string; route: string; field: string }[]) : []);
const set = (f: string, v: unknown) => writeFileSync(path.join(fake, f), typeof v === "string" ? v : JSON.stringify(v));

/** A repo on main pushed to a bare "GitHub", with CODEOWNERS, a test script and an export module written by Bea. */
function makeRepo(name: string): string {
  const dir = path.join(work, name);
  const bare = path.join(work, `${name}.git`);
  mkdirSync(dir);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  git(dir, "init", "-q", "-b", "main");
  put(dir, "package.json", JSON.stringify({ name, scripts: { test: 'node -e "process.exit(0)"', lint: 'node -e "process.exit(1)"' } }));
  put(dir, ".github/CODEOWNERS", "* @acme/web\nsrc/export/ @bea\n");
  put(dir, "src/export/csv.js", "export function toCsv(rows) {\n  return rows.map((r) => r.join(',')).join('\\n');\n}\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "feat: first export");
  git(dir, "remote", "add", "origin", `https://github.com/${REPO}.git`);
  git(dir, "config", `url.${bare}.insteadOf`, `https://github.com/${REPO}.git`);
  git(dir, "push", "-q", "-u", "origin", "main");
  return dir;
}

test("item 7: a push read first: a key, a debug line, a stray file and another open PR on the same file", async () => {
  const dir = makeRepo("prepush");
  git(dir, "switch", "-q", "-c", "ada/rows");
  put(dir, "src/export/csv.js", "export function toCsv(rows) {\n  console.log(rows);\n  return rows.map((r) => r.join(',')).join('\\n');\n}\n");
  put(dir, "src/config.js", `export const key = "sk_live_${"x".repeat(24)}";\n`);
  put(dir, ".DS_Store", "x");
  set("prs-mine.json", [{ number: 88, title: "Quote fields", url: `https://github.com/${REPO}/pull/88`, author: { login: "bea" }, files: [{ path: "src/export/csv.js" }] }]);
  const r = await eng.prepush({ cwd: dir, task: ["src/export/csv.js", "src/config.js"] });
  const kinds = r.findings.map((f) => `${f.kind}:${f.level}`);
  assert.ok(kinds.includes("secret:stop"), kinds.join());
  assert.ok(kinds.includes("debug:hint"));
  assert.ok(kinds.includes("unrelated:hint"));
  assert.match(r.findings.find((f) => f.kind === "overlap")!.text, /#88 by bea/);
  const quiet = await eng.prepush({ cwd: dir, quiet: ["debug", "overlap"] });
  assert.ok(!quiet.findings.some((f) => f.kind === "debug" || f.kind === "overlap"), "kinds put away stay quiet");
});

test("item 12: a push Friday makes on its own waits when it touches a protected path; the person's push goes, and both are logged", async () => {
  const dir = makeRepo("protect");
  git(dir, "switch", "-q", "-c", "friday/ci");
  put(dir, ".github/workflows/ci.yml", "on: push\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "ci: add a workflow");
  const auto = JSON.parse(await readRepo(dir, { op: "publish", message: "ci: add a workflow", pr: false, approved: true, auto: true, mode: "full" } as never)) as { error?: string; held?: string[]; pushed?: boolean };
  assert.match(auto.error ?? "", /protected path, so it waits for you/);
  assert.deepEqual(auto.held, [".github/workflows/ci.yml"]);
  assert.equal(git(dir, "ls-remote", "origin", "friday/ci"), "", "nothing reached the remote");
  const mine = JSON.parse(await readRepo(dir, { op: "publish", message: "ci: add a workflow", pr: false, approved: true, mode: "full" } as never)) as { pushed?: boolean };
  assert.equal(mine.pushed, true);
  const log = await readLog();
  assert.ok(log.some((e) => e.kind === "held" && e.by === "Friday" && /ci\.yml/.test(e.what)));
  assert.ok(log.some((e) => e.kind === "push" && e.by === "you"));
});

test("item 4: the repo's ways and its own checks, each reported", async () => {
  const dir = makeRepo("checks");
  const w = await eng.repoWays(dir);
  assert.equal(w.repo, REPO);
  assert.deepEqual(w.commands, { test: "npm test", lint: "npm run lint" });
  assert.ok(w.protected.includes(".github/"));
  assert.deepEqual(w.owners.at(-1), { pattern: "src/export/", owners: ["@bea"] });
  const { checks } = await eng.runChecks(dir);
  assert.deepEqual(checks.map((c) => [c.name, c.ok]), [["Lint", false], ["Tests", true]]);
});

test("item 5: a teammate's open threads on your PR with replies drafted; Send posts only the one reply", async () => {
  const at = (m: number) => new Date(Date.UTC(2026, 11, 9, 10, m)).toISOString();
  set("pr-77-inline.json", [
    { id: 501, user: { login: "bea" }, body: "Can this handle quotes?", path: "src/export/csv.js", line: 2, created_at: at(0), html_url: "u501" },
    { id: 502, user: { login: "cy" }, body: "Nice", path: "src/export/csv.js", line: 1, created_at: at(1), html_url: "u502" },
  ]);
  set("pr-77-convo.json", [{ id: 601, user: { login: "github-actions[bot]" }, body: "Deployed", created_at: at(2) }]);
  set("pr-77-reviews.json", []);
  set("pr-77-commits.json", [{ sha: "abc1234def", commit: { message: "fix(export): quote fields", committer: { date: at(5) } } }]);
  set("commit-abc1234def.json", { files: [{ filename: "src/export/csv.js" }] });
  const before = posted().length;
  const r = await eng.prThreads({ url: `https://github.com/${REPO}/pull/77` });
  assert.equal(r.me, "ada");
  assert.deepEqual(r.threads.map((t) => t.id), [501]);
  assert.equal(r.threads[0]!.draft, "Thanks, done in abc1234: quote fields.");
  assert.equal(posted().length, before, "reading posts nothing");
  await eng.prReply({ url: `https://github.com/${REPO}/pull/77`, id: 501, where: "inline", body: "Thanks, done in abc1234." });
  const p = posted().at(-1)!;
  assert.equal(p.route, `repos/${REPO}/pulls/77/comments/501/replies`);
  assert.equal(p.field, "Thanks, done in abc1234.");
});

test("item 6: a teammate's PR read: summary, risks, files to read, comments; Post sends the kept ones as one review", async () => {
  set("pr-491.json", { number: 491, title: "Charge in cents", body: "Charges were rounded wrong, so this moves them to cents.", author: { login: "bea" }, url: `https://github.com/${REPO}/pull/491`, headRefOid: "head491", baseRefName: "main", additions: 12, deletions: 2, statusCheckRollup: [] });
  set(
    "pr-491.diff",
    ["diff --git a/src/payments/charge.js b/src/payments/charge.js", "--- a/src/payments/charge.js", "+++ b/src/payments/charge.js", "@@ -1,2 +1,4 @@", " export function charge(amount) {", "+  console.log(amount);", "+  // TODO refunds", "+  return Math.round(amount * 100);", "-  return amount;", " }"].join("\n"),
  );
  const r = await eng.reviewPr({ ref: `${REPO}#491` });
  assert.match(r.brief.summary[0]!, /bea says/);
  assert.ok(r.brief.risks.some((x) => /payments|Touches/i.test(x)));
  assert.deepEqual(r.brief.suggested.map((s) => s.kind), ["Debug line", "New TODO"]);
  const before = posted().length;
  await eng.postReview({ url: r.pr.url, head: r.pr.head, comments: [r.brief.suggested[0]!] });
  const p = posted().at(-1)!;
  assert.equal(posted().length, before + 1);
  assert.equal(p.route, `repos/${REPO}/pulls/491/reviews`);
  const body = JSON.parse(p.field) as { event: string; comments: { path: string; line: number; body: string }[] };
  assert.equal(body.event, "COMMENT");
  assert.deepEqual(body.comments.map((c) => [c.path, c.line]), [["src/payments/charge.js", 2]]);
});

test("item 8: the standup's commits from git and pull requests from gh", async () => {
  const dir = makeRepo("standup");
  git(dir, "switch", "-q", "-c", "ada/retry");
  put(dir, "src/retry.js", "export const retry = 1;\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "Add retry");
  set("search-prs.json", [{ number: 80, title: "Retry uploads", url: "u80", state: "open", isDraft: false, createdAt: new Date().toISOString(), repository: { nameWithOwner: REPO } }]);
  set("pr-80.json", { reviewDecision: "CHANGES_REQUESTED", statusCheckRollup: [{ conclusion: "SUCCESS" }] });
  const d = await eng.standupData({ folders: [dir], since: Date.now() - 3600_000 });
  assert.ok(d.commits.some((c) => c.subject === "Add retry" && c.branch === "ada/retry"));
  assert.deepEqual(d.prs.map((p) => [p.number, p.review]), [[80, "changes"]]);
});

test("item 10: an alert traced to the commit that wrote its line, the owner from CODEOWNERS; a revert drafted aside, opened on the press", async () => {
  const dir = makeRepo("oncall");
  put(dir, "src/export/csv.js", "export function toCsv(rows) {\n  return rows.filter(Boolean).map((r) => r.cells.join(',')).join('\\n');\n}\n");
  git(dir, "add", "-A");
  execFileSync("git", ["commit", "-qm", "Skip empty rows in export"], { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: "Bea", GIT_AUTHOR_EMAIL: "bea@example.com" } });
  git(dir, "push", "-q", "origin", "main");
  const bad = git(dir, "rev-parse", "HEAD");
  put(dir, "README.md", "# site\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "docs: readme");
  git(dir, "push", "-q", "origin", "main");
  const r = await eng.oncall({ cwd: dir, text: "TypeError: Cannot read properties of undefined (reading 'join')\n    at toCsv (/app/src/export/csv.js:2:40)\n    at /app/node_modules/x/index.js:1:1" });
  assert.equal(r.suspects[0]!.sha, bad);
  assert.match(r.suspects[0]!.why, /Wrote src\/export\/csv\.js:2/);
  assert.equal(r.suspects[0]!.author, "Bea");
  assert.deepEqual(r.suspects[0]!.owners, ["@bea"]);
  const head = git(dir, "rev-parse", "HEAD");
  const rev = await eng.draftRevert({ cwd: dir, sha: bad, alert: "TypeError in toCsv", why: r.suspects[0]!.why, subject: r.suspects[0]!.subject, author: "Bea" });
  assert.equal(rev.branch, `friday/revert-${bad.slice(0, 7)}`);
  assert.equal(git(dir, "rev-parse", "HEAD"), head, "the person's folder is untouched");
  assert.equal(git(rev.dir, "log", "-1", "--format=%s"), 'Revert "Skip empty rows in export"');
  assert.ok(!existsSync(path.join(fake, "created.json")) || !readFileSync(path.join(fake, "created.json"), "utf8").includes("Revert"), "no pull request before the press");
  set("repo.txt", REPO);
  const opened = await eng.openRevert({ dir: rev.dir, title: rev.title, body: rev.body });
  assert.equal(opened.prCreated, true);
  const created = JSON.parse(readFileSync(path.join(fake, "created.json"), "utf8")) as { title: string; head: string }[];
  assert.equal(created.at(-1)!.title, rev.title);
  assert.ok(readFileSync(path.join(fake, "calls.log"), "utf8").includes("--draft"), "opened as a draft");
  assert.ok((await readLog()).some((e) => e.kind === "pr" && /revert/i.test(e.what)));
});
