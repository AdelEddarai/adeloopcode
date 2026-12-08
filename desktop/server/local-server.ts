/**
 * Boots the real app on loopback for the desktop: embedded Postgres, the built
 * server bundle (web UI, server functions, job runner with local machines).
 *
 * Two hosts share the preparation:
 * - in-process (`startLocalServer`): the built bundle is imported here, so the
 *   folder registry the host writes to is the same module instance the harness
 *   reads from. The boot and turn checks use this.
 * - child process (the Electron shell): the host prepares the environment and
 *   database, then spawns `.output/server/index.mjs` with the same env;
 *   folders cross via `ADELOOPCODE_WORKSPACES_FILE`.
 *
 * Running from source instead of the built bundle fails: TanStack's
 * `#tanstack-router-entry` virtual import only resolves at build time (SSR
 * returned 500 from tsx; the built bundle serves 200).
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { WorkspaceMachines } from "../../src/server/services/workspace-machines.ts";
import {
	type LocalDatabase,
	localDatabaseAllowed,
	startLocalDatabase,
} from "../common/local-database.ts";

function findRepoRoot(): string {
	const here = dirname(fileURLToPath(import.meta.url));
	// Dev (tsx from desktop/server): repo root is ../.. . Packaged (bundled
	// into resources/app/dist-electron/main.js): the app root is .. . The
	// right one is the first that holds the migrations or the bundle.
	for (const candidate of [resolve(here, ".."), resolve(here, "../..")]) {
		if (
			existsSync(join(candidate, "supabase", "migrations")) ||
			existsSync(join(candidate, ".output", "server", "index.mjs"))
		)
			return candidate;
	}
	return resolve(here, "../..");
}

export const repoRoot = findRepoRoot();

function freePort(): Promise<number> {
	return new Promise((done, fail) => {
		const probe = createServer();
		probe.once("error", fail);
		probe.listen(0, "127.0.0.1", () => {
			const address = probe.address();
			const port = typeof address === "object" && address ? address.port : 0;
			probe.close(() => done(port));
		});
	});
}

/** Polls `/healthz` until the server answers (60s budget, like the origin test). */
export async function waitForHealth(baseUrl: string): Promise<void> {
	const deadline = Date.now() + 60_000;
	for (;;) {
		try {
			const response = await fetch(`${baseUrl}/healthz`, {
				signal: AbortSignal.timeout(5_000),
			});
			if (response.status === 200) return;
		} catch {
			// Not listening yet.
		}
		if (Date.now() > deadline)
			throw new Error(
				`The local server did not answer at ${baseUrl} within 60s.`,
			);
		await new Promise((done) => setTimeout(done, 100));
	}
}

export type LocalEnvironment = {
	readonly dataDir: string;
	readonly baseUrl: string;
	readonly port: number;
	/** Environment for the server process (already includes the local flags). */
	readonly env: Record<string, string>;
	/** The auth/token-vault secret in use (the shell encrypts its copy at rest). */
	readonly authSecret: string;
	readonly database: LocalDatabase;
};

/**
 * Resolves the data directory, picks loopback ports, loads or creates the
 * stable auth secret, builds the server environment, and starts the embedded
 * database. Does not start the server itself.
 */
export async function prepareLocalEnvironment(options?: {
	readonly dataDir?: string;
	readonly port?: number;
	/**
	 * The auth secret to use, supplied by a host that stores it encrypted
	 * (the Electron shell's OS keychain). When given, no plaintext secret
	 * file is read or written in the data directory.
	 */
	readonly authSecret?: string;
}): Promise<LocalEnvironment> {
	const dataDir = resolve(
		options?.dataDir ??
			process.env.ADELOOPCODE_DATA_DIR ??
			join(homedir(), ".adeloopcode-desktop"),
	);
	mkdirSync(dataDir, { recursive: true });

	const dbPort = await freePort();
	const port = options?.port ?? (await freePort());
	const baseUrl = `http://127.0.0.1:${port}`;

	// One stable secret per data directory: the token vault encrypts with it,
	// so a fresh one per launch would orphan stored keys across restarts.
	// A host-supplied secret (keychain) skips the plaintext file entirely.
	let secret = options?.authSecret ?? "";
	if (!options?.authSecret) {
		const secretPath = join(dataDir, "auth-secret.txt");
		secret = existsSync(secretPath)
			? readFileSync(secretPath, "utf8").trim()
			: "";
		if (secret.length < 32) {
			secret = randomBytes(32).toString("hex");
			writeFileSync(secretPath, secret, { mode: 0o600 });
		}
	}

	const env: Record<string, string> = {
		PORT: String(port),
		HOST: "127.0.0.1",
		DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${dbPort}/postgres`,
		// The named local allowances (config.ts, local-qa-identity.ts). The
		// Hyperdrive flag is deliberately NOT set: it would misdescribe this
		// loopback connection and skip validation the desktop wants.
		ADELOOPCODE_LOCAL_DATABASE: "1",
		ADELOOPCODE_LOCAL_MODE: "1",
		DATABASE_POOL_MAX: "4",
		APP_URL: baseUrl,
		BETTER_AUTH_SECRET: secret,
		NODE_ENV: "production",
		// Placeholders: local mode needs no GitHub credentials to run; the
		// config schema still requires the fields to be present.
		GITHUB_OAUTH_CLIENT_ID: "adeloopcode-local",
		GITHUB_OAUTH_CLIENT_SECRET: "adeloopcode-local",
		GITHUB_APP_CLIENT_ID: "adeloopcode-local",
		GITHUB_APP_CLIENT_SECRET: "adeloopcode-local",
		GITHUB_APP_SLUG: "adeloopcode-local",
	};

	if (!localDatabaseAllowed({ ...process.env, ...env }))
		throw new Error(
			"Refusing to start: the local database needs ADELOOPCODE_LOCAL_DATABASE=1 and a loopback DATABASE_URL.",
		);

	// The database guard (and, in-process, the app config) read process.env:
	// publish the prepared env there. Child hosts receive the same values
	// through serverProcessEnv either way.
	Object.assign(process.env, env);
	delete process.env.YTIMESY_MODEL_EXECUTION_TARGET;
	delete process.env.YTIMESY_DATABASE_VIA_HYPERDRIVE;

	const database = await startLocalDatabase({
		dataDir: join(dataDir, "db"),
		migrationsDir: join(repoRoot, "supabase", "migrations"),
	});

	return { dataDir, baseUrl, port, env, authSecret: secret, database };
}

/** The server process environment: prepared env over ours, cloud flags removed. */
export function serverProcessEnv(
	prepared: LocalEnvironment,
	extra: Record<string, string> = {},
): Record<string, string> {
	const env: Record<string, string> = {
		...process.env,
		...prepared.env,
		...extra,
	};
	// Turns run in the server's own job runner, never in a Durable Object;
	// the database is the loopback one above, never Hyperdrive.
	delete env.YTIMESY_MODEL_EXECUTION_TARGET;
	delete env.YTIMESY_DATABASE_VIA_HYPERDRIVE;
	return env;
}

type DesktopBundle = {
	startNodeOrigin(
		env: Record<string, string | undefined>,
	): Promise<{ close(): Promise<void> }>;
	registerLocalWorkspace(folder: string, slug?: string): string;
	localMachines: WorkspaceMachines;
	openLocalPty(
		workspaceId: string,
		input: {
			readonly directory?: string;
			readonly cols: number;
			readonly rows: number;
		},
		events: {
			readonly onData: (data: Uint8Array) => void;
			readonly onError: (cause: unknown) => void;
		},
	): Promise<{
		write(data: Uint8Array | string): void;
		resize(size: { cols: number; rows: number }): void;
		detach(): void;
	}>;
};

export type LocalServer = {
	readonly baseUrl: string;
	readonly userId: string;
	/** The local machine backend the running harness uses. */
	readonly machines: WorkspaceMachines;
	/** Runs one statement against the embedded database (project rows). */
	query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
	/** Registers a user-chosen folder as a workspace machine. */
	registerFolder(folder: string, slug?: string): string;
	/** Opens a terminal PTY on the registered workspace (the bundle's opener). */
	openLocalPty: DesktopBundle["openLocalPty"];
	close(): Promise<void>;
};

export async function startLocalServer(options?: {
	/** Where the database and secrets live; restart-stable. */
	readonly dataDir?: string;
	/** The app port; a random free loopback port when omitted. */
	readonly port?: number;
}): Promise<LocalServer> {
	const bundlePath = join(
		repoRoot,
		".output",
		"server",
		"app",
		"server-entry.js",
	);
	if (!existsSync(bundlePath))
		throw new Error(
			`Desktop build not found at ${bundlePath}. Run: node desktop/scripts/build.mjs`,
		);

	const prepared = await prepareLocalEnvironment(options);
	const env = serverProcessEnv(prepared);

	let origin: { close(): Promise<void> } | undefined;
	let bundle: DesktopBundle;
	try {
		bundle = (await import(pathToFileURL(bundlePath).href)) as DesktopBundle;
		origin = await bundle.startNodeOrigin({
			YTIMESY_PUBLIC_DIR: join(repoRoot, ".output", "public"),
			...env,
		});
		await waitForHealth(prepared.baseUrl);
	} catch (error) {
		await origin?.close().catch(() => undefined);
		await prepared.database.stop().catch(() => undefined);
		throw error;
	}
	const started = origin;
	const database = prepared.database;

	return {
		baseUrl: prepared.baseUrl,
		userId: database.userId,
		machines: bundle.localMachines,
		query: (sql, params) => database.query(sql, params),
		registerFolder(folder, slug) {
			return bundle.registerLocalWorkspace(resolve(folder), slug);
		},
		openLocalPty: bundle.openLocalPty,
		async close() {
			await started.close().catch(() => undefined);
			await database.stop();
		},
	};
}
