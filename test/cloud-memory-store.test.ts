// Cross-session memory (src/memory-store.ts, M7): personal + workspace lines
// in Redis, read back capped (200 lines / 25KB, newest kept), secrets refused,
// duplicates kept once — the store behind the runtime's recall/saveMemory seams.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Redis } from "ioredis";
import { RedisMemoryStore } from "../src/memory-store.js";

class FakeRedis {
  lists = new Map<string, string[]>();
  private list(key: string): string[] {
    let l = this.lists.get(key);
    if (!l) {
      l = [];
      this.lists.set(key, l);
    }
    return l;
  }
  async lrange(key: string, start: number, stop: number): Promise<string[]> {
    const l = this.lists.get(key) ?? [];
    const s = start < 0 ? Math.max(0, l.length + start) : start;
    const e = stop < 0 ? l.length + stop : Math.min(l.length - 1, stop);
    return l.slice(s, e + 1);
  }
  async rpush(key: string, ...vals: string[]): Promise<number> {
    this.list(key).push(...vals);
    return this.lists.get(key)!.length;
  }
  async ltrim(key: string, start: number, stop: number): Promise<string> {
    const l = this.list(key);
    const s = start < 0 ? Math.max(0, l.length + start) : start;
    const e = stop < 0 ? l.length + stop : Math.min(l.length - 1, stop);
    this.lists.set(key, l.slice(s, e + 1));
    return "OK";
  }
}

const store = () => new RedisMemoryStore(new FakeRedis() as unknown as Redis, "acode:");

test("personal lines are the driver's own; workspace lines are the team's", async () => {
  const m = store();
  assert.equal((await m.save("u:sara", "sara", "Prefers pnpm over npm", "personal")).ok, true);
  assert.equal((await m.save("u:sara", "sara", "Tests run with Redis up", "workspace")).ok, true);

  assert.match(await m.recall("u:sara", "sara"), /Prefers pnpm/);
  assert.match(await m.recall("u:sara", "sara"), /Tests run with Redis/);

  const omar = await m.recall("u:sara", "omar");
  assert.match(omar, /Tests run with Redis/, "workspace lines are shared");
  assert.doesNotMatch(omar, /Prefers pnpm/, "personal lines are not");

  assert.equal(await m.recall("u:other", "omar"), "", "another workspace sees neither");
});

test("duplicates keep once; whitespace-only and secrets are refused with a reason", async () => {
  const m = store();
  await m.save("ws", "u1", "Always run the typecheck", "personal");
  await m.save("ws", "u1", "Always run the typecheck", "personal");
  const recalled = await m.recall("ws", "u1");
  assert.equal(recalled.split("\n").filter((l) => l === "Always run the typecheck").length, 1);

  assert.deepEqual(await m.save("ws", "u1", "   ", "personal"), { ok: false, reason: "Nothing to remember yet — say what should be kept." });

  const key = "sk-ant-" + "api03-" + "A".repeat(36); // in two pieces so no secret scanner flags a made-up key
  const refused = await m.save("ws", "u1", `Use this key ${key} for deploys`, "personal");
  assert.equal(refused.ok, false);
  assert.match(refused.ok ? "" : refused.reason, /never keeps secrets/);
  assert.doesNotMatch(await m.recall("ws", "u1"), /sk-ant-/);
});

test("recall caps at 200 lines / 25KB, newest kept", async () => {
  const m = store();
  for (let i = 0; i < 220; i++) await m.save("ws", "u1", `line ${i}`, "personal");
  const lines = (await m.recall("ws", "u1")).split("\n");
  assert.equal(lines.length, 200);
  assert.equal(lines[0], "line 20", "oldest dropped from the read");
  assert.equal(lines.at(-1), "line 219");

  const big = store();
  for (let i = 0; i < 60; i++) await big.save("ws", "u1", `x${i}-` + "y".repeat(499), "personal");
  const read = await big.recall("ws", "u1");
  assert.ok(read.length <= 25_000, `read is ${read.length} chars, over the cap`);
  assert.match(read, /^x11-/, "the newest lines are kept, the oldest dropped from the read");
});
