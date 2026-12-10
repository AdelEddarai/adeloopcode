// /friday in pull request comments (Arun, 2026-12-06, the Devin-inspired mock's item 6): what a comment asks, who may ask,
// one job a pull request with duplicates joined, which tool takes it, and the one reply Friday never reads as an ask.
import assert from "node:assert/strict";
import test from "node:test";
import { authorToolOf, canWrite, cleanPrSettings, coalesce, parsePrCommand, permissionFor, prBrief, prReply, PR_COMMAND_DEFAULTS, REPLY_MARK, toolFor, type PrJob } from "../src/pr-commands.js";

test("a comment's /friday ask: the verb, the words after it, the lines below, and what doesn't count", () => {
  assert.deepEqual(parsePrCommand("/friday fix this use the viewer's language for column names"), { verb: "fix", text: "fix this use the viewer's language for column names" });
  assert.deepEqual(parsePrCommand("/friday review"), { verb: "review", text: "review" });
  assert.deepEqual(parsePrCommand("Thanks!\n\n/friday explain why does the export stream rows?"), { verb: "explain", text: "explain why does the export stream rows?" });
  assert.deepEqual(parsePrCommand("/Friday fix the failing check"), { verb: "fix", text: "fix the failing check" });
  assert.deepEqual(parsePrCommand("/friday rename the flag to dryRun\nand update the docs"), { verb: "task", text: "rename the flag to dryRun\nand update the docs" });
  assert.deepEqual(parsePrCommand("/friday"), { verb: "review", text: "review" }, "alone, it reviews");
  assert.equal(parsePrCommand("can /friday fix this?"), null, "only at the start of a line");
  assert.equal(parsePrCommand("> /friday fix this\n\nI agree"), null, "a quote of someone else's ask");
  assert.equal(parsePrCommand("```\n/friday fix this\n```"), null, "inside a code block");
  assert.equal(parsePrCommand("/fridayish thing"), null);
  assert.equal(parsePrCommand(`> /friday review\n\nLooks fine.\n\n${REPLY_MARK}`), null, "Friday's own reply");
});

test("who may start work: only you by default; people with write access only after your OK; never anyone without it", () => {
  assert.equal(permissionFor("arun", "Arun", "me", true), "go");
  assert.equal(permissionFor("dev-kim", "arun", "me", true), "ignore");
  assert.equal(permissionFor("dev-kim", "arun", "write-ok", true), "ask");
  assert.equal(permissionFor("drive-by", "arun", "write-ok", false), "ignore");
  assert.equal(permissionFor("arun", "", "me", true), "ignore", "gh not signed in: nobody is you");
  assert.deepEqual(["admin", "maintain", "write", "triage", "read", "none"].map(canWrite), [true, true, true, false, false, false]);
});

test("one job a pull request: the same ask joins it once, another is passed on, and a finished job leaves room for a new one", () => {
  const job = (state: PrJob["state"], verb: PrJob["verb"] = "fix", text = "fix this"): PrJob => ({ id: "j", repo: "acme/site", pr: 412, verb, text, author: "arun", comments: [], state, at: 1 });
  assert.equal(coalesce(null, { verb: "fix", text: "fix this" }), "new");
  assert.equal(coalesce(job("working"), { verb: "fix", text: "Fix  this." }), "same");
  assert.equal(coalesce(job("working", "review", "review"), { verb: "review", text: "review please" }), "same", "a second review ask is the same review");
  assert.equal(coalesce(job("working"), { verb: "task", text: "also update the docs" }), "follow-up");
  assert.equal(coalesce(job("asking"), { verb: "fix", text: "fix this" }), "same", "held for OK still counts");
  for (const s of ["done", "failed", "denied"] as const) assert.equal(coalesce(job(s), { verb: "fix", text: "fix this" }), "new");
});

test("which tool: a review never by the tool that wrote the pull request; a fix by it when it's here", () => {
  const s = { reviewTool: "auto" as const, fixTool: "auto" as const };
  assert.equal(authorToolOf("Adds CSV export.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"), "claude");
  assert.equal(authorToolOf("Made with Codex"), "codex");
  assert.equal(authorToolOf("Plain description"), null);
  assert.equal(toolFor("review", s, "claude", ["claude", "codex"]), "codex");
  assert.equal(toolFor("review", { ...s, reviewTool: "claude" }, "claude", ["claude", "codex"]), "codex", "the pick is the author: another one");
  assert.equal(toolFor("review", s, "claude", ["claude"]), null, "no second pair of eyes");
  assert.equal(toolFor("fix", s, "codex", ["claude", "codex"]), "codex", "the author takes the fix");
  assert.equal(toolFor("fix", { ...s, fixTool: "cursor" }, null, ["claude", "cursor"]), "cursor");
  assert.equal(toolFor("task", s, "devin", ["claude"]), "claude");
  assert.equal(toolFor("fix", s, null, []), null);
});

test("settings: only you and off by default; repositories as owner/name, links taken apart", () => {
  assert.deepEqual(PR_COMMAND_DEFAULTS, { on: false, who: "me", repos: [], reviewTool: "auto", fixTool: "auto" });
  const s = cleanPrSettings({ on: true, who: "everyone", repos: ["https://github.com/acme/site.git", "acme/site", "nope", "a/../b"], reviewTool: "codex", fixTool: "nonsense" });
  assert.deepEqual(s, { on: true, who: "me", repos: ["acme/site"], reviewTool: "codex", fixTool: "auto" });
});

test("the brief and the one reply: a fix pushes to the branch and never merges; the reply quotes the ask, says the verdict, and carries the mark", () => {
  const job: PrJob = { id: "j", repo: "acme/site", pr: 412, verb: "fix", text: "fix this use the viewer's language", author: "arun", comments: [{ id: 1, kind: "review", author: "arun", url: "u", text: "fix this", path: "src/reports/export.ts", line: 24 }], state: "working", at: 1, tool: "claude" };
  const brief = prBrief(job, { title: "Add CSV export", url: "https://github.com/acme/site/pull/412", branch: "csv-export", base: "main" });
  assert.match(brief, /on src\/reports\/export\.ts:24/);
  assert.match(brief, /push it to csv-export/);
  assert.match(brief, /Never merge the pull request/);
  assert.match(brief, /Don't comment on the pull request/);
  const review = prBrief({ ...job, verb: "review", text: "review" }, { title: "t", url: "u", branch: "b" });
  assert.match(review, /Change nothing/);
  assert.doesNotMatch(review, /git push/);
  const reply = prReply(job, { outcome: "done", summary: "Column names follow the viewer's language; 2 tests added.", verdict: "Verified", link: "friday://open?path=x" });
  assert.match(reply, /^> \/friday fix this use the viewer's language/);
  assert.match(reply, /Check: Verified\./);
  assert.match(reply, /\[Open in Friday\]\(friday:\/\/open\?path=x\)/);
  assert.ok(reply.endsWith(REPLY_MARK));
  assert.equal(parsePrCommand(reply), null, "never read back as an ask");
  assert.match(prReply(job, { outcome: "failed", summary: "" }), /Claude Code couldn't finish this\./);
});
