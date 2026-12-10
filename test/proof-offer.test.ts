/**
 * One proof model (proof-offer.ts; Arun, 2026-12-06: "THIS NEEDS TO BE DONE PROPERLY AND SMART AS WELL"): checks always run, a walk is
 * a check that keeps no video, and a recording is offered after green checks on a visible change, never started by itself unless the
 * person chose Record without asking or asked for it in their message.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { askedToRecord, changeKey, recordDecision, recordModeOf, trivialChange, walkVideo, type RecordAsk } from "../src/proof-offer.js";

const base: RecordAsk = { surface: "ide", mode: "offer", project: null, phase: "verified", ui: true, server: true, trivial: false, asked: false, seen: false };

test("old settings move into the one model: clips on and pre-approved records without asking; anything else offers", () => {
  assert.equal(recordModeOf({}), "offer");
  assert.equal(recordModeOf({ on: true, auto: true, v: 3 }), "auto");
  assert.equal(recordModeOf({ on: true, auto: false, v: 3 }), "offer");
  // An "on" saved while on was the old default (before v3) never counted as chosen.
  assert.equal(recordModeOf({ on: true, auto: true, v: 2 }), "offer");
  assert.equal(recordModeOf({ record: "never", on: true, auto: true, v: 3 }), "never");
  assert.equal(recordModeOf({ record: "bogus" }), "offer");
});

test("an IDE chat offers one after green checks on a visible change", () => {
  assert.deepEqual(recordDecision(base), { action: "offer", why: "The change is on screen" });
});

test("every coding session offers it; a Crew room or Slack only when the project turned recording on", () => {
  // Every coding session offers it (spec 22); Crew and Slack only where the project turned it on.
  assert.equal(recordDecision({ ...base, surface: "agents" }).action, "offer");
  for (const surface of ["crew", "slack"] as const) {
    assert.equal(recordDecision({ ...base, surface }).action, "none", surface);
    assert.equal(recordDecision({ ...base, surface, project: "offer" }).action, "offer", surface);
    assert.equal(recordDecision({ ...base, surface, project: "auto" }).action, "record", surface);
  }
});

test("never before green checks, nor for what nobody can see, nor twice for one change", () => {
  for (const phase of ["checking", "failed", "unproven", "needs"] as const) assert.equal(recordDecision({ ...base, phase }).action, "none", phase);
  assert.match(recordDecision({ ...base, ui: false }).why, /Nothing on screen changed/);
  assert.match(recordDecision({ ...base, trivial: true }).why, /spacing or comments/);
  assert.match(recordDecision({ ...base, server: false }).why, /No dev server/);
  assert.match(recordDecision({ ...base, seen: true }).why, /Already offered/);
  // Asked for, but nothing visible changed: still nothing.
  assert.equal(recordDecision({ ...base, asked: true, ui: false }).action, "none");
});

test("asked in the message records without asking, anywhere; Never (Settings or the project's) stops even that", () => {
  assert.equal(recordDecision({ ...base, asked: true }).action, "record");
  assert.equal(recordDecision({ ...base, surface: "agents", asked: true }).action, "record");
  assert.equal(recordDecision({ ...base, asked: true, mode: "never" }).action, "none");
  assert.match(recordDecision({ ...base, asked: true, project: "never" }).why, /off for this project/);
  // The project's word comes before the person's.
  assert.equal(recordDecision({ ...base, mode: "never", project: "offer" }).action, "offer");
  assert.equal(recordDecision({ ...base, mode: "auto" }).action, "record");
});

test("what counts as asking to see it", () => {
  for (const t of ["fix the menu and show me", "Show me it working", "record it when you're done", "make a video of the checkout flow", "prove it works", "screen record the new dialog", "record a demo of the drag"]) assert.equal(askedToRecord(t), true, t);
  for (const t of ["show me the code for the parser", "record the errors in the log", "fix the recording upload bug", "record the metric", "it works now"]) assert.equal(askedToRecord(t), false, t);
});

test("a change that only moved spacing or comments is too slight to record", () => {
  assert.equal(trivialChange([{ path: "src/a.css", patch: "@@\n-.a{color:red}\n+.a { color: red }\n" }]), true);
  assert.equal(trivialChange([{ path: "src/A.tsx", patch: "@@\n+// a note\n" }]), true);
  assert.equal(trivialChange([{ path: "src/a.css", patch: "@@\n-.a{color:red}\n+.a{color:blue}\n" }]), false);
  assert.equal(trivialChange([{ path: "src/A.tsx" }]), false);
  assert.equal(trivialChange([]), false);
});

test("a later try that changes the page is another change: offered again", () => {
  const one = changeKey([{ path: "src/Menu.tsx", additions: 4, deletions: 1 }]);
  assert.equal(changeKey([{ path: "src/Menu.tsx", add: 4, del: 1 }]), one);
  assert.notEqual(changeKey([{ path: "src/Menu.tsx", additions: 9, deletions: 1 }]), one);
  assert.equal(changeKey([{ path: "b.tsx" }, { path: "a.tsx" }]), changeKey([{ path: "a.tsx" }, { path: "b.tsx" }]));
});

test("a walk keeps its video only under Record without asking, or when asked", () => {
  assert.equal(walkVideo("offer"), false);
  assert.equal(walkVideo("never"), false);
  assert.equal(walkVideo("auto"), true);
  assert.equal(walkVideo("auto", "never"), false);
  assert.equal(walkVideo("offer", "auto"), true);
  assert.equal(walkVideo("offer", null, true), true);
});
