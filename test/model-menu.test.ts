// The model menu's arithmetic and facts (client/model-menu-fit.ts, model-meta.ts, model-label.ts; Arun, 2026-12-06: "looks good but
// try to cap the height...."): never taller than 420 or the room above the box less 16, with the list the only part that gives way;
// placed on its chip's left edge and kept 8px inside the window; keys that set effort only while nothing is typed; and what each
// model's row says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fitMenu, keyWords, MAIN_ROWS, matches, MENU, menuKey, placeMenu } from "../src/client/model-menu-fit.js";
import { defaultLabel, modelLabel } from "../src/model-label.js";
import { LIMIT_WORDS, modelMeta, toolName } from "../src/model-meta.js";
import { ENGINE_MODEL_INFO } from "../src/types.js";

test("the whole menu fits 420 with Default, five main models, More models and three settings", () => {
  assert.equal(MAIN_ROWS, 5);
  const full = fitMenu({ room: 2000, rows: 1 + MAIN_ROWS + 1, settings: 3 });
  assert.equal(full.max, 420, "capped at 420 whatever the room");
  assert.equal(full.scrolls, false, "nothing scrolls with room to spare");
  // The natural height: borders, header, list (rows and padding), settings (rows, padding, rule), footer and its rule.
  const natural = 2 + MENU.head + (7 * MENU.row + 2 * MENU.pad) + (3 * MENU.setting + 2 * MENU.pad + 1) + MENU.foot + 1;
  assert.ok(natural <= 420, `the menu's own height: ${natural}`);
});

test("short of room, only the list gives way, and it never goes under two rows", () => {
  const f = fitMenu({ room: 330, rows: 7, settings: 3 });
  assert.equal(f.max, 314, "the room above the box less 16");
  assert.equal(f.scrolls, true);
  const fixed = 2 + MENU.head + 3 * MENU.setting + 2 * MENU.pad + 1 + MENU.foot + 1;
  assert.equal(f.list, f.max - fixed, "the list gets what the fixed parts leave");
  const tiny = fitMenu({ room: 120, rows: 7, settings: 3 });
  assert.equal(tiny.list, 2 * MENU.row + 2 * MENU.pad, "at least two rows of list");
  // Searching: no settings, the search line instead.
  const search = fitMenu({ room: 2000, rows: 3, settings: 0, search: true });
  assert.equal(search.scrolls, false);
  // Group labels (your own models) count at their own height.
  assert.equal(fitMenu({ room: 400, rows: 6, groups: 6, settings: 3 }).scrolls, true);
});

test("placed on its chip's left edge, 8px above the box, kept 8px inside the window", () => {
  const view = { width: 1440, height: 900 };
  assert.deepEqual(placeMenu({ left: 560 }, { top: 790 }, view), { left: 560, bottom: 118, width: 360 });
  // Near the right edge: pulled in so its right edge is 8px inside.
  assert.equal(placeMenu({ left: 1300 }, { top: 790 }, view).left, 1440 - 8 - 360);
  // At 420: 360 wide, lined up with the window's right edge rather than the chip.
  const narrow = placeMenu({ left: 120 }, { top: 760 }, { width: 420, height: 860 });
  assert.equal(narrow.left, 52);
  assert.equal(narrow.left + narrow.width, 412);
  // Narrower than the menu: as wide as the window less 8px each side.
  const tiny = placeMenu({ left: 40 }, { top: 500 }, { width: 320, height: 600 });
  assert.deepEqual([tiny.left, tiny.width], [8, 304]);
});

test("keys: digits set the effort only while nothing is typed, ⌥1–3 the access by key code, Esc steps back one level", () => {
  const at = { query: "", sub: false, efforts: 6, access: 3 };
  assert.deepEqual(menuKey({ key: "3", code: "Digit3" }, at), { do: "effort", at: 3 });
  assert.deepEqual(menuKey({ key: "0", code: "Digit0" }, at), { do: "effort", at: 0 }, "0 is Auto");
  assert.equal(menuKey({ key: "6", code: "Digit6" }, at), null, "past Max: nothing");
  assert.deepEqual(menuKey({ key: "6", code: "Digit6" }, { ...at, efforts: 7 }), { do: "effort", at: 6 }, "Codex's Ultra");
  assert.deepEqual(menuKey({ key: "5", code: "Digit5" }, { ...at, query: "sonnet " }), { do: "type", text: "5" }, "typing: digits search ('5.5')");
  // ⌥1 types "¡" on a Mac: read from the key's code.
  assert.deepEqual(menuKey({ key: "¡", code: "Digit1", altKey: true }, at), { do: "access", at: 0 });
  assert.deepEqual(menuKey({ key: "3", code: "Digit3", altKey: true }, at), { do: "access", at: 2 });
  assert.equal(menuKey({ key: "4", code: "Digit4", altKey: true }, at), null);
  assert.equal(menuKey({ key: "j", code: "KeyJ", metaKey: true }, at), null, "⌘J is the box's");
  assert.deepEqual(menuKey({ key: "s" }, at), { do: "type", text: "s" });
  assert.equal(menuKey({ key: " " }, at), null, "a space starts nothing");
  assert.deepEqual(menuKey({ key: " " }, { ...at, query: "gpt" }), { do: "type", text: " " });
  assert.deepEqual(menuKey({ key: "Escape" }, { ...at, query: "son", sub: true }), { do: "clear" }, "the search first");
  assert.deepEqual(menuKey({ key: "Escape" }, { ...at, sub: true }), { do: "back" }, "then out of More models");
  assert.deepEqual(menuKey({ key: "Escape" }, at), { do: "close" }, "then closed");
  assert.deepEqual(menuKey({ key: "ArrowRight" }, { ...at, onMore: true }), { do: "open-more" });
  assert.equal(menuKey({ key: "ArrowRight" }, at), null);
  assert.deepEqual(menuKey({ key: "ArrowLeft" }, { ...at, sub: true }), { do: "back" });
  assert.deepEqual(menuKey({ key: "Backspace" }, { ...at, query: "so" }), { do: "erase" });
  assert.deepEqual(menuKey({ key: "Backspace" }, { ...at, sub: true }), { do: "back" });
  assert.deepEqual(menuKey({ key: "ArrowDown" }, at), { do: "move", by: 1 });
  assert.deepEqual(menuKey({ key: "Enter" }, at), { do: "pick" });
});

test("a search keeps rows whose name or own id has every word", () => {
  assert.ok(matches("son", { label: "Sonnet 5.5", id: "sonnet" }));
  assert.ok(matches("4-6", { label: "Sonnet 4.6", id: "claude-sonnet-4-6" }), "by the tool's own id");
  assert.ok(matches("opus 4", { label: "Opus 4.8", id: "claude-opus-4-8" }));
  assert.ok(!matches("opus 5.5", { label: "Opus 4.8", id: "claude-opus-4-8" }));
});

test("keys as this computer writes them: ⌘ and ⌥ on a Mac, Ctrl and Alt on Windows and Linux", () => {
  assert.deepEqual(keyWords(true), { mod: "⌘", alt: "⌥" });
  assert.deepEqual(keyWords(false), { mod: "Ctrl+", alt: "Alt+" }, "Ctrl+J, Alt+1–3");
});

test("each listed Claude Code and Codex model has its strength and context; others are guessed from their line or left blank", () => {
  for (const tool of ["claude", "codex"] as const)
    for (const m of ENGINE_MODEL_INFO[tool]) {
      const meta = modelMeta(m.id, m.blurb);
      assert.ok(meta.ctx, `${tool} ${m.id} has a context size`);
      if (m.id !== "auto") assert.ok(meta.strength >= 1 && meta.strength <= 3, `${tool} ${m.id} has a strength`);
    }
  assert.deepEqual(modelMeta("auto"), { strength: 0, ctx: "varies" });
  assert.equal(modelMeta("fable").strength, 3);
  assert.equal(modelMeta("haiku").ctx, "200k");
  assert.deepEqual(modelMeta("some-new-model", "Fast and cheap, for quick edits."), { strength: 1, ctx: "" });
  assert.deepEqual(modelMeta("x-ultra", "Its strongest, for the hardest tasks."), { strength: 3, ctx: "" });
  assert.deepEqual(modelMeta("kimi-k3", "kimi-k3"), { strength: 0, ctx: "" }, "a list from a tool with only its id: nothing made up");
  assert.equal(LIMIT_WORDS[3], "heavy on your limit");
  assert.equal(toolName("claude-sonnet-4-6"), "sonnet-4-6");
  assert.equal(toolName("gpt-6.2-sol"), "gpt-6.2-sol");
});

test("Default writes what it runs: what the tool said it ran, else its usual default; nothing for a tool that picks per account", () => {
  assert.equal(defaultLabel("claude"), "Opus 5.5");
  assert.equal(defaultLabel("codex"), "GPT-6.2 Sol");
  assert.equal(defaultLabel("claude", "claude-sonnet-5-5"), "Sonnet 5.5", "as Claude Code reported it");
  assert.equal(defaultLabel("claude", "claude-haiku-4-5-20251001"), "Haiku 4.5");
  assert.equal(defaultLabel("cursor"), "");
  assert.equal(defaultLabel(undefined), "");
  assert.equal(modelLabel("claude", "sonnet"), "Sonnet 5.5");
  assert.equal(modelLabel("codex", "my-custom"), "my-custom");
});
