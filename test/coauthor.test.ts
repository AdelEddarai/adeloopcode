import test from "node:test";
import assert from "node:assert/strict";
import { ACODE_TRAILER, withACodeTrailer } from "../src/coauthor.js";

test("ACode's co-author line ends a commit message once, joining its other trailers, and not when turned off (2026-12-07)", () => {
  assert.equal(withACodeTrailer("Fix the cart", true), `Fix the cart\n\n${ACODE_TRAILER}`);
  assert.equal(withACodeTrailer("Fix the cart\n\nBody text.\n\nCo-Authored-By: Claude <noreply@anthropic.com>", true), `Fix the cart\n\nBody text.\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n${ACODE_TRAILER}`);
  assert.equal(withACodeTrailer(`Fix\n\n${ACODE_TRAILER}`, true), `Fix\n\n${ACODE_TRAILER}`, "once");
  assert.equal(withACodeTrailer("Fix the cart", false), "Fix the cart");
  assert.equal(withACodeTrailer("", true), "", "an empty message stays empty, for the commit's own error");
});
