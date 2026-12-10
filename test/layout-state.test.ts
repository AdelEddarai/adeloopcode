import assert from "node:assert/strict";
import test from "node:test";
import * as L from "../src/client/tab-layout.js";
import { applyPreset, autoPreset, DEFAULT_PREFS, dockedWidth, fitPreset, fits, focusedIndex, focusPane, lastPreset, loadPrefs, MAX_PANES, paneGroups, panes, parsePrefs, presetOf, PRESETS, samePlacement, savePrefs, sideGroups, slotsOf, swapGroups, type Stores } from "../src/client/layout-state.js";

/** The split's layouts (layout-state.ts; Arun, 2026-12-06: "split to be able to handle like 4 threads in view"): pure, over tab-layout. */
const SID = "s1";

/** This thread, the Thread tab beside it, and three other threads opened beside: four threads in view. */
function four(card = 600): L.Layout {
  let l = L.withCard(L.initial(SID), card);
  for (const s of ["s2", "s3", "s4"]) l = L.openAt(l, { sid: s, invite: `i${s}` }, paneGroups(l).at(-1)!, { side: "right" });
  return l;
}
const shown = (l: L.Layout) => paneGroups(l).map((g) => l.groups[g]!.tabs.map((t) => t.id));

test("up to four threads in view; the side views are a group of their own", () => {
  const l = four();
  assert.equal(panes(l).length, MAX_PANES);
  assert.deepEqual(sideGroups(l).map((g) => l.groups[g]!.tabs[0]!.id), [L.CARD_ID]);
});

test("each preset: its shape, each thread in a group of its own, the side views docked to the right at their width", () => {
  const l = four();
  const grid = applyPreset(l, "grid", { sideW: 300 });
  assert.equal(paneGroups(grid).length, 4);
  assert.ok(shown(grid).every((tabs) => tabs.length === 1), "one thread a group");
  // Root: the threads, then the side views at 300px; the threads two rows of two.
  const r = grid.root as Extract<L.Node, { dir: unknown }>;
  assert.equal(r.dir, "row");
  assert.deepEqual(r.px, [0, 300]);
  const t = r.kids[0] as Extract<L.Node, { dir: unknown }>;
  assert.equal(t.dir, "col");
  assert.deepEqual(t.kids.map((k) => ("dir" in k ? k.dir : "g")), ["row", "row"]);
  // The threads in the order they were.
  assert.deepEqual(panes(grid), panes(l));

  const main2 = applyPreset(l, "main2");
  const m = (main2.root as Extract<L.Node, { dir: unknown }>).kids[0] as Extract<L.Node, { dir: unknown }>;
  assert.equal(m.dir, "row");
  assert.deepEqual(m.sizes, [60, 40]);
  // Three places: the fourth thread is a tab of the last.
  assert.equal(paneGroups(main2).length, 3);
  assert.deepEqual(shown(main2)[2], ["chat:s3", "chat:s4"]);

  const cols3 = applyPreset(l, "cols3");
  assert.equal(paneGroups(cols3).length, 3);
  const rows = applyPreset(l, "rows");
  assert.equal(((rows.root as Extract<L.Node, { dir: unknown }>).kids[0] as Extract<L.Node, { dir: unknown }>).dir, "col");
  const single = applyPreset(l, "single");
  assert.deepEqual(shown(single), [["thread:s1", "chat:s2", "chat:s3", "chat:s4"]]);
  assert.equal(L.groupOrder(single.root).length, 2, "one group of threads and the side views");
  // The layout given is never changed.
  assert.equal(panes(l).length, 4);
  assert.equal(L.groupOrder(l.root).length, 5);
});

test("a preset read back from the shape; moved by hand it is none", () => {
  const l = four();
  for (const p of PRESETS) {
    const n = applyPreset(l, p, { sideW: 320 });
    // Single, two columns and the rest of fewer places than threads read as themselves; the grid and rows of four likewise.
    assert.equal(presetOf(n), p, `${p} reads back`);
  }
  const custom = L.moveToEdge(applyPreset(l, "cols2"), "chat:s3", L.threadGroup(applyPreset(l, "cols2"))!.id, "down");
  assert.equal(presetOf(custom), null);
});

test("the same preset applied again changes nothing", () => {
  const g = applyPreset(four(), "grid", { sideW: 300 });
  assert.ok(samePlacement(applyPreset(g, "grid", { sideW: 300 }), g));
  assert.ok(!samePlacement(applyPreset(g, "cols2"), g));
});

test("the side views keep the width they were dragged to, narrowed only to leave the panes their room", () => {
  const g = applyPreset(four(), "grid", { sideW: 420 });
  assert.equal(dockedWidth(g), 420);
  const dragged = { ...g, root: { ...(g.root as Extract<L.Node, { dir: unknown }>), px: [0, 300] } } as L.Layout;
  assert.equal(dockedWidth(applyPreset(dragged, "cols3", { sideW: 420 })), 300, "kept where it was put");
  assert.equal(dockedWidth(applyPreset(g, "cols3", { sideW: 280 })), 280, "narrowed to fit");
});

test("pinned: the side views as the grid's last pane, not a column beside it", () => {
  const p = applyPreset(four(), "grid", { pinned: true });
  assert.equal(dockedWidth(p), 0);
  const order = L.groupOrder(p.root);
  assert.equal(order.length, 4, "four places: three threads' and the side views'");
  assert.equal(p.groups[order[3]!]!.tabs[0]!.id, L.CARD_ID);
  // The fourth thread waits as a tab of the third place.
  assert.deepEqual(p.groups[order[2]!]!.tabs.map((t) => t.id), ["chat:s3", "chat:s4"]);
});

test("fits: 320px a pane across, 240px stacked; a window too small drops to the nearest preset that fits", () => {
  assert.equal(fits("cols3", 4, 960, 600), true);
  assert.equal(fits("cols3", 4, 959, 600), false);
  assert.equal(fits("grid", 4, 640, 480), true);
  assert.equal(fits("grid", 4, 640, 479), false);
  assert.equal(fits("rows", 4, 400, 960), true);
  assert.equal(fits("rows", 4, 400, 900), false);
  // Fewer threads than places: as many as there are.
  assert.equal(fits("cols3", 2, 640, 300), true);
  assert.equal(fitPreset("cols3", 4, 700, 800), "main2");
  assert.equal(fitPreset("cols3", 4, 700, 400), "cols2");
  assert.equal(fitPreset("grid", 4, 700, 400), "cols2");
  assert.equal(fitPreset("rows", 4, 1400, 900), "grid");
  assert.equal(fitPreset("grid", 4, 500, 900), "single");
  assert.equal(fitPreset("grid", 4, 200, 900), "single", "Single always, as one pane at a time");
  assert.equal(fitPreset("grid", 4, 1200, 900), "grid");
});

test("a preset for this many threads: side by side up to three, then the grid, as the window allows", () => {
  assert.deepEqual([1, 2, 3, 4].map((n) => autoPreset(n)), ["single", "cols2", "cols3", "grid"]);
  assert.equal(autoPreset(3, 800, 900), "main2");
  assert.equal(slotsOf("main2"), 3);
});

test("⌘1 to ⌘4: the thread at that place brought forward with the keyboard, in a stack of tabs too", () => {
  const g = applyPreset(four(), "grid");
  const third = focusPane(g, 3);
  assert.equal(focusedIndex(third), 3);
  assert.equal(L.findTab(third, "chat:s3") && third.groups[third.focus]!.active, "chat:s3");
  assert.equal(focusPane(g, 9), g, "no fifth place");
  const single = applyPreset(four(), "single");
  const back = focusPane(single, 2);
  assert.equal(back.groups[back.focus]!.active, "chat:s2", "a tab behind brought to the front");
  // The keyboard in the side views: no place.
  assert.equal(focusedIndex(L.focusGroup(g, sideGroups(g)[0]!)), 0);
});

test("the thread with the keyboard keeps it through a preset change", () => {
  const g = focusPane(applyPreset(four(), "grid"), 4);
  const c = applyPreset(g, "cols2");
  assert.equal(c.groups[c.focus]!.active, "chat:s4", "in front of the last place, where it went as a tab");
});

test("two panes trade places; nothing else moves", () => {
  const g = applyPreset(four(), "grid");
  const [a, b, c] = paneGroups(g);
  const s = swapGroups(g, a!, c!);
  assert.deepEqual(paneGroups(s).slice(0, 3), [c, b, a]);
  assert.equal(swapGroups(g, a!, a!), g);
  assert.equal(swapGroups(g, a!, "g99"), g);
});

test("kept per thread and per window: this window's choice first, then any window's; junk reads as nothing chosen", () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string | null) => void (v === null ? m.delete(k) : m.set(k, v)), m };
  };
  const win = mem();
  const all = mem();
  const s: Stores = { win, all };
  assert.deepEqual(loadPrefs(SID, s), DEFAULT_PREFS);
  savePrefs(SID, { preset: "grid", pinned: true }, s);
  assert.deepEqual(loadPrefs(SID, s), { preset: "grid", pinned: true });
  assert.equal(lastPreset(s), "grid");
  // Another window: reads what any window kept, then keeps its own.
  const other: Stores = { win: mem(), all };
  assert.deepEqual(loadPrefs(SID, other), { preset: "grid", pinned: true });
  savePrefs(SID, { preset: "cols2", pinned: false }, other);
  assert.deepEqual(loadPrefs(SID, s), { preset: "grid", pinned: true }, "this window keeps its own");
  // Nothing chosen keeps nothing.
  savePrefs(SID, DEFAULT_PREFS, s);
  assert.equal(win.m.size, 0);
  assert.equal(parsePrefs("{"), null);
  assert.equal(parsePrefs(JSON.stringify({ preset: "spiral" })), null);
  assert.deepEqual(parsePrefs(JSON.stringify({ preset: "rows", pinned: "yes" })), { preset: "rows", pinned: false });
  // Storage that throws: nothing chosen.
  const bad: Stores = { win: { get: () => { throw new Error("denied"); }, set: () => { throw new Error("denied"); } }, all: { get: () => { throw new Error("denied"); }, set: () => { throw new Error("denied"); } } };
  assert.deepEqual(loadPrefs(SID, bad), DEFAULT_PREFS);
  savePrefs(SID, { preset: "grid", pinned: false }, bad);
  assert.equal(lastPreset(bad), null);
});

test("a stored layout of four threads reads back with all of them", () => {
  const g = applyPreset(four(), "grid", { sideW: 300 });
  let kept = "";
  L.save(SID, g, (_k, v) => void (kept = v ?? ""));
  const back = L.parse(kept, SID)!;
  assert.deepEqual(panes(back), panes(g));
  assert.ok(samePlacement(back, g));
});
