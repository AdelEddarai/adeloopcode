-- ACode web-push subscriptions (M4): one row per paired phone/browser push
-- endpoint, owned by the account that subscribed it. The brain sends to
-- these when something starts waiting on that person (approvals, questions,
-- finished runs); dead endpoints (404/410 from the push service) are deleted.
-- Idempotent: safe to re-run. Apply with: node scripts/migrate.mjs (from cloud/)

CREATE TABLE IF NOT EXISTS "push_subscriptions" (
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "endpoint" text NOT NULL,
  "p256dh" text NOT NULL,
  "auth" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  PRIMARY KEY ("user_id", "endpoint")
);
