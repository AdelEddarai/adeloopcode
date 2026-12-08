/**
 * The desktop's embedded database: PGlite (Postgres in-process) behind a
 * loopback socket server, with the platform's own migrations applied and one
 * local user seeded.
 *
 * The shape is the node-origin test fixture's (`tests/support/node-origin.ts`),
 * which already proves the whole app boots against it. Two differences: the
 * data persists in a directory across launches, and the database is only ever
 * opened when `ADELOOPCODE_LOCAL_DATABASE=1` and the URL is loopback — the
 * flag is the authorization, so it is checked before anything is created.
 */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const LOCAL_USER_EMAIL = "local@adeloopcode.local";
export const LOCAL_USER_NAME = "Adeloopcode";

/** True only for the explicit local flag on a loopback Postgres URL. */
export function localDatabaseAllowed(env: NodeJS.ProcessEnv): boolean {
	if (env.ADELOOPCODE_LOCAL_DATABASE !== "1") return false;
	try {
		const url = new URL(env.DATABASE_URL ?? "");
		if (url.protocol !== "postgres:" && url.protocol !== "postgresql:")
			return false;
		return ["127.0.0.1", "localhost", "::1"].includes(url.hostname);
	} catch {
		return false;
	}
}

export type LocalDatabase = {
	readonly userId: string;
	/** Runs one statement against the embedded database (the shell's project rows). */
	query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
	stop(): Promise<void>;
};

type PGliteDatabase = {
	exec(sql: string): Promise<unknown>;
	query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
	close(): Promise<void>;
};

async function ensureLocalUser(db: PGliteDatabase): Promise<string> {
	const existing = await db.query<{ id: string }>(
		`select id from auth_user where email = $1`,
		[LOCAL_USER_EMAIL],
	);
	if (existing.rows[0]) return existing.rows[0].id;
	const id = randomUUID();
	await db.query(
		`insert into auth_user (id, name, email, "emailVerified", "updatedAt")
		 values ($1, $2, $3, true, now())`,
		[id, LOCAL_USER_NAME, LOCAL_USER_EMAIL],
	);
	const created = await db.query<{ id: string }>(
		`select id from auth_user where email = $1`,
		[LOCAL_USER_EMAIL],
	);
	const userId = created.rows[0]?.id;
	if (!userId)
		throw new Error("The local user was not created; refusing to start.");
	return userId;
}

export async function startLocalDatabase(options: {
	/** Directory for the database; omitted means in-memory (tests). */
	readonly dataDir?: string;
	/** The platform's migrations directory (`supabase/migrations`). */
	readonly migrationsDir: string;
}): Promise<LocalDatabase> {
	if (!localDatabaseAllowed(process.env))
		throw new Error(
			"Local database refused: ADELOOPCODE_LOCAL_DATABASE=1 and a loopback DATABASE_URL are required.",
		);
	const { PGlite } = await import("@electric-sql/pglite");
	const { PGLiteSocketServer } = await import("@electric-sql/pglite-socket");

	const port = Number(new URL(process.env.DATABASE_URL as string).port);
	if (!Number.isInteger(port) || port <= 0)
		throw new Error(
			"The local DATABASE_URL must carry an explicit loopback port.",
		);

	const db = new PGlite(
		options.dataDir ? { dataDir: options.dataDir } : undefined,
	) as unknown as PGliteDatabase;

	// RLS roles several migrations grant to; idempotent across restarts.
	await db.exec(`
		do $$ begin
			if not exists (select 1 from pg_catalog.pg_roles where rolname = 'anon') then
				create role anon nologin;
			end if;
			if not exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticated') then
				create role authenticated nologin;
			end if;
			if not exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
				create role service_role nologin;
			end if;
		end $$;
	`);

	await db.exec("create schema if not exists supabase_migrations");
	await db.exec(
		"create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text)",
	);
	const recorded = new Set(
		(
			await db.query<{ version: string }>(
				"select version from supabase_migrations.schema_migrations",
			)
		).rows.map((row) => row.version),
	);
	const pending = readdirSync(options.migrationsDir)
		.filter((file) => /^\d{14}_.+\.sql$/.test(file))
		.sort()
		.filter((file) => !recorded.has(file.slice(0, 14)));
	for (const file of pending) {
		const sql = readFileSync(join(options.migrationsDir, file), "utf8");
		await db.exec("begin");
		try {
			await db.exec(sql);
			await db.query(
				"insert into supabase_migrations.schema_migrations (version, statements, name) values ($1, $2, $3)",
				[file.slice(0, 14), [sql], file.slice(15, -4)],
			);
			await db.exec("commit");
		} catch (error) {
			await db.exec("rollback").catch(() => undefined);
			throw new Error(`Migration ${file} failed: ${String(error)}`);
		}
	}

	const server = new PGLiteSocketServer({
		db: db as never,
		port,
		host: "127.0.0.1",
		// Headroom for the app pool, pg-boss's pool and a respawning server
		// child whose predecessor's sockets have not been reaped yet: at 8,
		// a restart starves connections and boot queries die mid-flight.
		maxConnections: 32,
	});
	await server.start();

	let userId: string;
	try {
		userId = await ensureLocalUser(db);
		const count = await db.query<{ n: number }>(
			"select count(*)::int as n from auth_user",
		);
		if (!count.rows[0] || count.rows[0].n < 1)
			throw new Error("The local database has no user; refusing to start.");
	} catch (error) {
		await server.stop().catch(() => undefined);
		await db.close().catch(() => undefined);
		throw error;
	}

	return {
		userId,
		query: (sql, params) => db.query(sql, params),
		async stop() {
			await server.stop().catch(() => undefined);
			// The socket server detaches its connections on the next tick.
			await new Promise((done) => setTimeout(done, 100));
			await db.close().catch(() => undefined);
		},
	};
}
