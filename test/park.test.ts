import assert from "node:assert/strict";
import { test } from "node:test";
import { carryOnText, parkedIn, parkedLine, parkedOf, parkOf, resumed, showBack } from "../src/park.js";

const now = Date.parse("2026-12-09T12:00:00Z");
const row = { sid: "s1", title: "Refunds", invite: "i", repos: [{ path: "/w/pay", branch: "fix/refunds" }] };

test("park keeps the branch, folder and draft; nothing else changes", () => {
  const p = parkOf(row, "  and then check the cents  ", now - 2 * 3_600_000);
  assert.deepEqual(p, { at: now - 2 * 3_600_000, branch: "fix/refunds", path: "/w/pay", draft: "and then check the cents" });
  assert.equal(parkedLine(p, now), "Parked 2 h ago · fix/refunds · your draft kept");
  assert.equal(parkedLine(parkOf(row, "", now), now), "Parked just now · fix/refunds");
});

test("parked first by when; a parked chat in the folder itself keeps new work out of it, one in a copy doesn't", () => {
  const a = { ...row, park: parkOf(row, "", now - 1000) };
  const b = { ...row, sid: "s2", repos: [{ path: "/w/web", branch: "x", worktree: true }], park: parkOf({ ...row, repos: [{ path: "/w/web", branch: "x", worktree: true }] }, "", now) };
  assert.deepEqual(parkedOf([a, b, { ...row, sid: "s3" }]).map((r) => r.sid), ["s2", "s1"]);
  assert.equal(parkedIn([a, b], "/w/pay/")?.sid, "s1");
  assert.equal(parkedIn([a, b], "/w/web"), undefined, "its work is in a copy: the folder is free");
  assert.equal(parkedIn([a, b], "C:\\w\\other"), undefined);
});

test("resume clears the park and sets the back line for an hour; carry on says where we are", () => {
  const r = resumed({ ...row, park: parkOf(row, "", now - 5000) }, now);
  assert.equal("park" in r, false);
  assert.deepEqual(r.back, { at: now, parkedAt: now - 5000, branch: "fix/refunds" });
  assert.equal(showBack(r.back, now + 59 * 60_000), true);
  assert.equal(showBack(r.back, now + 61 * 60_000), false);
  assert.match(carryOnText(r.back!), /we're on fix\/refunds.*say where things stand.*carry on from exactly there/s);
});
