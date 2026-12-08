/**
 * The exact commands and environment a Daytona sandbox needs to run the
 * signed workspace host. Pure: the caller supplies the file list and runs the
 * steps, so the interesting parts (what is installed, which switches reach the
 * host, how `.env` is updated) are testable without a Daytona account.
 */
export const HOST_PORT = 8443;
export const HOST_DIR = "/root/.ytimesy/host";
export const NODE_VERSION = "v22.15.1";
export const NODE_DIR = `/root/.ytimesy/node-${NODE_VERSION}-linux-x64`;
export const WORKSPACE_ROOT = "/root/.ytimesy/workspaces";
export const TEMPLATES_DIR = "/root/.ytimesy/templates";

/**
 * The host sources copied into the sandbox: everything `server.mjs` imports
 * (and their imports). `enroll.mjs` stays out; it is the EC2 boot script and
 * nothing here imports it.
 */
export const HOST_FILES = [
	"server.mjs",
	"workspaces.mjs",
	"workspaces-local.mjs",
	"websocket.mjs",
	"scaler.mjs",
	"repo-cache.mjs",
	"density.mjs",
] as const;

export type HostStep = {
	readonly name: string;
	readonly command: string;
	readonly timeoutMs: number;
};

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/**
 * Environment for the host process. `WORKSPACE_HOST_BACKEND=local` selects the
 * Docker-free backend; `WORKSPACE_HOST_LISTEN=0.0.0.0` is what makes the
 * Daytona preview port reachable.
 */
export function hostEnvironment(
	publicKey: string,
	options: {
		readonly port?: number;
		readonly capacity?: number;
		readonly nodeDir?: string;
		readonly hostDir?: string;
		readonly workspaceRoot?: string;
		readonly templatesDir?: string;
	} = {},
): string {
	const lines = [
		`WORKSPACE_HOST_PUBLIC_KEY=${publicKey}`,
		"WORKSPACE_HOST_BACKEND=local",
		`WORKSPACE_HOST_ROOT=${options.workspaceRoot ?? WORKSPACE_ROOT}`,
		`WORKSPACE_HOST_TEMPLATES_DIR=${options.templatesDir ?? TEMPLATES_DIR}`,
		`WORKSPACE_HOST_CAPACITY=${options.capacity ?? 2}`,
		"WORKSPACE_HOST_REPO_CACHE=off",
		"WORKSPACE_HOST_SCALING=off",
		"WORKSPACE_HOST_LISTEN=0.0.0.0",
		`PATH=${options.nodeDir ?? NODE_DIR}/bin:/root/.ytimesy/bin:$PATH`,
		`PORT=${options.port ?? HOST_PORT}`,
		"",
	];
	return lines.join("\n");
}

/** The steps that install git/curl (when the image lacks them), Node and ripgrep. */
export function installSteps(): readonly HostStep[] {
	return [
		{
			name: "directories",
			command:
				`mkdir -p ${NODE_DIR.replace(/\/node-[^/]+$/, "")} /root/.ytimesy/bin ` +
				`${HOST_DIR} ${WORKSPACE_ROOT} ${TEMPLATES_DIR} /workspace && ` +
				"chmod 755 /workspace",
			timeoutMs: 30_000,
		},
		{
			// Git checkouts and the Node download need these; a slim image may
			// lack git. Debian/Ubuntu images have apt-get; another image is
			// expected to ship them (the check below says which is missing).
			name: "tools",
			command:
				"if ! command -v git >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1 " +
				"|| ! command -v xz >/dev/null 2>&1; then " +
				"(apt-get update -qq && DEBIAN_FRONTEND=noninteractive " +
				"apt-get install -y -qq git curl xz-utils ca-certificates) >/dev/null 2>&1 || true; fi; " +
				'for tool in git curl xz; do command -v "$tool" >/dev/null 2>&1 || ' +
				'{ echo "$tool is missing and could not be installed" >&2; exit 1; }; done; ' +
				"git --version",
			timeoutMs: 300_000,
		},
		{
			name: "node",
			command:
				`if [ ! -x ${NODE_DIR}/bin/node ]; then ` +
				`curl -fsSL https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-linux-x64.tar.xz ` +
				`| tar -xJ -C /root/.ytimesy; fi; ` +
				`${NODE_DIR}/bin/node --version`,
			timeoutMs: 600_000,
		},
		{
			name: "ripgrep",
			command:
				"if [ ! -x /root/.ytimesy/bin/rg ]; then " +
				"curl -fsSL https://github.com/BurntSushi/ripgrep/releases/download/14.1.1/" +
				"ripgrep-14.1.1-x86_64-unknown-linux-musl.tar.gz " +
				"| tar -xz -C /root/.ytimesy && " +
				"cp /root/.ytimesy/ripgrep-14.1.1-x86_64-unknown-linux-musl/rg /root/.ytimesy/bin/rg && " +
				"chmod +x /root/.ytimesy/bin/rg; fi; /root/.ytimesy/bin/rg --version | head -1",
			timeoutMs: 300_000,
		},
	];
}

/** Writes bytes through exec in base64 chunks (no upload endpoint required). */
export function writeFileSteps(
	path: string,
	bytes: Uint8Array,
	chunkSize = 24_000,
): readonly HostStep[] {
	const encoded = Buffer.from(bytes).toString("base64");
	const directory = path.slice(0, Math.max(0, path.lastIndexOf("/")));
	const steps: HostStep[] = [
		{
			name: `create ${path}`,
			command: `mkdir -p ${quote(directory)} && : > ${quote(path)}`,
			timeoutMs: 30_000,
		},
	];
	for (let offset = 0; offset < encoded.length; offset += chunkSize) {
		const chunk = encoded.slice(offset, offset + chunkSize);
		steps.push({
			name: `write ${path}`,
			command: `printf '%s' ${quote(chunk)} | base64 -d >> ${quote(path)}`,
			timeoutMs: 60_000,
		});
	}
	return steps;
}

/** Installs `ws` beside the host sources (the host's only dependency). */
export function dependencyStep(): HostStep {
	return {
		name: "ws",
		// npm's shebang needs node on PATH; the exec's shell has only the
		// sandbox's default PATH, so prefix it with this Node.
		command:
			`cd ${HOST_DIR} && PATH=${NODE_DIR}/bin:$PATH ` +
			`${NODE_DIR}/bin/npm install --no-audit --no-fund ws@8.21.3 2>&1 | tail -2`,
		timeoutMs: 300_000,
	};
}

/**
 * Starts the host detached. `setsid nohup` keeps it alive after the exec call
 * returns; the sandbox's own auto-stop is disabled by the caller.
 */
export function startStep(nodeDir = NODE_DIR, hostDir = HOST_DIR): HostStep {
	return {
		name: "start",
		command: [
			// Anchored: an unanchored -f pattern also matches this shell, whose
			// own command line contains the launch script (pkill exits 143).
			`pkill -f '^${nodeDir}/bin/node ${hostDir}/server.mjs$' 2>/dev/null || true`,
			"sleep 1",
			"set -a; . /root/.ytimesy/agent.env; set +a",
			`setsid nohup ${nodeDir}/bin/node ${hostDir}/server.mjs >>/root/.ytimesy/host.log 2>&1 </dev/null &`,
			"sleep 2",
			"echo started",
			// Newlines, not "; ": the launch above ends with "&", and "&;" is a
			// syntax error in bash (caught on the first live bootstrap).
		].join("\n"),
		timeoutMs: 90_000,
	};
}

/** The host answers 403 to an unsigned request when it is up and healthy. */
export function healthCommand(port = HOST_PORT): string {
	return `for i in $(seq 1 30); do code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:${port}/health || true); if [ "$code" = "403" ]; then echo ready; exit 0; fi; sleep 1; done; echo "host did not answer (last $code)" >&2; tail -20 /root/.ytimesy/host.log >&2; exit 1`;
}

/**
 * The lines the edge needs in `.env.cloudflare` (or `.env` for local dev).
 * `YTIMESY_DAYTONA_HOST_URL` is the named variable the app reads; the EC2
 * switches enable placement on that host (the signed host protocol is the
 * same one an EC2 host speaks). The signing key is separate and secret.
 */
export function edgeEnvironmentLines(hostUrl: string): string {
	return [
		`YTIMESY_DAYTONA_HOST_URL=${hostUrl}`,
		"YTIMESY_EC2_WORKSPACES=1",
		"YTIMESY_EC2_WORKSPACE_USERS=*",
		"YTIMESY_EC2_FIRST=1",
		"YTIMESY_EC2_BUILDS=1",
		`YTIMESY_EC2_WORKSPACE_HOSTS=${hostUrl}`,
	].join("\n");
}

/**
 * Replaces the named keys in a dotenv file, keeps every other line and every
 * comment, and appends the ones that are missing. Idempotent: running it twice
 * writes the same file.
 */
export function upsertEnv(
	text: string,
	entries: Readonly<Record<string, string>>,
): string {
	const pending = new Map(
		Object.entries(entries).map(([key, value]) => [key, value] as const),
	);
	const lines = text.length ? text.split(/\r?\n/) : [];
	const output: string[] = [];
	for (const line of lines) {
		const key = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1];
		if (key && pending.has(key)) {
			output.push(`${key}=${pending.get(key)}`);
			pending.delete(key);
			continue;
		}
		output.push(line);
	}
	// A trailing blank line is the separator before appended keys.
	if (output.length && output.at(-1) !== "") output.push("");
	for (const [key, value] of pending) output.push(`${key}=${value}`);
	return `${output.join("\n").replace(/\n+$/, "")}\n`;
}
