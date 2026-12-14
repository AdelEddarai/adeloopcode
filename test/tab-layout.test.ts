import assert from "node:assert/strict";
import test from "node:test";
import { adoptPages, LEGACY_PAGE, newPageKey, openPage, pages, pagesWere, recentPage, samePage, setPage, activate, allTabs, besideThread, canSplit, close, closeFiles, closeGroup, closeOthers, findTab, focusGroup, groupOf, groupOrder, initial, lastUsed, load, move, moveToEdge, MIN_SHARE, open, openAt, parse, pin, resize, save, split, step, storeKey, threadGroup, type Layout, type Node } from "../src/client/tab-layout.js";

/** Tab groups in a coding session (TabGroups.tsx; Arun, 2026-12-05): the layout model, pure. */
const SID = "s1";
const ids = (l: Layout, g: string) => l.groups[g]!.tabs.map((t) => t.id);

test("a thread starts as its chat alone, in one group with the keyboard", () => {
  const l = initial(SID);
  assert.deepEqual(groupOrder(l.root), ["g1"]);
  assert.deepEqual(ids(l, "g1"), ["thread:s1"]);
  assert.equal(l.focus, "g1");
  assert.equal(l.groups.g1!.active, "thread:s1");
});

test("a file opened from the chat opens beside it: a group split off to the right, as a preview", () => {
  const l = open(initial(SID), { kind: "file", key: "src/a.ts" }, { where: "beside", preview: true });
  assert.deepEqual(groupOrder(l.root), ["g1", "g2"]);
  assert.ok("dir" in l.root && l.root.dir === "row");
  assert.deepEqual(ids(l, "g2"), ["file:src/a.ts"]);
  assert.equal(findTab(l, "file:src/a.ts")!.preview, true);
  assert.equal(l.focus, "g2");
  // The chat's group is as it was.
  assert.deepEqual(ids(l, "g1"), ["thread:s1"]);
});

test("the next preview takes the last one's place; a kept one stays", () => {
  let l = open(initial(SID), { kind: "file", key: "a.ts" }, { where: "beside", preview: true });
  l = open(l, { kind: "file", key: "b.ts" }, { where: "beside", preview: true });
  assert.deepEqual(ids(l, "g2"), ["file:b.ts"]);
  // Kept (a double-click): the next one opens after it instead.
  l = pin(l, "file:b.ts");
  assert.equal(findTab(l, "file:b.ts")!.preview, undefined);
  l = open(l, { kind: "diff", key: "c.ts" }, { where: "beside", preview: true });
  assert.deepEqual(ids(l, "g2"), ["file:b.ts", "diff:c.ts"]);
  // Opened again for good: the preview is kept, not doubled.
  l = open(l, { kind: "diff", key: "c.ts" }, { where: "beside" });
  assert.deepEqual(ids(l, "g2"), ["file:b.ts", "diff:c.ts"]);
  assert.equal(findTab(l, "diff:c.ts")!.preview, undefined);
  // Only one group beside the chat, however many files.
  assert.equal(groupOrder(l.root).length, 2);
});

test("a terminal and the panels are one of a kind; the browser brings back the page used last, a fresh one is a new page", () => {
  let l = open(initial(SID), { kind: "browser" }, { where: "beside" });
  l = open(l, { kind: "terminal" }, { where: "focus" });
  l = open(l, { kind: "terminal" }, { where: "focus" });
  l = open(l, { kind: "browser" }, { where: "beside" });
  assert.deepEqual(ids(l, "g2"), ["browser:b1", "terminal:terminal"]);
  assert.equal(l.groups.g2!.active, "browser:b1");
  // A browser is never a preview.
  assert.equal(findTab(l, "browser:b1")!.preview, undefined);
  l = open(l, { kind: "browser", fresh: true }, { where: "focus" });
  assert.deepEqual(ids(l, "g2"), ["browser:b1", "browser:b2", "terminal:terminal"], "beside the page in front");
  assert.equal(l.page, "browser:b2");
  l = activate(l, "browser:b1");
  assert.equal(recentPage(l)!.id, "browser:b1");
  l = open(l, { kind: "terminal" }, { where: "focus" });
  assert.equal(open(l, { kind: "browser" }, { where: "beside" }).groups.g2!.active, "browser:b1", "the page used last, not the newest");
});

test("closing shows the tab used before; an empty group closes itself and its room goes back", () => {
  let l = open(initial(SID), { kind: "file", key: "a.ts" }, { where: "beside" });
  l = open(l, { kind: "file", key: "b.ts" }, { where: "focus" });
  l = open(l, { kind: "file", key: "c.ts" }, { where: "focus" });
  l = activate(l, "file:a.ts");
  l = activate(l, "file:c.ts");
  l = close(l, "file:c.ts");
  assert.equal(l.groups.g2!.active, "file:a.ts");
  l = close(l, "file:a.ts");
  l = close(l, "file:b.ts");
  assert.deepEqual(groupOrder(l.root), ["g1"]);
  assert.deepEqual(l.root, { g: "g1" });
  assert.equal(l.focus, "g1");
});

test("the chat's tab is never closed from the layout", () => {
  const l = initial(SID);
  assert.equal(close(l, "thread:s1"), l);
  const two = open(l, { kind: "file", key: "a.ts" }, { where: "focus" });
  assert.deepEqual(ids(closeOthers(two, "file:a.ts"), "g1"), ["thread:s1", "file:a.ts"]);
  assert.deepEqual(ids(closeGroup(two, "g1"), "g1"), ["thread:s1"]);
});

test("dragging along a bar reorders; to another bar moves; the group left empty closes", () => {
  let l = open(initial(SID), { kind: "file", key: "a.ts" }, { where: "beside" });
  l = open(l, { kind: "file", key: "b.ts" }, { where: "focus" });
  l = open(l, { kind: "file", key: "c.ts" }, { where: "focus" });
  assert.deepEqual(ids(l, "g2"), ["file:a.ts", "file:b.ts", "file:c.ts"]);
  // c to the front, then a after b (index counts the bar as it is before the drag).
  l = move(l, "file:c.ts", "g2", 0);
  assert.deepEqual(ids(l, "g2"), ["file:c.ts", "file:a.ts", "file:b.ts"]);
  l = move(l, "file:c.ts", "g2", 3);
  assert.deepEqual(ids(l, "g2"), ["file:a.ts", "file:b.ts", "file:c.ts"]);
  // Into the chat's bar, after the chat.
  l = move(l, "file:a.ts", "g1", 1);
  assert.deepEqual(ids(l, "g1"), ["thread:s1", "file:a.ts"]);
  assert.equal(l.focus, "g1");
  l = move(l, "file:b.ts", "g1", 2);
  l = move(l, "file:c.ts", "g1", 3);
  assert.deepEqual(groupOrder(l.root), ["g1"]);
  assert.deepEqual(ids(l, "g1"), ["thread:s1", "file:a.ts", "file:b.ts", "file:c.ts"]);
});

test("a tab moved by hand is kept, never a preview any more", () => {
  let l = open(initial(SID), { kind: "file", key: "a.ts" }, { where: "beside", preview: true });
  l = open(l, { kind: "terminal" }, { where: "focus" });
  l = move(l, "file:a.ts", "g2", 2);
  assert.equal(findTab(l, "file:a.ts")!.preview, undefined);
});

test("a drop on an edge splits: right makes a row, down a column; the only tab of a group stays put", () => {
  let l = open(initial(SID), { kind: "browser" }, { where: "focus" });
  l = moveToEdge(l, "browser:b1", "g1", "right");
  assert.deepEqual(groupOrder(l.root), ["g1", "g2"]);
  assert.deepEqual(ids(l, "g2"), ["browser:b1"]);
  assert.equal(moveToEdge(l, "browser:b1", "g2", "down"), l);
  l = open(l, { kind: "terminal" }, { where: "g2" });
  l = moveToEdge(l, "terminal:terminal", "g2", "down");
  assert.ok("dir" in l.root && l.root.dir === "row");
  const right = "dir" in l.root ? l.root.kids[1]! : null;
  assert.ok(right && "dir" in right && right.dir === "col");
  assert.deepEqual(groupOrder(l.root), ["g1", "g2", "g3"]);
  assert.deepEqual(ids(l, "g3"), ["terminal:terminal"]);
  // Shares: the row is half and half, the stacked column half and half of its half.
  assert.deepEqual("dir" in l.root ? l.root.sizes : [], [50, 50]);
});

test("split right and down move the group's active tab to a new group; a group of one tab isn't split", () => {
  let l = initial(SID);
  assert.equal(canSplit(l, "g1"), false);
  assert.equal(split(l, "g1", "right"), l);
  l = open(l, { kind: "changes" }, { where: "focus" });
  l = split(l, "g1", "right");
  assert.deepEqual(ids(l, "g1"), ["thread:s1"]);
  assert.deepEqual(ids(l, "g2"), ["changes:changes"]);
  // Splitting in a row of three keeps the row flat, the split group's share halved.
  l = open(l, { kind: "pr" }, { where: "g2" });
  l = split(l, "g2", "right");
  assert.ok("dir" in l.root && l.root.kids.length === 3);
  assert.deepEqual("dir" in l.root ? l.root.sizes : [], [50, 25, 25]);
});

test("files beside the chat go to the group after it, or before it when it is last", () => {
  let l = open(initial(SID), { kind: "browser" }, { where: "focus" });
  l = moveToEdge(l, "thread:s1", "g1", "right");
  // The chat now sits on the right: files open on its left.
  assert.equal(threadGroup(l)!.id, "g2");
  assert.equal(besideThread(l), "g1");
  l = open(l, { kind: "file", key: "a.ts" }, { where: "beside", preview: true });
  assert.deepEqual(ids(l, "g1"), ["browser:b1", "file:a.ts"]);
});

test("⌘⇧] and ⌘⇧[ go round the focused group; ⌃Tab finds the tab used before", () => {
  let l = open(initial(SID), { kind: "file", key: "a.ts" }, { where: "focus" });
  l = open(l, { kind: "file", key: "b.ts" }, { where: "focus" });
  assert.equal(l.groups.g1!.active, "file:b.ts");
  l = step(l, 1);
  assert.equal(l.groups.g1!.active, "thread:s1");
  l = step(l, -1);
  assert.equal(l.groups.g1!.active, "file:b.ts");
  assert.equal(lastUsed(l), "thread:s1");
  l = activate(l, "file:a.ts");
  assert.equal(lastUsed(l), "file:b.ts");
  assert.equal(lastUsed(initial(SID)), null);
});

test("⌥⌘W closes every file and diff, wherever they are, and nothing else", () => {
  let l = open(initial(SID), { kind: "file", key: "a.ts" }, { where: "beside" });
  l = open(l, { kind: "diff", key: "b.ts" }, { where: "focus" });
  l = open(l, { kind: "browser" }, { where: "g1" });
  l = closeFiles(l);
  assert.deepEqual(allTabs(l).map((x) => x.tab.id), ["thread:s1", "browser:b1"]);
  assert.deepEqual(groupOrder(l.root), ["g1"]);
});

test("a divider shares its two groups' room, neither under the smallest share", () => {
  let l = open(initial(SID), { kind: "browser" }, { where: "beside" });
  l = resize(l, [], 1, 70);
  assert.deepEqual("dir" in l.root ? l.root.sizes : [], [70, 30]);
  l = resize(l, [], 1, 99);
  assert.deepEqual("dir" in l.root ? l.root.sizes : [], [100 - MIN_SHARE, MIN_SHARE]);
  l = resize(l, [], 1, 1);
  assert.deepEqual("dir" in l.root ? l.root.sizes : [], [MIN_SHARE, 100 - MIN_SHARE]);
});

test("kept per thread and read back the same; a chat alone keeps nothing", () => {
  const store = new Map<string, string>();
  const write = (k: string, v: string | null) => (v === null ? store.delete(k) : store.set(k, v));
  const read = (k: string) => store.get(k) ?? null;
  let l = open(initial(SID), { kind: "file", key: "a.ts", line: 12 }, { where: "beside", preview: true });
  l = open(l, { kind: "browser" }, { where: "focus" });
  l = resize(l, [], 1, 60);
  save(SID, l, write);
  assert.ok(store.has(storeKey(SID)));
  const back = load(SID, read);
  assert.deepEqual(groupOrder(back.root), groupOrder(l.root));
  assert.deepEqual(ids(back, "g2"), ids(l, "g2"));
  assert.equal(findTab(back, "file:a.ts")!.preview, true);
  // Where to open at was for once.
  assert.equal(findTab(back, "file:a.ts")!.line, undefined);
  assert.equal(back.focus, l.focus);
  assert.deepEqual("dir" in back.root ? back.root.sizes : [], [60, 40]);
  // Another thread has its own.
  assert.deepEqual(groupOrder(load("s2", read).root), ["g1"]);
  save(SID, initial(SID), write);
  assert.equal(store.has(storeKey(SID)), false);
});

test("what is read back is never trusted: junk, unknown kinds, a second chat and empty groups are dropped", () => {
  assert.equal(parse("not json", SID), null);
  assert.equal(parse(JSON.stringify({ v: 2 }), SID), null);
  const raw = JSON.stringify({
    v: 1,
    seq: 3,
    focus: "g9",
    groups: {
      g1: { id: "g1", tabs: [{ id: "thread:other", kind: "thread", key: "other" }, { kind: "file", key: "a.ts" }, { kind: "file", key: "a.ts" }, { kind: "spaceship", key: "x" }], active: "nope", mru: ["file:a.ts", 4] },
      g2: { id: "g2", tabs: [], active: null, mru: [] },
      g3: { id: "g3", tabs: [{ kind: "browser", key: "b4", url: "javascript:alert(1)" }, { kind: "browser", key: "b5", url: "http://localhost:3000/" }] },
      "../x": { tabs: [{ kind: "file", key: "z" }] },
    },
    root: { dir: "row", kids: [{ g: "g1" }, { g: "g2" }, { g: "g3" }, { g: "g1" }], sizes: [1, 1, "x"] },
  });
  const l = parse(raw, SID)!;
  assert.ok(l);
  assert.deepEqual(groupOrder(l.root), ["g1", "g3"]);
  assert.deepEqual(ids(l, "g1"), ["thread:s1", "file:a.ts"]);
  assert.deepEqual(ids(l, "g3"), ["browser:b4", "browser:b5"]);
  assert.equal(findTab(l, "browser:b4")!.url, undefined, "an address that isn't a page is dropped");
  assert.equal(findTab(l, "browser:b5")!.url, "http://localhost:3000/");
  assert.equal(l.groups.g1!.active, "file:a.ts");
  assert.equal(l.focus, "g1");
  const sizes = "dir" in l.root ? l.root.sizes : [];
  assert.equal(Math.round(sizes.reduce((a, b) => a + b, 0)), 100);
  // No chat kept at all: it comes back in the first group.
  const lost = parse(JSON.stringify({ v: 1, seq: 1, focus: "g1", groups: { g1: { tabs: [{ kind: "terminal", key: "terminal" }] } }, root: { g: "g1" } }), SID)!;
  assert.equal(threadGroup(lost)!.id, "g1");
  assert.equal(groupOf(lost, "thread:s1")!.id, "g1");
  // Storage that throws: the chat alone.
  assert.deepEqual(load(SID, () => {
    throw new Error("denied");
  }), initial(SID));
});

test("another thread dropped on a group's edge opens as a chat in a new group there; up to three others, a fourth takes a place", () => {
  let l = openAt(initial(SID), { sid: "s2", invite: "i2" }, "g1", { side: "right" });
  assert.deepEqual(groupOrder(l.root), ["g1", "g2"]);
  assert.deepEqual(ids(l, "g2"), ["chat:s2"]);
  assert.equal(findTab(l, "chat:s2")!.invite, "i2");
  assert.equal(l.focus, "g2");
  // Dropped again: the one already open moves, no second copy.
  const again = openAt(l, { sid: "s2", invite: "i2" }, "g1", { index: 1 });
  assert.deepEqual(groupOrder(again.root), ["g1"]);
  assert.deepEqual(ids(again, "g1"), ["thread:s1", "chat:s2"]);
  // A third and a fourth thread: live chats of their own beside the first, four threads in view (Arun, 2026-12-06).
  l = openAt(l, { sid: "s3", invite: "i3" }, "g2", { side: "down" });
  l = openAt(l, { sid: "s4", invite: "i4" }, "g1", { side: "down" });
  assert.equal(allTabs(l).filter(({ tab }) => tab.kind === "chat").length, 3);
  // A fifth: it takes the place of the chat in the group it is dropped on, never a fourth other live one.
  const g3 = groupOf(l, "chat:s3")!.id;
  l = openAt(l, { sid: "s5", invite: "i5" }, g3, { index: 0 });
  assert.equal(allTabs(l).filter(({ tab }) => tab.kind === "chat").length, 3);
  assert.deepEqual(ids(l, g3), ["chat:s5"]);
  assert.equal(findTab(l, "chat:s3"), null);
  // Dropped elsewhere, the first one open gives its place.
  const first = allTabs(l).find(({ tab }) => tab.kind === "chat")!.tab.id;
  l = openAt(l, { sid: "s6", invite: "i6" }, "g1", { side: "right" });
  assert.equal(findTab(l, first), null, "the first one open gave its place");
  assert.equal(allTabs(l).filter(({ tab }) => tab.kind === "chat").length, 3);
  // This thread dropped on itself is its own tab: nothing opens twice.
  const g5 = groupOf(l, "chat:s5")!.id;
  const self = openAt(l, { sid: SID, invite: "x" }, g5, { index: 1 });
  assert.deepEqual(ids(self, g5), ["chat:s5", "thread:s1"]);
  // Closable, unlike this thread's chat.
  assert.equal(findTab(close(l, "chat:s5"), "chat:s5"), null);
});

test("a chat is kept with its link; one without a link, or of this thread, is dropped", () => {
  const l = openAt(initial(SID), { sid: "s2", invite: "i2" }, "g1", { side: "down" });
  const kept: string[] = [];
  save(SID, l, (_k, v) => void (v && kept.push(v)));
  const back = parse(kept[0]!, SID)!;
  assert.equal(findTab(back, "chat:s2")!.invite, "i2");
  const bad = JSON.stringify({ v: 1, seq: 2, focus: "g1", groups: { g1: { tabs: [{ kind: "thread", key: SID }, { kind: "chat", key: "s9" }, { kind: "chat", key: SID, invite: "x" }, { kind: "chat", key: "s4", invite: "i4" }, { kind: "chat", key: "s5", invite: "i5" }, { kind: "chat", key: "s6", invite: "i6" }, { kind: "chat", key: "s7", invite: "i7" }] } }, root: { g: "g1" } });
  // Three other threads at most: the fourth is dropped.
  assert.deepEqual(ids(parse(bad, SID)!, "g1"), ["thread:s1", "chat:s4", "chat:s5", "chat:s6"]);
});

// ── the side panel's views as tabs, pinned seams and the panel's layout carried over (Arun, 2026-12-05: "layout stuff ... like orca") ──

import { adoptPanel, CHAT_MIN, even, GROUP_MIN, KIND_ICON, KIND_NAME, need, panelWas, resizeTo, TAB_KINDS, VIEW_KIND, VIEW_MENU } from "../src/client/tab-layout.js";

const store = (o: Record<string, string>) => (k: string) => o[k] ?? null;

test("every side panel view is a tab kind of its own, one of each, named as the panel named it", () => {
  for (const panel of ["overview", "files", "git", "tree", "pr", "terminal", "preview", "whiteboard", "verify", "canvas"]) assert.ok(VIEW_KIND[panel], panel);
  assert.equal(VIEW_KIND.git, "changes", "Git is a view of Changes");
  assert.equal(VIEW_KIND.preview, "browser");
  assert.equal(VIEW_KIND.whiteboard, "whiteboard");
  assert.equal(VIEW_KIND.notebook, "notebook");
  // Notebook tabs are files by path (one per .ipynb, like file tabs), with the Jupyter mark; the menu item for them is
  // gated on the Jupyter connection in TabGroups, so VIEW_MENU itself stays connection-free.
  assert.ok(TAB_KINDS.includes("notebook"));
  assert.equal(KIND_ICON.notebook, "notebook");
  assert.ok(TAB_KINDS.includes("sheet") && TAB_KINDS.includes("schematic"));
  assert.equal(KIND_ICON.sheet, "sheet");
  assert.equal(KIND_ICON.schematic, "schematic");
  // Thread first (Arun, 2026-12-05: "we need to make this very easy to navigate and find!!!!").
  assert.deepEqual([...VIEW_MENU], ["card", "tasks", "changes", "pr", "terminal", "browser", "whiteboard", "tree", "check"]);
  assert.deepEqual(VIEW_MENU.map((k) => KIND_NAME[k as keyof typeof KIND_NAME]), ["Thread", "Tasks", "Changes", "Pull request", "Terminal", "Browser", "Board", "Files", "Check"]);
  let l = initial(SID);
  // The browser's pages aside: each its own tab (the band's Browser brings back the one used last).
  for (const k of VIEW_MENU) l = open(l, k === "browser" ? { kind: k } : { kind: k, key: "anything" }, { where: "beside" });
  l = open(l, { kind: "tasks" }, { where: "beside" });
  l = open(l, { kind: "browser" }, { where: "beside" });
  assert.deepEqual(ids(l, "g2"), VIEW_MENU.map((k) => (k === "browser" ? "browser:b1" : `${k}:${k}`)), "one tab each, in one group beside the chat");
  // Kept and read back.
  let kept: string | null = null;
  save(SID, l, (_k, v) => (kept = v));
  assert.deepEqual(parse(kept, SID), l);
});

test("a view opened by itself is shown beside the chat without taking the keyboard from it", () => {
  let l = open(initial(SID), { kind: "changes" }, { where: "beside", quiet: true });
  assert.deepEqual(ids(l, "g2"), ["changes:changes"]);
  assert.equal(l.groups.g2!.active, "changes:changes", "in front in its group");
  assert.equal(l.focus, "g1", "the chat keeps the keyboard");
  // Already open behind a file: brought to the front there, the keyboard still the chat's.
  l = open(l, { kind: "file", key: "a.ts" }, { where: "beside" });
  l = focusGroup(l, "g1");
  l = open(l, { kind: "changes" }, { where: "beside", quiet: true });
  assert.equal(l.groups.g2!.active, "changes:changes");
  assert.equal(l.focus, "g1");
  // Asked for by a person: the keyboard goes with it.
  l = open(l, { kind: "file", key: "a.ts" }, { where: "beside" });
  assert.equal(l.focus, "g2");
});

test("a view beside the chat can take the side panel's width: it keeps its pixels, the chat takes the rest", () => {
  const l = open(initial(SID), { kind: "changes" }, { where: "beside", px: 520 });
  assert.ok("dir" in l.root);
  assert.deepEqual((l.root as { px?: number[] }).px, [0, 520], "the chat's kid takes what is left");
});

test("a dragged seam keeps pixels beside the chat and shares elsewhere; double-click shares out equally again", () => {
  let l = open(initial(SID), { kind: "file", key: "a.ts" }, { where: "beside" });
  l = open(l, { kind: "file", key: "b.ts" }, { where: "focus" });
  l = split(l, "g2", "down");
  // Row: chat | (a over b). Dragged to 700 | 500.
  l = resizeTo(l, [], [700, 500]);
  const row = l.root as { px?: number[]; sizes: number[] };
  assert.deepEqual(row.px, [0, 500]);
  assert.ok(Math.abs(row.sizes[0]! - (700 / 12)) < 1e-9);
  // The column inside, which has no chat: shares, no pixels.
  l = resizeTo(l, [1], [300, 600]);
  const col = (l.root as { kids: Node[] }).kids[1] as { px?: number[]; sizes: number[] };
  assert.equal(col.px, undefined);
  assert.ok(Math.abs(col.sizes[0]! - 100 / 3) < 1e-9);
  // Kept across a reload, pixels and all.
  let kept: string | null = null;
  save(SID, l, (_k, v) => (kept = v));
  assert.deepEqual(parse(kept, SID)!.root, l.root);
  // Reset.
  l = even(l, []);
  assert.equal((l.root as { px?: number[] }).px, undefined);
  assert.deepEqual((l.root as { sizes: number[] }).sizes, [50, 50]);
  // Nonsense is turned away.
  assert.equal(resizeTo(l, [], [1, 2, 3]), l);
  assert.equal(resizeTo(l, [9], [1, 2]), l);
  assert.equal(resizeTo(l, [], [NaN, 2]), l);
});

test("pixels follow the groups: a split halves its width, a group closed gives its room back, the chat moved takes the rest", () => {
  let l = open(initial(SID), { kind: "file", key: "a.ts" }, { where: "beside" });
  l = open(l, { kind: "file", key: "b.ts" }, { where: "focus" });
  l = resizeTo(l, [], [800, 400]);
  l = split(l, "g2", "right");
  assert.deepEqual((l.root as { px?: number[] }).px, [0, 200, 200], "the group split gives half its width to the new one");
  // The chat split to the right of itself: the new group gets a width from its share, the chat still takes the rest.
  l = open(l, { kind: "file", key: "c.ts" }, { where: "g1" });
  l = split(l, "g1", "right", "file:c.ts");
  const px = (l.root as { px?: number[] }).px!;
  assert.equal(px.length, 4);
  assert.equal(px[0], 0);
  assert.ok(px.slice(1).every((x) => x > 0), JSON.stringify(px));
  // Closed: the row is three again, the chat still the one with no pixels.
  l = close(l, "file:c.ts");
  assert.deepEqual((l.root as { px?: number[] }).px, [0, 200, 200]);
  // The chat moved into the right-hand group: that kid now takes the rest, the old chat's kid is given pixels.
  l = move(l, "thread:s1", "g3", 0);
  const after = l.root as { px?: number[]; kids: Node[] };
  assert.equal(groupOrder(l.root).length, 2, "the chat's empty group closed");
  assert.equal(after.px?.filter((x) => x === 0).length, 1);
  assert.equal(after.px?.[after.kids.findIndex((k) => "g" in k && k.g === "g3")], 0);
});

test("the room a layout needs: the chat's least and the others', across a row, the most of a column", () => {
  let l = initial(SID);
  assert.equal(need(l, l.root, "row"), CHAT_MIN);
  l = open(l, { kind: "terminal" }, { where: "beside" });
  l = open(l, { kind: "changes" }, { where: "focus" });
  assert.equal(need(l, l.root, "row"), CHAT_MIN + GROUP_MIN);
  l = split(l, "g2", "down");
  assert.equal(need(l, l.root, "row"), CHAT_MIN + GROUP_MIN, "stacked groups need no more width");
  l = split(l, "g3", "right");
  assert.equal(need(l, l.root, "row"), CHAT_MIN + GROUP_MIN, "a group of one isn't split");
});

test("a thread that had the side panel open comes back with its views as tabs to the right of the chat, as wide as the panel was", () => {
  assert.equal(panelWas(SID, store({})), null, "never opened: nothing to carry over");
  assert.equal(panelWas(SID, store({ "acode.panel.tabs.s1": '["files"]' })), null, "closed: nothing either");
  const was = panelWas(SID, store({ "mpa.benchOpen.s1": "1", "acode.panel.tabs.s1": '["overview","files","git","terminal","rules","nonsense"]', "mpa.bench.s1": "files", "mpa.benchWidth.s1": "640" }));
  assert.deepEqual(was, { views: ["tasks", "changes", "terminal"], active: "changes", width: 640 });
  const l = adoptPanel(initial(SID), was!);
  assert.deepEqual(groupOrder(l.root), ["g1", "g2"]);
  assert.deepEqual(ids(l, "g2"), ["tasks:tasks", "changes:changes", "terminal:terminal"]);
  assert.equal(l.groups.g2!.active, "changes:changes", "the panel it was showing in front");
  assert.equal(l.focus, "g1", "the chat keeps the keyboard");
  assert.deepEqual((l.root as { px?: number[] }).px, [0, 640]);
  // The panel's own width out of range, or one only kept for every thread: the default, or that one.
  assert.equal(panelWas(SID, store({ "mpa.benchOpen.s1": "1", "mpa.benchWidth.s1": "99999" }))!.width, 560);
  assert.equal(panelWas(SID, store({ "mpa.benchOpen.s1": "1", "mpa.benchWidth": "700", "mpa.bench": "tree" }))!.width, 700);
  assert.deepEqual(panelWas(SID, store({ "mpa.benchOpen.s1": "1", "mpa.bench": "tree" }))!.views, ["tree"], "only the one it showed");
  // A layout already there (tab groups used before): the views join the group beside the chat, nothing else moves.
  let had = open(initial(SID), { kind: "file", key: "a.ts" }, { where: "beside" });
  had = focusGroup(had, "g1");
  const merged = adoptPanel(had, was!);
  assert.deepEqual(ids(merged, "g2"), ["file:a.ts", "tasks:tasks", "changes:changes", "terminal:terminal"]);
  assert.equal((merged.root as { px?: number[] }).px, undefined, "its width is the person's own already");
});

// ── the thread card as the Thread tab (Arun, 2026-12-05: "I like B i need this to be the main focus", then "ok i think it should be
//    opened by default but also collapsable as well...") ──

import { CARD_ID, closable, collapse, hiddenGroup, sideGroup, withCard, withoutCard } from "../src/client/tab-layout.js";

test("the Thread tab opens on a new thread, pinned first in a group made beside the chat at the panel's width; the chat keeps the keyboard", () => {
  const l = withCard(initial(SID), 560);
  assert.deepEqual(groupOrder(l.root), ["g1", "g2"]);
  assert.deepEqual(ids(l, "g2"), [CARD_ID]);
  assert.equal(l.groups.g2!.active, CARD_ID);
  assert.equal(l.focus, "g1");
  assert.ok("dir" in l.root && l.root.px?.[1] === 560, "as wide as the side panel was");
  assert.equal(withCard(l, 560), l, "made sure of once: the same layout after");
  // Views opened beside go after it; one moved in front of it along the bar, it is still first.
  let m = open(l, { kind: "changes" }, { where: "beside" });
  m = open(m, { kind: "terminal" }, { where: "beside" });
  assert.deepEqual(ids(m, "g2"), [CARD_ID, "changes:changes", "terminal:terminal"]);
  m = move(m, "terminal:terminal", "g2", 0);
  assert.deepEqual(ids(m, "g2"), [CARD_ID, "terminal:terminal", "changes:changes"], "pinned first");
});

test("a layout kept before the Thread tab gets it: in front of the group beside the chat, first in its bar", () => {
  let old = open(initial(SID), { kind: "changes" }, { where: "beside" });
  old = open(old, { kind: "file", key: "a.ts" }, { where: "beside" });
  old = focusGroup(old, "g1");
  let kept: string | null = null;
  save(SID, old, (_k, v) => (kept = v));
  const l = withCard(load(SID, store({ [storeKey(SID)]: kept! })), 560);
  assert.deepEqual(ids(l, "g2"), [CARD_ID, "changes:changes", "file:a.ts"]);
  assert.equal(l.groups.g2!.active, CARD_ID, "it opens by default");
  assert.equal(l.focus, "g1");
  assert.deepEqual(groupOrder(l.root), ["g1", "g2"], "no group of its own when there is one beside the chat");
  // Read back with it: the same.
  save(SID, l, (_k, v) => (kept = v));
  assert.deepEqual(parse(kept, SID), l);
  // The Classic layout takes it out again, and the group it was alone in goes with it.
  assert.equal(findTab(withoutCard(l), CARD_ID), null);
  assert.deepEqual(groupOrder(withoutCard(withCard(initial(SID), 560)).root), ["g1"]);
});

test("the Thread tab can't be closed: no ×, not by ⌘W, Close others or closing its group; it moves to another group", () => {
  let l = withCard(initial(SID), 560);
  l = open(l, { kind: "changes" }, { where: "beside" });
  assert.equal(closable(findTab(l, CARD_ID)!), false);
  assert.equal(close(l, CARD_ID), l);
  assert.deepEqual(ids(closeOthers(l, "changes:changes"), "g2"), [CARD_ID, "changes:changes"]);
  assert.deepEqual(ids(closeGroup(l, "g2"), "g2"), [CARD_ID]);
  assert.deepEqual(ids(closeOthers(l, CARD_ID), "g2"), [CARD_ID]);
  // Moved to a group of its own on the right, then the group it left closes: it is where it was put, and first there.
  const m = moveToEdge(l, CARD_ID, "g2", "right");
  assert.deepEqual(groupOrder(m.root), ["g1", "g2", "g3"]);
  assert.deepEqual(ids(m, "g3"), [CARD_ID]);
  assert.equal(groupOf(close(m, "changes:changes"), CARD_ID)!.id, "g3");
  // Into the chat's group: there, first after the chat.
  const c = move(l, CARD_ID, "g1", 5);
  assert.deepEqual(ids(c, "g1"), [CARD_ID, "thread:s1"]);
  assert.equal(sideGroup(c), null, "nothing to collapse in the chat's own group");
});

test("its group collapses and opens again; collapsed is kept per thread; only a person opens it again", () => {
  let l = withCard(initial(SID), 560);
  l = open(l, { kind: "changes" }, { where: "beside" });
  assert.equal(l.focus, "g2");
  let c = collapse(l, true);
  assert.equal(c.collapsed, true);
  assert.equal(hiddenGroup(c), "g2");
  assert.equal(c.focus, "g1", "the keyboard goes to the chat");
  assert.equal(need(c, c.root, "row"), CHAT_MIN, "the chat takes the room");
  // Kept, and read back collapsed.
  let kept: string | null = null;
  save(SID, c, (_k, v) => (kept = v));
  const back = withCard(load(SID, store({ [storeKey(SID)]: kept! })), 560);
  assert.equal(hiddenGroup(back), "g2");
  // What opens by itself (Changes after a turn, the check) doesn't open it again, new or already there.
  c = open(c, { kind: "check" }, { where: "beside", quiet: true });
  c = open(c, { kind: "changes" }, { where: "beside", quiet: true });
  assert.equal(hiddenGroup(c), "g2");
  assert.equal(c.focus, "g1");
  // ⌘I, or Thread picked in the side panel's menu: the Thread tab in front, its group open, the keyboard there.
  const i = activate(c, CARD_ID);
  assert.equal(i.collapsed, undefined);
  assert.equal(i.groups.g2!.active, CARD_ID);
  assert.equal(i.focus, "g2");
  // A view picked opens it on that view; a file opened from the chat too.
  assert.equal(open(c, { kind: "terminal" }, { where: "beside" }).collapsed, undefined);
  assert.equal(open(c, { kind: "changes" }, { where: "beside" }).groups.g2!.active, "changes:changes");
  assert.equal(open(c, { kind: "file", key: "a.ts" }, { where: "beside", preview: true }).collapsed, undefined);
  assert.equal(collapse(c, false).collapsed, undefined);
  // A new thread opens with it showing.
  assert.equal(withCard(initial("s2"), 560).collapsed, undefined);
});

test("the Thread tab's group needs room for the card whole; what opens by itself goes in behind it, what a person opens comes forward", async () => {
  const { CARD_MIN } = await import("../src/client/tab-layout.js");
  const l = withCard(initial(SID), 560);
  assert.equal(need(l, l.root, "row"), CHAT_MIN + CARD_MIN, "at least 260 for the Thread tab's group, dragged");
  assert.equal(need(collapse(l, true), collapse(l, true).root, "row"), CHAT_MIN, "nothing for it collapsed");
  // Changes after a turn: in behind, the Thread tab still in front, the keyboard with the chat.
  let m = open(l, { kind: "changes" }, { where: "beside", quiet: true, behind: true });
  assert.deepEqual(ids(m, "g2"), [CARD_ID, "changes:changes"]);
  assert.equal(m.groups.g2!.active, CARD_ID, "Thread stays in front");
  assert.equal(m.focus, "g1");
  // A person picks it: it comes forward.
  m = open(m, { kind: "changes" }, { where: "beside", quiet: true });
  assert.equal(m.groups.g2!.active, "changes:changes");
  // Where the Thread tab isn't in front, what opens by itself comes forward as before.
  const n = open(m, { kind: "browser" }, { where: "beside", quiet: true, behind: true });
  assert.equal(n.groups.g2!.active, "browser:b1");
  // In a group without the Thread tab: as before.
  let o = move(l, CARD_ID, "g1", 1);
  o = open(o, { kind: "terminal" }, { where: "beside", quiet: true, behind: true });
  assert.equal(o.groups[groupOf(o, "terminal:terminal")!.id]!.active, "terminal:terminal");
});

// ── the browser's pages, each a tab (Arun, 2026-12-05: "make it easier for handling multiple yk urls", "build em boss") ──

test("an address opens a page of its own beside the chat; the tab already on it comes forward instead of a second", () => {
  let l = openPage(initial(SID), "http://localhost:3000/", { stamp: 1 });
  l = openPage(l, "http://localhost:4000/docs", { stamp: 2 });
  l = openPage(l, "https://example.com", { stamp: 3 });
  assert.deepEqual(ids(l, "g2"), ["browser:b1", "browser:b2", "browser:b3"]);
  assert.equal(findTab(l, "browser:b2")!.url, "http://localhost:4000/docs");
  assert.equal(findTab(l, "browser:b2")!.ask, 2);
  assert.equal(l.groups.g2!.active, "browser:b3");
  // The same page again (a slash more or less): forward, not doubled, and not sent again.
  const again = openPage(l, "http://localhost:3000", { stamp: 4 });
  assert.deepEqual(ids(again, "g2"), ids(l, "g2"));
  assert.equal(again.groups.g2!.active, "browser:b1");
  assert.equal(findTab(again, "browser:b1")!.ask, 1);
  assert.equal(again.page, "browser:b1");
  // Where a page has gone since (a link followed in it) counts too.
  const moved = openPage(l, "http://localhost:4000/api-ref", { stamp: 5, shows: (t) => (t.id === "browser:b2" ? "http://localhost:4000/api-ref" : undefined) });
  assert.equal(moved.groups.g2!.active, "browser:b2");
  assert.equal(pages(moved).length, 3);
});

test("an empty browser tab (just opened, on its start page) takes the address; a page somebody reads never does", () => {
  let l = open(initial(SID), { kind: "browser" }, { where: "beside" });
  l = openPage(l, "http://localhost:5173/", { stamp: 7 });
  assert.deepEqual(ids(l, "g2"), ["browser:b1"]);
  assert.equal(findTab(l, "browser:b1")!.url, "http://localhost:5173/");
  // A tab following the project, showing it: not empty, so the next address gets a tab of its own.
  let m = open(initial(SID), { kind: "browser" }, { where: "beside" });
  m = openPage(m, "http://localhost:8080/", { stamp: 8, shows: () => "http://localhost:5173/" });
  assert.deepEqual(ids(m, "g2"), ["browser:b1", "browser:b2"]);
});

test("an address opened by itself goes in behind the Thread tab and never opens a collapsed group; the keyboard stays", () => {
  const l = withCard(initial(SID), 560);
  const n = openPage(l, "http://localhost:3000/", { stamp: 1, quiet: true, behind: true });
  assert.deepEqual(ids(n, "g2"), [CARD_ID, "browser:b1"]);
  assert.equal(n.groups.g2!.active, CARD_ID);
  assert.equal(n.focus, "g1");
  // Then pressed (the band's Browser, the link's own open): the page used last comes forward.
  assert.equal(open(n, { kind: "browser" }, { where: "beside", quiet: true }).groups.g2!.active, "browser:b1");
  const shut = collapse(l, true);
  assert.equal(openPage(shut, "http://localhost:3000/", { stamp: 2, quiet: true, behind: true }).collapsed, true);
});

test("a page's address is kept with its tab as it goes; an ask is for this visit only", () => {
  const store = new Map<string, string>();
  const write = (k: string, v: string | null) => (v === null ? store.delete(k) : store.set(k, v));
  let l = openPage(initial(SID), "http://localhost:3000/", { stamp: 9 });
  l = setPage(l, "browser:b1", "http://localhost:3000/settings");
  assert.equal(setPage(l, "browser:b1", "http://localhost:3000/settings"), l, "the same address changes nothing");
  assert.equal(setPage(l, "file:x", "http://a.b/"), l);
  save(SID, l, write);
  const back = load(SID, (k) => store.get(k) ?? null);
  assert.equal(findTab(back, "browser:b1")!.url, "http://localhost:3000/settings");
  assert.equal(findTab(back, "browser:b1")!.ask, undefined);
  assert.equal(back.page, "browser:b1");
  assert.equal(newPageKey(back), "b2");
  assert.ok(samePage("http://LOCALHOST:80/", "http://localhost"));
  assert.ok(!samePage("http://localhost:3000/a", "http://localhost:3000/b"));
});

test("the one Browser tab of before becomes a tab for each of its pages, the one in front where it was; nothing is lost", () => {
  // As kept before each page was a tab: one browser tab, beside a file, its pages in acode.preview.<sid>.
  const raw = JSON.stringify({
    v: 1,
    seq: 2,
    focus: "g2",
    groups: {
      g1: { id: "g1", tabs: [{ id: "thread:s1", kind: "thread", key: "s1" }], active: "thread:s1", mru: ["thread:s1"] },
      g2: { id: "g2", tabs: [{ id: "file:a.ts", kind: "file", key: "a.ts" }, { id: "browser:browser", kind: "browser", key: "browser" }, { id: "terminal:terminal", kind: "terminal", key: "terminal" }], active: "browser:browser", mru: ["browser:browser", "file:a.ts"] },
    },
    root: { dir: "row", kids: [{ g: "g1" }, { g: "g2" }], sizes: [50, 50] },
  });
  const kept = new Map([[storeKey(SID), raw], [`acode.preview.${SID}`, JSON.stringify({ tabs: ["", "http://localhost:3000/a", "https://example.com/", "javascript:x"], at: 1, took: 5 })]]);
  const read = (k: string) => kept.get(k) ?? null;
  const was = pagesWere(SID, read)!;
  assert.deepEqual(was, { pages: ["", "http://localhost:3000/a", "https://example.com/"], at: 1 });
  const l = adoptPages(load(SID, read), was);
  assert.deepEqual(ids(l, "g2"), ["file:a.ts", "browser:b1", "browser:b2", "browser:b3", "terminal:terminal"]);
  assert.deepEqual(pages(l).map((t) => t.url), ["http://localhost:3000/a", undefined, "https://example.com/"]);
  assert.equal(l.groups.g2!.active, "browser:b1", "the page that was in front, in front");
  assert.equal(l.page, "browser:b1");
  assert.deepEqual(l.groups.g2!.mru, ["browser:b1", "file:a.ts", "browser:b2", "browser:b3"]);
  // Done once: read again, there is no old tab to make pages of.
  assert.equal(adoptPages(l, was), l);
  // An old browser tab with no pages kept: one page, following the project.
  const lone = adoptPages(load(SID, (k) => (k === storeKey(SID) ? raw : null)), null);
  assert.deepEqual(ids(lone, "g2"), ["file:a.ts", "browser:b1", "terminal:terminal"]);
  assert.equal(findTab(lone, "browser:b1")!.url, undefined);
  assert.equal(pagesWere("s9", read), null);
});

test("a side panel that showed the browser comes back as its pages, as tabs", () => {
  const l = adoptPanel(initial(SID), { views: ["tasks", "browser"], active: "browser", width: 600 });
  assert.ok(findTab(l, `browser:${LEGACY_PAGE}`));
  const n = adoptPages(l, { pages: ["http://localhost:3000/", "http://localhost:4000/"], at: 0 });
  assert.deepEqual(ids(n, "g2"), ["tasks:tasks", "browser:b1", "browser:b2"]);
  assert.equal(n.groups.g2!.active, "browser:b1");
  assert.equal(n.focus, "g1");
});
