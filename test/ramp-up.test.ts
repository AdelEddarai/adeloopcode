import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { changerLine, changersFrom, citedFiles, codeOwnersFor, whoToAsk } from "../src/ramp-up.js";
import { parseCodeowners } from "../src/repo-ways.js";

const rec = (name: string, email: string, at: number) => `\x1e${name}\x1f${email}\x1f${at}\n\nsrc/a.ts\n`;

test("who changes it most: one person per email, bots left out, newest name", () => {
  const log = [rec("Ann", "ann@x.com", 100), rec("Ann Lee", "ann@x.com", 300), rec("Bo", "bo@x.com", 200), rec("dependabot[bot]", "49699333+dependabot[bot]@users.noreply.github.com", 400), rec("Cy", "cy@x.com", 50)].join("");
  const c = changersFrom(log);
  assert.deepEqual(c.map((x) => [x.name, x.commits]), [["Ann Lee", 2], ["Bo", 1], ["Cy", 1]]);
  assert.equal(changerLine({ name: "Ann Lee", email: "", commits: 2, last: Date.parse("2026-12-06T00:00:00Z") }, Date.parse("2026-12-09T00:00:00Z")), "Ann Lee · 2 changes · last 3 days ago");
});

test("CODEOWNERS for the files, and the words for an answer", () => {
  const rules = parseCodeowners("* @acme/core\nsrc/ledger/ @acme/pay\n");
  assert.deepEqual(codeOwnersFor(rules, ["src/ledger/a.ts", "src/ledger/b.ts", "README.md"]), ["@acme/pay", "@acme/core"]);
  assert.equal(whoToAsk([{ name: "Ann", email: "", commits: 3, last: 0 }], ["@acme/pay"]), "Who to ask: owned by @acme/pay (CODEOWNERS); usually changed by Ann.");
  assert.equal(whoToAsk([], []), "");
});

test("files an answer cites", () => {
  assert.deepEqual(citedFiles("See `src/cart/total.ts:12-20` and `package.json:3`, not `host:8080`.\n```\n`x/y.ts:1`\n```"), ["src/cart/total.ts", "package.json"]);
});

test("the runner reads git history for the files", async () => {
  const repo = mkdtempSync(path.join(tmpdir(), "ramp-"));
  process.env.FRIDAY_HOME = mkdtempSync(path.join(tmpdir(), "ramp-home-"));
  const g = (env: Record<string, string>, ...a: string[]) => execFileSync("git", a, { cwd: repo, stdio: "ignore", env: { ...process.env, ...env } });
  g({}, "init", "-q", "-b", "main");
  mkdirSync(path.join(repo, "src", "ledger"), { recursive: true });
  writeFileSync(path.join(repo, "CODEOWNERS"), "src/ledger/ @acme/pay\n");
  const as = (n: string) => ({ GIT_AUTHOR_NAME: n, GIT_AUTHOR_EMAIL: `${n.toLowerCase()}@x.com`, GIT_COMMITTER_NAME: n, GIT_COMMITTER_EMAIL: `${n.toLowerCase()}@x.com` });
  for (const [who, i] of [["Ann", 1], ["Ann", 2], ["Bo", 3]] as const) {
    writeFileSync(path.join(repo, "src", "ledger", "charge.ts"), String(i));
    g(as(who), "add", "-A");
    g(as(who), "commit", "-qm", `change ${i}`);
  }
  writeFileSync(path.join(repo, "other.ts"), "x");
  g(as("Cy"), "add", "-A");
  g(as("Cy"), "commit", "-qm", "other");
  const { whoChanges } = await import("../src/runner/ramp-up.js");
  const w = await whoChanges(repo, ["src/ledger/charge.ts:12"]);
  assert.deepEqual(w.changers.map((c) => c.name), ["Ann", "Bo"]);
  assert.deepEqual(w.owners, ["@acme/pay"]);
});
