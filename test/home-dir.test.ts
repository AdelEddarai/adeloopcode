// The rename's data home (src/home-dir.ts): legacy FRIDAY_* env names adopted
// under ACODE_*, and an existing ~/.friday moved to ~/.acode on first sight —
// never the other way, never when the folder can't be moved.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { acodeHome, adoptLegacyEnv } from "../src/home-dir.js";

test("adoptLegacyEnv folds FRIDAY_* into ACODE_* only where the new name is unset", () => {
  const env: NodeJS.ProcessEnv = { FRIDAY_HOME: "/old", FRIDAY_SERVICE: "1", ACODE_HOME: "/new", ACODE_X: "keep", FRIDAY_X: "drop", OTHER: "1" };
  adoptLegacyEnv(env);
  assert.equal(env.ACODE_HOME, "/new", "explicit new name wins");
  assert.equal(env.ACODE_SERVICE, "1", "legacy-only name adopted");
  assert.equal(env.ACODE_X, "keep");
  assert.equal(env.OTHER, "1");
});

test("acodeHome: env first, then ~/.acode, moving an existing ~/.friday over once", () => {
  const existsIn = (set: string[]) => (p: string) => set.includes(p);
  assert.equal(acodeHome({ ACODE_HOME: "/data" }, "/h", existsIn([])), "/data");
  assert.equal(acodeHome({ FRIDAY_HOME: "/legacy" }, "/h", existsIn([])), "/legacy", "legacy env still honored without adoption");

  const moved: [string, string][] = [];
  const present = [join("/h", ".friday")];
  const legacyOnly = existsIn(present);
  assert.equal(
    acodeHome({}, "/h", legacyOnly, (a, b) => {
      moved.push([a, b]);
      present.splice(present.indexOf(a), 1);
      present.push(b);
    }),
    join("/h", ".acode"),
    "after the move the modern folder is the home",
  );
  assert.deepEqual(moved, [[join("/h", ".friday"), join("/h", ".acode")]]);

  const none = existsIn([]);
  assert.equal(acodeHome({}, "/h", none, () => assert.fail("nothing to move")), join("/h", ".acode"), "fresh machine: modern folder, no move");

  const both = existsIn([join("/h", ".acode"), join("/h", ".friday")]);
  assert.equal(acodeHome({}, "/h", both, () => assert.fail("modern folder already there")), join("/h", ".acode"), "both present: modern wins, legacy left alone");

  const stuck = existsIn([join("/h", ".friday")]);
  assert.equal(
    acodeHome({}, "/h", stuck, () => { throw new Error("locked"); }),
    join("/h", ".friday"),
    "a move that fails keeps the old folder rather than losing the data",
  );
});
