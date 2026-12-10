-- ACode pairing codes (no-domain deploys): a phone trades a short single-use
-- code from the dashboard for a session cookie on the app origin.
-- Idempotent: safe to re-run. Apply with: node scripts/migrate.mjs (from cloud/)

CREATE TABLE IF NOT EXISTS "pairing_codes" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "code_hash" text NOT NULL UNIQUE,
  "expires_at" timestamp NOT NULL,
  "used_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "pairing_codes_user_id_idx" ON "pairing_codes" ("user_id");
CREATE INDEX IF NOT EXISTS "pairing_codes_expires_at_idx" ON "pairing_codes" ("expires_at");
