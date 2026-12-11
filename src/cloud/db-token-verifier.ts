import type { ArchiveDb } from "./archive.js";
import { hashMachineToken } from "./token-verifier.js";
import type { MachineTokenVerifier } from "./links.js";

/**
 * Production machine-token verification (M2+): looks the token's SHA-256 hash
 * up in the dashboard's `api_tokens` table (cloud/src/lib/schema.ts — same
 * hashing as cloud/src/lib/tokens.ts, so dashboard-issued tokens verify here
 * unchanged), and touches `last_used_at`. Revoked or expired tokens never verify.
 *
 * The machine id is the linked `machines` row when one exists for the token;
 * on first connect the row is minted here (id = the token row's id, so the
 * identity is stable before and after), and `last_seen_at` is touched on
 * every connect — the dashboard's Machines list reads these rows.
 * The DB is injected like the archive's (no driver package needed here;
 * src/cloud/main.ts builds it from `pg` when ACODE_TOKENS_DB=1).
 */
export function dbTokenVerifier(db: ArchiveDb): MachineTokenVerifier {
  return async (token: string) => {
    const { rows } = await db.query(
      `select coalesce(m.id, t.id) as machine_id,
              coalesce(m.name, t.name) as machine_name,
              m.id as existing_machine_id,
              t.id as token_id,
              u.id as user_id,
              u.name as user_name
       from api_tokens t
       join "user" u on u.id = t.user_id
       left join machines m on m.api_token_id = t.id
       where t.token_hash = $1 and t.revoked_at is null and (t.expires_at is null or t.expires_at > now())
       limit 1`,
      [hashMachineToken(token)],
    );
    const r = rows[0];
    if (!r?.user_id || !r?.machine_id) return null;

    const machineId = String(r.machine_id);
    const machineName = r.machine_name ? String(r.machine_name) : undefined;
    if (!r.existing_machine_id) {
      await db
        .query(
          "insert into machines (id, user_id, api_token_id, name) values ($1, $2, $3, $4) on conflict (id) do nothing",
          [r.token_id, r.user_id, r.token_id, machineName ?? "Computer"],
        )
        .catch(() => {});
    }
    await db
      .query("update machines set last_seen_at = now(), updated_at = now() where id = $1", [machineId])
      .catch(() => {});
    await db
      .query("update api_tokens set last_used_at = now() where id = $1", [r.token_id])
      .catch(() => {});

    return {
      userId: String(r.user_id),
      userName: String(r.user_name ?? "You"),
      machineId,
      machineName,
    };
  };
}
