/**
 * Self-host bootstrap for adeloopcode on Cloudflare Workers (workers.dev).
 *
 * Milestone: deploy, sign up, connect a model API key, open the app. Agent VMs
 * are not required yet, so the Freestyle tools snapshot and API key are
 * optional here (agent turns start working once you add them).
 *
 *   node --env-file=.env.cloudflare --import tsx scripts/deploy-adeloopcode.ts
 *
 * This only prepares `.secrets/adeloopcode-secrets.json`; the deploy itself is
 * `scripts/infra.ts` (see DEPLOY_CLOUDFLARE.md).
 */
import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const env = process.env;
const value = (name: string) => env[name]?.trim() || undefined;

/** Required for the web server to boot (src/server/config.ts) plus the deploy. */
const required = [
	"DATABASE_URL",
	"APP_URL",
	"BETTER_AUTH_SECRET",
	"YTIMESY_SECRETS_KEY",
	"YTIMESY_GIT_PROXY_URL",
	"GITHUB_OAUTH_CLIENT_ID",
	"GITHUB_OAUTH_CLIENT_SECRET",
	"GITHUB_APP_CLIENT_ID",
	"GITHUB_APP_CLIENT_SECRET",
	"GITHUB_APP_SLUG",
] as const;

const missing = required.filter((name) => !value(name));
if (missing.length) {
	console.error(
		`Missing from .env.cloudflare:\n- ${missing.join("\n- ")}\n\nSee .env.cloudflare.example.`,
	);
	process.exit(1);
}

const root = value("BETTER_AUTH_SECRET") as string;
if (root.length < 32) {
	console.error("BETTER_AUTH_SECRET must be at least 32 characters.");
	process.exit(1);
}

const secretsKeyText = value("YTIMESY_SECRETS_KEY") as string;
const secretsKey = Buffer.from(
	secretsKeyText,
	/^[a-f0-9]{64}$/i.test(secretsKeyText) ? "hex" : "base64",
);
if (secretsKey.length !== 32) {
	console.error(
		"YTIMESY_SECRETS_KEY must be 32 bytes (64 hex chars or base64).",
	);
	process.exit(1);
}

const derived = (purpose: string) =>
	createHmac("sha256", root).update(purpose).digest("hex");

const secrets: Record<string, string> = {};
for (const name of required) secrets[name] = value(name) as string;
secrets.YTIMESY_SECRETS_KEY = secretsKeyText;

// Optional, only when provided (agent VMs / storage / repo import).
for (const name of [
	"FREESTYLE_API_KEY",
	"YTIMESY_TOOLS_SNAPSHOT_ID",
	"TURNSTILE_SITE_KEY",
	"TURNSTILE_SECRET_KEY",
	"GITHUB_APP_ID",
	"GITHUB_APP_BOT_USER_ID",
	"GITHUB_PR_REPAIR_WEBHOOK_SECRET",
	"SUPABASE_STORAGE_URL",
	"SUPABASE_STORAGE_SERVICE_KEY",
	"GOOGLE_CLIENT_ID",
	"GOOGLE_CLIENT_SECRET",
	"POSTHOG_PROJECT_TOKEN",
	"POSTHOG_HOST",
	// A workspace host started by hand or running in a Daytona sandbox (no
	// Docker, no AWS): the edge places turns and setup builds there instead of
	// Freestyle. See scripts/daytona-host.ts and docs/daytona-workspace-host.md.
	"YTIMESY_WORKSPACE_HOST_SIGNING_KEY",
	"YTIMESY_EC2_WORKSPACES",
	"YTIMESY_EC2_WORKSPACE_USERS",
	"YTIMESY_EC2_PREFER_USERS",
	"YTIMESY_EC2_FIRST",
	"YTIMESY_EC2_BUILDS",
	"YTIMESY_EC2_WORKSPACE_HOSTS",
	// A workspace host running in a Daytona sandbox (scripts/daytona-host.ts).
	"YTIMESY_DAYTONA_HOST_URL",
]) {
	const v = value(name);
	if (v) secrets[name] = v;
}
const privateKey = value("GITHUB_PRIVATE_KEY");
if (privateKey) secrets.GITHUB_PRIVATE_KEY = privateKey.replaceAll("\\n", "\n");
const ca = value("SUPABASE_CA_CERT");
if (ca) secrets.DATABASE_SSL_CA = ca;

// Same derivation labels the repo's production deploy uses.
secrets.MODEL_WORKFLOW_SECRET = derived(
	"ytimesy:model-workflows:production:v1",
);
secrets.GIT_PROXY_SECRET = derived("ytimesy:git-proxy:production:v1");
secrets.ENVIRONMENT_WORKFLOW_SECRET = derived(
	"ytimesy:environment-workflows:production:v1",
);
secrets.BACKGROUND_WORKFLOW_SECRET = derived(
	"ytimesy:background-workflows:production:v1",
);
secrets.PR_REPAIR_INGRESS_SECRET = derived(
	"ytimesy:pr-repair-ingress:production:v1",
);
secrets.YTIMESY_REALTIME_SECRET = derived("ytimesy:realtime:production:v1");
secrets.YTIMESY_GIT_PROXY_SECRET = secrets.GIT_PROXY_SECRET;
secrets.YTIMESY_REALTIME_URL = secrets.YTIMESY_GIT_PROXY_URL;

// Minimal runtime switches for a public deploy without agent VMs yet.
Object.assign(secrets, {
	YTIMESY_ENVIRONMENT: "production",
	YTIMESY_DATABASE_VIA_HYPERDRIVE: "1",
	YTIMESY_MODEL_EXECUTION_TARGET: "durable-object",
	GIT_PROXY_ENABLED: "1",
	MODEL_EXECUTION_ENABLED: "1",
	ENVIRONMENT_EXECUTION_ENABLED: "1",
	BACKGROUND_EXECUTION_ENABLED: "1",
	YTIMESY_BACKGROUND_CRON_ENABLED: "1",
	YTIMESY_INFRASTRUCTURE_ADMISSION: "false",
	YTIMESY_PAUSE_VM_WHILE_THINKING: "true",
	YTIMESY_ENVIRONMENT_WORKFLOW_URL: secrets.YTIMESY_GIT_PROXY_URL,
	YTIMESY_ENVIRONMENT_WORKFLOW_SECRET: secrets.ENVIRONMENT_WORKFLOW_SECRET,
	YTIMESY_BACKGROUND_WORKFLOW_URL: secrets.YTIMESY_GIT_PROXY_URL,
	YTIMESY_BACKGROUND_WORKFLOW_SECRET: secrets.BACKGROUND_WORKFLOW_SECRET,
	YTIMESY_PR_REPAIR_INGRESS_SECRET: secrets.PR_REPAIR_INGRESS_SECRET,
});

// A placeholder GitHub App still boots the server but sends "Connect GitHub"
// to github.com/login/oauth/authorize with client_id=placeholder-adeloopcode
// (a 404). Say so instead of letting it look like a broken deploy.
if ((secrets.GITHUB_APP_CLIENT_ID ?? "").startsWith("placeholder"))
	console.warn(
		[
			"",
			"WARNING: GITHUB_APP_* are still placeholders.",
			'  "Connect GitHub" will 404 until you fill .env.cloudflare from',
			"  https://github.com/settings/apps (App ID, Client ID, Client secret,",
			"  private key, slug), then re-run this script and deploy.",
			"",
		].join("\n"),
	);

const out = resolve(".secrets/adeloopcode-secrets.json");
mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
writeFileSync(out, JSON.stringify({ edge: secrets, web: secrets }, null, 2), {
	mode: 0o600,
});
console.log(
	`Wrote ${out} with ${Object.keys(secrets).length} secrets for both Workers.`,
);
