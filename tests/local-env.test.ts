import { describe, expect, it } from "vitest";
import { LOCAL_BLOCK_MARKER, localEnvText } from "../scripts/local-env-text";

const source = [
	"APP_URL=https://app.example.workers.dev",
	"DATABASE_URL=postgresql://postgres.ref:pw@host:5432/postgres?pgbouncer=true",
	'SUPABASE_CA_CERT="-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----"',
	"GITHUB_OAUTH_CLIENT_ID=live-client",
].join("\n");

const parts = {
	appUrl: "http://localhost:3000",
	databaseUrl:
		"postgresql://postgres.ref:pw@host:5432/postgres?pgbouncer=true&sslmode=verify-full",
	databaseCa: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
	edgeOrigin: "https://edge.example.workers.dev",
	realtimeSecret: "a".repeat(64),
};

describe("localEnvText", () => {
	it("keeps the deployment file byte-for-byte before the local block", () => {
		const text = localEnvText(source, parts);
		expect(text.startsWith(`${source}\n\n${LOCAL_BLOCK_MARKER}\n`)).toBe(true);
	});

	it("repeats the keys the local server must override", () => {
		const text = localEnvText(source, parts);
		const block = text.slice(text.indexOf(LOCAL_BLOCK_MARKER));
		expect(block).toContain(`APP_URL=${parts.appUrl}`);
		expect(block).toContain(`DATABASE_URL=${parts.databaseUrl}`);
		expect(block).toContain(`YTIMESY_DEV_EDGE_ORIGIN=${parts.edgeOrigin}`);
		expect(block).toContain("YTIMESY_DEV_ALLOW_LOCAL_DATABASE=1");
		expect(block).toContain(`YTIMESY_REALTIME_SECRET=${parts.realtimeSecret}`);
	});

	it("puts the local overrides after the deployment values, which is what wins", () => {
		const text = localEnvText(source, parts);
		expect(
			text.indexOf("APP_URL=https://app.example.workers.dev"),
		).toBeLessThan(text.lastIndexOf(`APP_URL=${parts.appUrl}`));
	});

	it("quotes the CA so its line breaks survive the env-file parser", () => {
		const text = localEnvText(source, parts);
		expect(text).toContain(`DATABASE_SSL_CA="${parts.databaseCa}"`);
	});

	it("omits the CA line when the deployment has no certificate", () => {
		const text = localEnvText(source, { ...parts, databaseCa: null });
		expect(text).not.toContain("DATABASE_SSL_CA=");
	});

	it("ends with one newline, so it can be appended to safely", () => {
		const text = localEnvText(source, parts);
		expect(text.endsWith("\n")).toBe(true);
		expect(text.endsWith("\n\n")).toBe(false);
	});
});
