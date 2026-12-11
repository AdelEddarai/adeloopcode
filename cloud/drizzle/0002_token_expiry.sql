-- ACode machine-token expiry (optional per token; null = never expires).
-- The brain's DB verifier rejects expired tokens exactly like revoked ones.
-- Idempotent: safe to re-run. Apply with: node scripts/migrate.mjs (from cloud/)

ALTER TABLE "api_tokens" ADD COLUMN IF NOT EXISTS "expires_at" timestamp;
