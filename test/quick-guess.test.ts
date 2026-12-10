// The quick start's guesses (src/client/quick-guess.ts): a branch named from the words, projects with the last one first.
import assert from "node:assert/strict";
import test from "node:test";
import { guessBranch, quickProjects } from "../src/client/quick-guess.js";

test("a branch is named from the task's words: fix/ for something wrong, feat/ for something new, and git takes it", () => {
  assert.equal(guessBranch("The cart total should round to cents, not cut them off"), "fix/cart-total-round-cents");
  assert.equal(guessBranch("Add a dark mode toggle to the header"), "feat/add-dark-mode-toggle");
  assert.equal(guessBranch("Login is broken on Safari"), "fix/login-safari");
  assert.equal(guessBranch("see https://github.com/a/b/issues/12 and fix it"), "fix/see");
  assert.equal(guessBranch("   "), "");
  assert.equal(guessBranch("¿¡!!"), "");
  // Never past 40 characters of name, and never ending on a hyphen.
  const long = guessBranch("Refactor the extraordinarily complicated authentication middleware pipeline");
  assert.ok(long.length <= 45 && !long.endsWith("-"), long);
});

test("projects: the one you were last in first, one each, then folders you picked", () => {
  const r = (sid: string, at: number, path: string) => ({ sid, title: sid, invite: "x", role: "owner" as const, openedAt: at, repos: [{ name: path.split("/").pop()!, path, live: true }] });
  const list = quickProjects([r("a", 1, "/w/shop"), r("b", 3, "/w/api"), r("c", 2, "/w/shop")], ["/w/api", "/w/docs"], (x) => x.name);
  assert.deepEqual(list.map((p) => p.name), ["api", "shop", "docs"]);
  // Windows paths name their folder too.
  assert.deepEqual(quickProjects([], ["C:\\Users\\me\\web"], (x) => x.name).map((p) => p.name), ["web"]);
});
