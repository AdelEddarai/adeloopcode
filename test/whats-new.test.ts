import assert from "node:assert/strict";
import { test } from "node:test";
import { WHATS_NEW, notesUrl, releaseOf, whatsNewDue } from "../src/client/whats-new.js";

test("What's new shows after an update until it is put away, and never to a fresh install", () => {
  const due = (p: Partial<Parameters<typeof whatsNewDue>[0]>) => whatsNewDue({ notes: "0.4.9", running: "0.4.9", first: "0.4.8", shown: [null, null], ...p });
  assert.equal(due({}), true, "data that first ran 0.4.8, now on 0.4.9");
  assert.equal(due({ first: "older" }), true, "data from before the first release was kept");
  assert.equal(due({ shown: ["0.4.9", null] }), false, "put away, kept beside the data: never again, whatever the page's storage says");
  assert.equal(due({ shown: [null, "0.4.9"] }), false, "put away in this page");
  assert.equal(due({ shown: ["0.4.8", "0.4.8"] }), true, "the last release's notes put away say nothing about these");
  assert.equal(due({ first: "0.4.9" }), false, "a fresh install of this release: the welcome, not its notes");
  assert.equal(due({ first: null }), false, "nothing known of the data: nothing shown");
  assert.equal(due({ running: "0.5.0" }), false, "notes left from an older release are never shown on a newer one");
  assert.equal(due({ running: "0.4.8" }), false, "nor newer notes on an older version");
  assert.equal(due({ running: "0.4.9-mine.202612011923" }), true, "a personal build counts by its release");
  assert.equal(due({ running: "0.4.9-mine.202612011930", first: "0.4.9" }), false, "a rebuild of a fresh install's release isn't an update");
  assert.equal(due({ running: "" }), false, "version unknown: nothing");
  // Starting again and again changes nothing until it is put away: nothing is written as Friday merely starts.
  for (let i = 0; i < 3; i++) assert.equal(due({}), true);
  assert.equal(releaseOf("v0.2.10-mine.1"), "0.2.10");
});

test("what the sheet goes by is kept beside the data: the release it first ran, made once, and the notes put away", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { keepWhatsNew, keptShown, readKept } = await import("../src/local/whats-new-keep.js");
  const dir = mkdtempSync(path.join(tmpdir(), "wn-"));
  try {
    const fresh = path.join(dir, "fresh.json");
    assert.deepEqual(keepWhatsNew(fresh, "0.4.9", false), { first: "0.4.9", shown: null }, "a fresh install: its own release");
    assert.deepEqual(keepWhatsNew(fresh, "0.5.0", true), { first: "0.4.9", shown: null }, "made once: a later start leaves it");
    const old = path.join(dir, "old.json");
    assert.deepEqual(keepWhatsNew(old, "0.4.9-mine.1", true), { first: "older", shown: null }, "data that was here already ran an earlier release");
    assert.deepEqual(keptShown(old, "0.4.9"), { first: "older", shown: "0.4.9" });
    assert.deepEqual(readKept(old), { first: "older", shown: "0.4.9" });
    assert.equal(keptShown(path.join(dir, "none.json"), "0.4.9"), null, "nothing kept, nothing made up");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the notes fit the sheet", () => {
  assert.match(WHATS_NEW.version, /^\d+\.\d+\.\d+$/);
  const { items, bento } = WHATS_NEW;
  assert.ok(items || bento, "four changes, or a bento");
  if (items) {
    assert.ok(items.length >= 1 && items.length <= 4);
    for (const it of items) assert.ok(it.title.length <= 26, `"${it.title}" fits on one line in half the sheet`);
  }
  if (bento) {
    // The tiles' grid: one wide, then two, then three (whats-new-bento.css); each title and line on one line of its tile.
    assert.ok(bento.tiles.length >= 3 && bento.tiles.length <= 5);
    assert.equal(new Set(bento.tiles.map((t) => t.art)).size, bento.tiles.length, "no drawing twice");
    for (const t of bento.tiles.slice(1)) assert.ok(t.title.length <= 30 && t.line.length <= 38, `"${t.title}" fits its tile`);
    assert.ok(bento.also.length <= 4);
  }
  assert.equal(notesUrl("0.2.10"), "https://github.com/splashxmoon/friday-code/releases/tag/v0.2.10");
});
