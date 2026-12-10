// Every project card can get a Captain, and each Captain belongs to one project (Arun, 2026-12-05: "Build it", projects + Captains
// mock): a Captain added from a project you made keeps its id; a card finds its Captain by that id first and by its folder second,
// never by name alone; two repos called "web" in different folders are two cards, their names then saying which folder each is in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanManager } from "../src/managers.js";
import { capFolder, managerFor, parentWord, repoGroupsOf, repoKeyer, sameNameWord } from "../src/client/project-captain.js";
import type { RecentSession } from "../src/client/storage.js";

const key = (f: string) => f.toLowerCase();

test("cleanManager keeps the project a Captain was added from, and an older one without it still works", () => {
  const m = cleanManager({ folder: "/Users/a/Friday/Projects/launch-plan", name: "Launch plan", projectId: "ab12cd34" }, null, key);
  assert.ok(typeof m !== "string");
  assert.deepEqual(m.project, { key: "/users/a/friday/projects/launch-plan", name: "Launch plan", folder: "/Users/a/Friday/Projects/launch-plan", projectId: "ab12cd34" });
  // A change never moves it to another project.
  const changed = cleanManager({ projectId: "other", level: "help" }, m, key);
  assert.ok(typeof changed !== "string");
  assert.equal(changed.project.projectId, "ab12cd34");
  // Without one, or with one that isn't an id, it is a repo's Captain, as before.
  for (const projectId of [undefined, "", "../x", 42, "a".repeat(65)]) {
    const r = cleanManager({ folder: "/Users/a/code/web", projectId }, null, key);
    assert.ok(typeof r !== "string");
    assert.deepEqual(r.project, { key: "/users/a/code/web", name: "web", folder: "/Users/a/code/web" });
  }
  // An old Captain saved before projectId: kept as it was through a change.
  const old = cleanManager({ level: "run" }, { ...(m as object), project: { key: "/users/a/code/web", name: "web", folder: "/Users/a/code/web" } } as never, key);
  assert.ok(typeof old !== "string");
  assert.equal(old.project.projectId, undefined);
});

const cap = (id: string, folder: string, name: string, projectId?: string) => ({ id, project: { key: key(folder), name, folder, ...(projectId ? { projectId } : {}) } });

test("managerFor: the project's own Captain by its id first, then by folder, never by name alone", () => {
  const acme = cap("m1", "/code/acme/web", "web");
  const launch = cap("m2", "/Users/a/Friday/Projects/launch-plan", "Launch plan", "p1");
  const list = [acme, launch];
  // A repo card by its folder; a trailing slash or case doesn't matter.
  assert.equal(managerFor(list, { folder: "/code/acme/web/" }), acme);
  assert.equal(managerFor(list, { folder: "/CODE/acme/web" }), acme);
  // The other "web" has none: the name is never enough.
  assert.equal(managerFor(list, { folder: "/code/side-project/web", name: "web" } as { folder: string }), null);
  assert.equal(managerFor(list, {}), null);
  // A project you made finds its own by its id, wherever its folder is.
  assert.equal(managerFor(list, { projectId: "p1" }), launch);
  assert.equal(managerFor(list, { projectId: "p1", folder: "/elsewhere" }), launch);
  // A Captain that belongs to a project you made is never a repo card's by folder…
  assert.equal(managerFor(list, { folder: "/Users/a/Friday/Projects/launch-plan" }, new Set(["p1"])), null);
  // …nor another made project's.
  assert.equal(managerFor(list, { projectId: "p2", folder: "/Users/a/Friday/Projects/launch-plan" }, new Set(["p1", "p2"])), null);
  // Its project deleted, it is its folder's again.
  assert.equal(managerFor(list, { folder: "/Users/a/Friday/Projects/launch-plan" }, new Set()), launch);
  // A project you made with no Captain of its own takes the one in its folder, one that belongs to no project.
  assert.equal(managerFor(list, { projectId: "p3", folder: "/code/acme/web" }, new Set(["p1", "p3"])), acme);
});

let t = 0;
const row = (sid: string, name: string, path?: string, extra: Partial<RecentSession> = {}): RecentSession => ({ sid, title: sid, invite: "i", role: "owner", openedAt: ++t, repos: [{ name, live: false, ...(path ? { path } : {}) }], ...extra });

test("repo cards: one folder by a name keeps the name as its key; two folders by one name are two cards", () => {
  const one = [row("a", "shop", "/code/shop"), row("b", "shop", "/code/shop"), row("c", "shop", "/Users/a/.friday/worktrees/shop-1a2b3c4d")];
  const g1 = repoGroupsOf(one);
  assert.deepEqual(g1.map((g) => [g.key, g.chats.map((c) => c.sid)]), [["shop", ["a", "b", "c"]]]);
  assert.equal(g1[0]!.folder, "/code/shop");

  const two = [row("w1", "web", "/code/acme/web"), row("w2", "web", "/code/acme/web"), row("w3", "web", "/code/side-project/web"), row("w4", "web", "/Users/a/.friday/worktrees/web-1a2b3c4d"), row("w5", "web")];
  const g2 = repoGroupsOf(two);
  // The busiest folder keeps the name (its place and fold kept); the other gets its own card; copies and folderless go with the busiest.
  assert.deepEqual(
    g2.map((g) => [g.key, g.name, g.folder, g.chats.map((c) => c.sid)]),
    [
      ["web", "web", "/code/acme/web", ["w1", "w2", "w4", "w5"]],
      ["web@@/code/side-project/web", "web", "/code/side-project/web", ["w3"]],
    ],
  );
  // The key comes from every thread, so a card filed from a subset (Needs you away) keeps the same key.
  const keyOf = repoKeyer(two);
  assert.equal(keyOf(two[2]!.repos![0]!), "web@@/code/side-project/web");
  assert.deepEqual(repoGroupsOf([two[2]!], keyOf).map((g) => g.key), ["web@@/code/side-project/web"]);
});

test("same name, the parent folder said faint, only then", () => {
  assert.equal(parentWord("/code/acme/web/"), "acme");
  const word = sameNameWord([
    { name: "web", folder: "/code/acme/web" },
    { name: "Web", folder: "/code/side-project/web" },
    { name: "todo-app", folder: "/code/todo-app" },
    { name: "Notes site" },
  ]);
  assert.equal(word({ name: "web", folder: "/code/acme/web" }), "acme");
  assert.equal(word({ name: "web", folder: "/code/side-project/web" }), "side-project");
  assert.equal(word({ name: "todo-app", folder: "/code/todo-app" }), "");
  assert.equal(word({ name: "Notes site" }), "");
  // One project shown twice (its folder the same) is not two.
  assert.equal(sameNameWord([{ name: "web", folder: "/a/web" }, { name: "web", folder: "/a/web/" }])({ name: "web", folder: "/a/web" }), "");
});

test("capFolder: a folder Friday made is a project's folder for its Captain; Friday's copies and crew homes never", () => {
  assert.equal(capFolder([row("m", "notes-site", "/Users/a/Friday/Projects/notes-site", {})]), "/Users/a/Friday/Projects/notes-site");
  assert.equal(capFolder([row("c", "web", "/Users/a/.friday/worktrees/web-1"), row("d", "web", "/Users/a/Friday/teammates/Ivy")]), undefined);
  assert.equal(capFolder([row("c", "web", "/Users/a/.friday/worktrees/web-1"), row("e", "web", "/code/web")]), "/code/web");
});
