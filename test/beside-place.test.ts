import assert from "node:assert/strict";
import test from "node:test";
import { defaultPlace, hasNotch, mateFor, placeBounds } from "../src/beside.js";

// Friday beside you, phase 5: one Friday agent that gives the task to the right crew mate, and where it sits.

const ivy = { id: "ivy", name: "Ivy", lane: "ops", apps: { gmail: {}, "google-calendar": {} } };
const rex = { id: "rex", name: "Rex", lane: "growth", apps: { slack: {}, linear: {} } };
const mates = [rex, ivy];

test("the crew mate whose apps the words name takes the task", () => {
  assert.equal(mateFor(mates, "check google calendar for friday", null)?.mate.id, "ivy");
  assert.equal(mateFor(mates, "post this in slack", null)?.mate.id, "rex");
  assert.equal(mateFor(mates, "post this in slack", null)?.why, "has Slack");
});

test("the app you're in counts when the words don't say", () => {
  const mail = { kind: "mail" } as Parameters<typeof mateFor>[2];
  assert.equal(mateFor(mates, "reply to this", mail)?.mate.id, "ivy");
  const chat = { kind: "chat" } as Parameters<typeof mateFor>[2];
  assert.equal(mateFor(mates, "reply to this", chat)?.mate.id, "rex");
});

test("nothing fits: the mate you used last, then the lead's lane, then the first", () => {
  assert.deepEqual(mateFor(mates, "tidy my notes", null, "ivy")?.why, "you used last");
  assert.equal(mateFor(mates, "tidy my notes", null, "ivy")?.mate.id, "ivy");
  assert.equal(mateFor(mates, "tidy my notes", null, undefined, "ops")?.mate.id, "ivy");
  assert.equal(mateFor(mates, "tidy my notes", null)?.mate.id, "rex");
  assert.equal(mateFor([], "anything", null), null);
});

// A 14" MacBook Pro: 1512×982, a 38pt menu bar with the notch; an external 2560×1440 with a 25pt menu bar.
const mbp = { bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 38, width: 1512, height: 944 }, internal: true };
const ext = { bounds: { x: 1512, y: 0, width: 2560, height: 1440 }, workArea: { x: 1512, y: 25, width: 2560, height: 1340 }, internal: false };

test("a notch is the built-in Mac screen with a tall menu bar, and nowhere else", () => {
  assert.equal(hasNotch(mbp, "darwin"), true);
  assert.equal(hasNotch(ext, "darwin"), false);
  assert.equal(hasNotch({ ...mbp, workArea: { ...mbp.workArea, y: 25 } }, "darwin"), false);
  assert.equal(hasNotch(mbp, "win32"), false);
  assert.equal(defaultPlace(true), "notch");
  assert.equal(defaultPlace(false), "corner");
});

test("at the notch: flush with the top, the menu bar's height at rest, centred on the screen", () => {
  const rest = placeBounds("notch", mbp, false, 40, "darwin");
  assert.deepEqual(rest, { x: (1512 - 340) / 2, y: 0, width: 340, height: 38 });
  const open = placeBounds("notch", mbp, true, 300, "darwin");
  assert.deepEqual(open, { x: (1512 - 440) / 2, y: 0, width: 440, height: 300 });
  // No notch: still in the menu bar, flush with the top and its height, a little narrower.
  assert.deepEqual(placeBounds("notch", ext, false, 40, "darwin"), { x: 1512 + (2560 - 260) / 2, y: 0, width: 260, height: 25 });
  // A menu bar that hides itself: its usual height.
  assert.equal(placeBounds("notch", { ...ext, workArea: { ...ext.workArea, y: 0 } }, false, 40, "darwin").height, 24);
});

test("above the Dock: centred, its bottom just above the Dock, growing up", () => {
  const dock = { ...mbp, workArea: { x: 0, y: 38, width: 1512, height: 870 } };
  const rest = placeBounds("dock", dock, false, 40, "darwin");
  assert.equal(rest.y + rest.height, 38 + 870 - 10);
  assert.equal(rest.x, Math.round((1512 - 210) / 2));
  const open = placeBounds("dock", dock, true, 260, "darwin");
  assert.equal(open.y + open.height, rest.y + rest.height);
});

test("Windows: above the taskbar at the right, or beside it when it's on the left; Linux: centred above the panel", () => {
  const bottom = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
  assert.deepEqual(placeBounds("dock", bottom, false, 40, "win32"), { x: 1920 - 210 - 10, y: 1032 - 40 - 10, width: 210, height: 40 });
  const left = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 48, y: 0, width: 1872, height: 1080 } };
  assert.equal(placeBounds("dock", left, false, 40, "win32").x, 58);
  assert.equal(placeBounds("dock", bottom, false, 40, "linux").x, Math.round((1920 - 210) / 2));
  // The top centre on Windows and Linux: under the top of the work area.
  assert.equal(placeBounds("notch", bottom, false, 40, "win32").y, 6);
});

test("the corner stays at the top right", () => {
  assert.deepEqual(placeBounds("corner", mbp, true, 200, "darwin"), { x: 1512 - 380 - 12, y: 50, width: 380, height: 200 });
});
