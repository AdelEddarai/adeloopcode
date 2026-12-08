/**
 * Provisions the signed workspace host on a Daytona cloud VM and prints (or
 * writes) the variables the edge needs. Nothing runs on this machine: the
 * sandbox is created, bootstrapped and started entirely through Daytona's
 * HTTPS API, and the app then reaches it over its public preview URL.
 *
 *   DAYTONA_API_KEY=... node --import tsx scripts/daytona-host.ts --public-key <spki-base64>
 *   node --import tsx scripts/daytona-host.ts --public-key <spki-base64> --write-env
 *   node --import tsx scripts/daytona-host.ts --force --write-env
 *
 * The key may also live in .secrets/daytona-api-key.txt (one line, never
 * committed). The public key comes from scripts/workspace-host-keys.ts.
 *
 * Variables:
 *   DAYTONA_API_KEY      Daytona API key (Settings -> API Keys)
 *   DAYTONA_API_URL      default https://app.daytona.io/api
 *   DAYTONA_PROXY_URL    default https://proxy.app.daytona.io/toolbox
 *   DAYTONA_SNAPSHOT     default daytona-vm-medium (2 vCPU / 4 GiB / 8 GiB)
 *   YTIMESY_DAYTONA_HOST_URL  the URL this script prints; the app reads it
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	createDaytonaClient,
	type DaytonaSandbox,
} from "../src/server/adapters/daytona/client.ts";
import {
	dependencyStep,
	edgeEnvironmentLines,
	HOST_DIR,
	HOST_FILES,
	HOST_PORT,
	healthCommand,
	hostEnvironment,
	installSteps,
	startStep,
	upsertEnv,
	writeFileSteps,
} from "../src/server/adapters/daytona/host-plan.ts";

const SANDBOX_NAME = "adeloopcode-host";
const SNAPSHOT = "daytona-vm-medium";
const KEY_FILE = ".secrets/daytona-api-key.txt";
const repo = resolve(import.meta.dirname, "..");

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => {
	const index = args.indexOf(`--${name}`);
	if (index === -1) return undefined;
	const next = args[index + 1];
	// `--write-env --force` must not read the flag as a file name.
	return next === undefined || next.startsWith("--") ? undefined : next;
};

function apiKey(): string {
	const fromEnv = process.env.DAYTONA_API_KEY?.trim();
	if (fromEnv) return fromEnv;
	try {
		return readFileSync(join(repo, KEY_FILE), "utf8").trim();
	} catch {
		throw new Error(
			`No Daytona API key: set DAYTONA_API_KEY or write it to ${KEY_FILE}`,
		);
	}
}

const publicKey =
	option("public-key") ?? process.env.WORKSPACE_HOST_PUBLIC_KEY?.trim();
const urlOnly = flag("url-only");
if (!publicKey && !urlOnly)
	throw new Error(
		"--public-key (or WORKSPACE_HOST_PUBLIC_KEY) is required; print it with scripts/workspace-host-keys.ts",
	);

const client = createDaytonaClient({
	apiKey: apiKey(),
	apiUrl: process.env.DAYTONA_API_URL,
	proxyUrl: process.env.DAYTONA_PROXY_URL,
});
const sandboxName = option("name") ?? SANDBOX_NAME;
const snapshot = option("snapshot") ?? process.env.DAYTONA_SNAPSHOT ?? SNAPSHOT;
const port = Number(option("port") ?? HOST_PORT);
const capacity = Number(option("capacity") ?? 2);

async function waitFor(
	id: string,
	want: (sandbox: DaytonaSandbox) => boolean,
	seconds = 300,
) {
	const deadline = Date.now() + seconds * 1000;
	for (;;) {
		const sandbox = await client.get(id);
		if (want(sandbox)) return sandbox;
		if (sandbox.state === "error")
			throw new Error(`sandbox ${id} is in state error`);
		if (Date.now() > deadline)
			throw new Error(`sandbox ${id} still ${sandbox.state} after ${seconds}s`);
		await new Promise((done) => setTimeout(done, 3000));
	}
}

/** A sandbox from this script is reused by name; --force rebuilds it. */
async function ensureSandbox() {
	let sandbox = await client.find(sandboxName);
	if (sandbox && flag("force")) {
		console.log(`deleting ${sandboxName} (${sandbox.id})`);
		await client.destroy(sandbox.id);
		sandbox = undefined;
	}
	if (!sandbox) {
		console.log(`creating ${sandboxName} from ${snapshot}`);
		sandbox = await client.create({
			name: sandboxName,
			snapshot,
			// A public preview port skips Daytona's preview token; the host
			// still refuses every unsigned request, so the signature is the gate.
			public: true,
			// Keep it running: the edge may arrive hours later.
			autoStopInterval: 0,
			// 0 would delete it as soon as it stops; negative disables delete.
			autoDeleteInterval: -1,
			// 0 means "the maximum interval", so a stopped sandbox would be
			// archived after about a week. 30 days outlives the free credit.
			autoArchiveInterval: 43_200,
			// Wall-clock lifespan; 0 asks for none (a plan may still cap it).
			ttlMinutes: 0,
			labels: { "ytimesy.io/role": "workspace-host" },
		});
		console.log(`  ${sandbox.id} (${sandbox.state})`);
	} else if (sandbox.state !== "started") {
		// start also resumes a paused or archived sandbox.
		console.log(`starting ${sandboxName} (${sandbox.state})`);
		await client.start(sandbox.id);
	}
	const running = await waitFor(sandbox.id, (one) => one.state === "started");
	// A reused sandbox may have been created private; the port must be
	// reachable without a preview token for the edge's host URL to work.
	if (running.public === false) {
		console.log("  making the preview port public (the host still signs)");
		await client.setPublic(running.id, true);
	}
	// Show the limits the plan actually applied: a capped lifespan would
	// destroy the host while the app still points at it.
	console.log(
		`  auto-stop ${running.autoStopInterval ?? "?"} min, ` +
			`auto-delete ${running.autoDeleteInterval ?? "?"} min, ` +
			`archive ${running.autoArchiveInterval ?? "?"} min`,
	);
	if (running.autoDestroyAt)
		console.warn(
			`  warning: this plan caps the sandbox lifespan; it is destroyed at ${running.autoDestroyAt}. ` +
				"Re-run without --url-only afterwards to recreate it.",
		);
	return running;
}

/** Single-quote a shell command for `sudo bash -lc '…'` (eu container sandboxes). */
function shellQuote(value: string): string {
	return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * Container-class snapshots (the only ones in some regions, e.g. eu) run
 * commands as an unprivileged user who cannot write /root or create a user
 * namespace; VM snapshots run as root. When the sandbox user is not root,
 * every bootstrap step runs through passwordless sudo instead, which gives
 * the same /root layout and the unshare the local backend needs.
 */
let useSudo = false;
async function execBundled(
	sandboxId: string,
	command: string,
	timeoutMs?: number,
): Promise<Awaited<ReturnType<typeof client.exec>>> {
	return client.exec(
		sandboxId,
		useSudo ? `sudo -n bash -lc ${shellQuote(command)}` : command,
		timeoutMs,
	);
}

async function runStep(
	sandbox: DaytonaSandbox,
	step: { name: string; command: string; timeoutMs: number },
) {
	const result = await execBundled(sandbox.id, step.command, step.timeoutMs);
	if (result.exitCode !== 0)
		throw new Error(
			`${step.name} failed (exit ${result.exitCode}):\n${result.result.slice(-1500)}`,
		);
	const last = result.result.trim().split("\n").at(-1) ?? "";
	if (last) console.log(`  ${step.name}: ${last}`);
}

let sandbox: DaytonaSandbox;
try {
	sandbox = await ensureSandbox();
	console.log(`sandbox ${sandbox.id} is ${sandbox.state}`);
	useSudo =
		(await client.exec(sandbox.id, "id -u", 30_000)).result.trim() !== "0";
	if (useSudo)
		console.log("  sandbox user is not root; bootstrap runs through sudo");

	if (!urlOnly) {
		for (const step of installSteps()) await runStep(sandbox, step);
		for (const file of HOST_FILES)
			for (const step of writeFileSteps(
				`${HOST_DIR}/${file}`,
				readFileSync(join(repo, "infra", "workspace-host", file)),
			))
				await runStep(sandbox, step);
		// server.mjs imports the runner-box helpers from its sibling directory.
		for (const step of writeFileSteps(
			"/root/.ytimesy/claude-runner-box/server.mjs",
			readFileSync(join(repo, "infra", "claude-runner-box", "server.mjs")),
		))
			await runStep(sandbox, step);
		for (const step of writeFileSteps(
			"/root/.ytimesy/agent.env",
			Buffer.from(hostEnvironment(publicKey as string, { port, capacity })),
		))
			await runStep(sandbox, step);
		await runStep(sandbox, dependencyStep());
		await runStep(sandbox, startStep());
		const health = await execBundled(sandbox.id, healthCommand(port), 90_000);
		if (health.exitCode !== 0)
			throw new Error(`the host did not become healthy:\n${health.result}`);
		console.log("  host: listening, unsigned /health -> 403");
	}

	const preview = await client.previewUrl(sandbox.id, port);
	// A public sandbox answers the preview URL; the host itself still returns
	// 403 without a signature, which is exactly what we expect here.
	const probe = await fetch(preview.url, { method: "GET" }).catch(
		() => undefined,
	);
	console.log(`\npublic host URL: ${preview.url}`);
	console.log(
		`preview token:  ${preview.token ? preview.token : "(none - public sandbox)"}`,
	);
	if (probe)
		console.log(
			`health probe:   HTTP ${probe.status}${probe.status === 403 ? " (signed protocol active)" : " (unexpected; check the host log)"}`,
		);

	const lines = edgeEnvironmentLines(preview.url);
	const signing = process.env.YTIMESY_WORKSPACE_HOST_SIGNING_KEY?.trim();
	console.log(
		`\nAdd these to .env.cloudflare (or .env for local dev), then deploy:\n\n${lines}`,
	);
	if (!signing)
		console.log(
			"\nThe signing key is separate and secret: run\n" +
				"  node --env-file=.env.cloudflare --import tsx scripts/workspace-host-keys.ts\n" +
				"and add YTIMESY_WORKSPACE_HOST_SIGNING_KEY from its first line.",
		);

	const writeTo = option("write-env");
	if (writeTo !== undefined || flag("write-env")) {
		const file = resolve(repo, writeTo ?? ".env.cloudflare");
		const before = (() => {
			try {
				return readFileSync(file, "utf8");
			} catch {
				return "";
			}
		})();
		const entries = Object.fromEntries(
			lines.split("\n").map((line) => {
				const at = line.indexOf("=");
				return [line.slice(0, at), line.slice(at + 1)];
			}),
		);
		writeFileSync(file, upsertEnv(before, entries));
		console.log(`\nupdated ${file}`);
	}
} catch (error) {
	console.error(
		`\nDaytona host provisioning failed: ${error instanceof Error ? error.message : String(error)}`,
	);
	process.exit(1);
}
