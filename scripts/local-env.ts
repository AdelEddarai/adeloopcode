/**
 * Writes the `.env` a local `pnpm dev` reads, from the deployment settings in
 * `.env.cloudflare` (gitignored, like `.env` and `.env.local`).
 *
 *   pnpm env:local        # package.json passes --env-file=.env.cloudflare
 *   pnpm dev              # http://localhost:3000
 *
 * The local server is the web app only. Turns, files, git and realtime keep
 * running on the deployed edge and the Daytona workspace host, so signing in
 * and using a chat locally never starts a machine on this computer.
 *
 * Re-run it whenever `.env.cloudflare` changes; hand-written overrides belong
 * in `.env.local`, which `pnpm dev` loads after `.env` and this script never
 * touches.
 */
import { createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { localEnvText } from "./local-env-text.ts";

const value = (name: string) => process.env[name]?.trim() || undefined;

const databaseUrl = value("DATABASE_URL");
const edgeOrigin = value("YTIMESY_GIT_PROXY_URL");
const root = value("BETTER_AUTH_SECRET");
const missing = [
	["DATABASE_URL", databaseUrl],
	["YTIMESY_GIT_PROXY_URL", edgeOrigin],
	["BETTER_AUTH_SECRET", root],
]
	.filter(([, present]) => !present)
	.map(([name]) => name);
if (missing.length)
	throw new Error(
		`${missing.join(", ")} missing: run this through pnpm env:local, which loads .env.cloudflare.`,
	);

/** sslmode=verify-full is what the server config requires outside Hyperdrive. */
const url = new URL(databaseUrl as string);
url.searchParams.set("sslmode", "verify-full");

// The deploy derives the realtime secret from BETTER_AUTH_SECRET with this
// label (scripts/deploy-adeloopcode.ts); the local server must sign with the
// same one or deliveries are rejected.
const realtimeSecret = createHmac("sha256", root as string)
	.update("ytimesy:realtime:production:v1")
	.digest("hex");

const text = localEnvText(readFileSync(".env.cloudflare", "utf8"), {
	appUrl: "http://localhost:3000",
	databaseUrl: url.href,
	databaseCa: process.env.SUPABASE_CA_CERT?.trim() || null,
	edgeOrigin: edgeOrigin as string,
	realtimeSecret,
});
writeFileSync(".env", text, { mode: 0o600 });

console.log(
	[
		"Wrote .env for local development:",
		"  APP_URL=http://localhost:3000",
		`  edge and realtime: ${edgeOrigin}`,
		"  same database as the live site (sslmode=verify-full, Supabase CA)",
		"",
		"Run pnpm dev. Sign-in needs an OAuth app whose callback is",
		"http://localhost:3000/api/auth/callback/github; put its pair in .env.local",
		"as GITHUB_OAUTH_CLIENT_ID and GITHUB_OAUTH_CLIENT_SECRET.",
	].join("\n"),
);
