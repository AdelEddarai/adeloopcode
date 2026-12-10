import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

/**
 * Postgres (Supabase) connection for Better Auth.
 * When DATABASE_URL is unset, `db` is null and auth falls back to an
 * in-memory adapter (local skeleton only — data is lost on restart).
 * Set DATABASE_URL in cloud/.env.local to use Supabase (see README.md).
 */
export const db = process.env.DATABASE_URL
  ? drizzle(new pg.Pool({ connectionString: process.env.DATABASE_URL }))
  : null;
