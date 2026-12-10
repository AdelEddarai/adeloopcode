import type { ArchiveDb } from "./archive.js";
import { hashMachineToken } from "./token-verifier.js";
import type { MachineTokenVerifier } from "./links.js";

/**
 * Production machine-token verification (M2+): looks the token's SHA-256 hash
 * up in the dashboard's `api_tokens` table (cloud/src/lib/schema.ts — same
 * hashing as cloud/src/lib/tokens.ts, so dashboard-issued tokens verify here
 * unchanged), and touches `last_used_at`. Revoked tokens never verify.
 *
 * The machine id is the linked `machines` row when one exists for the token
 * (minted at desktop-connect time, M3), else the token row itself — stable
 * either way, so a machine keeps its identity across the upgrade.
 * The DB is injected like the archive's (no driver package needed here;
 * src/cloud/main.ts builds it from `pg` when ACODE_TOKENS_DB=1).
 */
export function dbTokenVerifier(db: ArchiveDb): MachineTokenVerifier {
  return async (token: string) => {
    const { rows } = await db.query(
      `select coalesce(m.id, t.id) as machine_id,
              coalesce(m.name, t.name) as machine_name,
              t.id as token_id,
              u.id as user_id,
              u.name as user_name
       from api_tokens t
       join "user" u on u.id = t.user_id
       left join machines m on m.api_token_id = t.id
       where t.token_hash = $1 and t.revoked_at is null
       limit 1`,
      [hashMachineToken(token)],
    );
    const r = rows[0];
    if (!r?.user_id || !r?.machine_id) return null;

    await db
      .query("update api_tokens set last_used_at = now() where id = $1", [r.token_id])
      .catch(() => {});

    return {
      userId: String(r.user_id),
      userName: String(r.user_name ?? "You"),
      machineId: String(r.machine_id),
      machineName: r.machine_name ? String(r.machine_name) : undefined,
    };
  };
}
