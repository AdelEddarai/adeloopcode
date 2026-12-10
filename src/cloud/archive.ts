import type { SessionArchive } from "../session/store.js";

/**
 * Postgres session archive for ACode Cloud (M2c): the lasting copy of every
 * session's event log (Redis keeps the live tail; this keeps the whole log,
 * plus the per-user session index `listed/mine/hide/hidden`).
 * Schema: src/cloud/archive-schema.sql (apply in Supabase later).
 *
 * The database is injected as a bare query function so this file needs no
 * driver package in the root app yet: src/cloud/main.ts builds it from `pg`
 * when ACODE_ARCHIVE=1 (install step, see plan.md). Tests inject a fake.
 */
export interface ArchiveDb {
  query(sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

interface Pending {
  raws: string[];
  firstSeq: number;
}

export class PostgresSessionArchive implements SessionArchive {
  private pending = new Map<string, Pending>();

  constructor(private db: ArchiveDb) {}

  /** Buffers events; flush() writes them. Seq is firstSeq + index (the store injects seq into each raw). */
  push(sid: string, firstSeq: number, raws: string[]): void {
    const cur = this.pending.get(sid);
    if (cur) cur.raws.push(...raws);
    else this.pending.set(sid, { firstSeq, raws: [...raws] });
  }

  async flush(): Promise<void> {
    if (this.pending.size === 0) return;
    const batches = [...this.pending.entries()];
    this.pending.clear();
    for (const [sid, { firstSeq, raws }] of batches) {
      for (let i = 0; i < raws.length; i++) {
        await this.db.query(
          "insert into acode_session_events (sid, seq, raw) values ($1, $2, $3) on conflict (sid, seq) do nothing",
          [sid, firstSeq + i, raws[i]],
        );
      }
    }
  }

  async read(sid: string): Promise<string[]> {
    const { rows } = await this.db.query(
      "select raw from acode_session_events where sid = $1 order by seq asc",
      [sid],
    );
    return rows.map((r) => String(r.raw));
  }

  async lastSeq(sid: string): Promise<number> {
    const { rows } = await this.db.query(
      "select coalesce(max(seq), 0) as seq from acode_session_events where sid = $1",
      [sid],
    );
    return Number(rows[0]?.seq ?? 0) || 0;
  }

  async drop(sid: string): Promise<void> {
    this.pending.delete(sid);
    await this.db.query("delete from acode_session_events where sid = $1", [sid]);
    await this.db.query("delete from acode_session_index where sid = $1", [sid]);
  }

  async listed(userId: string, sid: string, at: number, opts: { bump: boolean; show?: boolean }): Promise<void> {
    await this.db.query(
      `insert into acode_session_index (sid, user_id, listed_at_ms, hidden)
       values ($1, $2, $3, false)
       on conflict (sid, user_id) do update set
         listed_at_ms = case when $4 then excluded.listed_at_ms else acode_session_index.listed_at_ms end,
         hidden = case when $5 then false else acode_session_index.hidden end`,
      [sid, userId, at, opts.bump, opts.show ?? false],
    );
  }

  async hide(userId: string, sid: string): Promise<void> {
    await this.db.query(
      "update acode_session_index set hidden = true where sid = $1 and user_id = $2",
      [sid, userId],
    );
  }

  async mine(userId: string, limit: number): Promise<{ sid: string; at: number }[]> {
    const { rows } = await this.db.query(
      "select sid, listed_at_ms from acode_session_index where user_id = $1 and hidden = false order by listed_at_ms desc limit $2",
      [userId, limit],
    );
    return rows.map((r) => ({ sid: String(r.sid), at: Number(r.listed_at_ms ?? 0) }));
  }

  async hidden(userId: string): Promise<string[]> {
    const { rows } = await this.db.query(
      "select sid from acode_session_index where user_id = $1 and hidden = true",
      [userId],
    );
    return rows.map((r) => String(r.sid));
  }
}
