import assert from "node:assert/strict";
import { test } from "node:test";
import { canvasFrom } from "../src/artifact-model.js";
import { isCut, partialJson } from "../src/partial-json.js";

const read = (s: string) => partialJson(s).value;

test("whole JSON reads as JSON.parse does, and says it is done", () => {
  for (const s of ['{"a":1,"b":[true,false,null],"c":{"d":"e\\n\\u00e9"}}', "[]", "{}", '"x"', "[-1.5e3]", " [1, 2 ,3 ] "]) {
    const r = partialJson(s);
    assert.deepEqual(r.value, JSON.parse(s), s);
    assert.equal(r.done, true, s);
  }
});

test("a string cut off is kept as far as it has come; a half escape is dropped", () => {
  assert.deepEqual(read('{"text":"Lands on th'), { text: "Lands on th" });
  assert.deepEqual(read('{"text":"line\\'), { text: "line" });
  assert.deepEqual(read('{"text":"caf\\u00'), { text: "caf" });
  assert.deepEqual(read('{"text":"a\\"b'), { text: 'a"b' });
  assert.equal(partialJson('"abc').done, false);
});

test("a number or word cut off at the end is left out, so nothing jumps", () => {
  assert.deepEqual(read('{"x":12'), {});
  assert.deepEqual(read('{"x":12,"y":4'), { x: 12 });
  assert.deepEqual(read('{"x":1.'), {});
  assert.deepEqual(read('{"ok":tru'), {});
  assert.deepEqual(read('{"ok":true'), { ok: true });
  assert.deepEqual(read("[1,2,3"), [1, 2]);
});

test("a key with no value yet is left out", () => {
  assert.deepEqual(read('{"a":1,"b'), { a: 1 });
  assert.deepEqual(read('{"a":1,"b"'), { a: 1 });
  assert.deepEqual(read('{"a":1,"b":'), { a: 1 });
  assert.deepEqual(read('{"a":1,'), { a: 1 });
  assert.equal(read(""), undefined);
  assert.equal(read("   "), undefined);
});

test("open objects and arrays are marked cut; closed ones are not", () => {
  const v = read('{"items":[{"id":"a","x":1},{"id":"b","x":') as { items: object[] };
  assert.equal(isCut(v), true);
  assert.equal(isCut(v.items), true);
  assert.equal(isCut(v.items[0]), false);
  assert.equal(isCut(v.items[1]), true);
  assert.deepEqual(v.items[1], { id: "b" });
  assert.equal(isCut(read('{"a":[1]}')), false);
});

test("what isn't JSON from some point on ends the reading there, with what came before", () => {
  assert.deepEqual(read('{"a":1,"b":2 oops "c":3}'), { a: 1, b: 2 });
  assert.deepEqual(read('[1,2,}'), [1, 2]);
  assert.deepEqual(read('{"a":"x"} trailing'), { a: "x" });
  assert.equal(read("nope"), undefined);
});

test("reads a value from an offset (a field inside a call's arguments)", () => {
  const s = '{"title":"T","chart":{"x":"Week","y":["Signups","Vis';
  const at = s.indexOf('"chart":') + 8;
  assert.deepEqual(partialJson(s, at).value, { x: "Week", y: ["Signups", "Vis"] });
});

test("every prefix of a canvas reads without throwing, items appearing one after another", () => {
  const doc = { items: [{ id: "s1", type: "step", x: 60, y: 30, w: 320, text: "Lands on the page", sub: "62% go on" }, { id: "s2", type: "step", x: 60, y: 140, text: "Clicks Get started" }, { id: "n1", type: "note", x: 530, y: 210, text: "Calm, like a Monday morning.", color: "yellow" }], links: [{ from: "s1", to: "s2", label: "then" }] };
  const json = JSON.stringify(doc);
  let most = 0;
  for (let n = 0; n <= json.length; n++) {
    const c = canvasFrom(read(json.slice(0, n)), { live: true });
    if (!c) continue;
    // Items only ever come (none flickers out), and none without its place.
    assert.ok(c.items.length >= most, `${n}: ${c.items.length} after ${most}`);
    for (const it of c.items) assert.ok(Number.isFinite(it.x) && Number.isFinite(it.y), `${n}: ${JSON.stringify(it)}`);
    most = Math.max(most, c.items.length);
  }
  assert.deepEqual(canvasFrom(read(json), { live: true }), canvasFrom(JSON.parse(json)));
  // Half way through the second item: the first whole, the second only once it has its place.
  const mid = json.slice(0, json.indexOf('"Clicks') + 5);
  const c = canvasFrom(read(mid), { live: true })!;
  assert.equal(c.items.length, 2);
  assert.equal(c.items[1]!.text, "Clic");
  assert.equal(c.links.length, 0);
  const early = json.slice(0, json.indexOf('"y":140'));
  assert.equal(canvasFrom(read(early), { live: true })!.items.length, 1);
});
