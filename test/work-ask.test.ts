// A question or edit asked from Work shows as the person's words in the chat, with which artifact and passage under them; the
// line written for the mate (app.ts, act "ask") is never shown (Arun, 2026-11-30: "verify before we tag and release").
import assert from "node:assert/strict";
import { test } from "node:test";
import { workAskOf } from "../src/client/work-ask.js";

test("a Work ask splits into the person's words, the artifact and the passage", () => {
  assert.deepEqual(workAskOf(`About your question "Team price": $19.\n\n[In "Pricing" in Work, about: "$15". Read it, then change it with edit_artifact or answer with note_artifact.]`), { text: `About your question "Team price": $19.`, title: "Pricing", quote: "$15" });
  assert.deepEqual(workAskOf(`Make it shorter\n\n[In "Launch brief" in Work. Read it, then change it with edit_artifact or answer with note_artifact (reply: 5d74d78b).]`), { text: "Make it shorter", title: "Launch brief", quote: "" });
  assert.equal(workAskOf("Just a message [In brackets]"), null);
  assert.equal(workAskOf('Quoting it myself: [In "X" in Work. Read it, then change it with edit_artifact or answer with note_artifact.] and more'), null, "only at the end, after a blank line");
});
