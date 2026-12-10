import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checksOf, commandsOf, ownerMatch, ownersOf, parseCodeowners, templateHeadings, waysFrom, waysLine, waysNote } from "../src/repo-ways.js";

test("a node repo's own scripts, run with its package manager", () => {
  const pkg = JSON.stringify({ scripts: { test: "vitest run", lint: "eslint .", typecheck: "tsc --noEmit", dev: "vite", build: "vite build", format: "prettier -w ." } });
  const { commands, manager } = commandsOf({ pkg, files: ["package.json", "pnpm-lock.yaml", "tsconfig.json"] });
  assert.equal(manager, "pnpm");
  assert.equal(commands.test?.command, "pnpm test");
  assert.equal(commands.lint?.command, "pnpm run lint");
  assert.equal(commands.types?.command, "pnpm run typecheck");
  assert.equal(commands.run?.command, "pnpm run dev");
  assert.equal(commands.format?.command, "pnpm run format");
  assert.equal(commands.test?.from, "package.json");
});

test("npm's placeholder test script is no test command; tsconfig still gives a type check", () => {
  const pkg = JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } });
  const { commands } = commandsOf({ pkg, files: ["package.json", "package-lock.json", "tsconfig.json"] });
  assert.equal(commands.test, undefined);
  assert.equal(commands.types?.command, "npx tsc --noEmit");
});

test("Makefile targets, Python tools, Go and Rust", () => {
  assert.equal(commandsOf({ files: ["Makefile"], makefile: "test:\n\tgo test ./...\nlint: deps\n\tgolangci-lint run\nX := 1\n" }).commands.lint?.command, "make lint");
  const py = commandsOf({ files: ["pyproject.toml", "uv.lock", "tests"], pyproject: "[tool.ruff]\nline-length=100\n[tool.mypy]\n" });
  assert.equal(py.manager, "uv");
  assert.equal(py.commands.test?.command, "uv run python -m pytest -q");
  assert.equal(py.commands.lint?.command, "uv run ruff check .");
  assert.equal(py.commands.types?.command, "uv run mypy .");
  assert.equal(commandsOf({ files: ["go.mod"] }).commands.test?.command, "go test ./...");
  assert.equal(commandsOf({ files: ["Cargo.toml"] }).commands.lint?.command, "cargo clippy");
  // A Makefile's test target wins over the language's usual one: it's the repo's own.
  assert.equal(commandsOf({ files: ["Makefile", "go.mod"], makefile: "test:\n\tgo test -race ./...\n" }).commands.test?.command, "make test");
});

test("CODEOWNERS: the last matching rule wins, folders own what's inside, globs", () => {
  const rules = parseCodeowners("# owners\n* @acme/everyone\n/docs/ @acme/docs\n*.css @design-ann\napps/api/** @acme/api @bo\nsrc/ledger @carol # money\n/legacy/\n");
  assert.deepEqual(ownersOf(rules, "README.md"), ["@acme/everyone"]);
  assert.deepEqual(ownersOf(rules, "docs/setup.md"), ["@acme/docs"]);
  assert.deepEqual(ownersOf(rules, "web/a/b.css"), ["@design-ann"]);
  assert.deepEqual(ownersOf(rules, "apps/api/src/x.ts"), ["@acme/api", "@bo"]);
  assert.deepEqual(ownersOf(rules, "src/ledger/charge.ts"), ["@carol"]);
  assert.deepEqual(ownersOf(rules, "legacy/old.js"), [], "a rule with no owners unsets them");
  assert.equal(ownerMatch("/docs/", "other/docs/a.md"), false, "anchored at the root");
  assert.equal(ownerMatch("docs/", "other/docs/a.md"), true, "a slash only at the end doesn't anchor it");
  assert.equal(ownerMatch("src/ledger", "lib/src/ledger/a.ts"), false, "a slash in the middle does");
  assert.equal(ownerMatch("*.md", "deep/x/README.md"), true);
});

test("a template's headings, comments left out", () => {
  assert.deepEqual(templateHeadings("<!-- ## Not this -->\n## Why\nx\n## What changed\n### How was it tested?\n- [ ] Tests\n"), ["Why", "What changed", "How was it tested?"]);
});

test("the note says the repo's own commands and style, and nothing when there is nothing", () => {
  assert.equal(waysNote(waysFrom({ files: [] })), "");
  const w = waysFrom({
    pkg: JSON.stringify({ scripts: { test: "node --test", lint: "eslint ." } }),
    files: ["package.json", "package-lock.json"],
    template: { path: ".github/pull_request_template.md", text: "## Why\n## Testing\n" },
    codeowners: { path: ".github/CODEOWNERS", text: "* @acme/core\n" },
    commits: ["fix(cart): round totals to cents", "feat(api): add refunds", "chore: bump deps", "fix(ui): keep focus"].map((subject) => ({ subject })),
    defaultBranch: "main",
  });
  const note = waysNote(w);
  assert.match(note, /tests `npm test`, lint `npm run lint`/);
  assert.match(note, /conventional commits/);
  assert.match(note, /A real one from here: "fix\(cart\): round totals to cents"/);
  assert.match(note, /template at \.github\/pull_request_template\.md, with its sections: Why, Testing/);
  assert.match(note, /\.github\/CODEOWNERS/);
  assert.match(note, /never add another lockfile/);
  assert.deepEqual(checksOf(w).map((c) => c.kind), ["lint", "test"]);
  assert.equal(waysLine(w), "npm test · npm run lint · conventional commits · PR template · CODEOWNERS");
});

test("the runner reads a real repo: files, git history, and says the first read once", async () => {
  const home = mkdtempSync(path.join(tmpdir(), "ways-home-"));
  process.env.FRIDAY_HOME = home;
  const repo = mkdtempSync(path.join(tmpdir(), "ways-repo-"));
  const g = (...a: string[]) => execFileSync("git", a, { cwd: repo, stdio: "ignore" });
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "T");
  writeFileSync(path.join(repo, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
  mkdirSync(path.join(repo, ".github"));
  writeFileSync(path.join(repo, ".github", "CODEOWNERS"), "* @acme/core\n");
  writeFileSync(path.join(repo, ".github", "pull_request_template.md"), "## Summary\n## Test plan\n");
  for (const m of ["feat: one", "fix: two", "docs: three"]) {
    writeFileSync(path.join(repo, "f.txt"), m);
    g("add", "-A");
    g("commit", "-qm", m);
  }
  const { readWays } = await import("../src/runner/repo-ways.js");
  const a = await readWays(path.join(repo, ".github"));
  assert.ok(a);
  assert.equal(a.first, true);
  assert.equal(a.ways.commands.test?.command, "npm test");
  assert.equal(a.ways.codeowners?.path, ".github/CODEOWNERS");
  assert.deepEqual(a.ways.template?.headings, ["Summary", "Test plan"]);
  assert.equal(a.ways.commit.conventional, true);
  const b = await readWays(repo);
  assert.equal(b?.first, false, "the second look is not the first");
});
