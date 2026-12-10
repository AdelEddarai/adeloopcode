// Settings, redesigned (Arun, 2026-12-04, approving the mock: "your mockups of settings ... is good"): eight pages, a search
// that finds single settings (settings/registry.tsx), and every old section name landing on the page that holds it now.
import assert from "node:assert/strict";
import test from "node:test";

const ids = async (q: string) => {
  const { SECTIONS } = await import("../src/client/Settings.js");
  const { settingsMatching } = await import("../src/client/settings/registry.js");
  return settingsMatching(q, SECTIONS).map((s) => s.id);
};

test("eight pages, About set apart; Usage is not one of them", async () => {
  const { SECTIONS, GROUPS } = await import("../src/client/settings-sections.js");
  const mine = SECTIONS.filter((s) => s.group !== "Workspace").map((s) => s.label);
  assert.deepEqual(mine.filter((l) => l !== "Profile"), ["General", "Coding tools", "Agents", "Checks & review", "Connections", "Devices", "Storage & data", "About"]);
  assert.deepEqual(GROUPS, ["Settings", "Workspace", "About"]);
  assert.equal(SECTIONS.at(-1)!.id, "about");
  assert.ok(!SECTIONS.some((s) => /usage/i.test(s.label)), "Usage is a link from Agents");
  // A group's pages sit together, in the order the groups are listed.
  const order = SECTIONS.map((s) => GROUPS.indexOf(s.group));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test("search finds single settings by their own words, and their page's", async () => {
  const sound = await ids("sound");
  assert.deepEqual(sound.slice(0, 2).sort(), ["chime", "done-sound"], "both sounds");
  assert.deepEqual(await ids("dark mode"), ["theme"]);
  assert.ok((await ids("accent")).includes("accent"));
  assert.deepEqual(await ids("reduce motion"), ["reduce-motion"]);
  assert.ok((await ids("keep awake")).includes("keep-awake"));
  assert.equal((await ids("GitHub"))[0], "github");
  assert.ok((await ids("export")).includes("backup"));
  assert.ok((await ids("api key")).includes("own-models"));
  assert.ok((await ids("budget")).includes("usage"));
  assert.ok((await ids("mouse")).includes("computer-use"));
  assert.deepEqual(await ids("zzqx"), []);
  assert.deepEqual(await ids("  "), []);
  // Mods are gone from every edition (Arun, 2026-11-20).
  assert.deepEqual(await ids("mods"), []);
  // This computer's settings aren't found where there is no computer of yours: the hosted edition's search runs without it.
  // The open-source edition is the local one: its search has them (the test's page starts as the hosted edition).
  (await import("../src/client/edition.js")).setEdition("local");
  assert.ok((await ids("ssh")).includes("other-computers"));
  assert.ok((await ids("proof")).includes("proof-clips"));
  assert.ok((await ids("wallpaper")).includes("backdrop"));
});

test("every setting in the search has a page that exists, and an id of its own on it", async () => {
  const { SECTIONS } = await import("../src/client/settings-sections.js");
  const { SETTINGS } = await import("../src/client/settings/registry.js");
  for (const s of SETTINGS) assert.ok(SECTIONS.some((p) => p.id === s.page), `${s.id} on ${s.page}`);
  const seen = new Map<string, string>();
  for (const s of SETTINGS) {
    // The hosted and the open-source privacy rows share one id, each only in its own edition.
    if (seen.has(s.id) && s.id !== "share-usage") assert.fail(`${s.id} twice`);
    seen.set(s.id, s.page);
  }
});

test("old links land on the page that holds them now", async () => {
  const { settingsSection, ANCHORS } = await import("../src/client/settings-sections.js");
  const to: Record<string, string> = {
    appearance: "general",
    backdrop: "general",
    notifications: "general",
    voice: "general",
    shortcuts: "general",
    "coding-tools": "tools",
    tools: "tools",
    "own-models": "tools",
    models: "tools",
    memory: "agents",
    permissions: "agents",
    computer: "devices",
    machine: "devices",
    phone: "devices",
    "other-computers": "devices",
    computers: "devices",
    hosts: "devices",
    chrome: "connections",
    github: "connections",
    channels: "connections",
    privacy: "data",
    analytics: "data",
    storage: "data",
    data: "data",
    updates: "about",
    about: "about",
    help: "about",
    feedback: "about",
  };
  for (const [old, page] of Object.entries(to)) assert.equal(settingsSection(old), page, old);
  for (const old of Object.keys(ANCHORS)) assert.ok(settingsSection(old) !== "", old);
  // An unknown name opens the first page.
  assert.equal(settingsSection("nonsense"), "general");
});
