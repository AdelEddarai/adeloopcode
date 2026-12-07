import { readFile } from "node:fs/promises";
import { createServer } from "vite";
import { z } from "zod";
import { DEVELOPMENT_EDGE_ORIGIN } from "./development-config";

/**
 * Where turns, git and realtime run. The local server has no Workers bindings,
 * so they all go to a deployed edge: the maintainers' development edge by
 * default, or this deployment's own edge through YTIMESY_DEV_EDGE_ORIGIN
 * (`pnpm env:local` writes it from .env.cloudflare).
 */
const EDGE_ORIGIN = (
	process.env.YTIMESY_DEV_EDGE_ORIGIN?.trim() || DEVELOPMENT_EDGE_ORIGIN
).replace(/\/+$/, "");

/**
 * The guard below keeps a development server from writing to another project's
 * database. A self-host has exactly one database, so `pnpm env:local` sets
 * YTIMESY_DEV_ALLOW_LOCAL_DATABASE=1 and the configured DATABASE_URL is
 * accepted as it is.
 */
const allowOwnDatabase = process.env.YTIMESY_DEV_ALLOW_LOCAL_DATABASE === "1";

/** The maintainers' rollout writes the pair; a self-host sets the secret. */
async function realtimeSecret(): Promise<string> {
	const schema = z.object({ secret: z.string().min(32) });
	try {
		return schema.parse(
			JSON.parse(await readFile(".ytimesy/realtime-development.json", "utf8")),
		).secret;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		const fromEnvironment = z
			.string()
			.min(32)
			.safeParse(process.env.YTIMESY_REALTIME_SECRET);
		if (fromEnvironment.success) return fromEnvironment.data;
		throw new Error(
			"Set YTIMESY_REALTIME_SECRET in .env (at least 32 characters) or write .ytimesy/realtime-development.json.",
		);
	}
}

/** Development executes on Cloudflare DOs and Workflows; there is no Node job host. */
async function configureEdgeExecution() {
	if (!URL.canParse(EDGE_ORIGIN))
		throw new Error(
			`YTIMESY_DEV_EDGE_ORIGIN is not a URL: ${EDGE_ORIGIN}. Use your edge's origin, e.g. https://your-edge.your-subdomain.workers.dev.`,
		);
	const username = (() => {
		try {
			return new URL(process.env.DATABASE_URL ?? "").username;
		} catch {
			return "";
		}
	})();
	if (!username.includes("exampledevprojectref")) {
		if (!allowOwnDatabase)
			throw new Error(
				"Edge development execution requires the development database. For a self-hosted database run `pnpm env:local`, then `pnpm dev`.",
			);
		console.info(
			`Local server using its own database (user ${username || "unknown"}), through YTIMESY_DEV_ALLOW_LOCAL_DATABASE=1.`,
		);
	}
	const secret = await realtimeSecret();
	Object.assign(process.env, {
		// Development-only switches pass only here (isDevelopmentEnvironment).
		YTIMESY_ENVIRONMENT: "development",
		YTIMESY_MODEL_EXECUTION_TARGET: "durable-object",
		YTIMESY_ENVIRONMENT_WORKFLOW_URL: EDGE_ORIGIN,
		YTIMESY_BACKGROUND_WORKFLOW_URL: EDGE_ORIGIN,
		YTIMESY_GIT_PROXY_URL: EDGE_ORIGIN,
		YTIMESY_REALTIME_URL: EDGE_ORIGIN,
		YTIMESY_REALTIME_SECRET: secret,
	});
}

await configureEdgeExecution();
const server = await createServer({
	server: { host: "0.0.0.0", port: 3000, strictPort: true },
});
await server.listen();
server.printUrls();
