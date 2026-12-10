// Threads dragged in the Code sidebar (thread-drag.ts; Arun, 2026-12-06: "be able to drag threads into projects or around as well
// please"): what a drop onto a project, onto Recent, or onto another pinned row changes, and when it changes nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { movePatch, pinnedAtFor } from "../src/client/thread-drag.js";

const ids = new Set(["p_ow", "p_edge"]);

test("a thread in Recent dropped on a project is filed there, and nothing else about it changes", () => {
  assert.deepEqual(movePatch({}, "p_ow", ids), { projectId: "p_ow" });
});

test("a thread moved between projects takes the new one", () => {
  assert.deepEqual(movePatch({ projectId: "p_edge" }, "p_ow", ids), { projectId: "p_ow" });
});

test("dropped where it already is, or on a project that is gone, nothing changes", () => {
  assert.equal(movePatch({ projectId: "p_ow" }, "p_ow", ids), null);
  assert.equal(movePatch({}, "p_gone", ids), null);
  // Already in Recent (no project, or one deleted since), Recent has nothing to do.
  assert.equal(movePatch({}, undefined, ids), null);
  assert.equal(movePatch({ projectId: "p_gone" }, undefined, ids), null);
});

test("dropped on Recent, a thread leaves its project", () => {
  assert.deepEqual(movePatch({ projectId: "p_ow" }, undefined, ids), { projectId: undefined });
});

test("a pinned thread moved into a project is unpinned, so it shows there; out to Recent it is unpinned too", () => {
  assert.deepEqual(movePatch({ pinnedAt: 5 }, "p_ow", ids), { projectId: "p_ow", pinnedAt: undefined });
  // Already in that project but pinned (so shown in Pinned only): dropping it on the project brings it there.
  assert.deepEqual(movePatch({ projectId: "p_ow", pinnedAt: 5 }, "p_ow", ids), { projectId: "p_ow", pinnedAt: undefined });
  assert.deepEqual(movePatch({ pinnedAt: 5 }, undefined, ids), { projectId: undefined, pinnedAt: undefined });
});

const pins = [
  { sid: "a", pinnedAt: 10 },
  { sid: "b", pinnedAt: 20 },
  { sid: "c", pinnedAt: 30 },
];
const orderWith = (sid: string, t: number) =>
  pins
    .map((r) => (r.sid === sid ? { ...r, pinnedAt: t } : r))
    .sort((x, y) => x.pinnedAt - y.pinnedAt)
    .map((r) => r.sid);

test("a pinned row dropped above the first goes first, below the last goes last, between two lands between them", () => {
  const first = pinnedAtFor(pins, "c", "a", false)!;
  assert.deepEqual(orderWith("c", first), ["c", "a", "b"]);
  const last = pinnedAtFor(pins, "a", "c", true)!;
  assert.deepEqual(orderWith("a", last), ["b", "c", "a"]);
  const mid = pinnedAtFor(pins, "c", "b", false)!;
  assert.deepEqual(orderWith("c", mid), ["a", "c", "b"]);
  assert.ok(mid > 10 && mid < 20, `between a and b: ${mid}`);
});

test("a pinned row dropped where it already stands, on itself, or a row not pinned, changes nothing", () => {
  assert.equal(pinnedAtFor(pins, "b", "a", true), null);
  assert.equal(pinnedAtFor(pins, "b", "c", false), null);
  assert.equal(pinnedAtFor(pins, "b", "b", false), null);
  assert.equal(pinnedAtFor(pins, "x", "a", false), null);
  assert.equal(pinnedAtFor(pins, "a", "x", false), null);
});
