import assert from "node:assert/strict";
import test from "node:test";
import { checkNeed, editedAfter, treeKey } from "../src/check-need.js";

// Spec 22's rows (Friday Work HQ/product/specs/22-smart-checks.md), one assertion each.
const f = (path: string, patch = "@@\n-a\n+b", additions = 1, deletions = 1) => ({ path, patch, additions, deletions });
const need = (files: ReturnType<typeof f>[], o: { claims?: ("tests" | "build" | "lint" | "types")[]; hasTests?: boolean; tree?: string; passedTree?: string } = {}) =>
  checkNeed({ files, claims: o.claims ?? [], hasTests: o.hasTests ?? true, ...(o.tree ? { tree: o.tree } : {}), ...(o.passedTree ? { passedTree: o.passedTree } : {}) });

test("nothing written, docs, comments, config: nothing runs and nothing is posted", () => {
  assert.equal(need([]).need, "none"); // 1, 3, 4: no files of its own
  assert.equal(need([f("README.md"), f("docs/setup.md"), f("LICENSE")]).why, "docs only"); // 5
  assert.equal(need([f("src/a.ts", "@@\n-// old note\n+// new note")]).why, "comments or whitespace only"); // 6
  assert.equal(need([f("src/a.ts", "@@\n-  x()\n+    x()")]).why, "comments or whitespace only"); // 6
  assert.equal(need([f(".github/workflows/ci.yml"), f("Dockerfile"), f(".env.example"), f(".gitignore")]).why, "config only"); // 7
  assert.equal(need([f("README.md"), f(".vscode/settings.json")]).need, "none"); // docs and config together
});

test("tests and code: quiet, the tests run", () => {
  const t = need([f("src/cart.test.ts")]); // 8
  assert.deepEqual([t.need, t.why, t.kinds], ["quiet", "tests", ["tests"]]);
  const c = need([f("src/cart.ts")]); // 9-11
  assert.deepEqual([c.need, c.why, c.kinds, c.walk], ["quiet", "code", ["tests"], false]);
  const m = need([f("package.json")]); // 12
  assert.deepEqual([m.need, m.why, m.kinds], ["quiet", "manifest", ["tests", "build"]]);
});

test("a page that changed: full, walked", () => {
  const p = need([f("src/client/Cart.tsx"), f("src/client/cart.css")]); // 13
  assert.deepEqual([p.need, p.why, p.walk], ["full", "page", true]);
  // A test of a component is a test, not a page.
  assert.equal(need([f("src/client/Cart.test.tsx")]).walk, false);
  // Windows paths read the same.
  assert.equal(need([f("src\\client\\Cart.tsx")]).walk, true);
  assert.equal(need([f("docs\\guide.md")]).need, "none");
});

test("claims are checked whatever the files", () => {
  const b = need([f("src/cart.ts")], { claims: ["build"] }); // 14
  assert.deepEqual(b.kinds, ["tests", "build"]);
  assert.deepEqual(need([f("README.md")], { claims: ["lint"] }).kinds, ["lint"]);
  assert.deepEqual(need([], { claims: ["tests"] }).need, "quiet"); // 15: claimed with nothing written, still checked
});

test("no tests here and nothing claimed: no card that would only say Not proven", () => {
  assert.deepEqual([need([f("src/cart.ts")], { hasTests: false }).need, need([f("src/cart.ts")], { hasTests: false }).why], ["none", "no tests here"]); // 16
  // A page still gets its walk without tests.
  assert.equal(need([f("index.html")], { hasTests: false }).need, "full");
  // A claim still stands to be checked.
  assert.equal(need([f("src/cart.ts")], { hasTests: false, claims: ["tests"] }).need, "quiet");
});

test("a tree already checked and passed isn't checked again", () => {
  const files = [f("src/cart.ts")];
  const key = treeKey(files);
  assert.equal(need(files, { tree: key, passedTree: key }).why, "already checked"); // 17
  assert.notEqual(treeKey([f("src/cart.ts", "@@\n-a\n+c")]), key);
  assert.equal(treeKey([f("b.ts"), f("a.ts")]), treeKey([f("a.ts"), f("b.ts")]));
});

test("risky or big: worth a review on Auto", () => {
  assert.equal(need([f("src/auth/login.ts")]).review, true); // 21
  assert.equal(need([f("db/migrations/001.sql")]).review, true);
  assert.equal(need([f("src/a.ts", "@@\n-a\n+b", 300, 200)]).review, true);
  assert.equal(need([f("src/a.ts")]).review, false);
  // A patch with no lines shown is never taken for whitespace.
  assert.equal(need([f("src/a.ts", "@@", 300, 200)]).need, "quiet");
});

test("the agent's own run counts only if it edited nothing after it", () => {
  assert.equal(editedAfter([{ seq: 1, edit: true }, { seq: 2, kind: "tests" }], "tests"), false); // 9
  assert.equal(editedAfter([{ seq: 1, kind: "tests" }, { seq: 2, edit: true }], "tests"), true); // 10
  assert.equal(editedAfter([{ seq: 1, edit: true }], "tests"), false); // never ran: not "stale", just not run
});
