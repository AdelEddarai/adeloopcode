import assert from "node:assert/strict";
import { test } from "node:test";
import { batchEdits, storyEdits, type AdeCall } from "../src/ade.js";
import { EditNoter, NOTES_CAP, NotesBudget, noteJobs, notesPrompt, parseNotes } from "../src/edit-notes.js";

// The story diffs' notes from a small model (ADE frame 1; Arun, 2026-12-06: "smaller model"): batched per turn, capped, cached, and
// nothing at all when there is no cheap model or the answer is bad.

const edit = (i: number, path: string): AdeCall => ({ id: `e${i}`, name: "edit", args: { file_path: path, old_string: `a${i}`, new_string: `b${i}\nc${i}` } });
const batches = batchEdits(storyEdits([edit(1, "src/checkout/plan.ts"), edit(2, "server/a.ts"), ...Array.from({ length: 8 }, (_, k) => edit(10 + k, `pkg${k}/m${k}.ts`))]));

test("one call for a turn's edits, at most six, the diff within its cap", () => {
  const jobs = noteJobs(batches);
  assert.equal(jobs.length, NOTES_CAP.batches);
  assert.ok(jobs.reduce((n, j) => n + j.diff.length, 0) <= NOTES_CAP.chars + jobs.length * 2);
  const p = notesPrompt(jobs, "Add per-item checkout");
  assert.match(p, /The person asked: Add per-item checkout/);
  assert.match(p, /\[key e1\] src\/checkout\/plan\.ts \(1 hunk\)/);
});

test("the answer read by key, cut to size, only the hunks there are, junk ignored", () => {
  const jobs = noteJobs(batches.slice(0, 2));
  const got = parseNotes('Sure! {"edits":[{"key":"e1","title":"Seats now set the price","why":"Each seat past three adds the seat price.","hunks":["Was one number per plan.","extra"]},{"key":"nope","title":"x"},{"key":"e2","title":""}]}', jobs);
  assert.deepEqual(Object.keys(got), ["e1"]);
  assert.deepEqual(got.e1!.hunks, ["Was one number per plan."]);
  assert.deepEqual(parseNotes("not json", jobs), {});
});

test("cached per turn, capped per session an hour, nothing without a model or on a failed call", async () => {
  const jobs = noteJobs(batches.slice(0, 1));
  let calls = 0;
  const ask = async () => (calls++, '{"edits":[{"key":"e1","title":"Seats set the price","why":"w","hunks":["h"]}]}');
  const noter = new EditNoter(new NotesBudget(2));
  assert.equal((await noter.notes("s", "k1", jobs, ask)).e1!.title, "Seats set the price");
  await noter.notes("s", "k1", jobs, ask);
  assert.equal(calls, 1);
  await noter.notes("s", "k2", jobs, ask);
  assert.deepEqual(await noter.notes("s", "k3", jobs, ask), {});
  assert.equal(calls, 2);
  assert.deepEqual(await noter.notes("t", "k4", jobs, null), {});
  assert.deepEqual(await new EditNoter().notes("u", "k5", jobs, async () => { throw new Error("no model"); }), {});
});
