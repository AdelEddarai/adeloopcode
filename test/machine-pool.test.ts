// Your computers as one pool (src/machine-pool.ts, src/machine-dispatch.ts): slots per computer, the reserve kept free here, a
// computer you said no to, the repo having to be there, the plan window left, spreading parts by room, what a computer going offline
// does to its runs, and where one agent is sent (or why it isn't). Pure: git is a stand-in.
import assert from "node:assert/strict";
import test from "node:test";
import { autoCap, cleanPool, noRoom, offlineStep, pickMachine, POOL_DEFAULTS, rankPool, slotsOf, slotsWords, spread, type PoolMachine, type PoolSettings } from "../src/machine-pool.js";
import { placeAgent, remoteRun, repoHere, type Git } from "../src/machine-dispatch.js";
import type { MachineFacts } from "../src/placement.js";

const MINI = "0123456789abcdef";
const BOX = "fedcba9876543210";
const facts = (x: Partial<MachineFacts> = {}): MachineFacts => ({ v: 1, platform: "darwin", arch: "arm64", cpus: 8, memGb: 16, freeDiskGb: 200, power: "ac", batteryPercent: null, load: 0.1, agents: 0, limits: {}, repos: [{ name: "acme/shop", path: "/Users/maya/code/shop" }], xcode: false, docker: false, localModels: [], at: 0, ...x });
const claude = [{ tool: "claude", name: "Claude Code", loggedIn: true }];
const here = (x: Partial<PoolMachine> = {}): PoolMachine => ({ id: "", name: "MacBook", connected: true, here: true, tools: claude, facts: facts({ power: "battery", batteryPercent: 80 }), ...x });
const mini = (x: Partial<PoolMachine> = {}): PoolMachine => ({ id: MINI, name: "Mac mini", connected: true, tools: claude, facts: facts({ repos: [{ name: "acme/shop", path: "/Users/maya/src/shop" }] }), ...x });
const box = (x: Partial<PoolMachine> = {}): PoolMachine => ({ id: BOX, name: "Build box", connected: true, tools: claude, facts: facts({ platform: "linux", cpus: 32, memGb: 64, repos: [{ name: "acme/shop", path: "/home/maya/shop" }] }), ...x });
const on = (x: Partial<PoolSettings> = {}): PoolSettings => ({ ...POOL_DEFAULTS, spread: true, ...x });

test("Auto slots come from cores and memory; a cap you set wins; this computer keeps its reserve", () => {
  assert.equal(autoCap(facts({ cpus: 8, memGb: 16 })), 4);
  assert.equal(autoCap(facts({ cpus: 32, memGb: 64 })), 8, "at most 8 on Auto");
  assert.equal(autoCap(facts({ cpus: 2, memGb: 4 })), 1, "at least 1");
  assert.equal(autoCap(null), 2, "an older Friday that says nothing");
  assert.deepEqual(slotsOf(here(), on()), { cap: 4, set: false, used: 0, reserved: 1, free: 3 });
  assert.deepEqual(slotsOf(mini({ facts: facts({ agents: 3 }) }), on({ machines: { [MINI]: { allow: true, cap: 4 } } })), { cap: 4, set: true, used: 3, reserved: 0, free: 1 });
  // Friday's own count of what it just sent there counts when the computer's facts are older.
  assert.equal(slotsOf(mini({ running: 4 }), on()).free, 0);
  assert.equal(slotsWords(slotsOf(mini({ running: 4 }), on())), "Busy, 4 of 4");
  assert.equal(slotsWords(slotsOf(mini(), on())), "4 of 4 free");
  assert.equal(slotsWords(slotsOf(mini(), on()), false), "Not sent work");
});

test("settings as saved are made safe", () => {
  const s = cleanPool({ spread: true, reserve: 99, offline: "handoff", handoffAfterMin: 7, machines: { [MINI]: { allow: false, cap: 40 }, "not-an-id": { allow: false }, "": { allow: true, cap: 2 } } });
  assert.equal(s.reserve, 4);
  assert.equal(s.offline, "handoff");
  assert.equal(s.handoffAfterMin, 10, "only the offered waits");
  assert.deepEqual(s.machines[MINI], { allow: false, cap: 16 });
  assert.equal(s.machines["not-an-id"], undefined);
  assert.deepEqual(s.machines[""], { allow: true, cap: 2 });
  assert.deepEqual(cleanPool("junk"), POOL_DEFAULTS);
});

test("the best computer with room takes the next agent; no room anywhere is said plainly", () => {
  const list = [here(), mini(), box()];
  const top = pickMachine(list, { tool: "claude", repo: "acme/shop", needRepo: true }, on());
  assert.equal(top?.id, BOX, "the big idle box on power, before the laptop on battery");
  assert.ok(top!.why.includes("8 free"));
  // You said no to the box: never sent work, whatever its room.
  const no = rankPool(list, { tool: "claude" }, on({ machines: { [BOX]: { allow: false } } }));
  assert.equal(no.find((p) => p.id === BOX)!.ok, false);
  assert.equal(no.find((p) => p.id === BOX)!.not, "You turned off sending work here");
  // The repo isn't cloned on the mini: not offered work in it. This computer has the folder itself.
  const noRepo = rankPool([here(), mini({ facts: facts({ repos: [] }) })], { tool: "claude", repo: "acme/shop", needRepo: true }, on());
  assert.match(noRepo.find((p) => p.id === MINI)!.not!, /shop isn't cloned there/);
  assert.equal(noRepo.find((p) => p.id === "")!.ok, true);
  // Claude Code out of its window on the box: not a slot (placement.ts), and never answered by another account.
  const out = rankPool([box({ facts: facts({ cpus: 32, memGb: 64, limits: { claude: { usedPercent: 99, resetsAt: null, window: "5-hour" } } }) })], { tool: "claude" }, on());
  assert.match(out[0]!.not!, /out of its 5-hour limit/);
  // Not signed in there: not a slot either.
  assert.match(rankPool([mini({ tools: [{ tool: "claude", name: "Claude Code", loggedIn: false }] })], { tool: "claude" }, on())[0]!.not!, /isn't signed in/);
  // Everything full.
  const full = [here({ running: 3 }), mini({ running: 4 })];
  assert.equal(pickMachine(full, { tool: "claude" }, on()), null);
  assert.match(noRoom(rankPool(full, { tool: "claude" }, on()), { tool: "claude" }), /No computer has room for Claude Code now \(.*All 4 slots busy/);
});

test("several parts spread by room rather than all landing on the top computer", () => {
  const list = [here(), mini(), box({ facts: facts({ cpus: 4, memGb: 8, repos: [{ name: "acme/shop", path: "/home/maya/shop" }] }) })];
  const got = spread(6, list, { tool: "claude" }, on({ machines: { [MINI]: { allow: true, cap: 2 } } }));
  const count = (id: string | null) => got.filter((g) => g === id).length;
  assert.equal(count(MINI), 2, "its cap");
  assert.equal(count(BOX), 2, "Auto: 2 for 4 cores and 8 GB");
  assert.equal(count(""), 2, "this computer: 4 less its reserve of 1, so up to 3, but only 2 parts are left");
  assert.equal(count(null), 0);
  assert.equal(spread(12, list, { tool: "claude" }, on()).filter((g) => g === null).length, 3, "9 slots in all (3 here, 4 on the mini, 2 on the box): the last three wait");
});

test("a computer gone offline: its runs wait, or are handed on after your wait when you chose that and someone can take them", () => {
  assert.equal(offlineStep(60 * 60_000, on(), true), "wait", "waiting is the default");
  const hand = on({ offline: "handoff", handoffAfterMin: 10 });
  assert.equal(offlineStep(9 * 60_000, hand, true), "wait");
  assert.equal(offlineStep(10 * 60_000, hand, true), "handoff");
  assert.equal(offlineStep(60 * 60_000, hand, false), "wait", "nobody to take it");
});

/** git as a folder here would answer: its remote, its branch, whether that is pushed. */
const gitFor = (o: { remote?: string; branch?: string; pushed?: boolean }): Git => async (_cwd, args) => {
  if (args[0] === "remote") return o.remote ? `${o.remote}\n` : Promise.reject(new Error("no remote"));
  if (args[0] === "rev-parse" && args[1] === "--abbrev-ref") return `${o.branch ?? "HEAD"}\n`;
  if (args[0] === "rev-parse" && args[1] === "--verify") return o.pushed ? "abc123\n" : Promise.reject(new Error("no such ref"));
  return "";
};

test("the repo a folder is, as another computer would find it", async () => {
  assert.deepEqual(await repoHere(gitFor({ remote: "git@github.com:acme/shop.git", branch: "fix-cart", pushed: true }), "/Users/maya/code/shop"), { repo: "acme/shop", remote: "git@github.com:acme/shop.git", branch: "fix-cart", pushed: true });
  assert.equal(await repoHere(gitFor({}), "/x"), null);
  assert.equal((await repoHere(gitFor({ remote: "https://github.com/acme/shop", branch: "HEAD" }), "/x"))!.branch, null, "detached");
});

test("one agent goes to that computer's clone on this branch, fetched; or is refused there with what to do", async () => {
  const cwd = "/Users/maya/code/shop";
  const pushed = gitFor({ remote: "git@github.com:acme/shop.git", branch: "fix-cart", pushed: true });
  const list = [here(), mini(), box()];
  // Spreading off and nothing picked: here, as before.
  assert.deepEqual(await placeAgent({ list, settings: POOL_DEFAULTS, git: pushed, cwd, tool: "claude" }), { here: true });
  // The pool's choice.
  const auto = (await placeAgent({ list, settings: on(), git: pushed, cwd, tool: "claude" })) as { here: false; id: string; cwd: string; aside?: unknown };
  assert.equal(auto.here, false);
  assert.deepEqual({ id: auto.id, cwd: auto.cwd }, { id: BOX, cwd: "/home/maya/shop" });
  const aside = auto.aside as { branch: string; base: string; fetch: boolean };
  assert.equal(aside.base, "origin/fix-cart", "from origin's copy of this branch");
  assert.match(aside.branch, /^friday\/claude-[a-z0-9]+$/, "on a branch of its own: the branch may be checked out in that clone");
  assert.equal(aside.fetch, true);
  // Picked by hand.
  const hand = (await placeAgent({ list, settings: POOL_DEFAULTS, git: pushed, cwd, tool: "claude", machine: MINI })) as { cwd: string };
  assert.equal(hand.cwd, "/Users/maya/src/shop");
  // This computer picked by hand is here.
  assert.deepEqual(await placeAgent({ list, settings: POOL_DEFAULTS, git: pushed, cwd, machine: "" }), { here: true });
  // Not cloned there.
  const noClone = await placeAgent({ list: [here(), mini({ facts: facts({ repos: [] }) })], settings: POOL_DEFAULTS, git: pushed, cwd, tool: "claude", machine: MINI });
  assert.match("error" in noClone ? noClone.error : "", /Mac mini can't take it now: shop isn't cloned there\. Clone it there \(git clone git@github\.com:acme\/shop\.git\), or pick another computer\./);
  // The branch isn't pushed: refused by hand, kept here by the pool.
  const local = gitFor({ remote: "git@github.com:acme/shop.git", branch: "wip", pushed: false });
  assert.match((await placeAgent({ list, settings: POOL_DEFAULTS, git: local, cwd, machine: MINI }) as { error: string }).error, /wip isn't pushed, so Mac mini can't start from it/);
  assert.deepEqual(await placeAgent({ list, settings: on(), git: local, cwd }), { here: true, why: "branch not pushed" });
  // No remote at all.
  assert.match((await placeAgent({ list, settings: POOL_DEFAULTS, git: gitFor({}), cwd, machine: MINI }) as { error: string }).error, /shop has no git remote/);
  // Gone from your computers.
  assert.match((await placeAgent({ list, settings: POOL_DEFAULTS, git: pushed, cwd, machine: "1111111111111111" }) as { error: string }).error, /isn't one of yours/);
  // "Any computer" with nowhere to go says so, rather than starting here.
  const any = await placeAgent({ list: [here({ running: 3 }), mini({ running: 4 })], settings: POOL_DEFAULTS, git: pushed, cwd, tool: "claude", machine: "any" });
  assert.match("error" in any ? any.error : "", /No computer has room/);
});

test("the record of remote runs keeps only names, ids and a short note", () => {
  const r = remoteRun({ at: 1, machine: MINI + "zzzzzzzzz", name: "x".repeat(100), what: "sent", by: "Maya", note: "n".repeat(500), sid: "s1", lane: "l2", tool: "claude" });
  assert.equal(r.machine.length, 20);
  assert.equal(r.name.length, 60);
  assert.equal(r.note!.length, 200);
  assert.deepEqual(Object.keys(r).sort(), ["at", "by", "lane", "machine", "name", "note", "sid", "tool", "what"]);
});
