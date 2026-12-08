/**
 * Phase 1 turn check: a real send, through the real harness, against a local
 * folder as the machine, with a scripted model server on loopback.
 *
 *   pnpm build:desktop   # once
 *   cd desktop && pnpm turn-check
 *
 * Proves the whole local path: project from a folder → connection (typed
 * models and discovered models) → tool-support probe over a loopback
 * endpoint → send queues a turn → the in-process runner claims it → the
 * harness binds the local machine, calls `read_files`, and completes.
 * No cloud credentials, no real provider key.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import {
	findGit,
	psQuote,
} from "../../src/server/adapters/local-workspace/exec.ts";
import { ensureLocalProject } from "../common/local-project.ts";
import { startLocalServer } from "../server/local-server.ts";
import { MARKER, startFakeModel } from "./fake-model.mjs";

let failures = 0;
function check(name: string, ok: boolean, detail?: string) {
	console.log(
		`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`,
	);
	if (!ok) failures += 1;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function gitFixture(root: string): boolean {
	const git = findGit();
	const run = (args: string[]) =>
		spawnSync(git, args, { cwd: root, encoding: "utf8" });
	if (run(["init", "-b", "main"]).status !== 0) return false;
	run(["config", "user.email", "desktop@adeloopcode.local"]);
	run(["config", "user.name", "Adeloopcode Desktop"]);
	writeFileSync(join(root, "hello.txt"), `${MARKER}\n`, "utf8");
	run(["add", "-A"]);
	return run(["commit", "-m", "init"]).status === 0;
}

const fake = await startFakeModel();
const root = mkdtempSync(join(tmpdir(), "adeloopcode-turn-"));
const dataDir = join(root, "data");
check("fixture repo initializes", gitFixture(root));
console.log(`fake model: ${fake.url}`);

const server = await startLocalServer({ dataDir });
const machines = server.machines;
console.log(`server:     ${server.baseUrl}`);

try {
	const project = await ensureLocalProject(server.query, server.userId, root);
	check(
		"local project created from the folder",
		Boolean(project.id),
		project.id,
	);

	const projectsResponse = await fetch(`${server.baseUrl}/api/projects`);
	const projects = (await projectsResponse.json().catch(() => [])) as {
		id?: string;
	}[];
	check(
		"the project lists over HTTP",
		Array.isArray(projects) && projects.some((row) => row.id === project.id),
		`status ${projectsResponse.status}`,
	);

	const workspaceId = server.registerFolder(root) as never;

	const { connectApiModels, verifyApiModel } = await import(
		"../../src/server/services/model-connections.ts"
	);
	const { listModelConnections } = await import(
		"../../src/server/adapters/model-connections.ts"
	);
	const { modelRouteId } = await import("../../src/domain/model-connection.ts");
	const { sendComposerMessage } = await import(
		"../../src/server/services/queued-user-messages.ts"
	);

	await Effect.runPromise(
		connectApiModels(server.userId, {
			provider: "compatible",
			label: "Fake (typed)",
			apiKey: "fake-key-123456",
			baseUrl: fake.url,
			models: ["fake-model"],
		}),
	);
	await Effect.runPromise(
		connectApiModels(server.userId, {
			provider: "compatible",
			label: "Fake (discovered)",
			apiKey: "fake-key-123456",
			baseUrl: fake.url,
		}),
	);
	const connections = await listModelConnections(server.userId);
	const typed = connections.find((row) => row.label === "Fake (typed)");
	const discovered = connections.find(
		(row) => row.label === "Fake (discovered)",
	);
	check(
		"typed models save without discovery",
		Boolean(typed?.models.some((m) => m.id === "fake-model" && m.manual)),
		typed?.models.map((m) => m.id).join(","),
	);
	check(
		"discovery reads the endpoint's model list",
		Boolean(discovered?.models.some((m) => m.id === "fake-model")),
		discovered?.models.map((m) => m.id).join(","),
	);
	if (!typed) throw new Error("typed connection missing; cannot continue");

	await Effect.runPromise(
		verifyApiModel(server.userId, typed.id, "fake-model"),
	);
	check("tool-support probe passes over loopback HTTP", true);

	const sent = await Effect.runPromise(
		sendComposerMessage(
			server.machines,
			{
				userId: server.userId,
				projectId: project.id,
				harnessId: "api",
				createNew: true,
			},
			{
				text: "Read hello.txt and tell me the marker in it.",
				modelId: modelRouteId(typed.id, "fake-model"),
				speed: "standard",
			},
		),
	);
	// The send's view may omit the id (a queued-behind view); the chat row is
	// the source of truth either way.
	const sessionRows = await server.query<{ id: string }>(
		"select id from agent_session where user_id = $1 and project_id = $2 order by created_at desc limit 1",
		[server.userId, project.id],
	);
	const sessionId = sent.id ?? sessionRows.rows[0]?.id;
	check(
		"send queues a chat",
		Boolean(sessionId),
		sessionId ?? JSON.stringify(sent).slice(0, 200),
	);

	let turn: { state: string; items: unknown; messages: unknown } | undefined;
	const deadline = Date.now() + 240_000;
	while (Date.now() < deadline) {
		const result = await server.query<{
			state: string;
			items: unknown;
			messages: unknown;
		}>(
			"select state, items, messages from api_turn where session_id = $1 order by created_at desc limit 1",
			[sessionId],
		);
		turn = result.rows[0];
		if (turn?.state === "completed" || turn?.state === "failed") break;
		await sleep(2000);
	}
	check(
		"the turn completes",
		turn?.state === "completed",
		turn ? `state ${turn.state}` : "no turn row",
	);
	const transcript = JSON.stringify({
		items: turn?.items,
		messages: turn?.messages,
	});
	const sessionRow = await server.query<{ items: unknown }>(
		"select items from agent_session where id = $1",
		[sessionId],
	);
	const sessionItems = (sessionRow.rows[0]?.items ?? []) as {
		kind?: string;
		text?: string;
	}[];
	const answered = sessionItems.some(
		(item) => item.kind === "agentMessage" && item.text?.trim(),
	);
	check(
		"the model's answer reached the transcript",
		answered,
		`api_turn ${transcript.length} chars, session items ${sessionItems.length}`,
	);
	check(
		"the fake model served the turn",
		fake.requests.length >= 2,
		`${fake.requests.length} chat request(s)`,
	);
	if (turn?.state === "completed") {
		// Turn-end commit: an edit after the turn lands as a local git commit
		// (the user's identity, no publication) through the real service.
		await machines.writeTextFile(workspaceId, "edit.txt", "agent edit\n");
		const { commitSessionTurn } = await import(
			"../../src/server/services/turn-commit.ts"
		);
		const { agentSessionMetadataForOwner } = await import(
			"../../src/server/adapters/agent-sessions.ts"
		);
		const { posixShellCommand } = await import(
			"../../src/domain/posix-command.ts"
		);
		// This script runs the service from source while the server runs the
		// bundle: a second registry instance. Deterministic ids make the
		// registration identical; without it the source copy knows no folder.
		const { registerLocalWorkspace } = await import(
			"../../src/server/adapters/local-workspace/machines.ts"
		);
		registerLocalWorkspace(root);
		const metadata = await agentSessionMetadataForOwner(
			server.userId,
			sessionId,
		);
		const committed = await commitSessionTurn(
			{ ...metadata, items: turn.items } as never,
			(turn.items ?? []) as never,
			{
				exec: (id: string, argv: string[], _env: unknown, timeout: number) =>
					machines.exec(id as never, posixShellCommand(argv), timeout),
			} as never,
		);
		check(
			"local turn-end commit succeeds",
			!committed?.notice,
			committed?.notice,
		);
		const log = await machines.exec(
			workspaceId,
			`& ${psQuote(findGit())} log --format=%s -2`,
			30_000,
		);
		check(
			"git log shows the agent commit",
			log.stdout.includes("Agent:"),
			log.stdout.trim().split("\n")[0],
		);
		const refs = await machines.exec(
			workspaceId,
			`& ${psQuote(findGit())} show-ref`,
			30_000,
		);
		check(
			"the turn ref is recorded",
			refs.stdout.includes("refs/ytimesy/turn-commits/"),
		);
	}
	if (turn?.state !== "completed") {
		console.log("turn row:", JSON.stringify(turn).slice(0, 2000));
		console.log(
			"last fake request:",
			JSON.stringify(fake.requests.at(-1) ?? null).slice(0, 1500),
		);
	}
} finally {
	await server.close().catch(() => undefined);
	await fake.close().catch(() => undefined);
	rmSync(root, { recursive: true, force: true });
}

console.log(
	failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`,
);
process.exit(failures === 0 ? 0 : 1);
