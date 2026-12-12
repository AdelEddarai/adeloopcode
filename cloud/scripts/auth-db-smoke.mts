/**
 * Live DB smoke test (no dev server, no installs):
 * sign up + sign in through Better Auth against DATABASE_URL, verify the
 * rows landed, exercise an api_tokens insert, round-trip the session
 * archive, then delete everything it created.
 *
 * Run from cloud/ with the root project's tsx:
 *   ..\node_modules\.bin\tsx.cmd scripts/auth-db-smoke.mts
 * DATABASE_URL is read from .env.local / ../.env.cloudflare / ../.env
 * (never printed).
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";

const here = dirname(fileURLToPath(import.meta.url));
const cloudDir = dirname(here);

function envValue(file: string, key: string): string | null {
  if (!existsSync(file)) return null;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(new RegExp(`^${key}=(.*)$`));
    if (m) return m[1].trim().replace(/^['"]|['"]$/g, "");
  }
  return null;
}

process.env.DATABASE_URL ??=
  envValue(join(cloudDir, ".env.local"), "DATABASE_URL") ??
  envValue(join(cloudDir, "..", ".env.cloudflare"), "DATABASE_URL") ??
  envValue(join(cloudDir, "..", ".env"), "DATABASE_URL") ??
  undefined;
if (!process.env.DATABASE_URL) throw new Error("No DATABASE_URL found (see migrate.mjs)");
process.env.BETTER_AUTH_SECRET ??= "smoke-test-only-secret-change-me-please-123456";

const { auth } = await import("../src/lib/auth.ts");
const { hashToken } = await import("../src/lib/tokens.ts");
const { PostgresSessionArchive } = await import("../../src/cloud/archive.ts");

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const email = `smoke-${Date.now()}@example.com`;
const password = "smoke-test-password-123!";
let userId: string | null = null;

try {
  // 1) Sign up (creates user + credential account + session rows).
  const signedUp = await auth.api.signUpEmail({ body: { name: "Smoke Test", email, password } });
  userId = signedUp.user.id;
  assert.ok(userId);
  console.log("✓ signUpEmail created user", userId);

  const userRow = await pool.query('select email, email_verified from "user" where id = $1', [userId]);
  assert.equal(userRow.rows[0]?.email, email);
  const accountCount = await pool.query("select count(*)::int as n from account where user_id = $1", [userId]);
  assert.ok(Number(accountCount.rows[0].n) >= 1, "credential account row exists");
  console.log("✓ user + account rows in DB");

  // 1b) Sign-up auto-created the ACode profile (databaseHooks in lib/auth.ts).
  const profileRow = await pool.query("select plan from profiles where user_id = $1", [userId]);
  assert.equal(profileRow.rows[0]?.plan, "free", "profile auto-created with free plan");
  console.log("✓ profiles row auto-created (plan=free)");

  // 2) Wrong password rejected, correct password signs in as same user.
  await assert.rejects(() => auth.api.signInEmail({ body: { email, password: "wrong-password-456!" } }));
  const signedIn = await auth.api.signInEmail({ body: { email, password } });
  assert.equal(signedIn.user.id, userId);
  console.log("✓ signInEmail (wrong rejected, correct accepted)");

  // 3) api_tokens row (the Connect-a-computer table) round-trips.
  const tokenId = crypto.randomUUID();
  await pool.query(
    "insert into api_tokens (id, user_id, name, token_hash, token_prefix) values ($1,$2,'Smoke computer',$3,'acode_live_smoke…')",
    [tokenId, userId, hashToken("acode_live_smoke-test-token")],
  );
  const tokenRow = await pool.query("select name from api_tokens where id = $1 and user_id = $2", [tokenId, userId]);
  assert.equal(tokenRow.rows[0]?.name, "Smoke computer");
  console.log("✓ api_tokens insert/select");

  // 3b) Pairing codes (0001_pairing.sql): claimed exactly once, expired ones never.
  const code = "ABCD2345";
  const codeHash = createHash("sha256").update(code).digest("hex");
  const claimSql =
    "update pairing_codes set used_at = now() where code_hash = $1 and used_at is null and expires_at > now() returning user_id";
  await pool.query(
    "insert into pairing_codes (id, user_id, code_hash, expires_at) values ($1,$2,$3, now() + interval '10 minutes')",
    [randomUUID(), userId, codeHash],
  );
  const claimed = await pool.query(claimSql, [codeHash]);
  assert.equal(claimed.rowCount, 1, "the code pairs once");
  assert.equal(claimed.rows[0]?.user_id, userId);
  assert.equal((await pool.query(claimSql, [codeHash])).rowCount, 0, "a used code never pairs again");

  const expiredHash = createHash("sha256").update("ZZZZ9999").digest("hex");
  await pool.query(
    "insert into pairing_codes (id, user_id, code_hash, expires_at) values ($1,$2,$3, now() - interval '1 minute')",
    [randomUUID(), userId, expiredHash],
  );
  assert.equal((await pool.query(claimSql, [expiredHash])).rowCount, 0, "expired codes never pair");
  console.log("✓ pairing_codes single-use + expiry");

  // 3c) Token expiry (0002): expired tokens never match the verifier's WHERE.
  const expiryWhere =
    "from api_tokens where token_hash = $1 and revoked_at is null and (expires_at is null or expires_at > now())";
  const expiredTokenHash = hashToken("acode_live_expired-smoke");
  await pool.query(
    "insert into api_tokens (id, user_id, name, token_hash, token_prefix, expires_at) values ($1,$2,'Expired',$3,'acode_live_exp…', now() - interval '1 day')",
    [randomUUID(), userId, expiredTokenHash],
  );
  assert.equal((await pool.query(`select id ${expiryWhere}`, [expiredTokenHash])).rowCount, 0, "expired token never verifies");
  const datedTokenHash = hashToken("acode_live_dated-smoke");
  await pool.query(
    "insert into api_tokens (id, user_id, name, token_hash, token_prefix, expires_at) values ($1,$2,'Dated',$3,'acode_live_dat…', now() + interval '30 days')",
    [randomUUID(), userId, datedTokenHash],
  );
  assert.equal((await pool.query(`select id ${expiryWhere}`, [datedTokenHash])).rowCount, 1, "unexpired dated token verifies");
  console.log("✓ token expiry gate");

  // 3d) Push subscriptions (0003): stored per account, deleted with the user.
  const subEndpoint = "https://push.example/smoke-1";
  await pool.query("insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ($1,$2,'k','a')", [userId, subEndpoint]);
  const subRows = await pool.query("select endpoint from push_subscriptions where user_id = $1", [userId]);
  assert.equal(subRows.rowCount, 1, "subscription row stored");
  assert.equal(subRows.rows[0]?.endpoint, subEndpoint);
  console.log("✓ push_subscriptions insert/select");

  // 3e) Model usage ledger (0004): rows stored per account with token counts.
  await pool.query(
    "insert into model_usage (user_id, model, upstream, prompt_tokens, completion_tokens, total_tokens) values ($1,'ernie','baidu/ernie-5.5-flash-preview:free',10,5,15)",
    [userId],
  );
  const usageRows = await pool.query("select model, total_tokens from model_usage where user_id = $1", [userId]);
  assert.equal(usageRows.rowCount, 1, "usage row stored");
  assert.equal(usageRows.rows[0]?.model, "ernie");
  assert.equal(Number(usageRows.rows[0]?.total_tokens), 15);
  console.log("✓ model_usage insert/select");

  // 3f) Brain entries (0005): stored per tenant+repo, cleaned up by tenant.
  const brainTenant = "smoke-brain-test";
  await pool.query(
    "insert into brain_entries (tenant, repo, entry_id, entry, at) values ($1,'shop','e1',$2, 123) on conflict (tenant, repo, entry_id) do update set entry = excluded.entry",
    [brainTenant, JSON.stringify({ id: "e1", key: "k", text: "Use pnpm", kind: "convention", from: { tool: "person", name: "Smoke" }, at: 123, uses: 0 })],
  );
  const brainRows = await pool.query("select entry from brain_entries where tenant = $1 and repo = 'shop'", [brainTenant]);
  assert.equal(brainRows.rowCount, 1, "brain entry stored");
  assert.equal((brainRows.rows[0]?.entry as { text?: string })?.text, "Use pnpm");
  await pool.query("delete from brain_entries where tenant = $1", [brainTenant]);
  assert.equal((await pool.query("select entry from brain_entries where tenant = $1", [brainTenant])).rowCount, 0, "cleanup done");
  console.log("✓ brain_entries insert/select/delete");

  // 4) Session archive round-trip against the real tables.
  const archive = new PostgresSessionArchive({ query: (sql, params) => pool.query(sql, params as unknown[]) });
  const sid = `smoke-${Date.now()}`;
  archive.push(sid, 1, ['{"seq":1,"type":"hello"}', '{"seq":2,"type":"world"}']);
  await archive.flush();
  assert.equal(await archive.lastSeq(sid), 2);
  assert.deepEqual(await archive.read(sid), ['{"seq":1,"type":"hello"}', '{"seq":2,"type":"world"}']);
  await archive.listed(userId, sid, 1234, { bump: true, show: true });
  assert.deepEqual(await archive.mine(userId, 5), [{ sid, at: 1234 }]);
  await archive.drop(sid);
  assert.deepEqual(await archive.read(sid), []);
  console.log("✓ session archive push/read/index/drop");
} finally {
  // Cleanup: user delete cascades sessions/accounts/tokens; archive sid dropped above.
  if (userId) await pool.query('delete from "user" where id = $1', [userId]).catch(() => {});
  await pool.end();
}
console.log("SMOKE PASS (test user and rows cleaned up)");
