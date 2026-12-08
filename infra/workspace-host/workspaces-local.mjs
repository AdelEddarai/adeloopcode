// Workspaces without Docker: one ordinary directory per workspace on the
// host's own filesystem, served to the edge over the same signed protocol.
//
// This is the "run the agent on your own computer" backend (WORKSPACE_HOST_BACKEND=local).
// It exists for hosts that cannot run Docker (a small disk, a Windows machine
// whose WSL image cannot grow, a locked-down laptop). Every workspace is
// <root>/<id>/workspace; a command runs in a private mount namespace where
// /workspace is that directory (unshare -r -m), so the absolute /workspace
// paths the edge and the agent use keep working without a container.
//
// What it gives up against the Docker backend, on purpose:
//   - no container isolation: commands run as the host's user, sharing $HOME
//     and /tmp (one laptop, one person: acceptable, and the README says so);
//   - no gVisor, no disk quota, no memory ceilings;
//   - the desktop is refused: there is no display server to share. Chat
//     turns, exec, files, git checkouts, checkpoints, the terminal (PTY) and
//     port previews are the supported surface.
//
// Templates are directories under <templatesRoot>/<name>: snapshot copies the
// workspace there, and a create that names `ytimesy-template:<name>` copies it
// back (the same contract the Docker backend implements with images).
import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { freemem, homedir } from "node:os";
import { dirname, join } from "node:path";
import {
	MAX_FILE_BYTES,
	MAX_OUTPUT_BYTES,
	WORKSPACE_ROOT,
	WorkspaceError,
	checkpointScript,
	checkoutScript,
	envOnStdin,
	gitTokenEnv,
	isWorkspaceId,
} from "./workspaces.mjs";

/** Runs without a fixed WORKSPACE_HOST_CAPACITY: a small laptop keeps two workspaces at most. */
const DEFAULT_CAPACITY = 2;
const TEMPLATE_PREFIX = "ytimesy-template:";

const MiB = (bytes) => Math.max(0, Math.floor(bytes / (1024 * 1024)));

/**
 * Runs a child process, keeps at most `maxOutput` bytes of each stream, and
 * resolves with what the protocol returns. `input` goes to stdin.
 */
function runProcess(command, args, { input, timeoutMs = 10 * 60_000, env, maxOutput = MAX_OUTPUT_BYTES } = {}) {
	return new Promise((resolvePromise, reject) => {
		const child = spawn(command, args, {
			env: env ?? process.env,
			stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
		});
		const stdout = [];
		const stderr = [];
		let truncated = false;
		// Each stream keeps its own cap: a chatty stderr must not swallow stdout.
		const keep = (chunks) => {
			let kept = 0;
			return (chunk) => {
				if (kept >= maxOutput) {
					truncated = true;
					return;
				}
				const room = maxOutput - kept;
				chunks.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
				kept += Math.min(chunk.length, room);
				if (chunk.length > room) truncated = true;
			};
		};
		child.stdout.on("data", keep(stdout));
		child.stderr.on("data", keep(stderr));
		let timer;
		if (timeoutMs > 0)
			timer = setTimeout(() => {
				truncated = true;
				child.kill("SIGKILL");
			}, timeoutMs + 15_000);
		child.on("error", (error) => {
			if (timer) clearTimeout(timer);
			reject(error);
		});
		child.on("close", (code, signal) => {
			if (timer) clearTimeout(timer);
			resolvePromise({
				exitCode: code,
				signal,
				stdout: Buffer.concat(stdout).toString("utf8"),
				stderr: Buffer.concat(stderr).toString("utf8"),
				truncated,
			});
		});
		if (input !== undefined) child.stdin.end(input);
	});
}

/** The agent home the Docker backend uses; local runs as the host's own user. */
const AGENT_HOME = "/home/agent";

/**
 * The host path a validated protocol path names for workspace `ws`. The
 * protocol has already resolved `path` (workspacePath), so this only maps the
 * container's roots onto the host's: /workspace to the workspace directory and
 * /home/agent to the host user's home. /tmp and /var/tmp are shared as they are.
 */
function hostPath(path, ws) {
	if (path === WORKSPACE_ROOT) return ws;
	if (path.startsWith(`${WORKSPACE_ROOT}/`))
		return join(ws, path.slice(WORKSPACE_ROOT.length + 1));
	if (path === AGENT_HOME) return homedir();
	if (path.startsWith(`${AGENT_HOME}/`))
		return join(homedir(), path.slice(AGENT_HOME.length + 1));
	return path;
}

/** Where a command starts: /workspace paths resolve through the bind, the rest on the host. */
function execCwd(path, ws) {
	return path === WORKSPACE_ROOT || path.startsWith(`${WORKSPACE_ROOT}/`)
		? path
		: hostPath(path, ws);
}

function copyDirectory(from, to) {
	mkdirSync(to, { recursive: true });
	for (const entry of readdirSync(from)) {
		cpSync(join(from, entry), join(to, entry), { recursive: true, force: true });
	}
}

/**
 * The workspace runtime without containers. `root` holds one directory per
 * workspace, `templatesRoot` one directory per template; both are created when
 * missing. Everything the protocol calls is here; only the desktop (no display
 * server without containers) is refused with a 501.
 */
export function createLocalWorkspaces({
	root,
	templatesRoot,
	capacity = DEFAULT_CAPACITY,
	now = Date.now,
} = {}) {
	if (!root) throw new Error("createLocalWorkspaces needs a root directory.");
	mkdirSync(root, { recursive: true });
	const templates = templatesRoot ?? join(root, "..", "templates");
	mkdirSync(templates, { recursive: true });
	const capLimit = Number.isFinite(capacity) && capacity > 0 ? capacity : DEFAULT_CAPACITY;
	const targets = new Map();

	const workspaceDirectory = (id) => {
		if (!isWorkspaceId(id)) throw new WorkspaceError(400, "id must match ^[a-z0-9-]{8,64}$");
		return join(root, id);
	};
	const workspaceRoot = (id) => join(workspaceDirectory(id), "workspace");
	const ready = (id) => existsSync(join(workspaceDirectory(id), ".ready"));
	const ids = () =>
		readdirSync(root, { withFileTypes: true })
			.filter((entry) => entry.isDirectory() && isWorkspaceId(entry.name) && ready(entry.name))
			.map((entry) => entry.name);
	const templateNames = () => readdirSync(templates, { withFileTypes: true }).filter((e) => e.isDirectory() && isWorkspaceId(e.name)).map((e) => e.name);

	const occupied = () => ids().length;
	const freeSlots = () => Math.max(0, capLimit - occupied());

	/** The workspace exists and is usable; a missing one is a 404 like the Docker backend. */
	const mustExist = (id) => {
		workspaceDirectory(id);
		if (!ready(id)) throw new WorkspaceError(404, "workspace not found");
		return workspaceRoot(id);
	};

	/** The shell every command and script runs under: env pairs on stdin, then bash -lc. */
	const shellOf = (script, argv) => ["-c", script, "--", ...argv];

	const execIn = async (ws, cwd, command, env, timeoutMs) => {
		const seconds = Math.max(1, Math.ceil(timeoutMs / 1000));
		// Each exec gets its own mount namespace, so /workspace is this workspace
		// for the length of the command and no other. The bind is made private
		// first: on a host whose / is a shared mount, a bind could otherwise
		// propagate and replace /workspace for every other workspace.
		const inner = [
			'mount --make-rprivate / 2>/dev/null || true',
			'if mount --bind "$1" /workspace 2>/dev/null; then cd -- "$2"; else echo "workspace host: /workspace is not mountable; run infra/workspace-host/setup-local.sh (it creates it with sudo)" >&2; cd -- "$4"; fi || exit 1',
			'exec bash -lc "$3"',
		].join("; ");
		const outer = [
			'set -o pipefail',
			'while IFS= read -r -d "" pair; do export "$pair"; done',
			`exec timeout --kill-after=5 ${seconds} unshare -rm bash -c '${inner}' -- "$1" "$2" "$3" "$4"`,
		].join("; ");
		const started = now();
		const result = await runProcess("bash", shellOf(outer, [ws, execCwd(cwd, ws), command, hostPath(cwd, ws)]), {
			input: envOnStdin(env),
			timeoutMs,
		});
		const timedOut =
			(result.exitCode === 124 || result.exitCode === 137) &&
			now() - started >= timeoutMs - 1_000;
		return {
			stdout: result.stdout,
			stderr: result.stderr,
			exitCode: timedOut ? null : result.exitCode,
			timedOut,
			truncated: result.truncated,
		};
	};

	const runScript = async (script, argv, timeoutMs, env = {}) =>
		runProcess("bash", shellOf(script, argv), { input: envOnStdin(env), timeoutMs });

	// script(1) makes the pseudo-terminal (like the Docker backend's PTY_OUTER
	// script): resize is a separate `stty -F` on the slave the inner script
	// recorded, hangup is a SIGHUP to that terminal.
	const ptyRunning = new Set();

	const openPty = async (id, request) => {
		const ws = mustExist(id);
		if (ptyRunning.has(request.session))
			throw new WorkspaceError(409, "terminal session already open");
		const stateDir = join(workspaceDirectory(id), "pty", request.session);
		mkdirSync(stateDir, { recursive: true });
		const cwd = execCwd(request.cwd ?? "/workspace", ws);
		const inner = [
			"mount --make-rprivate / 2>/dev/null || true",
			'if mount --bind "$YTIMESY_WS" /workspace 2>/dev/null; then cd -- "$YTIMESY_CWD"; else echo "workspace host: /workspace is not mountable; run infra/workspace-host/setup-local.sh (it creates it with sudo)" >&2; cd -- "$YTIMESY_FALLBACK"; fi || exit 1',
			'tty > "$YTIMESY_PTY_DIR/tty"',
			'stty cols "$YTIMESY_PTY_COLS" rows "$YTIMESY_PTY_ROWS" 2>/dev/null || true',
			'exec bash -lc "$YTIMESY_PTY_COMMAND"',
		].join("; ");
		// Every value rides as argv/env (never spliced into a quoted script, or
		// a shell function in the user's command would corrupt the quoting).
		// script(1) allocates the pseudo-terminal; unshare gives it the
		// /workspace bind, exactly like exec.
		const outerScript = [
			'export SHELL=/bin/bash YTIMESY_PTY_DIR="$6" YTIMESY_PTY_COLS="$7" YTIMESY_PTY_ROWS="$8" YTIMESY_PTY_COMMAND="$4" YTIMESY_WS="$1" YTIMESY_CWD="$2" YTIMESY_FALLBACK="$3"',
			'exec timeout --kill-after=5 60m unshare -rm script -qefc "$5" /dev/null',
		].join("; ");
		const child = spawn(
			"bash",
			shellOf(outerScript, [
				ws,
				cwd,
				hostPath(request.cwd ?? "/workspace", ws),
				request.command ?? "bash",
				inner,
				stateDir,
				String(request.cols ?? 80),
				String(request.rows ?? 24),
			]),
			{
				env: { ...process.env, TERM: "xterm-256color" },
				stdio: ["pipe", "pipe", "pipe"],
			},
		);
		ptyRunning.add(request.session);
		// A killed child can surface ECONNRESET/EPIPE on its stdio sockets;
		// unhandled, that takes the whole host down.
		child.stdin.on("error", () => {});
		child.stdout.on("error", () => {});
		child.stderr.on("error", () => {});
		let finished = false;
		const exited = new Promise((resolve) => {
			const finish = (code) => {
				if (finished) return;
				finished = true;
				ptyRunning.delete(request.session);
				resolve(code);
			};
			child.once("error", () => finish(null));
			child.once("close", (code) => finish(code));
		});
		child.stderr.on("data", (chunk) => child.stdout.write(chunk));
		let closed = false;
		return {
			output: child.stdout,
			exited,
			write: (bytes) => {
				if (!closed && !child.stdin.destroyed)
					child.stdin.write(bytes, () => {});
			},
			resize: async (cols, rows) => {
				const ttyFile = join(stateDir, "tty");
				if (!existsSync(ttyFile)) return;
				const tty = readFileSync(ttyFile, "utf8").trim();
				if (!/^\/dev\/pts\/\d+$/.test(tty)) return;
				await runProcess("stty", ["-F", tty, "cols", String(cols), "rows", String(rows)], {
					timeoutMs: 15_000,
				}).catch(() => undefined);
			},
			close: async () => {
				if (closed) return;
				closed = true;
				try {
					const ttyFile = join(stateDir, "tty");
					if (existsSync(ttyFile)) {
						const tty = readFileSync(ttyFile, "utf8").trim();
						if (/^\/dev\/pts\/\d+$/.test(tty))
							await runProcess("pkill", ["-HUP", "-t", tty.slice(5)], {
								timeoutMs: 15_000,
							}).catch(() => undefined);
					}
				} finally {
					rmSync(stateDir, { recursive: true, force: true });
					child.stdin.end();
					child.kill("SIGTERM");
				}
			},
		};
	};

	/** A byte stream to a port the workspace itself listens on (its loopback). */
	const connectPort = async (id, port) => {
		mustExist(id);
		return new Promise((resolve, reject) => {
			const socket = createConnection({ host: "127.0.0.1", port });
			const fail = (error) => {
				socket.destroy();
				reject(
					new WorkspaceError(
						502,
						`the workspace port could not be reached (${error?.code ?? error?.message})`,
					),
				);
			};
			socket.once("connect", () => {
				socket.removeAllListeners("error");
				resolve(socket);
			});
			socket.once("error", fail);
		});
	};

	const create = async (spec) => {
		const directory = workspaceDirectory(spec.id);
		if (ready(spec.id)) return { id: spec.id, state: "running" };
		// A half-made workspace would make a retried create look done.
		rmSync(directory, { recursive: true, force: true });
		if (freeSlots() < 1) throw new WorkspaceError(503, "host full");
		const ws = workspaceRoot(spec.id);
		mkdirSync(ws, { recursive: true });
		try {
			// A template is a directory copy: the chat starts with the build's
			// checkout and installed dependencies, exactly as an image would.
			if (typeof spec.image === "string" && spec.image.startsWith(TEMPLATE_PREFIX)) {
				const name = spec.image.slice(TEMPLATE_PREFIX.length);
				const source = join(templates, name);
				if (!existsSync(source)) throw new WorkspaceError(404, `template not found: ${name}`);
				copyDirectory(source, ws);
			}
			if (spec.checkout) {
				const result = await runScript(
					checkoutScript(ws),
					[spec.checkout.url, spec.checkout.ref, spec.checkout.wipRef ?? ""],
					15 * 60_000,
					gitTokenEnv(spec.checkout.token),
				);
				if (result.exitCode !== 0)
					throw new WorkspaceError(500, `checkout failed: ${result.stderr.trim().slice(-1000) || `exit ${result.exitCode}`}`);
			}
			writeFileSync(
				join(directory, ".ready"),
				JSON.stringify({
					cpu: spec.cpu,
					memoryMiB: spec.memoryMiB,
					diskMiB: spec.diskMiB,
					image: spec.image ?? null,
					template: spec.image?.startsWith(TEMPLATE_PREFIX) ? spec.image.slice(TEMPLATE_PREFIX.length) : null,
					createdAt: now(),
				}),
			);
		} catch (error) {
			rmSync(directory, { recursive: true, force: true });
			throw error;
		}
		return { id: spec.id, state: "running" };
	};

	const describe = async (id) => {
		workspaceDirectory(id);
		if (!ready(id)) return { id, state: "missing" };
		const meta = JSON.parse(readFileSync(join(workspaceDirectory(id), ".ready"), "utf8"));
		return { id, state: "running", cpu: meta.cpu, memoryMiB: meta.memoryMiB };
	};

	const exec = async (id, request) => {
		const ws = mustExist(id);
		// execIn maps /workspace and /home/agent itself; cwd is still the protocol path.
		return execIn(ws, request.cwd, request.command, request.env, request.timeoutMs);
	};

	const read = async (id, { path }) => {
		const ws = mustExist(id);
		const file = hostPath(path, ws);
		if (!existsSync(file)) return { base64: null };
		const stat = statSync(file);
		if (stat.isDirectory()) throw new WorkspaceError(400, "path is a directory");
		if (stat.size > MAX_FILE_BYTES) throw new WorkspaceError(413, "file too large");
		return { base64: readFileSync(file).toString("base64") };
	};

	const write = async (id, { path, bytes, mode }) => {
		const ws = mustExist(id);
		const file = hostPath(path, ws);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, bytes);
		if (mode !== undefined) chmodSync(file, mode);
		return { ok: true };
	};

	const checkpoint = async (id, target) => {
		const ws = mustExist(id);
		targets.set(id, target);
		const result = await runScript(
			checkpointScript(ws),
			[target.remote, target.ref, target.message],
			10 * 60_000,
			gitTokenEnv(target.token),
		);
		const commit = /^commit ([0-9a-f]{40,64})$/m.exec(result.stdout)?.[1] ?? null;
		if (result.exitCode !== 0 && !commit)
			throw new WorkspaceError(500, `checkpoint failed: ${result.stderr.trim().slice(-1000) || `exit ${result.exitCode}`}`);
		return { commit, pushed: result.exitCode === 0 && /^pushed$/m.test(result.stdout) };
	};

	const pause = async (id) => {
		mustExist(id);
		writeFileSync(join(workspaceDirectory(id), ".state"), "paused");
		return { state: "paused" };
	};
	const resume = async (id) => {
		mustExist(id);
		writeFileSync(join(workspaceDirectory(id), ".state"), "running");
		return { state: "running" };
	};

	const fork = async (id, newId) => {
		const source = mustExist(id);
		const directory = workspaceDirectory(newId);
		if (ready(newId)) return { id: newId, state: "running" };
		if (freeSlots() < 1) throw new WorkspaceError(503, "host full");
		const ws = workspaceRoot(newId);
		mkdirSync(ws, { recursive: true });
		copyDirectory(source, ws);
		writeFileSync(
			join(directory, ".ready"),
			readFileSync(join(workspaceDirectory(id), ".ready"), "utf8"),
		);
		return { id: newId, state: "running" };
	};

	const snapshot = async (id, { name }) => {
		mustExist(id);
		const target = join(templates, name);
		rmSync(target, { recursive: true, force: true });
		copyDirectory(workspaceRoot(id), target);
		return { name, image: `${TEMPLATE_PREFIX}${name}` };
	};

	const listTemplates = async () =>
		templateNames().map((name) => {
			const path = join(templates, name);
			const stat = statSync(path);
			return { name, size: `${Math.round(stat.size / 1024)}kB`, createdAt: new Date(stat.mtimeMs).toISOString() };
		});

	const removeTemplate = async (name) => {
		if (!isWorkspaceId(name))
			throw new WorkspaceError(400, "name must match ^[a-z0-9-]{8,64}$");
		const path = join(templates, name);
		if (!existsSync(path)) return { removed: false };
		rmSync(path, { recursive: true, force: true });
		return { removed: true };
	};

	const remove = async (id) => {
		workspaceDirectory(id);
		targets.delete(id);
		rmSync(join(root, id), { recursive: true, force: true });
		return { ok: true };
	};

	const health = async () => ({
		workspaces: occupied(),
		stopped: 0,
		capacity: capLimit,
		freeSlots: freeSlots(),
		memoryAvailableMiB: MiB(freemem()),
		runtime: "runc",
		templates: templateNames(),
	});

	return {
		create,
		describe,
		exec,
		read,
		write,
		checkpoint,
		pause,
		resume,
		fork,
		snapshot,
		templates: listTemplates,
		removeTemplate,
		remove,
		health,
		// The idle reaper keeps disk, not memory: nothing to stop here.
		reapIdle: async () => ({ stopped: [] }),
		checkpointAll: async () =>
			Promise.all(
				[...targets].map(async ([id, target]) => {
					try {
						return { id, ...(await checkpoint(id, target)) };
					} catch (error) {
						return { id, error: error.message };
					}
				}),
			),
		// The terminal is a real PTY (script(1) inside exec's mount namespace);
		// port previews reach the workspace's own loopback. Only the desktop
		// stays refused: there is no display server to share without containers.
		openPty,
		connectPort,
	};
}
