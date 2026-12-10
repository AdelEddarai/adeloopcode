// Spec 24 wave 2 (Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY AGENTS"): long goals sleep instead
// of dying, and the duplicate check before a mate starts work on its own.
import assert from "node:assert/strict";
import test from "node:test";
import { findDuplicate, judgedSame, keyWords, likeness, repeatsWithin, workKeys, workLine, type Work } from "../src/crew-dupes.js";
import { blockedOnPerson, selfRunNote, selfRunNudge, sleepingOn, sleepMinutes, sleepWords, STALL_NUDGES } from "../src/team-selfrun.js";

const w = (who: string, name: string, text: string, from: Work["from"] = "live"): Work => ({ who, name, text, from });

test("a room with a wake on one of its lanes is asleep, not stalled; the soonest by the clock first", () => {
  assert.equal(sleepingOn(undefined, ["a"]), null);
  assert.equal(sleepingOn({ x: { id: "x", lane: "z", on: { at: 5 }, then: "" } }, ["a"]), null, "a wake on another session's lane");
  const wakes = { x: { id: "x", lane: "a", on: { lane: "b" }, then: "" }, y: { id: "y", lane: "b", on: { at: 9 }, then: "" } };
  assert.equal(sleepingOn(wakes, ["a", "b"])?.id, "y");
  const name = (l: string) => ({ a: "Sage", b: "Ivy" })[l] ?? l;
  assert.equal(sleepWords(wakes.y, name, () => "9:00 AM"), "Ivy sleeps until 9:00 AM · the goal isn't done yet");
  assert.equal(sleepWords(wakes.x, name, () => ""), "Sage sleeps until Ivy finishes · the goal isn't done yet");
});

test("sleeps grow while nothing moves: an hour, four, then a day at a time", () => {
  assert.equal(STALL_NUDGES, 2);
  assert.deepEqual([0, 1, 2, 3, 9].map(sleepMinutes), [60, 240, 1440, 1440, 1440]);
});

test("the run ends by itself only on GOAL REACHED or BLOCKED ON YOU", () => {
  assert.equal(blockedOnPerson("Did the rest.\n**BLOCKED ON YOU**: the App Store sign-in for the release"), "the App Store sign-in for the release");
  assert.equal(blockedOnPerson("BLOCKED ON YOU"), "It needs you to go on.");
  assert.equal(blockedOnPerson("I'm not blocked on you, carrying on"), null);
  assert.match(selfRunNote("Get 20 listings", true), /set a wake for when something can.*BLOCKED ON YOU/s);
  assert.match(selfRunNudge("Get 20 listings", ""), /If nothing can be done now, set a wake/);
});

test("work keys: the same link, issue, pull request or file", () => {
  assert.deepEqual(workKeys("Fix https://github.com/splashxmoon/friday-code/issues/42 today"), ["gh:splashxmoon/friday-code#42"]);
  assert.deepEqual(workKeys("Look at splashxmoon/friday-code#42"), ["gh:splashxmoon/friday-code#42"]);
  assert.deepEqual(workKeys("Submit to https://www.futuretools.io/submit-a-tool?ref=x."), ["url:futuretools.io/submit-a-tool"]);
  assert.deepEqual(workKeys("Tidy src/client/Activity.tsx"), ["file:src/client/activity.tsx"]);
  assert.equal(likeness("Reply on https://github.com/a/b/issues/7", "Triage a/b#7 and answer the reporter"), 1);
});

test("near-identical words are the same work; a close call is unclear; different work is none", () => {
  assert.deepEqual(keyWords("Submitting the listings to FutureTools"), ["submit", "list", "futuretool"]);
  assert.deepEqual(keyWords("Submit a listing"), ["submit", "list"]);
  const crew = [w("ivy", "Ivy", "Submit Friday's listing to FutureTools and There's An AI For That", "board"), w("rex", "Rex", "Write the changelog for v0.4.14", "goal")];
  assert.equal(findDuplicate("Submit the Friday listing to FutureTools", "sage", crew)?.how, "same");
  assert.equal(findDuplicate("Submit the Friday listing to FutureTools", "sage", crew)?.work.name, "Ivy");
  assert.equal(findDuplicate("Write the changelog", "sage", crew)?.work.name, "Rex");
  assert.equal(findDuplicate("Write release notes for v0.4.14", "sage", crew)?.how, "unclear");
  assert.equal(findDuplicate("Benchmark the new runner on Windows", "sage", crew), null);
  assert.equal(findDuplicate("Write the changelog for v0.4.14", "rex", crew), null, "never its own work");
  assert.equal(findDuplicate("Check status", "sage", [w("ivy", "Ivy", "Check status of the deploy")])?.how, "unclear", "two words alone are a close call at most");
  assert.equal(findDuplicate("Fix #12", "sage", [w("ivy", "Ivy", "Look into o/r#12 crash", "board")]), null, "an issue number with no repository is no key");
  assert.equal(findDuplicate("Fix splashxmoon/friday-code#12", "sage", [w("ivy", "Ivy", "Answer https://github.com/splashxmoon/friday-code/issues/12", "board")])?.how, "same");
  assert.equal(findDuplicate("", "sage", crew), null);
});

test("two of the same in one list of tasks: the later folds into the first", () => {
  assert.equal(repeatsWithin(["Part a Change src/a.ts so prices round to the cent.", "Part b Change src/b.ts so prices round to the cent."]).size, 0, "each its own file: two pieces of work");
  assert.deepEqual([...repeatsWithin(["Submit to FutureTools", "Write the changelog", "Submitting FutureTools listing", "Fix #12"])], [[2, 0]]);
});

test("a mate's ask read as work, and the judge's word", () => {
  assert.equal(workLine("[Check-in] Check the downloads\nthen report"), "Check the downloads");
  assert.equal(workLine("[Friday] Woke you: a new issue\nmore"), "Woke you: a new issue");
  assert.ok(judgedSame("SAME"));
  assert.ok(!judgedSame("Different."));
});
