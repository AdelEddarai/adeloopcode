// The thread's band after Continue on… (client/placeLane.ts; spec 21 phase 2): it speaks for the agent that took the work on when
// the main lane went quiet, and names another of your computers by its name rather than "This computer".
import assert from "node:assert/strict";
import test from "node:test";
import { placeLane, placeName } from "../src/client/placeLane.js";

const e = (o: Record<string, unknown>) => ({ hostId: "me", hostName: "Maya Lee", tool: "claude", online: true, ...o }) as never;

test("the main lane while it's there; the agent that took over once it moved", () => {
  assert.equal(placeLane({ engines: { main: e({}), lB: e({}) } } as never), "main");
  assert.equal(placeLane({ engines: { main: e({ online: false }), lB: e({ computer: "abc", machine: "build-box" }) } } as never), "lB");
  assert.equal(placeLane({ engines: { main: e({ online: false }) } } as never), "main", "nothing else online: still the main one");
  // A stopped agent stays online on standby: the hand-off says where the work went, and back again.
  assert.equal(placeLane({ engines: { main: e({}), lB: e({ computer: "abc" }) }, handedTo: { main: "lB" } } as never), "lB");
  assert.equal(placeLane({ engines: { main: e({}), lB: e({ computer: "abc" }), lC: e({}) }, handedTo: { main: "lB", lB: "lC" } } as never), "lC");
  assert.equal(placeLane({ engines: { main: e({}) }, handedTo: { main: "gone" } } as never), "main", "handed to a lane that isn't there: the main one");
  assert.equal(placeLane({ engines: { main: e({}), lB: e({}) }, handedTo: { main: "lB", lB: "main" } } as never), "lB", "a loop stops");
});

test("named by where it runs", () => {
  assert.equal(placeName(e({}), "me"), "This computer");
  assert.equal(placeName(e({ computer: "abc", machine: "build-box" }), "me"), "build-box");
  assert.equal(placeName(e({ computer: "abc" }), "me"), "Your other computer");
  assert.equal(placeName(e({ computer: "abc", machine: "build-box" }), "me", false, (id) => (id === "abc" ? "Studio" : undefined)), "Studio", "the name it has here first");
  assert.equal(placeName(e({ hostId: "sam", hostName: "Sam Ortiz" }), "me"), "Sam's computer");
  assert.equal(placeName(undefined, "me", true), "Uploaded folder");
});
