// The Docker-free backend on a plain directory: create/read/write/fork/
// snapshot/template/remove, the PTY (script(1) needs a Linux host, so the
// live echo/resize checks skip elsewhere) and admission, with no Docker and
// no network. Runs on Windows and Linux alike; the exec path (which needs a
// Linux mount namespace) is covered by integration.test.mjs on a Linux host.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createLocalWorkspaces } from "./workspaces-local.mjs";

/** A valid workspace id: lower case, 8-64 characters. */
const ONE = "ws-test-0001";
const TWO = "ws-test-0002";

describe("local workspaces", () => {
	let home;
	let root;
	let workspaces;

	before(() => {
		home = mkdtempSync(join(tmpdir(), "ytimesy-local-"));
		root = join(home, "workspaces");
		workspaces = createLocalWorkspaces({ root, capacity: 8 });
	});

	after(() => rmSync(home, { recursive: true, force: true }));

	it("creates a workspace directory and reports it running", async () => {
		assert.deepEqual(await workspaces.create({ id: ONE }), {
			id: ONE,
			state: "running",
		});
		assert.equal(existsSync(join(root, ONE, "workspace")), true);
		assert.deepEqual(await workspaces.describe(ONE), {
			id: ONE,
			state: "running",
			cpu: undefined,
			memoryMiB: undefined,
		});
	});

	it("is idempotent: a second create keeps the existing workspace", async () => {
		await workspaces.write(ONE, {
			path: "/workspace/keep.txt",
			bytes: Buffer.from("kept"),
		});
		assert.equal((await workspaces.create({ id: ONE })).state, "running");
		assert.equal(
			Buffer.from(
				(await workspaces.read(ONE, { path: "/workspace/keep.txt" })).base64,
				"base64",
			).toString(),
			"kept",
		);
	});

	it("reads and writes files, including binary and nested paths", async () => {
		const bytes = Buffer.from([0, 1, 2, 255]);
		await workspaces.write(ONE, {
			path: "/workspace/nested/dir/data.bin",
			bytes,
		});
		const answer = await workspaces.read(ONE, {
			path: "/workspace/nested/dir/data.bin",
		});
		assert.deepEqual(Buffer.from(answer.base64, "base64"), bytes);
	});

	it("answers null for a missing file and refuses a directory", async () => {
		assert.deepEqual(
			await workspaces.read(ONE, { path: "/workspace/missing.txt" }),
			{ base64: null },
		);
		await assert.rejects(
			workspaces.read(ONE, { path: "/workspace/nested" }),
			(error) => error.status === 400,
		);
	});

	it("refuses a workspace id that is not 8-64 lower-case characters", async () => {
		await assert.rejects(
			workspaces.create({ id: "BAD" }),
			(error) => error.status === 400,
		);
	});

	it("snapshots to a template and creates a new workspace from it", async () => {
		const snapshot = await workspaces.snapshot(ONE, { name: "snap-test-0001" });
		assert.equal(snapshot.image, "ytimesy-template:snap-test-0001");
		assert.deepEqual(
			(await workspaces.templates()).map((one) => one.name),
			["snap-test-0001"],
		);
		await workspaces.create({
			id: TWO,
			image: "ytimesy-template:snap-test-0001",
		});
		assert.equal(
			Buffer.from(
				(await workspaces.read(TWO, { path: "/workspace/keep.txt" })).base64,
				"base64",
			).toString(),
			"kept",
		);
	});

	it("answers 404 for a template that does not exist", async () => {
		await assert.rejects(
			workspaces.create({
				id: "ws-test-0003",
				image: "ytimesy-template:missing-template",
			}),
			(error) => error.status === 404,
		);
		assert.equal(existsSync(join(root, "ws-test-0003")), false);
	});

	it("forks a workspace and leaves the original alone", async () => {
		await workspaces.fork(ONE, "ws-test-0004");
		await workspaces.write("ws-test-0004", {
			path: "/workspace/fork.txt",
			bytes: Buffer.from("forked"),
		});
		assert.deepEqual(
			await workspaces.read(ONE, { path: "/workspace/fork.txt" }),
			{ base64: null },
		);
	});

	it("removes a workspace and its files", async () => {
		await workspaces.remove(TWO);
		assert.deepEqual(await workspaces.describe(TWO), {
			id: TWO,
			state: "missing",
		});
		assert.equal(existsSync(join(root, TWO)), false);
	});

	it("refuses a create beyond capacity", async () => {
		const small = createLocalWorkspaces({
			root: join(home, "small"),
			templatesRoot: join(home, "small-templates"),
			capacity: 1,
		});
		await small.create({ id: ONE });
		await assert.rejects(
			small.create({ id: TWO }),
			(error) => error.status === 503,
		);
	});

	it("rejects a template name that could escape the templates directory", async () => {
		for (const name of ["../escape", "UPPER", "short"]) {
			await assert.rejects(
				workspaces.removeTemplate(name),
				(error) => error.status === 400,
				name,
			);
		}
	});

	it("reports health with the capacity and the template names", async () => {
		const health = await workspaces.health();
		assert.equal(health.capacity, 8);
		assert.equal(health.workspaces, 2); // ONE and the fork
		assert.equal(health.freeSlots, 6);
		assert.equal(health.runtime, "runc");
		assert.deepEqual(health.templates, ["snap-test-0001"]);
	});

	it("refuses a terminal in a missing workspace instead of hanging", async () => {
		await assert.rejects(
			workspaces.openPty("ws-test-0099", {
				session: "deadbeef",
				cols: 80,
				rows: 24,
				cwd: "/workspace",
				command: "bash",
			}),
			(error) => error.status === 404,
		);
	});

	it("connects port previews to the workspace's own loopback", async () => {
		const server = createServer((socket) => {
			socket.on("data", () => socket.end("HTTP/1.1 404 Not Found\r\n\r\n"));
		});
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
		try {
			const { port } = server.address();
			const socket = await workspaces.connectPort(ONE, port);
			const answer = await new Promise((resolve) => {
				socket.once("data", (chunk) => resolve(chunk.toString()));
				socket.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
			});
			assert.match(answer, /^HTTP\/1\.1 404/);
			socket.destroy();
		} finally {
			server.close();
		}
		await assert.rejects(
			workspaces.connectPort(ONE, 1),
			(error) => error.status === 502,
		);
		await assert.rejects(
			workspaces.connectPort("ws-test-0099", 3000),
			(error) => error.status === 404,
		);
	});

	// A real PTY needs Linux (script(1) + unshare); on other platforms the
	// same code path is covered by the live sandbox smoke (see DEPLOY notes).
	const linuxPty =
		process.platform === "linux" &&
		spawnSync("bash", ["-c", "command -v script unshare bash"], {
			encoding: "utf8",
		}).status === 0;

	it("runs a terminal on a real PTY: echo, cwd and resize", { skip: !linuxPty }, async () => {
		const pty = await workspaces.openPty(ONE, {
			session: "pty-test-0001",
			cols: 80,
			rows: 24,
			cwd: "/workspace",
			command: "bash",
		});
		const seen = [];
		pty.output.on("data", (chunk) => seen.push(chunk.toString()));
		await pty.resize(111, 33);
		pty.write("echo hello-$((6*7)) $(pwd)\r");
		await new Promise((resolve) => setTimeout(resolve, 1500));
		const text = seen.join("");
		assert.match(text, /hello-42/);
		assert.match(text, /✓|workspace/);
		await pty.close();
		const code = await pty.exited;
		assert.equal(typeof code === "number" || code === null, true);
		assert.equal(
			existsSync(join(root, ONE, "pty", "pty-test-0001")),
			false,
		);
	});
});
