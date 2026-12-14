// The whiteboard's pure geometry (Whiteboard.tsx): bounds, hit-testing, moving, and fitting a
// drawing into the panel. The canvas drawing itself is exercised by hand in the app.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { wbBbox, wbFitView, wbHit, wbTranslate, type WbEl } from "../src/client/Whiteboard.js";

const css = readFileSync(new URL("../src/client/whiteboard.css", import.meta.url), "utf8");
const tsx = readFileSync(new URL("../src/client/Whiteboard.tsx", import.meta.url), "utf8");

const rect: WbEl = { id: "r", kind: "rect", x: 10, y: 20, w: 100, h: 50, color: "ink", width: 2 };
const stroke: WbEl = { id: "s", kind: "stroke", pts: [[0, 0], [40, 30]], color: "ink", width: 4 };

test("bounds: a rect is itself, a stroke grows by its width", () => {
  assert.deepEqual(wbBbox(rect), [10, 20, 110, 70]);
  assert.deepEqual(wbBbox(stroke), [-4, -4, 44, 34]);
  assert.deepEqual(wbBbox({ id: "t", kind: "text", x: 5, y: 20, text: "hi", color: "ink", size: 10 }), [5, 10, 17.4, 32.5]);
});

test("hit testing takes the topmost element, with padding", () => {
  const over: WbEl = { id: "o", kind: "rect", x: 50, y: 30, w: 100, h: 50, color: "ink", width: 2 };
  assert.equal(wbHit([rect, over], [60, 35])?.id, "o", "later (on top) wins");
  assert.equal(wbHit([rect, over], [15, 25])?.id, "r");
  assert.equal(wbHit([rect], [5, 15])?.id, "r", "pad reaches a little outside");
  assert.equal(wbHit([rect], [0, 0]), undefined);
});

test("translating moves every kind, originals untouched", () => {
  assert.deepEqual(wbTranslate(rect, 3, -2), { ...rect, x: 13, y: 18 });
  assert.deepEqual(wbTranslate(stroke, 10, 10).kind === "stroke" && (wbTranslate(stroke, 10, 10) as Extract<WbEl, { kind: "stroke" }>).pts, [[10, 10], [50, 40]]);
  const line: WbEl = { id: "l", kind: "arrow", x1: 0, y1: 0, x2: 9, y2: 9, color: "ink", width: 2 };
  assert.deepEqual(wbTranslate(line, 1, 2), { ...line, x1: 1, y1: 2, x2: 10, y2: 11 });
  assert.equal(rect.x, 10, "input not mutated");
});

test("fit centers the drawing and never enlarges past 2x", () => {
  const v = wbFitView([rect], 400, 300);
  assert.ok(v.s > 0 && v.s <= 2);
  const [x0, y0] = [rect.x * v.s + v.tx, rect.y * v.s + v.ty];
  assert.ok(Math.abs(x0 - (400 - rect.w * v.s) / 2) < 1, "centered horizontally");
  assert.ok(Math.abs(y0 - (300 - rect.h * v.s) / 2) < 1, "centered vertically");
  assert.deepEqual(wbFitView([], 400, 300), { s: 1, tx: 0, ty: 0 });
  const tiny = wbFitView([{ ...rect, w: 4, h: 4 }], 400, 300);
  assert.equal(tiny.s, 2, "capped at 2x");
});

test("board chrome is namespaced wbd- so the app's own .wb-* rules (work.css) cannot restyle it", () => {
  const classes = new Set(
    [...tsx.matchAll(/className=(?:"([^"]+)"|\{`([^`]+)`\})/g)].flatMap((m) => (m[1] ?? m[2] ?? "").split(/[^a-z0-9-]+/i).filter((c) => c.startsWith("wbd"))),
  );
  assert.ok(classes.size > 10, `found ${classes.size} wbd classes`);
  for (const c of classes) assert.ok(css.includes(`.${c}`) || c === "wbd", `style missing for .${c}`);
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!/\.wb[- ,{:]/.test(bare), "whiteboard.css must not define .wb-* selectors (they collide with work.css)");
  assert.ok(!/\bclassName=(?:"|\{`?)wb[- "]/.test(tsx), "Whiteboard.tsx must not use wb-* classes");
});

test("board layout reacts to its own pane width (container queries), not just the window", () => {
  assert.ok(css.includes("@container wbd"), "container queries on the board's root");
  assert.ok(!/@media\s*\(max-width/.test(css), "no window-width media queries for board chrome");
  assert.ok(css.includes("container: wbd / inline-size"));
});

test("colour & stroke bar sits along the top edge, not floating mid-board", () => {
  const block = css.match(/\.wbd-opts\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.ok(block, ".wbd-opts rule exists");
  assert.match(block, /top:\s*12px/, "anchored to the top");
  assert.ok(!/top:\s*50%/.test(block) && !/translateY\(-50%\)/.test(block), "not vertically centred mid-board");
});
