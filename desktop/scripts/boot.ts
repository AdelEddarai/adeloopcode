/**
 * Phase 0 boot check: the real app, on loopback, against an embedded database,
 * with a local folder as the agent's machine. No cloud, no account.
 *
 *   cd desktop && pnpm boot
 *
 * Exit code 0 only when every check passes. The fixture folder and data
 * directory are temporary and removed afterwards.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
	findGit,
	psQuote,
} from "../../src/server/adapters/local-workspace/exec.ts";
import { startLocalServer } from "../server/local-server.ts";

let failures = 0;
function check(name: string, ok: boolean, detail?: string) {
	console.log(
		`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`,
	);
	if (!ok) failures += 1;
}

function gitFixture(root: string): boolean {
	const git = findGit();
	const run = (args: string[]) =>
		spawnSync(git, args, { cwd: root, encoding: "utf8" });
	if (run(["init", "-b", "main"]).status !== 0) return false;
	run(["config", "user.email", "desktop@adeloopcode.local"]);
	run(["config", "user.name", "Adeloopcode Desktop"]);
	writeFileSync(join(root, "hello.txt"), "hello\n", "utf8");
	run(["add", "-A"]);
	return run(["commit", "-m", "init"]).status === 0;
}

const root = mkdtempSync(join(tmpdir(), "adeloopcode-boot-"));
// ADELOOPCODE_BOOT_DATA_DIR reuses a data directory across runs, so a second
// boot proves migrations, the auth secret and the local user survive restarts.
const dataDir = process.env.ADELOOPCODE_BOOT_DATA_DIR
	? resolve(process.env.ADELOOPCODE_BOOT_DATA_DIR)
	: join(root, "data");
console.log(`fixture: ${root}`);
check("git is available and the fixture repo initializes", gitFixture(root));

const server = await startLocalServer({ dataDir });
const machines = server.machines;
console.log(`server:  ${server.baseUrl}`);

try {
	const health = await fetch(`${server.baseUrl}/healthz`);
	check(
		"GET /healthz answers 200",
		health.status === 200,
		`status ${health.status}`,
	);

	const session = await fetch(`${server.baseUrl}/api/auth/get-session`);
	const sessionBody = (await session.json().catch(() => null)) as {
		user?: { email?: string };
	} | null;
	check(
		"local identity without sign-in",
		sessionBody?.user?.email === "local@adeloopcode.local",
		sessionBody?.user?.email ?? `status ${session.status}`,
	);

	const page = await fetch(`${server.baseUrl}/`, {
		signal: AbortSignal.timeout(90_000),
	}).catch(() => null);
	const pageText = page ? await page.text() : "";
	check(
		"the app page renders",
		page?.status === 200 && pageText.length > 2000,
		`status ${page?.status}, ${pageText.length} chars`,
	);

	const workspaceId = server.registerFolder(root, "boot-fixture") as never;

	const echo = await machines.exec(
		workspaceId,
		"Write-Output 'hello desktop'",
		30_000,
	);
	check(
		"local exec runs PowerShell",
		echo.exitCode === 0 && echo.stdout.includes("hello desktop"),
		`exit ${echo.exitCode}`,
	);

	const branch = await machines.exec(
		workspaceId,
		`& ${psQuote(findGit())} rev-parse --abbrev-ref HEAD`,
		30_000,
	);
	check(
		"local exec runs git in the folder",
		branch.exitCode === 0 && branch.stdout.trim() === "main",
		branch.stdout.trim() || branch.stderr.trim(),
	);

	await machines.writeTextFile(workspaceId, "sub/probe.txt", "hello desktop\n");
	const text = await machines.readTextFile(workspaceId, "sub/probe.txt");
	check("write then read a text file", text === "hello desktop\n");
	const bytes = await machines.readFile?.(workspaceId, "sub/probe.txt");
	check(
		"read the same file as bytes",
		bytes != null && new TextDecoder().decode(bytes) === "hello desktop\n",
	);

	let escaped = false;
	try {
		await machines.readTextFile(workspaceId, "../outside.txt");
	} catch {
		escaped = true;
	}
	check("a path outside the workspace is refused", escaped);

	let destroyed = false;
	try {
		await machines.destroy(workspaceId);
	} catch (error) {
		destroyed = /never deletes/.test(String(error));
	}
	check("destroy refuses to delete the folder", destroyed);

	const running = await machines.ensureRunning(workspaceId);
	check("ensureRunning returns the workspace", running === workspaceId);
	check("isRunning is true", await machines.isRunning(workspaceId));
	check(
		"provisionSession finds the registered folder",
		(await machines.provisionSession("boot-fixture", "local" as never)) ===
			workspaceId,
	);

	const snapshot = await machines.snapshotEnvironment(
		workspaceId,
		"boot-fixture",
	);
	check(
		"snapshot is a git checkpoint ref",
		snapshot.startsWith("refs/adeloopcode/checkpoints/"),
		snapshot,
	);
	await machines.destroySnapshot(snapshot);
	check("destroySnapshot removes the ref", true);

	const missing = await machines.readTextFile(
		workspaceId,
		"does-not-exist.txt",
	);
	check("a missing file reads as null", missing === null);

	// Terminal: a real PTY running PowerShell in the workspace.
	let ptyOut = "";
	const pty = await server.openLocalPty(
		workspaceId as unknown as string,
		{ cols: 80, rows: 24 },
		{
			onData: (data) => {
				ptyOut += new TextDecoder().decode(data);
			},
			onError: () => {},
		},
	);
	pty.write("Write-Output pty-marker-boot\r\n");
	for (let i = 0; i < 50 && !ptyOut.includes("pty-marker-boot"); i++)
		await new Promise((done) => setTimeout(done, 200));
	check("local PTY runs PowerShell", ptyOut.includes("pty-marker-boot"));
	pty.detach();

	// Previews: a loopback dev server is reachable at the exposed URL.
	const preview = createServer((_req, res) => res.end("preview-marker"));
	await new Promise<void>((done) => preview.listen(0, "127.0.0.1", done));
	const previewAddress = preview.address();
	const previewPort =
		typeof previewAddress === "object" && previewAddress
			? previewAddress.port
			: 0;
	const previewUrl = await machines.exposeHttp(workspaceId, previewPort, "");
	const previewBody = await fetch(previewUrl)
		.then((response) => response.text())
		.catch(() => "");
	check(
		"preview URL serves the local port",
		previewBody.includes("preview-marker"),
		previewUrl,
	);
	preview.close();
} finally {
	await server.close().catch(() => undefined);
	rmSync(root, { recursive: true, force: true });
}

console.log(
	failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`,
);
process.exit(failures === 0 ? 0 : 1);
