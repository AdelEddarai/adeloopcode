// Postgres brain store (src/cloud/brain-store.ts, M7 phase 3): the project
// brain's entries/repos/flag in Postgres behind the same BrainStore surface
// the Redis store implements — tenant+repo scoped, damaged rows read absent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PgBrainStore } from "../src/cloud/brain-store.js";
import type { BrainEntry } from "../src/brain.js";
import type { ArchiveDb } from "../src/cloud/archive.js";

class FakeDb implements ArchiveDb {
  settings = new Map<string, boolean>();
  repos = new Map<string, { name: string; at_ms: number; sids: string }>();
  entries = new Map<string, unknown>();

  async query(sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    const q = sql.replace(/\s+/g, " ");
    if (q.startsWith("select off from brain_settings")) {
      const t = String(params[0]);
      return { rows: this.settings.has(t) ? [{ off: this.settings.get(t) }] : [] };
    }
    if (q.startsWith("insert into brain_settings")) {
      this.settings.set(String(params[0]), true);
      return { rows: [] };
    }
    if (q.startsWith("delete from brain_settings")) {
      this.settings.delete(String(params[0]));
      return { rows: [] };
    }
    if (q.startsWith("select repo, name, at_ms, sids from brain_repos")) {
      const t = String(params[0]);
      return {
        rows: [...this.repos.entries()]
          .filter(([k]) => k.startsWith(`${t}|`))
          .map(([k, v]) => ({ repo: k.split("|")[1], name: v.name, at_ms: v.at_ms, sids: v.sids })),
      };
    }
    if (q.startsWith("select name, at_ms, sids from brain_repos")) {
      const v = this.repos.get(`${params[0]}|${params[1]}`);
      return { rows: v ? [{ name: v.name, at_ms: v.at_ms, sids: v.sids }] : [] };
    }
    if (q.startsWith("insert into brain_repos")) {
      const [t, repo, name, at, sids] = params as [string, string, string, number, string];
      this.repos.set(`${t}|${repo}`, { name, at_ms: at, sids });
      return { rows: [] };
    }
    if (q.startsWith("select entry from brain_entries") && q.includes("entry_id = $3")) {
      const v = this.entries.get(`${params[0]}|${params[1]}|${params[2]}`);
      return { rows: v === undefined ? [] : [{ entry: v }] };
    }
    if (q.startsWith("select entry from brain_entries")) {
      const prefix = `${params[0]}|${params[1]}|`;
      return { rows: [...this.entries.entries()].filter(([k]) => k.startsWith(prefix)).map(([, entry]) => ({ entry })) };
    }
    if (q.startsWith("insert into brain_entries")) {
      const [t, repo, id, entry] = params as [string, string, string, string];
      this.entries.set(`${t}|${repo}|${id}`, JSON.parse(entry) as unknown);
      return { rows: [] };
    }
    if (q.startsWith("delete from brain_entries")) {
      const [t, repo, ids] = params as [string, string, string[]];
      for (const id of ids) this.entries.delete(`${t}|${repo}|${id}`);
      return { rows: [] };
    }
    throw new Error(`unexpected SQL in fake: ${q.slice(0, 70)}`);
  }
}

const entry = (id: string, text: string): BrainEntry =>
  ({ id, key: id, text, kind: "fact", from: { tool: "person", name: "Sara" }, at: 100, uses: 0 }) as BrainEntry;

test("off flag: on by default, setOff round-trips", async () => {
  const s = new PgBrainStore(new FakeDb(), "tenant-a");
  assert.equal(await s.off(), false);
  await s.setOff(true);
  assert.equal(await s.off(), true);
  await s.setOff(false);
  assert.equal(await s.off(), false);
});

test("repos meta round-trips and stays tenant-scoped", async () => {
  const db = new FakeDb();
  const a = new PgBrainStore(db, "tenant-a");
  const b = new PgBrainStore(db, "tenant-b");
  await a.putRepo("repo1", { name: "Shop", at: 42, sids: ["s1", "s2"] });
  assert.deepEqual(await a.repo("repo1"), { name: "Shop", at: 42, sids: ["s1", "s2"] });
  assert.deepEqual(await a.repos(), { repo1: { name: "Shop", at: 42, sids: ["s1", "s2"] } });
  assert.equal(await b.repo("repo1"), null);
  assert.deepEqual(await b.repos(), {});
});

test("entries: put/get/list/delete, tenant+repo scoped, damaged rows skipped", async () => {
  const db = new FakeDb();
  const a = new PgBrainStore(db, "tenant-a");
  const b = new PgBrainStore(db, "tenant-b");
  await a.putEntry("repo1", entry("e1", "first"));
  await a.putEntry("repo1", entry("e2", "second"));
  await a.putEntry("repo2", entry("e3", "other repo"));
  await b.putEntry("repo1", entry("e1", "someone else's"));

  assert.equal((await a.entry("repo1", "e1"))?.text, "first");
  assert.equal((await a.entries("repo1")).length, 2);
  assert.equal((await b.entry("repo1", "e1"))?.text, "someone else's", "same id, other tenant: separate row");

  await a.putEntry("repo1", entry("e1", "first, updated"));
  assert.equal((await a.entry("repo1", "e1"))?.text, "first, updated", "put updates in place");

  db.entries.set("tenant-a|repo1|broken", "{not json");
  assert.equal((await a.entries("repo1")).length, 2, "a damaged row reads as absent, not a crash");
  assert.equal(await a.entry("repo1", "broken"), null);

  await a.deleteEntries("repo1", ["e1", "e2"]);
  assert.deepEqual(await a.entries("repo1"), []);
  assert.equal((await a.entries("repo2")).length, 1, "other repos untouched");
});
