-- ACode hosted-model usage ledger (M6): one row per finished gateway call,
-- written by the brain (attributed by the call's workspace caller u:<userId>),
-- charted on the dashboard's Models page. No row, no charge shown — the MVP
-- records for transparency; quotas/billing arrive with the paid phase.
-- Idempotent: safe to re-run. Apply with: node scripts/migrate.mjs (from cloud/)

CREATE TABLE IF NOT EXISTS "model_usage" (
  "id" serial PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "model" text NOT NULL,
  "upstream" text DEFAULT '' NOT NULL,
  "prompt_tokens" integer DEFAULT 0 NOT NULL,
  "completion_tokens" integer DEFAULT 0 NOT NULL,
  "total_tokens" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "model_usage_user_created_idx" ON "model_usage" ("user_id", "created_at" DESC);
