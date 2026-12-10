import { bigint, boolean, pgTable, text } from "drizzle-orm/pg-core";

/**
 * Read-only views of the session archive (src/cloud/archive-schema.sql), so
 * the dashboard can list a person's sessions from the same database the brain
 * writes to. The brain owns these tables; the dashboard only selects.
 */
export const acodeSessionIndex = pgTable("acode_session_index", {
  sid: text("sid").notNull(),
  userId: text("user_id").notNull(),
  listedAtMs: bigint("listed_at_ms", { mode: "number" }).notNull().default(0),
  hidden: boolean("hidden").notNull().default(false),
});

export const acodeSessionEvents = pgTable("acode_session_events", {
  sid: text("sid").notNull(),
  seq: bigint("seq", { mode: "number" }).notNull(),
  raw: text("raw").notNull(),
});
