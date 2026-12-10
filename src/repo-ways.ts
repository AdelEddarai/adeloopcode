import { commandFor } from "./claims.js";
import { detectStyle, styleNote, type CommitSample, type CommitStyle } from "./commit-text.js";
import { TEMPLATE_PATHS } from "./pr-template.js";

/**
 * A repo's way of working, picked up on its first session (spec 26 item 3; Arun, 2026-12-09: "make this built and designed for…
 * people in teams", "I got a reputation to uphold"): its test, lint, type check, build and run commands, its pull-request template,
 * its commit style and its CODEOWNERS. Every agent in the repo is told them (runner/repo-ways.ts adds `waysNote` to each tool's
 * standing note), and the PR and pre-push work (items 4 and 7, branch eng-b) reads the same answers from here, so there is one
 * place that decides what "the repo's own checks" are.
 *
 * Pure on purpose: the runner reads the files and git (runner/repo-ways.ts readWays), this turns what it read into the answer.
 * Nothing here touches a disk or runs a command.
 */

export type WayKind = "test" | "lint" | "types" | "build" | "run" | "format";
export const WAY_KINDS: readonly WayKind[] = ["test", "lint", "types", "build", "run", "format"];
/** The words for each, as a person reads them in the ways row. */
export const WAY_WORDS: Record<WayKind, string> = { test: "Tests", lint: "Lint", types: "Types", build: "Build", run: "Run", format: "Format" };

/** What the runner read from the repo, before it is made into ways: files by their path from the repo's root. */
export interface WaysRaw {
  /** package.json's text, when there is one. */
  pkg?: string | null;
  /** The repo's top-level file names (and a few known nested ones, like .github/pull_request_template.md). */
  files: string[];
  /** Makefile, justfile, Taskfile text, for their targets. */
  makefile?: string;
  justfile?: string;
  /** pyproject.toml, for its tool sections (ruff, mypy, black, pytest). */
  pyproject?: string;
  /** The PR template's text, from the first of TEMPLATE_PATHS that is there. */
  template?: { path: string; text: string };
  /** CODEOWNERS' text and where it is. */
  codeowners?: { path: string; text: string };
  /** The last commits, newest first. */
  commits?: CommitSample[];
  /** CONTRIBUTING's path, when there is one: pointed at, never copied in. */
  contributing?: string;
  /** origin's default branch. */
  defaultBranch?: string;
}

export interface OwnerRule {
  pattern: string;
  owners: string[];
}

export interface RepoWays {
  /** Each command the repo itself uses, by kind, and where Friday found it ("package.json", "Makefile", "pyproject.toml"). */
  commands: Partial<Record<WayKind, { command: string; from: string }>>;
  /** npm, pnpm, yarn, bun, pip, poetry, uv, cargo, go, make. */
  manager?: string;
  template?: { path: string; headings: string[] };
  commit: CommitStyle;
  /** One short example of the style ("fix(cart): round totals to cents"), from the repo's own history. */
  commitExample?: string;
  codeowners?: { path: string; rules: OwnerRule[] };
  contributing?: string;
  defaultBranch?: string;
  /** When it was read (ms). */
  at: number;
}

const has = (files: string[]) => {
  const set = new Set(files.map((f) => f.replace(/\\/g, "/").toLowerCase()));
  return (f: string) => set.has(f.toLowerCase());
};

/** Make targets and just recipes, by name: `test:`, `lint: deps`. */
export function targetsOf(text: string | undefined): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const m of text.matchAll(/^([A-Za-z][\w-]*)\s*:(?!=)/gm)) if (!out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

/** The repo's own commands, by kind: its package scripts first, then a Makefile or justfile's targets, then the language's usual. */
export function commandsOf(raw: WaysRaw): { commands: RepoWays["commands"]; manager?: string } {
  const h = has(raw.files);
  const commands: RepoWays["commands"] = {};
  const put = (k: WayKind, command: string, from: string) => {
    if (command && !commands[k]) commands[k] = { command, from };
  };
  let scripts: Record<string, string> = {};
  try {
    scripts = (JSON.parse(raw.pkg ?? "") as { scripts?: Record<string, string> }).scripts ?? {};
  } catch {}
  const node = !!raw.pkg;
  const manager = h("pnpm-lock.yaml") ? "pnpm" : h("yarn.lock") ? "yarn" : h("bun.lockb") || h("bun.lock") ? "bun" : node ? "npm" : h("uv.lock") ? "uv" : h("poetry.lock") ? "poetry" : h("pyproject.toml") || h("requirements.txt") ? "pip" : h("Cargo.toml") ? "cargo" : h("go.mod") ? "go" : h("Makefile") ? "make" : undefined;
  if (node) {
    const run = (name: string) => (manager === "pnpm" ? `pnpm ${name === "test" ? "test" : `run ${name}`}` : manager === "yarn" ? `yarn ${name}` : manager === "bun" ? `bun run ${name}` : name === "test" ? "npm test" : `npm run ${name}`);
    const script = (names: string[]) => names.find((n) => scripts[n] && !/no test specified/.test(scripts[n]!));
    const pick = (k: WayKind, names: string[]) => {
      const s = script(names);
      if (s) put(k, run(s), "package.json");
    };
    pick("test", ["test", "test:unit", "tests"]);
    pick("lint", ["lint", "lint:all", "eslint"]);
    pick("types", ["typecheck", "type-check", "check-types", "tsc", "types", "check"]);
    pick("build", ["build"]);
    pick("run", ["dev", "start", "serve"]);
    pick("format", ["format", "fmt", "prettier"]);
    // The usual tools, when the scripts don't name them (claims.ts commandFor decides these for proofs too).
    put("types", commandFor("types", raw.pkg ?? null, h), "tsconfig.json");
  }
  const make = targetsOf(raw.makefile);
  const just = targetsOf(raw.justfile);
  for (const [k, names] of [["test", ["test", "tests", "check"]], ["lint", ["lint"]], ["types", ["typecheck", "types"]], ["build", ["build"]], ["run", ["run", "dev", "serve", "start"]], ["format", ["fmt", "format"]]] as [WayKind, string[]][]) {
    const m = names.find((n) => make.includes(n));
    if (m) put(k, `make ${m}`, "Makefile");
    const j = names.find((n) => just.includes(n));
    if (j) put(k, `just ${j}`, "justfile");
  }
  const py = raw.pyproject ?? "";
  const pyRun = manager === "uv" ? "uv run " : manager === "poetry" ? "poetry run " : "";
  if (h("pyproject.toml") || h("pytest.ini") || h("setup.cfg") || h("requirements.txt")) {
    if (h("pytest.ini") || /\[tool\.pytest/.test(py) || h("conftest.py") || h("tests")) put("test", `${pyRun}python -m pytest -q`, h("pytest.ini") ? "pytest.ini" : "pyproject.toml");
    if (/\[tool\.ruff/.test(py) || h("ruff.toml") || h(".ruff.toml")) {
      put("lint", `${pyRun}ruff check .`, "pyproject.toml");
      put("format", `${pyRun}ruff format .`, "pyproject.toml");
    }
    if (/\[tool\.mypy/.test(py) || h("mypy.ini")) put("types", `${pyRun}mypy .`, "pyproject.toml");
    if (/\[tool\.black/.test(py)) put("format", `${pyRun}black .`, "pyproject.toml");
  }
  if (h("go.mod")) {
    put("test", "go test ./...", "go.mod");
    put("lint", h(".golangci.yml") || h(".golangci.yaml") ? "golangci-lint run" : "go vet ./...", h(".golangci.yml") || h(".golangci.yaml") ? ".golangci.yml" : "go.mod");
    put("build", "go build ./...", "go.mod");
    put("format", "gofmt -l .", "go.mod");
  }
  if (h("Cargo.toml")) {
    put("test", "cargo test", "Cargo.toml");
    put("lint", "cargo clippy", "Cargo.toml");
    put("build", "cargo build", "Cargo.toml");
    put("format", "cargo fmt --check", "Cargo.toml");
  }
  if (h("Package.swift")) {
    put("test", "swift test", "Package.swift");
    put("build", "swift build", "Package.swift");
  }
  if (h("Gemfile")) {
    if (h("spec") || h(".rspec")) put("test", "bundle exec rspec", "Gemfile");
    if (h(".rubocop.yml")) put("lint", "bundle exec rubocop", ".rubocop.yml");
  }
  return { commands, ...(manager ? { manager } : {}) };
}

/** A template's section headings, in its order: what a PR description here is expected to say. */
export function templateHeadings(text: string): string[] {
  const out: string[] = [];
  for (const m of text.replace(/<!--[\s\S]*?-->/g, "").matchAll(/^#{1,4}\s+(.+?)\s*#*\s*$/gm)) out.push(m[1]!.trim());
  return out.slice(0, 12);
}

/**
 * CODEOWNERS as rules, in file order (GitHub's own: the last rule that matches a path wins). Comments, blank lines and a rule with no
 * owners (which unsets the owners for that path) are kept as GitHub reads them.
 */
export function parseCodeowners(text: string): OwnerRule[] {
  const out: OwnerRule[] = [];
  for (const line of text.split(/\r?\n/)) {
    const l = line.replace(/(^|\s)#.*$/, "").trim();
    if (!l) continue;
    const [pattern, ...owners] = l.split(/\s+/);
    if (pattern) out.push({ pattern, owners: owners.filter((o) => /^@|@/.test(o)) });
  }
  return out.slice(0, 500);
}

/** A CODEOWNERS pattern as a test on a path from the repo's root, the gitignore way: `*.js`, `/docs/`, `apps/**`, `src/api`. */
export function ownerMatch(pattern: string, file: string): boolean {
  const f = file.replace(/\\/g, "/").replace(/^\.?\//, "");
  let p = pattern.trim();
  if (!p) return false;
  // gitignore's rule: a slash at the start or in the middle anchors it at the root; one only at the end does not.
  const anchored = p.startsWith("/") || p.replace(/\/$/, "").includes("/");
  p = p.replace(/^\//, "");
  const dir = p.endsWith("/");
  if (dir) p = p.slice(0, -1);
  const re = p
    .split("**")
    .map((part) => part.split("*").map((s) => s.replace(/[.+^${}()|[\]\\?]/g, "\\$&")).join("[^/]*"))
    .join(".*");
  // A pattern matches the path itself or anything under it (a folder named without a trailing slash owns what's inside too).
  const body = `${re}(?:/.*)?`;
  return new RegExp(anchored ? `^${body}$` : `(?:^|/)${body}$`).test(f);
}

/** Who owns a file by CODEOWNERS: the owners of the last rule that matches it. */
export function ownersOf(rules: OwnerRule[], file: string): string[] {
  let owners: string[] = [];
  for (const r of rules) if (ownerMatch(r.pattern, file)) owners = r.owners;
  return owners;
}

/** A short real example of the commit style, from the repo's own subjects: the newest that reads as typical. */
function exampleOf(style: CommitStyle, commits: CommitSample[]): string | undefined {
  const ok = commits
    .map((c) => c.subject.trim())
    .filter((s) => s && !/^(merge |revert "|fixup!|squash!|wip\b|initial commit)/i.test(s) && s.length <= style.maxSubject)
    .filter((s) => (style.conventional ? /^\w+(\([^)]*\))?!?:\s/.test(s) : true));
  return ok[0];
}

/** What was read, as the repo's ways. */
export function waysFrom(raw: WaysRaw, now = Date.now()): RepoWays {
  const { commands, manager } = commandsOf(raw);
  const commits = raw.commits ?? [];
  const commit = detectStyle(commits);
  const example = commits.length >= 3 ? exampleOf(commit, commits) : undefined;
  const rules = raw.codeowners ? parseCodeowners(raw.codeowners.text) : [];
  return {
    commands,
    ...(manager ? { manager } : {}),
    ...(raw.template ? { template: { path: raw.template.path, headings: templateHeadings(raw.template.text) } } : {}),
    commit,
    ...(example ? { commitExample: example } : {}),
    ...(raw.codeowners && rules.length ? { codeowners: { path: raw.codeowners.path, rules } } : {}),
    ...(raw.contributing ? { contributing: raw.contributing } : {}),
    ...(raw.defaultBranch ? { defaultBranch: raw.defaultBranch } : {}),
    at: now,
  };
}

/** Where a template or CODEOWNERS may be, for the runner to look: GitHub's places, in its order. */
export const WAYS_TEMPLATE_PATHS = TEMPLATE_PATHS;
export const CODEOWNERS_PATHS = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS", ".gitlab/CODEOWNERS"];
export const CONTRIBUTING_PATHS = ["CONTRIBUTING.md", ".github/CONTRIBUTING.md", "docs/CONTRIBUTING.md"];

/** The repo's command for a kind, or "" when it has none: what items 4 and 7 run as "the repo's own checks". */
export const wayCommand = (w: RepoWays | null | undefined, k: WayKind): string => w?.commands[k]?.command ?? "";

/** The checks a change must pass before it goes up, in the order they're cheapest: types, lint, tests. */
export function checksOf(w: RepoWays | null | undefined): { kind: WayKind; command: string }[] {
  return (["types", "lint", "test"] as WayKind[]).map((kind) => ({ kind, command: wayCommand(w, kind) })).filter((c) => c.command);
}

/** Whether there is anything worth telling an agent. */
export const hasWays = (w: RepoWays | null | undefined): boolean => !!w && (Object.keys(w.commands).length > 0 || !!w.template || w.commit.from >= 3 || !!w.codeowners);

/**
 * The ways as the standing note every coding tool is given: short, in the repo's own commands, and only what was found. An agent
 * that already reads the repo's AGENTS.md or CLAUDE.md gets this as well; it says what to run, not how to think.
 */
export function waysNote(w: RepoWays | null | undefined): string {
  if (!w || !hasWays(w)) return "";
  const out: string[] = ["How this repository works (Friday read it from the repo itself; follow it):"];
  const cmds = WAY_KINDS.filter((k) => w.commands[k]).map((k) => `${WAY_WORDS[k].toLowerCase()} \`${w.commands[k]!.command}\``);
  if (cmds.length) out.push(`- Its commands: ${cmds.join(", ")}. Use these, not others. Before you call a change done, run ${checksOf(w).map((c) => `\`${c.command}\``).join(", ") || "its checks"} and fix what fails.`);
  if (w.manager && /^(npm|pnpm|yarn|bun)$/.test(w.manager)) out.push(`- Packages are managed with ${w.manager}: never add another lockfile.`);
  if (w.commit.from >= 3) out.push(`- Commits: ${styleNote(w.commit)}${w.commitExample ? ` A real one from here: "${w.commitExample}".` : ""}`);
  if (w.template) out.push(`- Pull requests use the template at ${w.template.path}${w.template.headings.length ? `, with its sections: ${w.template.headings.join(", ")}` : ""}.`);
  if (w.codeowners) out.push(`- ${w.codeowners.path} names who owns which paths; keep a change inside one owner's area where you can.`);
  if (w.contributing) out.push(`- ${w.contributing} has the team's contribution rules; read it before opening a pull request.`);
  if (w.defaultBranch) out.push(`- The main branch is ${w.defaultBranch}.`);
  return out.join("\n");
}

/** The ways as the few words a person reads in a row: "npm test · eslint · conventional commits · PR template · CODEOWNERS". */
export function waysLine(w: RepoWays | null | undefined): string {
  if (!w) return "";
  const parts: string[] = [];
  const t = w.commands.test?.command;
  if (t) parts.push(t);
  const l = w.commands.lint?.command;
  if (l) parts.push(l);
  if (w.commit.from >= 3) parts.push(w.commit.conventional ? "conventional commits" : w.commit.prefixed ? "area: prefixes" : w.commit.ticket ? "ticket ids in commits" : "plain commits");
  if (w.template) parts.push("PR template");
  if (w.codeowners) parts.push("CODEOWNERS");
  return parts.join(" · ");
}

// ── what items 4 to 12 add (branch eng-b): the paths that wait for a person, and a title in the repo's style ──

/**
 * Paths that always wait for the person (spec 26 item 12; Arun, 2026-12-09: "protected paths wait for you"): what changes how the
 * code is built, deployed, migrated or who may change it. A repo adds its own in .friday/protected, one pattern a line; the person
 * adds theirs in Settings › Agents › Safe at work.
 */
export const DEFAULT_PROTECTED = [
  "migrations/",
  "migrate/",
  "db/schema.*",
  "*.sql",
  ".github/",
  ".gitlab-ci.yml",
  ".circleci/",
  "infra/",
  "infrastructure/",
  "terraform/",
  "*.tf",
  "k8s/",
  "helm/",
  "Dockerfile",
  "docker-compose*.yml",
  "CODEOWNERS",
];

/** A repo's own list (.friday/protected), with Friday's and the person's. */
export function protectedOf(repoList: string | null | undefined, personList: string[] = []): string[] {
  const own = (repoList ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter(Boolean);
  return [...new Set([...DEFAULT_PROTECTED, ...own, ...personList.map((p) => p.trim()).filter(Boolean)])];
}

/** The files of a change that wait for the person, with the pattern that holds each (matched as CODEOWNERS patterns are). */
export function protectedIn(files: string[], patterns: string[]): { path: string; pattern: string }[] {
  const out: { path: string; pattern: string }[] = [];
  for (const f of files) {
    const hit = patterns.find((p) => ownerMatch(p, f));
    if (hit) out.push({ path: f, pattern: hit });
  }
  return out;
}

const CONV = /^(feat|fix|chore|docs|refactor|test|tests|perf|build|ci|style|revert|deps)(\([^)]+\))?!?: /;

/** A pull request's title in the repo's commit style (item 4): a conventional repo's type and scope, its capitals and its ticket. */
export function subjectInStyle(style: CommitStyle | null | undefined, text: string, o: { files?: string[]; ticket?: string; fix?: boolean } = {}): string {
  let t = text.trim().replace(/\.$/, "");
  if (!t || !style || style.from < 3) return t;
  if (style.conventional && !CONV.test(t)) {
    const files = o.files ?? [];
    const type = o.fix || /\b(fix|bug|broken|crash|error|wrong)\b/i.test(t) ? "fix" : files.length && files.every((f) => /\.(md|mdx|txt)$/i.test(f)) ? "docs" : files.length && files.every((f) => /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\./.test(f)) ? "test" : "feat";
    const dirs = [...new Set(files.map((f) => f.split("/").filter((p) => !/^(src|lib|app|packages)$/.test(p))[0] ?? "").filter((d) => d && !d.includes(".")))];
    const scope = style.scopes && dirs.length === 1 ? `(${dirs[0]})` : "";
    t = `${type}${scope}: ${style.capital ? t.charAt(0).toUpperCase() : t.charAt(0).toLowerCase()}${t.slice(1)}`;
  }
  if (style.ticket && o.ticket && !t.includes(o.ticket)) t = `${o.ticket} ${t}`;
  if (style.period && !/[.!?]$/.test(t)) t = `${t}.`;
  return t;
}
