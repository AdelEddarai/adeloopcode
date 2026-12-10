// ACode Cloud session archive (src/cloud/archive.ts, M2c): events buffer then
// flush in seq order, the per-user index lists/hides/restores like the store
// expects, and drop removes everything. The fake DB mirrors the SQL in
// archive.ts (params are positional there) — a real Postgres run comes with
// the `pg` wiring in src/cloud/main.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PostgresSessionArchive, type ArchiveDb } from "../src/cloud/archive.js";

class FakeDb implements ArchiveDb {
  events = new Map<string, Map<number, string>>();
  index = new Map<string, { sid: string; userId: string; at: number; hidden: boolean }>();

  async query(sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    const q = sql.replace(/\s+/g, " ");
    if (q.startsWith("insert into acode_session_events")) {
      const [sid, seq, raw] = params as [string, number, string];
      const bySeq = this.events.get(sid) ?? new Map<number, string>();
      if (!bySeq.has(seq)) bySeq.set(seq, raw);
      this.events.set(sid, bySeq);
      return { rows: [] };
    }
    if (q.startsWith("select raw from acode_session_events")) {
      const [sid] = params as [string];
      const bySeq = this.events.get(sid) ?? new Map<number, string>();
      return { rows: [...bySeq.entries()].sort((a, b) => a[0] - b[0]).map(([, raw]) => ({ raw })) };
    }
    if (q.startsWith("select coalesce(max(seq)")) {
      const [sid] = params as [string];
      const bySeq = this.events.get(sid);
      const seq = bySeq && bySeq.size ? Math.max(...bySeq.keys()) : 0;
      return { rows: [{ seq }] };
    }
    if (q.startsWith("delete from acode_session_events")) {
      this.events.delete(String(params[0]));
      return { rows: [] };
    }
    if (q.startsWith("delete from acode_session_index")) {
      for (const [k, v] of this.index) if (v.sid === params[0]) this.index.delete(k);
      return { rows: [] };
    }
    if (q.startsWith("insert into acode_session_index")) {
      const [sid, userId, at, bump, show] = params as [string, string, number, boolean, boolean];
      const key = `${sid}|${userId}`;
      const cur = this.index.get(key);
      this.index.set(key, {
        sid,
        userId,
        at: cur && !bump ? cur.at : at,
        hidden: cur && !show ? cur.hidden : false,
      });
      return { rows: [] };
    }
    if (q.startsWith("update acode_session_index set hidden")) {
      const [sid, userId] = params as [string, string];
      const cur = this.index.get(`${sid}|${userId}`);
      if (cur) cur.hidden = true;
      return { rows: [] };
    }
    if (q.startsWith("select sid, listed_at_ms")) {
      const [userId, limit] = params as [string, number];
      const rows = [...this.index.values()]
        .filter((v) => v.userId === userId && !v.hidden)
        .sort((a, b) => b.at - a.at)
        .slice(0, limit)
        .map((v) => ({ sid: v.sid, listed_at_ms: v.at }));
      return { rows };
    }
    if (q.startsWith("select sid from acode_session_index")) {
      const [userId] = params as [string];
      return { rows: [...this.index.values()].filter((v) => v.userId === userId && v.hidden).map((v) => ({ sid: v.sid })) };
    }
    throw new Error(`unexpected SQL in fake: ${q.slice(0, 80)}`);
  }
}

test("events buffer, flush in order, read back whole, and report lastSeq", async () => {
  const archive = new PostgresSessionArchive(new FakeDb());
  archive.push("s1", 1, ['{"seq":1,"type":"a"}', '{"seq":2,"type":"b"}']);
  archive.push("s1", 3, ['{"seq":3,"type":"c"}']);
  await archive.flush();

  assert.deepEqual(await archive.read("s1"), ['{"seq":1,"type":"a"}', '{"seq":2,"type":"b"}', '{"seq":3,"type":"c"}']);
  assert.equal(await archive.lastSeq("s1"), 3);
  assert.equal(await archive.lastSeq("nope"), 0);

  // Re-flush of the same seqs is a no-op (on conflict do nothing).
  archive.push("s1", 2, ['{"seq":2,"CHANGED":true}']);
  await archive.flush();
  assert.equal((await archive.read("s1"))[1], '{"seq":2,"type":"b"}');
});

test("the index lists newest first, respects bump/show, hides and drops", async () => {
  const archive = new PostgresSessionArchive(new FakeDb());
  await archive.listed("u1", "s1", 100, { bump: false });
  await archive.listed("u1", "s2", 200, { bump: false });
  await archive.listed("u2", "s3", 300, { bump: false });
  assert.deepEqual(await archive.mine("u1", 10), [
    { sid: "s2", at: 200 },
    { sid: "s1", at: 100 },
  ]);

  // bump=false keeps the old timestamp; bump=true moves it.
  await archive.listed("u1", "s1", 999, { bump: false });
  assert.deepEqual((await archive.mine("u1", 10))[0], { sid: "s2", at: 200 });
  await archive.listed("u1", "s1", 999, { bump: true });
  assert.deepEqual((await archive.mine("u1", 10))[0], { sid: "s1", at: 999 });

  await archive.hide("u1", "s2");
  assert.deepEqual(await archive.hidden("u1"), ["s2"]);
  assert.deepEqual(await archive.mine("u1", 10), [{ sid: "s1", at: 999 }]);

  // listed with show restores it (the store's re-open path).
  await archive.listed("u1", "s2", 1000, { bump: true, show: true });
  assert.deepEqual(await archive.hidden("u1"), []);
  assert.deepEqual((await archive.mine("u1", 1))[0], { sid: "s2", at: 1000 });

  archive.push("s1", 1, ['{"seq":1}']);
  await archive.flush();
  await archive.drop("s1");
  assert.deepEqual(await archive.read("s1"), []);
  assert.deepEqual(await archive.mine("u1", 10), [{ sid: "s2", at: 1000 }]);
});
