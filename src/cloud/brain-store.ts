import type { BrainEntry, BrainRepoMeta, BrainStore } from "../brain.js";
import type { ArchiveDb } from "./archive.js";

/**
 * The Postgres brain store (M7 phase 3): the same entries/repos/flag the
 * Redis store keeps (brain.ts), in Postgres instead — so the project brain
 * survives a brain-host move and sits beside the archive and usage ledger.
 * The tenant string is the registry's own prefix (workspace-scoped, opaque).
 * Falls back to RedisBrainStore when the deployment has no pool (main.ts).
 */
export class PgBrainStore implements BrainStore {
  constructor(
    private db: ArchiveDb,
    private tenant: string,
  ) {}

  async off(): Promise<boolean> {
    const { rows } = await this.db.query("select off from brain_settings where tenant = $1", [this.tenant]);
    const v = rows[0]?.off;
    return v === true || v === "t";
  }

  async setOff(off: boolean): Promise<void> {
    if (!off) {
      await this.db.query("delete from brain_settings where tenant = $1", [this.tenant]);
      return;
    }
    await this.db.query("insert into brain_settings (tenant, off) values ($1, true) on conflict (tenant) do update set off = true", [this.tenant]);
  }

  async repos(): Promise<Record<string, BrainRepoMeta>> {
    const { rows } = await this.db.query("select repo, name, at_ms, sids from brain_repos where tenant = $1", [this.tenant]);
    const out: Record<string, BrainRepoMeta> = {};
    for (const r of rows) out[String(r.repo)] = { name: String(r.name ?? ""), at: Number(r.at_ms ?? 0), sids: asSids(r.sids) };
    return out;
  }

  async repo(repo: string): Promise<BrainRepoMeta | null> {
    const { rows } = await this.db.query("select name, at_ms, sids from brain_repos where tenant = $1 and repo = $2", [this.tenant, repo]);
    const r = rows[0];
    return r ? { name: String(r.name ?? ""), at: Number(r.at_ms ?? 0), sids: asSids(r.sids) } : null;
  }

  async putRepo(repo: string, meta: BrainRepoMeta): Promise<void> {
    await this.db.query(
      "insert into brain_repos (tenant, repo, name, at_ms, sids) values ($1, $2, $3, $4, $5) on conflict (tenant, repo) do update set name = excluded.name, at_ms = excluded.at_ms, sids = excluded.sids",
      [this.tenant, repo, meta.name, Math.floor(meta.at), JSON.stringify(meta.sids ?? [])],
    );
  }

  async entries(repo: string): Promise<BrainEntry[]> {
    const { rows } = await this.db.query("select entry from brain_entries where tenant = $1 and repo = $2", [this.tenant, repo]);
    return rows.flatMap((r) => {
      const e = asEntry(r.entry);
      return e ? [e] : [];
    });
  }

  async entry(repo: string, id: string): Promise<BrainEntry | null> {
    const { rows } = await this.db.query("select entry from brain_entries where tenant = $1 and repo = $2 and entry_id = $3", [
      this.tenant,
      repo,
      id,
    ]);
    return rows[0] ? asEntry(rows[0].entry) : null;
  }

  async putEntry(repo: string, entry: BrainEntry): Promise<void> {
    await this.db.query(
      "insert into brain_entries (tenant, repo, entry_id, entry, at) values ($1, $2, $3, $4, $5) on conflict (tenant, repo, entry_id) do update set entry = excluded.entry, at = excluded.at",
      [this.tenant, repo, entry.id, JSON.stringify(entry), Math.floor(entry.at ?? Date.now())],
    );
  }

  async deleteEntries(repo: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    await this.db.query("delete from brain_entries where tenant = $1 and repo = $2 and entry_id = any($3)", [this.tenant, repo, ids]);
  }
}

/** jsonb arrives parsed from `pg`; a string means a driver/transport variant — accept both. */
function asEntry(v: unknown): BrainEntry | null {
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as BrainEntry;
    } catch {
      return null;
    }
  }
  return v && typeof v === "object" ? (v as BrainEntry) : null;
}

function asSids(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
  if (typeof v === "string") {
    try {
      const p = JSON.parse(v) as unknown;
      return Array.isArray(p) ? p.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }
  return [];
}
