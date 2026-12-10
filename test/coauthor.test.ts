import test from "node:test";
import assert from "node:assert/strict";
import { FRIDAY_TRAILER, withFridayTrailer } from "../src/coauthor.js";

test("Friday's co-author line ends a commit message once, joining its other trailers, and not when turned off (2026-12-07)", () => {
  assert.equal(withFridayTrailer("Fix the cart", true), `Fix the cart\n\n${FRIDAY_TRAILER}`);
  assert.equal(withFridayTrailer("Fix the cart\n\nBody text.\n\nCo-Authored-By: Claude <noreply@anthropic.com>", true), `Fix the cart\n\nBody text.\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n${FRIDAY_TRAILER}`);
  assert.equal(withFridayTrailer(`Fix\n\n${FRIDAY_TRAILER}`, true), `Fix\n\n${FRIDAY_TRAILER}`, "once");
  assert.equal(withFridayTrailer("Fix the cart", false), "Fix the cart");
  assert.equal(withFridayTrailer("", true), "", "an empty message stays empty, for the commit's own error");
});
