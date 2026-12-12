// Repo map (src/repo-map.ts, M7 phase 2): the deterministic structure brief
// (dive survey → folder shape by churn, entry points, docs) an agent gets
// before reading a single file — capped, no model call involved.
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRepoMap } from "../src/repo-map.js";
import type { DiveSurvey } from "../src/deep-dive.js";

const survey = (over: Partial<DiveSurvey> = {}): DiveSurvey =>
  ({
    files: ["src/app.ts", "src/index.ts", "package.json", "README.md"],
    more: false,
    folders: [
      { path: "src", files: 42, lines: 9000, changes: 30 },
      { path: "src/runner", files: 12, lines: 4000, changes: 55 },
      { path: "docs", files: 3, lines: 300, changes: 1 },
      { path: "empty", files: 0, lines: 0, changes: 99 },
    ],
    lines: 13300,
    head: "abc1234def",
    branch: "main",
    remote: { url: "https://github.com/x/y", github: "x/y" },
    docs: [{ name: "README.md", text: "# x" }],
    ...over,
  }) as DiveSurvey;

test("repo map: header, hot folders first (empty dropped), entry points, docs", () => {
  const text = formatRepoMap(survey());
  assert.match(text, /\[Repo map\] 4 files · 13,300 lines · main @ abc1234 · x\/y/);
  assert.ok(text.indexOf("src/runner") < text.indexOf("- src —"), "most-changed folder first");
  assert.doesNotMatch(text, /empty/, "empty folders are left out even with churn");
  assert.match(text, /Entry points: .*package\.json/);
  assert.match(text, /Docs in repo: README\.md/);
});

test("repo map caps: 24 folders, 4000 chars, overflow files counted", () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ path: `d${i}`, files: 1, lines: 10, changes: 40 - i }));
  const text = formatRepoMap(
    survey({ folders: many, files: Array.from({ length: 300 }, (_, i) => `f${i}.ts`), more: true }),
  );
  assert.match(text, /300\+ files/);
  assert.ok(text.length <= 4000, `map is ${text.length} chars, over the cap`);
  assert.equal((text.match(/^- d\d+/gm) ?? []).length, 24);
});
