// The rename's data home (src/home-dir.ts): legacy ACODE_* env names adopted
// under ACODE_*, and an existing ~/.acode moved to ~/.acode on first sight —
// never the other way, never when the folder can't be moved.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { acodeHome, adoptLegacyEnv } from "../src/home-dir.js";

test("adoptLegacyEnv folds ACODE_* into ACODE_* only where the new name is unset", () => {
  const env: NodeJS.ProcessEnv = { ACODE_HOME: "/old", ACODE_SERVICE: "1", ACODE_HOME: "/new", ACODE_X: "keep", ACODE_X: "drop", OTHER: "1" };
  adoptLegacyEnv(env);
  assert.equal(env.ACODE_HOME, "/new", "explicit new name wins");
  assert.equal(env.ACODE_SERVICE, "1", "legacy-only name adopted");
  assert.equal(env.ACODE_X, "keep");
  assert.equal(env.OTHER, "1");
});

test("acodeHome: env first, then ~/.acode, moving an existing ~/.acode over once", () => {
  const existsIn = (set: string[]) => (p: string) => set.includes(p);
  assert.equal(acodeHome({ ACODE_HOME: "/data" }, "/h", existsIn([])), "/data");
  assert.equal(acodeHome({ ACODE_HOME: "/legacy" }, "/h", existsIn([])), "/legacy", "legacy env still honored without adoption");

  const moved: [string, string][] = [];
  const present = [join("/h", ".acode")];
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
  assert.deepEqual(moved, [[join("/h", ".acode"), join("/h", ".acode")]]);

  const none = existsIn([]);
  assert.equal(acodeHome({}, "/h", none, () => assert.fail("nothing to move")), join("/h", ".acode"), "fresh machine: modern folder, no move");

  const both = existsIn([join("/h", ".acode"), join("/h", ".acode")]);
  assert.equal(acodeHome({}, "/h", both, () => assert.fail("modern folder already there")), join("/h", ".acode"), "both present: modern wins, legacy left alone");

  const stuck = existsIn([join("/h", ".acode")]);
  assert.equal(
    acodeHome({}, "/h", stuck, () => { throw new Error("locked"); }),
    join("/h", ".acode"),
    "a move that fails keeps the old folder rather than losing the data",
  );
});
