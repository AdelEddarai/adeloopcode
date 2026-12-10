import { test } from "node:test";
import assert from "node:assert/strict";
import { artifactsOfReply, presenceOfCall } from "../src/artifact-presence.js";

// Stored tool calls are cut at 8,000 characters: an app or canvas made whole never parses as JSON (Arun, 2026-12-07: no card in
// the chat for "Edge work board and log").
test("a made artifact whose stored call was cut still finds its card", () => {
  const whole = JSON.stringify({ kind: "app", title: "Edge work board and log", content: "<!doctype html>" + "x".repeat(9000) });
  const call = { id: "toolu_1", name: "mcp__friday__make_artifact", arguments: whole.slice(0, 8000) };
  assert.deepEqual(presenceOfCall(call), { ref: "Edge work board and log", act: "make" });
  assert.deepEqual(artifactsOfReply([call], () => false), [{ ref: "Edge work board and log", act: "make" }]);
  const edit = { id: "toolu_2", name: "edit_artifact", arguments: JSON.stringify({ artifact: "edge-work-tracker-06a6e2a3", edits: [{ find: "y".repeat(9000), replace: "z" }] }).slice(0, 8000) };
  assert.equal(presenceOfCall(edit)?.ref, "edge-work-tracker-06a6e2a3");
  assert.equal(presenceOfCall({ name: "make_artifact", arguments: '{"kind":"doc","content":"no title' }), null);
});
