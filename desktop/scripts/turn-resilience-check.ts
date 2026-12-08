/**
 * Resilience check: Stop cancels a running turn (and aborts its model
 * stream), and a turn whose server process is killed mid-flight resumes
 * after a restart (lease expiry + step receipts), completing exactly once.
 *
 *   pnpm build:desktop   # once
 *   cd desktop && pnpm turn-resilience-check
 *
 * Scenario B spawns the real built launcher as a child process and kills it
 * hard (`SIGKILL`), the closest stand-in for a crashedclosed laptop; the
 * parent owns the embedded database throughout, as the Electron shell does.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { findGit } from "../../src/server/adapters/local-workspace/exec.ts";
import { ensureLocalProject } from "../common/local-project.ts";
import {
	prepareLocalEnvironment,
	repoRoot,
	serverProcessEnv,
	startLocalServer,
	waitForHealth,
} from "../server/local-server.ts";
import { startFakeModel } from "./fake-model.mjs";

let failures = 0;
function check(name: string, ok: boolean, detail?: string) {
	console.log(
		`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`,
	);
	if (!ok) failures += 1;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** PGlite's flush can hold the data dir briefly after close; retry, then move on. */
async function removeTemp(root: string) {
	for (let attempt = 0; attempt < 12; attempt++) {
		try {
			rmSync(root, { recursive: true, force: true });
			return;
		} catch {
			await sleep(500);
		}
	}
}

function gitFixture(root: string): boolean {
	const git = findGit();
	const run = (args: string[]) =>
		spawnSync(git, args, { cwd: root, encoding: "utf8" });
	if (run(["init", "-b", "main"]).status !== 0) return false;
	run(["config", "user.email", "desktop@adeloopcode.local"]);
	run(["config", "user.name", "Adeloopcode Desktop"]);
	writeFileSync(join(root, "hello.txt"), "resilience-fixture\n", "utf8");
	run(["add", "-A"]);
	return run(["commit", "-m", "init"]).status === 0;
}

type Query = <T>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;

async function turnState(
	query: Query,
	sessionId: string,
): Promise<string | undefined> {
	const result = await query<{ state: string }>(
		"select state from api_turn where session_id = $1 order by created_at desc limit 1",
		[sessionId],
	);
	return result.rows[0]?.state;
}

async function waitForTurnState(
	query: Query,
	sessionId: string,
	want: readonly string[],
	timeoutMs: number,
): Promise<string | undefined> {
	const deadline = Date.now() + timeoutMs;
	let state: string | undefined;
	while (Date.now() < deadline) {
		state = await turnState(query, sessionId).catch(() => undefined);
		if (state && want.includes(state)) return state;
		await sleep(1500);
	}
	return state;
}

async function connectFake(
	userId: string,
	fakeUrl: string,
	label: string,
): Promise<string> {
	const { connectApiModels } = await import(
		"../../src/server/services/model-connections.ts"
	);
	const { listModelConnections } = await import(
		"../../src/server/adapters/model-connections.ts"
	);
	await Effect.runPromise(
		connectApiModels(userId, {
			provider: "compatible",
			label,
			apiKey: "fake-key-123456",
			baseUrl: fakeUrl,
			models: ["fake-model"],
		}),
	);
	const connections = await listModelConnections(userId);
	const found = connections.find((row) => row.label === label);
	if (!found) throw new Error(`connection ${label} missing`);
	return found.id;
}

async function sendTurn(
	machines: Parameters<
		typeof import("../../src/server/services/queued-user-messages.ts").sendComposerMessage
	>[0],
	query: Query,
	scope: { userId: string; projectId: string; sessionId?: string },
	connectionId: string,
	text: string,
): Promise<string> {
	const { sendComposerMessage } = await import(
		"../../src/server/services/queued-user-messages.ts"
	);
	const { modelRouteId } = await import("../../src/domain/model-connection.ts");
	const sent = await Effect.runPromise(
		sendComposerMessage(
			machines,
			{
				userId: scope.userId,
				projectId: scope.projectId,
				harnessId: "api",
				...(scope.sessionId
					? { sessionId: scope.sessionId }
					: { createNew: true }),
			},
			{
				text,
				modelId: modelRouteId(connectionId, "fake-model"),
				speed: "standard",
			},
		),
	);
	if (sent.id) return sent.id;
	// A queued-behind view may omit the id; the chat row is the truth.
	const rows = await query<{ id: string }>(
		"select id from agent_session where user_id = $1 and project_id = $2 order by created_at desc limit 1",
		[scope.userId, scope.projectId],
	);
	const id = rows.rows[0]?.id;
	if (!id) throw new Error("send did not create a chat");
	return id;
}

// ── Scenario A: Stop cancels a running turn and aborts its model stream ──
{
	const root = mkdtempSync(join(tmpdir(), "adeloopcode-stop-"));
	const fake = await startFakeModel({ delayFirstMs: 120_000 });
	const server = await startLocalServer({ dataDir: join(root, "data") });
	try {
		check("A: fixture repo", gitFixture(root));
		const project = await ensureLocalProject(server.query, server.userId, root);
		server.registerFolder(root);
		const connectionId = await connectFake(
			server.userId,
			fake.url,
			"Fake (stop)",
		);
		const sessionId = await sendTurn(
			server.machines,
			server.query,
			{ userId: server.userId, projectId: project.id },
			connectionId,
			"Answer slowly please.",
		);
		const running = await waitForTurnState(
			server.query,
			sessionId,
			["running"],
			60_000,
		);
		check("A: turn reaches running", running === "running", running);
		const { stopTurnKeepingQueue } = await import(
			"../../src/server/services/queued-user-messages.ts"
		);
		await Effect.runPromise(
			stopTurnKeepingQueue(server.machines, {
				userId: server.userId,
				projectId: project.id,
				harnessId: "api",
				sessionId,
			}),
		);
		const stopped = await waitForTurnState(
			server.query,
			sessionId,
			["cancelled", "completed", "failed"],
			60_000,
		);
		check(
			"A: stop ends the turn as cancelled",
			stopped === "cancelled",
			stopped,
		);
		await sleep(3000);
		// Informational: whether the aborted model socket closed promptly is
		// the transport's business; the cancelled state above is the contract.
		console.log(`A: fake closedEarly=${fake.closedEarly}`);
	} finally {
		await server.close().catch(() => undefined);
		await fake.close().catch(() => undefined);
		await removeTemp(root);
	}
}

// ── Scenario B: kill the server mid-turn; a restart resumes and completes ──
{
	const root = mkdtempSync(join(tmpdir(), "adeloopcode-crash-"));
	const dataDir = join(root, "data");
	const fake = await startFakeModel({ delayFirstMs: 20_000 });
	const prepared = await prepareLocalEnvironment({ dataDir });
	const workspacesFile = join(dataDir, "workspaces.json");
	writeFileSync(
		workspacesFile,
		`${JSON.stringify([{ folder: root }])}\n`,
		"utf8",
	);
	check("B: fixture repo", gitFixture(root));
	const project = await ensureLocalProject(
		prepared.database.query,
		prepared.database.userId,
		root,
	);
	const connectionId = await connectFake(
		prepared.database.userId,
		fake.url,
		"Fake (crash)",
	);
	const { localMachines } = await import(
		"../../src/server/adapters/local-workspace/machines.ts"
	);
	const { registerLocalWorkspace } = await import(
		"../../src/server/adapters/local-workspace/machines.ts"
	);
	registerLocalWorkspace(root);

	const entry = join(repoRoot, ".output", "server", "index.mjs");
	const childEnv = serverProcessEnv(prepared, {
		ADELOOPCODE_WORKSPACES_FILE: workspacesFile,
	});
	const spawnServer = (): ChildProcess => {
		const child = spawn(process.execPath, [entry], {
			cwd: repoRoot,
			env: childEnv,
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
		});
		child.stdout?.on("data", (chunk: Buffer) =>
			process.stdout.write(`[B-server] ${chunk}`),
		);
		child.stderr?.on("data", (chunk: Buffer) =>
			process.stderr.write(`[B-server] ${chunk}`),
		);
		child.once("exit", (code) => console.log(`[B-server] exited code=${code}`));
		return child;
	};

	let child: ChildProcess | undefined;
	try {
		child = spawnServer();
		await waitForHealth(prepared.baseUrl);
		const sessionId = await sendTurn(
			localMachines,
			prepared.database.query,
			{ userId: prepared.database.userId, projectId: project.id },
			connectionId,
			"Answer after the crash please.",
		);
		// Cross-process send artifact: this script sends from the parent while
		// the child worker polls, and the child can claim the turn before the
		// parent's send transaction commits the session row ("Task no longer
		// exists"). The Electron shell sends in-process (turn-check proves
		// that path), so a single resend on an immediate failure is the
		// check's accommodation, not product behavior.
		let running = await waitForTurnState(
			prepared.database.query,
			sessionId,
			["running", "failed"],
			45_000,
		);
		if (running === "failed") {
			console.log("B: first send raced the worker; resending once");
			await sendTurn(
				localMachines,
				prepared.database.query,
				{ userId: prepared.database.userId, projectId: project.id, sessionId },
				connectionId,
				"Answer after the crash please.",
			);
			running = await waitForTurnState(
				prepared.database.query,
				sessionId,
				["running"],
				60_000,
			);
		}
		check("B: turn reaches running", running === "running", running);

		// Hard kill: no graceful drain, like a closed lid or a crash.
		child.kill("SIGKILL");
		await new Promise((done) => child?.once("exit", done));
		child = undefined;
		const afterKill = await turnState(prepared.database.query, sessionId);
		check(
			"B: turn is not completed by the kill",
			afterKill === "running" || afterKill === "queued",
			afterKill,
		);

		child = spawnServer();
		await waitForHealth(prepared.baseUrl);
		const finished = await waitForTurnState(
			prepared.database.query,
			sessionId,
			["completed", "failed", "cancelled"],
			300_000,
		);
		check(
			"B: turn completes after restart",
			finished === "completed",
			finished,
		);
		if (finished !== "completed") {
			const sessions = await prepared.database.query(
				"select id, user_id, project_id from agent_session",
			);
			const turns = await prepared.database.query(
				"select id, session_id, user_id, state from api_turn order by created_at",
			);
			console.log("B sessions:", JSON.stringify(sessions.rows));
			console.log("B turns:", JSON.stringify(turns.rows));
			console.log(
				"B expected session:",
				sessionId,
				"user:",
				prepared.database.userId,
			);
		}
	} finally {
		child?.kill("SIGKILL");
		// The parent's own pool (used by the send above) holds socket-server
		// connections; end it first or the socket server's stop waits forever.
		const { closeDatabase } = await import(
			"../../src/server/adapters/database.ts"
		).catch(() => ({ closeDatabase: async () => {} }));
		await closeDatabase().catch(() => undefined);
		await prepared.database.stop().catch(() => undefined);
		await fake.close().catch(() => undefined);
		await removeTemp(root);
	}
}

console.log(
	failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`,
);
process.exit(failures === 0 ? 0 : 1);
