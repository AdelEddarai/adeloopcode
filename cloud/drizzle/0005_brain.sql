-- ACode project-brain entries in Postgres (M7 phase 3): the same records the
-- Redis store keeps (brain.ts BrainRegistry), so the brain's lessons survive
-- a brain-host move and sit beside the archive. Tenant is the registry's own
-- prefix string (workspace-scoped, opaque). Written by the brain when its
-- pool is on (main.ts brainDb); local mode keeps the Redis store.
-- Idempotent: safe to re-run. Apply with: node scripts/migrate.mjs (from cloud/)

CREATE TABLE IF NOT EXISTS "brain_entries" (
  "tenant" text NOT NULL,
  "repo" text NOT NULL,
  "entry_id" text NOT NULL,
  "entry" jsonb NOT NULL,
  "at" bigint DEFAULT 0 NOT NULL,
  PRIMARY KEY ("tenant", "repo", "entry_id")
);

CREATE INDEX IF NOT EXISTS "brain_entries_tenant_repo_idx" ON "brain_entries" ("tenant", "repo");

CREATE TABLE IF NOT EXISTS "brain_repos" (
  "tenant" text NOT NULL,
  "repo" text NOT NULL,
  "name" text DEFAULT '' NOT NULL,
  "at_ms" bigint DEFAULT 0 NOT NULL,
  "sids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  PRIMARY KEY ("tenant", "repo")
);

CREATE TABLE IF NOT EXISTS "brain_settings" (
  "tenant" text PRIMARY KEY,
  "off" boolean DEFAULT false NOT NULL
);
