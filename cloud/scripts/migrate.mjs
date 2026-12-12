/**
 * Apply the ACode migrations to DATABASE_URL (no drizzle-kit needed).
 * Loads the URL from cloud/.env.local, else ../.env.cloudflare, else ../.env
 * (values are never printed). Idempotent — safe to re-run.
 * Run from cloud/:  node scripts/migrate.mjs
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = dirname(fileURLToPath(import.meta.url)); // cloud/scripts
const cloudDir = dirname(here);

function envValue(file, key) {
  if (!existsSync(file)) return null;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(new RegExp(`^${key}=(.*)$`));
    if (m) return m[1].trim().replace(/^['"]|['"]$/g, "");
  }
  return null;
}

const url =
  process.env.DATABASE_URL ||
  envValue(join(cloudDir, ".env.local"), "DATABASE_URL") ||
  envValue(join(cloudDir, "..", ".env.cloudflare"), "DATABASE_URL") ||
  envValue(join(cloudDir, "..", ".env"), "DATABASE_URL");
if (!url) {
  console.error("No DATABASE_URL found in env or cloud/.env.local / ../.env.cloudflare / ../.env");
  process.exit(1);
}

const TABLES = [
  "user", "session", "account", "verification",
  "profiles", "api_tokens", "machines", "pairing_codes", "push_subscriptions", "model_usage",
  "brain_entries", "brain_repos", "brain_settings",
  "acode_session_events", "acode_session_index",
];

const pool = new pg.Pool({ connectionString: url });
try {
  const before = await pool.query(
    "select table_name, string_agg(column_name, ',' order by ordinal_position) as cols " +
      "from information_schema.columns where table_name = any($1) group by table_name order by table_name",
    [TABLES],
  );
  console.log("Existing tables before migration:");
  if (before.rows.length === 0) console.log("  (none)");
  for (const r of before.rows) console.log(`  ${r.table_name}: ${r.cols}`);

  const main = readFileSync(join(cloudDir, "drizzle", "0000_acode.sql"), "utf8");
  await pool.query(main);
  console.log("Applied drizzle/0000_acode.sql");

  const pairing = readFileSync(join(cloudDir, "drizzle", "0001_pairing.sql"), "utf8");
  await pool.query(pairing);
  console.log("Applied drizzle/0001_pairing.sql");

  const tokenExpiry = readFileSync(join(cloudDir, "drizzle", "0002_token_expiry.sql"), "utf8");
  await pool.query(tokenExpiry);
  console.log("Applied drizzle/0002_token_expiry.sql");

  const push = readFileSync(join(cloudDir, "drizzle", "0003_push.sql"), "utf8");
  await pool.query(push);
  console.log("Applied drizzle/0003_push.sql");

  const modelUsage = readFileSync(join(cloudDir, "drizzle", "0004_model_usage.sql"), "utf8");
  await pool.query(modelUsage);
  console.log("Applied drizzle/0004_model_usage.sql");

  const brain = readFileSync(join(cloudDir, "drizzle", "0005_brain.sql"), "utf8");
  await pool.query(brain);
  console.log("Applied drizzle/0005_brain.sql");

  const archiveSql = readFileSync(join(cloudDir, "..", "src", "cloud", "archive-schema.sql"), "utf8");
  await pool.query(archiveSql);
  console.log("Applied src/cloud/archive-schema.sql");

  const after = await pool.query(
    "select table_name from information_schema.tables where table_name = any($1) order by table_name",
    [TABLES],
  );
  const present = after.rows.map((r) => r.table_name);
  const missing = TABLES.filter((t) => !present.includes(t));
  console.log(`Tables now present (${present.length}/${TABLES.length}): ${present.join(", ")}`);
  if (missing.length) {
    console.error(`MISSING: ${missing.join(", ")}`);
    process.exit(1);
  }
  console.log("Migration OK");
} finally {
  await pool.end();
}
