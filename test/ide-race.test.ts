// Race in Code's column (Arun, 2026-11-19, wave 2: "Race the tools"): who races by default, what a row says, what Compare asks the
// IDE for, and how the extension opens a racer's checkout for Review changes.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { compareDetail, defaultRacers, keptNote, keptShort, leadReason, raceHeadLine, raceTime, raceTitle, racerLine, racerNames, toggleRacer } from "../src/client/ide/race.js";
import { reviewArg } from "../src/runner/vscode.js";

const require = createRequire(import.meta.url);
const race = require("../src/vscode-ext/friday/race.js");

test("racers: the tool in the box first, then what is signed in, three at most", () => {
  assert.deepEqual(defaultRacers(["claude", "codex", "cursor", "gemini"], "codex"), ["codex", "claude", "cursor"]);
  assert.deepEqual(defaultRacers(["claude", "codex"], ""), ["claude", "codex"]);
  assert.deepEqual(defaultRacers(["claude", "codex"], "cursor"), ["claude", "codex"]);
  assert.deepEqual(defaultRacers(["claude"], "claude"), ["claude"]);
  assert.deepEqual(toggleRacer(["claude", "codex"], "codex"), ["claude"]);
  assert.deepEqual(toggleRacer(["claude", "codex"], "cursor"), ["claude", "codex", "cursor"]);
  assert.deepEqual(toggleRacer(["claude", "codex", "cursor"], "gemini"), ["claude", "codex", "cursor"], "never a fourth");
  assert.equal(racerNames(["claude", "codex", "cursor"]), "Claude Code, Codex and Cursor");
});

test("the race's chat is named for the ask, short", () => {
  assert.equal(raceTitle("Add a Notes section\nto the README"), "Race: Add a Notes section");
  assert.equal(raceTitle("   "), "Race: the tools");
  assert.ok(raceTitle("x".repeat(200)).length <= 56);
});

test("a racer's one line: the step and clock while it works, its changes, tests and time once done, why it stopped", () => {
  const r = { status: "idle", files: 1, added: 3, removed: 0, tests: "pass" as const, flags: [], seconds: 42 };
  const text = (x: Parameters<typeof racerLine>[0]) => racerLine(x).map((f) => (f.tone ? `${f.text} [${f.tone}]` : f.text)).join(" · ");
  assert.equal(text(r), "+3 −0 · Tests passed [ok] · 42s");
  assert.equal(text({ ...r, files: 2, added: 9, removed: 4, tests: "fail", seconds: 185 }), "2 files +9 −4 · Tests failed [bad] · 3m 05s");
  assert.equal(text({ ...r, status: "running", doing: "Editing README.md", files: 0, tests: "none", seconds: 12 }), "Editing README.md · 12s");
  assert.equal(text({ ...r, status: "running", doing: null, files: 0, tests: "none", seconds: 0 }), "Working");
  assert.equal(text({ ...r, files: 0, tests: "none", seconds: 5 }), "No changes · 5s", "tests not run is left unsaid");
  assert.equal(text({ ...r, status: "error", error: "API Error: 500 Internal server error\nat x", files: 0, tests: "none", seconds: 1 }), "Stopped: API Error: 500 Internal server error [bad] · 1s");
  assert.equal(text({ ...r, status: "error", error: '{"type":"error"}', files: 0, tests: "none", seconds: 0 }), "Stopped: an error [bad]", "raw output is not shown");
  assert.equal(text({ ...r, status: "error", error: 'API Error: 500 {"type":"error"}', files: 0, tests: "none", seconds: 0 }), "Stopped: API Error: 500 [bad]");
  assert.equal(text({ ...r, status: "waiting_for_human", files: 0, tests: "none", seconds: 0 }), "Needs you [warn]");
  assert.equal(text({ ...r, flags: ["Turned a test off"] }), "+3 −0 · Tests passed [ok] · Turned a test off [bad] · 42s");
  assert.equal(raceTime(59.6), "1m 00s");
});

test("the lead, in a few words, and the race's line under its title", () => {
  const a = { id: "a", name: "Claude Code", tests: "none" as const, red: 0, added: 4, removed: 0 };
  const b = { id: "b", name: "Codex", tests: "pass" as const, red: 0, added: 13, removed: 0 };
  assert.equal(leadReason([a, b], "b"), "tests passed");
  assert.equal(leadReason([{ ...a, red: 1 }, b], "b"), "no red flags");
  assert.equal(leadReason([a, { ...b, tests: "none" }], "a"), "smallest change");
  assert.equal(leadReason([a, b], null), "");
  assert.equal(raceHeadLine({ total: 3, working: 3, failed: 0, changed: 0 }), "3 tools on one ask");
  assert.equal(raceHeadLine({ total: 3, working: 1, failed: 0, changed: 2 }), "1 of 3 still working");
  assert.equal(raceHeadLine({ total: 3, working: 0, failed: 0, changed: 3, lead: { name: "Codex", why: "tests passed" } }), "Codex leads · tests passed");
  assert.equal(raceHeadLine({ total: 2, working: 0, failed: 0, changed: 2 }), "No clear winner · compare them");
  assert.equal(raceHeadLine({ total: 2, working: 0, failed: 2, changed: 0 }), "None of them finished");
});

test("Keep says where the changes landed", () => {
  assert.equal(keptNote("Codex", 1, 0), "Kept Codex. 1 file is in the folder.");
  assert.equal(keptNote("Codex", 3, 0), "Kept Codex. 3 files are in the folder.");
  assert.match(keptNote("Codex", 3, 2), /2 have conflict marks/);
});

test("after Keep, a short note when the log already counts the files", () => {
  assert.equal(keptShort("Amp"), "Kept Amp. The other copies are gone.");
});

test("Compare names the racer's checkout, the folder's branch, and the diff's tab", () => {
  assert.deepEqual(compareDetail("/tmp/friday-race-ab12cd34", "main", "Codex"), { dir: "/tmp/friday-race-ab12cd34", base: "main", label: "Race · Codex" });
  assert.deepEqual(compareDetail("/x", undefined, "Codex"), { dir: "/x", label: "Race · Codex" });
});

test("the runner keeps only one of Friday's own checkouts, a plain branch name and a short label of a review request", () => {
  const mine = path.join(os.tmpdir(), "friday-race-ab12cd34");
  assert.deepEqual(reviewArg({ dir: mine, base: "feature/x", label: "Race · A\nb", extra: 1 }), { dir: mine, base: "feature/x", label: "Race · A b" });
  assert.deepEqual(reviewArg({ dir: mine, base: "--upload-pack=x" }), { dir: mine });
  assert.deepEqual(reviewArg({ dir: mine, base: "a b" }), { dir: mine });
  assert.equal(reviewArg({ base: "main" }), undefined);
  assert.equal(reviewArg("nope"), undefined);
  assert.equal(reviewArg(null), undefined);
  // Any other folder is not ours to open as a repository.
  assert.equal(reviewArg({ dir: path.join(os.homedir(), "Documents") }), undefined);
  assert.equal(reviewArg({ dir: "/tmp/r" }), undefined);
  assert.equal(reviewArg({ dir: "relative/friday-race-ab12cd34" }), undefined);
  assert.equal(reviewArg({ dir: path.join(os.tmpdir(), "friday-race-ab12cd34", "..", "elsewhere") }), undefined, "no way out of it");
});

test("the extension: a relative or missing folder is no racer; the racer's fork point is tried first", () => {
  assert.equal(race.reviewArgOf({ dir: "relative/path" }), null);
  assert.equal(race.reviewArgOf(undefined), null);
  assert.equal(race.reviewArgOf({ dir: "file:///x" }), null);
  const abs = path.resolve("/tmp/friday-race-ab12cd34");
  assert.deepEqual(race.reviewArgOf({ dir: abs, base: "main", label: "Race · A" }), { dir: abs, base: "main", label: "Race · A" });
  assert.deepEqual(race.baseCandidates({ dir: abs, base: "feature" }).slice(0, 2), ["feature", "origin/HEAD"]);
  // The session's own pull request: its branch, and only its base will do.
  assert.deepEqual(race.reviewArgOf({ dir: abs, base: "origin/main", head: "fix/x", strict: true }), { dir: abs, base: "origin/main", label: "", head: "fix/x", strict: true });
  assert.deepEqual(race.baseCandidates({ dir: abs, base: "origin/main", strict: true }), ["origin/main"]);
  assert.deepEqual(race.baseCandidates(undefined), ["origin/HEAD", "origin/main", "origin/master", "main", "master"]);
  assert.equal(race.reviewTitle({ dir: abs, label: "Race · Codex" }, "friday/race-1", 2), "Race · Codex");
  assert.equal(race.reviewTitle(undefined, "main", 1), "main · 1 file");
  assert.equal(race.reviewTitle(undefined, "", 3), "This branch · 3 files");
});

test("the extension opens a racer's repository when git has not met it, else uses the one it knows", async () => {
  const abs = path.resolve("/tmp/friday-race-ab12cd34");
  const opened: string[] = [];
  const vscode = { Uri: { file: (f: string) => ({ fsPath: f }) } };
  const own = { rootUri: { fsPath: path.resolve("/work/app") } };
  const api = {
    repositories: [own],
    openRepository: async (u: { fsPath: string }) => (opened.push(u.fsPath), { rootUri: { fsPath: u.fsPath } }),
  };
  assert.equal(await race.repoFor(vscode, api, undefined), own, "no racer: the folder's own");
  const r = await race.repoFor(vscode, api, { dir: abs });
  assert.equal(r.rootUri.fsPath, abs);
  assert.deepEqual(opened, [abs]);
  api.repositories.push(r);
  assert.equal(await race.repoFor(vscode, api, { dir: abs }), r, "met already: not opened twice");
  assert.deepEqual(opened, [abs]);
  assert.equal(await race.repoFor(vscode, api, { dir: "relative" }), null, "a folder named but unusable: none, never the folder's own");
  assert.equal(await race.repoFor(vscode, { repositories: [] }, { dir: abs }), null, "an older git without openRepository: none");
  assert.equal(await race.repoFor(vscode, { repositories: [], openRepository: async () => { throw new Error("not a repo"); } }, { dir: abs }), null);
});
