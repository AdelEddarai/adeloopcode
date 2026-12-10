import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceHtml, landed, landedCanvas, visibleWords, withDraftParts } from "../src/live-draft.js";
import { artifactDraft } from "../src/step-words.js";

test("a change lands on a copy: the edits written whole, then the one under way as far as it has come", () => {
  const body = "<h1>Your team, briefed</h1><p>Team $15</p>";
  assert.equal(landed(body, { act: "edit", ref: "P", find: "<h1>Your team, briefed</h1>", replace: "<h1>Your whole", open: true }), "<h1>Your whole<p>Team $15</p>");
  // A page's: the tags it left open closed, so the rest isn't swallowed by its heading.
  assert.equal(landed(body, { act: "edit", ref: "P", find: "<h1>Your team, briefed</h1>", replace: "<h1>Your whole", open: true }, { html: true }), "<h1>Your whole</h1><p>Team $15</p>");
  assert.equal(landed(body, { act: "edit", ref: "P", find: "$15", replace: "$19", open: false, edits: [{ find: "Your team", replace: "Everyone" }] }), "<h1>Everyone, briefed</h1><p>Team $19</p>");
  // Only once whole, where a half-written replacement wouldn't read (a canvas's JSON).
  assert.equal(landed(body, { act: "edit", ref: "P", find: "$15", replace: "$1", open: true }, { whole: true }), null);
  assert.equal(landed(body, { act: "edit", ref: "P", find: "not there", replace: "x" }), null);
  assert.equal(landed(body, { act: "edit", ref: "P", content: "<h1>New" }), "<h1>New");
});

test("balanceHtml drops a tag cut in half and closes what is open, innermost first", () => {
  assert.equal(balanceHtml("<section><h1>Hi <b>the"), "<section><h1>Hi <b>the</b></h1></section>");
  assert.equal(balanceHtml('<div class="a"><img src="x"><br>ok</div><p cla'), '<div class="a"><img src="x"><br>ok</div>');
  assert.equal(balanceHtml("plain"), "plain");
  assert.equal(visibleWords("<h1>Your <b>whole</b> team</h1><style>h1{}</style>"), "Your whole team");
});

test("a canvas with a change landed: what changed marked, a redraw's missing items faint, the pointer on the last", () => {
  const body = JSON.stringify({ items: [{ id: "a", type: "step", x: 0, y: 0, text: "One" }, { id: "b", type: "step", x: 0, y: 100, text: "Two" }], links: [{ from: "a", to: "b" }] });
  const edit = landedCanvas(body, { act: "edit", ref: "C", find: '"text":"Two"', replace: '"text":"Two, now"', open: false })!;
  assert.deepEqual([...edit.changed], ["b"]);
  assert.equal(edit.newest, "b");
  assert.equal(landedCanvas(body, { act: "edit", ref: "C", find: '"text":"Two"', replace: '"text":"Tw', open: true }), null, "not until whole");
  const redraw = landedCanvas(body, { act: "edit", ref: "C", content: '{"items":[{"id":"a","type":"step","x":0,"y":0,"text":"One"},{"id":"c","type":"note","x":200,"y":0,"text":"New no' })!;
  assert.deepEqual([...redraw.ghosts], ["b"]);
  assert.deepEqual([...redraw.changed], ["c"]);
  assert.equal(redraw.doc.items.find((i) => i.id === "c")!.text, "New no");
});

test("between two edits (the next passage not quoted whole yet), the ones written so far stay landed", () => {
  const partial = '{"artifact":"P","edits":[{"find":"$15","replace":"$19"},{"find":"Your te';
  const d = withDraftParts(artifactDraft("edit_artifact", partial), partial)!;
  assert.equal(d.find, undefined);
  assert.deepEqual(d.edits, [{ find: "$15", replace: "$19" }]);
  assert.equal(landed("<h1>Your team</h1><p>$15</p>", d), "<h1>Your team</h1><p>$19</p>");
});
