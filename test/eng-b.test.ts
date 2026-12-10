import assert from "node:assert/strict";
import test from "node:test";
import { ownersOf, parseCodeowners, protectedIn, protectedOf, subjectInStyle } from "../src/repo-ways.js";
import { detectStyle } from "../src/commit-text.js";
import { craftRows, readyForReview, storyOf } from "../src/pr-craft.js";
import { parseDiff, prepushFindings, quietKinds, type DiffFile } from "../src/prepush.js";
import { asksForChange, fixAskFor, fixCommitFor, openThreads, replyDraft, voiceOf, type RawComment } from "../src/review-replies.js";
import { prRefOf, reviewBrief } from "../src/review-others.js";
import { standupOf, standupSince, standupText } from "../src/standup.js";
import { fixAsk, framesFromSentry, inRepo, parseAlert, revertDraft, strongSuspect, suspectsOf } from "../src/oncall.js";

const file = (path: string, added: string[], o: Partial<DiffFile> = {}): DiffFile => ({ path, status: "modified", added: added.map((text, i) => ({ n: i + 10, text })), removed: 0, ...o });

// ── what items 4 to 12 add to item 3's repo ways ──

const conv = detectStyle(["fix(api): retry once", "feat(cart): add export", "chore(deps): bump deps", "docs(readme): say how"]);
const plain = detectStyle(["Add export", "Fix retry", "Tidy the header"]);

test("repo ways: protected paths (Friday's, the repo's, yours) and a title in the repo's commit style", () => {
  const list = protectedOf("# ours\nconfig/prod/**\n", ["secrets/"]);
  assert.deepEqual(
    protectedIn(["src/a.ts", "db/migrations/002.sql", "migrations/001.sql", "config/prod/app.yml", "secrets/x.txt", ".github/workflows/ci.yml", "services/api/Dockerfile", "docs/github.md"], list).map((p) => p.path),
    ["db/migrations/002.sql", "migrations/001.sql", "config/prod/app.yml", "secrets/x.txt", ".github/workflows/ci.yml", "services/api/Dockerfile"],
  );
  assert.equal(subjectInStyle(conv, "Fix the export crash", { files: ["src/export/csv.ts"] }), "fix(export): fix the export crash");
  assert.equal(subjectInStyle(conv, "feat: already styled"), "feat: already styled");
  assert.equal(subjectInStyle(plain, "Add export"), "Add export", "a plain repo's title is left as it is");
  assert.equal(subjectInStyle(null, "Add export"), "Add export");
  assert.deepEqual(ownersOf(parseCodeowners("* @acme/web\nsrc/export/ @bea\n"), "src/export/csv.ts"), ["@bea"]);
});

// ── item 4 ──

test("item 4: a PR's rows: size, story, picture, title style and the repo's checks; failing checks open it as a draft", () => {
  const files = [{ path: "src/export/csv.ts", additions: 20, deletions: 4 }, { path: "src/export/Button.tsx", additions: 6, deletions: 1 }];
  const body = "## Why\nExports broke on commas, so customers got bad files.\n\n## What changed\n- Quote fields\n\n## How was it tested\nnpm test passes";
  const rows = craftRows({ files, title: "Quote CSV fields", body, style: conv, checks: [{ name: "Tests", command: "npm test", ok: false }], hasChecks: true, pictures: false });
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.equal(by.size!.state, "ok");
  assert.equal(by.story!.state, "ok");
  assert.equal(by.picture!.state, "hint", "a .tsx change with no picture");
  assert.match(by.title!.text, /feat\(export\): quote CSV fields/);
  assert.equal(by.checks!.state, "bad");
  assert.match(by.checks!.text, /opens as a draft/);
  assert.equal(readyForReview(true, [{ name: "Tests", command: "npm test", ok: false }]), false);
  assert.equal(readyForReview(true, [{ name: "Tests", command: "npm test", ok: true }]), true);
  assert.equal(readyForReview(false, null), true, "a repo with no checks isn't held");
  assert.equal(readyForReview(true, null), false, "checks not run yet");
  const big = craftRows({ files: [{ path: "src/a/x.ts", additions: 300, deletions: 200 }], title: "x", body: "", style: plain, checks: null, hasChecks: false, pictures: false });
  assert.equal(big.find((r) => r.key === "size")!.state, "hint");
  assert.match(big.find((r) => r.key === "size")!.text, /stack/);
  assert.deepEqual(storyOf("Short body"), { why: false, what: false, tested: false });
});

// ── item 7 ──

test("item 7: a push read for a secret, a conflict marker, debug lines, a stray file, lockfile churn, a protected path and an open PR", () => {
  const diff = [
    "diff --git a/src/pay.ts b/src/pay.ts",
    "--- a/src/pay.ts",
    "+++ b/src/pay.ts",
    "@@ -10,0 +11,3 @@",
    '+const key = "sk_live_' + "a".repeat(24) + '";',
    "+  console.log('here', key);",
    "+<<<<<<< HEAD",
    "diff --git a/.DS_Store b/.DS_Store",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/.DS_Store",
    "@@ -0,0 +1 @@",
    "+x",
  ].join("\n");
  const files = parseDiff(diff);
  assert.equal(files[0]!.added[0]!.n, 11);
  const lock = file("package-lock.json", Array.from({ length: 30 }, (_, i) => `"x${i}": 1`));
  const f = prepushFindings({
    files: [...files, lock, file(".github/workflows/ci.yml", ["run: npm test"])],
    task: ["src/pay.ts"],
    protected: [".github/**"],
    openPrs: [{ number: 88, title: "Refunds", url: "u", author: "bea", files: ["src/pay.ts", "src/refund.ts"] }],
  });
  const kinds = f.map((x) => `${x.kind}:${x.level}`);
  assert.ok(kinds.includes("secret:stop"));
  assert.ok(kinds.includes("conflict:stop"));
  assert.ok(kinds.includes("debug:hint"));
  assert.ok(kinds.includes("unrelated:hint"), ".DS_Store");
  assert.ok(kinds.includes("lockfile:hint"));
  assert.ok(kinds.includes("protected:hint"));
  assert.match(f.find((x) => x.kind === "overlap")!.text, /#88 by bea also changes src\/pay\.ts/);
  assert.ok(!f.some((x) => x.text.includes("sk_live_a")), "the key itself is never repeated");
});

test("item 7: quiet when unsure: logs in scripts, references to env vars, and kinds put away twice say nothing", () => {
  const f = prepushFindings({ files: [file("scripts/build.ts", ["console.log('built')"]), file("src/a.ts", ["const k = process.env.STRIPE_KEY;"]), file("src/b.test.ts", ["console.log(x)"])] });
  assert.deepEqual(f, []);
  const debug = prepushFindings({ files: [file("src/a.ts", ["  console.log(x)"])], quiet: quietKinds({ debug: 2 }) });
  assert.deepEqual(debug, [], "a hint dismissed twice stops showing");
  const secret = prepushFindings({ files: [file(".env", [`PAY_KEY=${"sk_" + "test_"}abcdefabcdef1234`])], quiet: quietKinds({ secret: 5 } as never) });
  assert.equal(secret[0]!.kind, "secret", "a secret is never put away");
  assert.deepEqual(prepushFindings({ files: [file(".env.example", ["STRIPE_KEY=your-key-here"])] }), [], "an example env file is fine");
  assert.ok(prepushFindings({ files: [file("src/x.test.ts", ["it.only('x', () => {})"])] }).some((x) => x.kind === "debug"), "a focused test");
});

// ── item 5 ──

const c = (o: Partial<RawComment> & { id: number; author: string; body: string; at: number }): RawComment => ({ where: "inline", ...o });

test("item 5: a teammate's open threads, answered ones dropped, bots and praise left out; the fix and the reply drafted", () => {
  const all = [
    c({ id: 1, author: "bea", body: "Can you rename this to toCsvRow?", path: "src/csv.ts", line: 4, at: 100 }),
    c({ id: 2, author: "ada", body: "Done", inReplyTo: 1, at: 200 }),
    c({ id: 3, author: "bea", body: "This should handle quotes too", path: "src/csv.ts", line: 9, at: 300 }),
    c({ id: 4, author: "dependabot[bot]", body: "Bump x", at: 310, where: "conversation" }),
    c({ id: 5, author: "cy", body: "LGTM", at: 320, where: "review", state: "APPROVED" }),
    c({ id: 6, author: "cy", body: "Why not reuse the helper in util?", at: 330, where: "conversation" }),
  ];
  const t = openThreads(all, "ada").filter((x) => !x.answered);
  assert.deepEqual(t.map((x) => x.id), [3, 6]);
  assert.equal(t[0]!.asks, true);
  assert.equal(asksForChange("Nice!"), false);
  const ask = fixAskFor(t[0]!, { number: 77, title: "CSV export", branch: "ada/csv" });
  assert.match(ask, /> This should handle quotes too/);
  assert.match(ask, /don't push/);
  const fix = fixCommitFor(t[0]!, [{ sha: "a1b2c3d4e5", subject: "fix(csv): quote fields with commas", at: 400, files: ["src/csv.ts"] }]);
  assert.deepEqual(fix, { sha: "a1b2c3d4e5", subject: "fix(csv): quote fields with commas" });
  const voice = voiceOf(["thanks, fixed", "good catch, done", "yep will do", "thanks!"]);
  assert.equal(voice.lower, true);
  assert.equal(replyDraft(t[0]!, fix, voice), "thanks, done in a1b2c3d: quote fields with commas");
  assert.equal(replyDraft(t[1]!, null, voiceOf([])), "Thanks, looking into it.");
});

// ── item 6 ──

test("item 6: a teammate's PR in brief: what it does, risks, files to read closely, comments in your voice", () => {
  const files = [
    file("src/payments/charge.ts", [...Array.from({ length: 30 }, (_, i) => `line ${i}`), "  console.log(amount)", "  // TODO handle refunds"], { status: "modified", removed: 4 }),
    file("db/migrations/003_add_refunds.sql", ["alter table x add y int;"], { status: "added" }),
  ];
  const b = reviewBrief({ number: 491, title: "Charge in cents", body: "Charges were rounded wrong, so this moves to cents. More below.", author: "bea", url: "u", repo: "acme/site", additions: 33, deletions: 4 }, files, { voice: voiceOf(["nit: spacing", "nit: name", "could this be shorter?"]) });
  assert.match(b.summary[0]!, /bea says: “Charges were rounded wrong, so this moves to cents\.”/);
  assert.match(b.summary.join(" "), /No tests changed/);
  assert.ok(b.risks.some((r) => /payments|Touches/i.test(r)));
  assert.ok(b.lookAt.some((l) => l.path.endsWith(".sql")));
  const debug = b.suggested.find((s) => s.kind === "Debug line")!;
  assert.equal(debug.body, "nit: leftover debug line?", "in their voice: lower case, nit");
  assert.ok(b.suggested.some((s) => s.kind === "New TODO"));
  assert.ok(b.suggested.some((s) => s.kind === "No test"));
  assert.deepEqual(prRefOf("review #491"), { number: 491 });
  assert.deepEqual(prRefOf("acme/site#12"), { repo: "acme/site", number: 12 });
  assert.deepEqual(prRefOf("https://github.com/acme/site/pull/7/files"), { repo: "acme/site", number: 7 });
  assert.equal(prRefOf("hello"), null);
});

// ── item 8 ──

test("item 8: standup from real commits, PRs and sessions; Monday's yesterday is Friday", () => {
  const mon = Date.UTC(2026, 11, 7, 9); // a Monday
  assert.equal(new Date(standupSince(mon)).getUTCDay(), 5);
  const tue = Date.UTC(2026, 11, 8, 9);
  const since = standupSince(tue);
  assert.equal(since, Date.UTC(2026, 11, 7));
  const s = standupOf({
    since,
    now: tue,
    commits: [
      { sha: "1", subject: "Quote CSV fields", at: since + 3600_000, repo: "acme/site", branch: "ada/csv" },
      { sha: "2", subject: "Add retry", at: since + 7200_000, repo: "acme/site", branch: "ada/retry" },
      { sha: "3", subject: "old", at: since - 1, repo: "acme/site" },
    ],
    prs: [
      { number: 77, title: "Quote CSV fields", repo: "acme/site", url: "", state: "merged", mergedAt: since + 4000_000 },
      { number: 80, title: "Retry uploads", repo: "acme/site", url: "", state: "open", createdAt: since - 86_400_000, review: "changes" },
      { number: 81, title: "Dark mode", repo: "acme/site", url: "", state: "open", createdAt: since - 86_400_000, review: "waiting" },
    ],
    sessions: [{ title: "Speed up the import", state: "working", at: tue }],
  });
  assert.deepEqual(s.yesterday, ["Merged #77 Quote CSV fields", "Add retry"]);
  assert.deepEqual(s.today, ["#81 Dark mode, in review", "Speed up the import"]);
  assert.deepEqual(s.blocked, ["#80 Retry uploads: changes asked for"]);
  assert.match(standupText(s), /^Yesterday\n- Merged #77 Quote CSV fields\n- Add retry\n\nToday\n/);
});

// ── item 10 ──

test("item 10: an alert's frames, matched to the repo; the commit that wrote the failing line is the suspect, with its owner", () => {
  const a = parseAlert(["TypeError: Cannot read properties of undefined (reading 'map')", "    at toCsv (/app/src/export/csv.ts:14:20)", "    at handle (/app/node_modules/express/lib/router.js:20:5)", "    at Server.<anonymous> (/app/src/server.ts:40:3)", "Seen 2026-12-09T10:00:00Z"].join("\n"));
  assert.equal(a.title, "TypeError: Cannot read properties of undefined (reading 'map')");
  assert.deepEqual(a.frames.map((f) => f.file), ["/app/src/export/csv.ts", "/app/src/server.ts"]);
  assert.equal(a.at, Date.parse("2026-12-09T10:00:00Z"));
  const py = parseAlert('Traceback:\n  File "/srv/app/payments/charge.py", line 31, in charge\nKeyError: x');
  assert.deepEqual(py.frames[0], { file: "/srv/app/payments/charge.py", line: 31, fn: "charge" });
  assert.equal(parseAlert("https://acme.sentry.io/organizations/acme/issues/4242/?project=1").sentry?.issue, "4242");
  const fr = inRepo(a.frames, ["src/export/csv.ts", "src/server.ts", "test/csv.test.ts"]);
  assert.deepEqual(fr.map((f) => f.path), ["src/export/csv.ts", "src/server.ts"]);
  const now = Date.parse("2026-12-09T10:00:00Z");
  const sus = suspectsOf({
    frames: fr,
    now,
    at: a.at!,
    owners: parseCodeowners("src/export/ @bea"),
    touches: [
      { sha: "aaa1111", subject: "Tidy server", author: "cy", at: now - 3 * 86_400_000, files: ["src/server.ts"] },
      { sha: "bbb2222", subject: "Skip empty rows in export", author: "Bea", at: now - 86_400_000, files: ["src/export/csv.ts"], blamed: true },
      { sha: "ccc3333", subject: "Later change", author: "dee", at: now + 3600_000, files: ["src/export/csv.ts"] },
    ],
  });
  assert.equal(sus[0]!.sha, "bbb2222");
  assert.match(sus[0]!.why, /Wrote src\/export\/csv\.ts:14/);
  assert.deepEqual(sus[0]!.owners, ["@bea"]);
  assert.ok(!sus.some((s) => s.sha === "ccc3333"), "nothing after the alert");
  assert.equal(strongSuspect(sus[0]), true);
  const r = revertDraft(sus[0]!, a);
  assert.equal(r.branch, "friday/revert-bbb2222");
  assert.equal(r.title, 'Revert "Skip empty rows in export"');
  assert.match(fixAsk(a, sus[0], fr), /Don't push/);
  const sentry = framesFromSentry({ title: "KeyError", entries: [{ type: "exception", data: { values: [{ stacktrace: { frames: [{ filename: "lib/x.py", lineNo: 2, inApp: false }, { filename: "payments/charge.py", lineNo: 31, function: "charge", inApp: true }] } }] } }] });
  assert.deepEqual(sentry.frames, [{ file: "payments/charge.py", line: 31, fn: "charge" }]);
});
