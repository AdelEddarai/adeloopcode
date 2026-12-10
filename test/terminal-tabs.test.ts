import assert from "node:assert/strict";
import test from "node:test";

/** A session's terminal tabs are kept until they are closed, and what was kept is read back carefully. */

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const { savedTabs, saveTabs, splitPane, dropPane, paneIdsOf, paneRects } = await import("../src/client/Terminal.js");

test("a session's tabs come back as they were left, which one showing included", () => {
  saveTabs("s1", ["ta-0", "tb-1"], 1);
  assert.deepEqual(savedTabs("s1"), { ids: ["ta-0", "tb-1"], at: 1 });
  assert.equal(savedTabs("s2"), null, "another session's are its own");
});

test("what was kept is read back carefully: bad ids dropped, the showing one kept in range, junk ignored", () => {
  store.set("friday.terms.s3", JSON.stringify({ ids: ["ok-1", 7, "bad id!", "ok-2"], at: 9 }));
  assert.deepEqual(savedTabs("s3"), { ids: ["ok-1", "ok-2"], at: 1 });
  store.set("friday.terms.s4", "{not json");
  assert.equal(savedTabs("s4"), null);
  store.set("friday.terms.s5", JSON.stringify({ ids: [] }));
  assert.equal(savedTabs("s5"), null, "no tabs is no record: the panel starts one");
});

test("a terminal splits inside its tab, right or down, each part a shell of its own; a part closed gives its room back", () => {
  // Right of the first, then under the new one: a row of the first and a column.
  let p = splitPane({ id: "t1" }, "t1", "row", "t2");
  assert.deepEqual(p, { dir: "row", kids: [{ id: "t1" }, { id: "t2" }] });
  p = splitPane(p, "t2", "col", "t3");
  assert.deepEqual(p, { dir: "row", kids: [{ id: "t1" }, { dir: "col", kids: [{ id: "t2" }, { id: "t3" }] }] });
  // Right again of the first: beside it in the same row, not a row inside a row.
  p = splitPane(p, "t1", "row", "t4");
  assert.deepEqual(paneIdsOf(p), ["t1", "t4", "t2", "t3"]);
  assert.equal((p as { kids: unknown[] }).kids.length, 3);
  // Closing folds a column of one back into its row; the last part can't be closed from here.
  p = dropPane(p, "t3")!;
  assert.deepEqual(p, { dir: "row", kids: [{ id: "t1" }, { id: "t4" }, { id: "t2" }] });
  assert.deepEqual(dropPane(dropPane(p, "t4")!, "t2"), { id: "t1" });
  assert.equal(dropPane({ id: "t1" }, "t1"), null);
  // Where each part sits: a row's parts share its width, a column's its height, all of them the tab's whole room.
  assert.deepEqual(paneRects({ dir: "row", kids: [{ id: "t1" }, { dir: "col", kids: [{ id: "t2" }, { id: "t3" }] }] }), [
    { id: "t1", x: 0, y: 0, w: 0.5, h: 1 },
    { id: "t2", x: 0.5, y: 0, w: 0.5, h: 0.5 },
    { id: "t3", x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
  ]);
});
