/**
 * The machine is the user's own folder.
 *
 * Implements the same `WorkspaceMachines` interface the harness uses for cloud
 * machines, against a directory on this PC: `exec` runs PowerShell, files are
 * read and written inside the folder, previews are loopback URLs, and a
 * "snapshot" is a git checkpoint ref. There is no sandbox (by design — the
 * user chose the folder and sees every command), and `destroy` refuses: the
 * app never deletes a folder it did not create.
 *
 * Kinds are imported type-only so this module stays loadable outside the app
 * bundle (the boot check drives it directly).
 */
import { createHash, randomUUID } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import type { AuthSnapshotId, WorkspaceId } from "../../../domain/ids.ts";
import { AGENT_SECRETS_ENV_PATH } from "../../../domain/project-secret.ts";
import type { WorkspaceMachines } from "../../services/workspace-machines.ts";
import { PROJECT_CWD_PATH } from "../freestyle/clone-project.ts";
import { execLocal, findGit, GIT_ENV, psQuote } from "./exec.ts";
import { resolveWithin } from "./paths.ts";

/** Largest text file the agent may write through this backend. */
const MAX_WRITE_BYTES = 8 * 1024 * 1024;

type LocalWorkspace = { readonly folder: string; readonly slug?: string };

const workspaces = new Map<string, LocalWorkspace>();
/** Checkpoint ref name → the folder it belongs to (for deletion). */
const snapshots = new Map<string, string>();
/**
 * Mock files that live outside the repository on a cloud machine: the
 * checkout path note and the project-secrets env file. The harness reads and
 * writes them through the file API; locally they are held in memory per
 * workspace, so no `tmp/` or `var/` tree appears inside the user's folder.
 * The cwd note defaults to `/workspace` — the path every local operation
 * maps back to the folder root, and the one the harness requires to be
 * `/`-rooted. The env file defaults to absent (its contents still redact
 * server-side; shell commands do not source it in v1).
 */
const virtualFiles = new Map<string, string>();
const VIRTUAL_PATHS = new Set([PROJECT_CWD_PATH, AGENT_SECRETS_ENV_PATH]);

function virtualRead(workspaceId: string, path: string): string | null {
	const stored = virtualFiles.get(`${workspaceId}\n${path}`);
	if (stored !== undefined) return stored;
	return path === PROJECT_CWD_PATH ? "/workspace\n" : null;
}

/**
 * Registers a user-chosen folder as a workspace. Returns its workspace id.
 *
 * The id is derived from the folder path, not minted randomly: a chat binds
 * its machine by this id (its providerRef), and a respawned server must find
 * the same folder under the same id or every bound chat breaks. Same folder
 * → same id, across restarts and registries.
 */
export function registerLocalWorkspace(
	folder: string,
	slug?: string,
): WorkspaceId {
	const resolved = resolve(folder);
	const digest = createHash("sha256")
		.update(resolved.toLowerCase())
		.digest("hex")
		.slice(0, 16);
	const id = `local-${digest}` as WorkspaceId;
	workspaces.set(id, { folder: resolved, slug });
	return id;
}

/** Every registered workspace (the shell's folder list, tests). */
export function registeredWorkspaces(): readonly {
	readonly id: string;
	readonly folder: string;
	readonly slug?: string;
}[] {
	return [...workspaces.entries()].map(([id, workspace]) => ({
		id,
		folder: workspace.folder,
		slug: workspace.slug,
	}));
}

/**
 * Registers the folders a host process chose before boot (the Electron
 * shell's folder picker writes this file; the server reads it once at
 * startup). Format: `[{ "folder": "C:\\repo", "slug": "optional" }]`.
 * Unreadable or malformed files register nothing — the shell surfaces the
 * picker again rather than the server failing to start.
 */
export function registerWorkspacesFile(path: string): void {
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
		if (!Array.isArray(parsed)) return;
		for (const row of parsed) {
			if (!row || typeof row !== "object") continue;
			const { folder, slug } = row as { folder?: unknown; slug?: unknown };
			if (typeof folder !== "string" || !folder) continue;
			registerLocalWorkspace(
				folder,
				typeof slug === "string" && slug ? slug : undefined,
			);
		}
	} catch {
		// No file yet: no folders. The shell writes it before spawning.
	}
}

function rootOf(workspaceId: string): string {
	const workspace = workspaces.get(workspaceId);
	if (!workspace)
		throw new Error(
			`No local folder is registered for workspace ${workspaceId}. Choose a folder in Adeloopcode Desktop first.`,
		);
	return workspace.folder;
}

/** The folder a registered workspace runs in (the terminal's cwd base). */
export function localWorkspaceRoot(workspaceId: string): string {
	return rootOf(workspaceId);
}

async function git(root: string, args: readonly string[]) {
	return await execLocal(
		`& ${psQuote(findGit())} ${args.join(" ")}`,
		root,
		60_000,
		undefined,
		GIT_ENV,
	);
}

function readTextOrNull(path: string): string | null {
	try {
		if (!statSync(path).isFile()) return null;
		return readFileSync(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

function readBytesOrNull(path: string): Uint8Array | null {
	try {
		if (!statSync(path).isFile()) return null;
		return new Uint8Array(readFileSync(path));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

export const localMachines: WorkspaceMachines = {
	async exec(workspaceId, command, timeoutMs) {
		const root = rootOf(workspaceId);
		const result = await execLocal(command, root, timeoutMs);
		return {
			exitCode: result.exitCode,
			stdout: result.stdout,
			stderr: result.stderr,
		};
	},

	async writeTextFile(workspaceId, path, contents) {
		if (VIRTUAL_PATHS.has(path)) {
			virtualFiles.set(`${workspaceId}\n${path}`, contents);
			return;
		}
		const target = resolveWithin(rootOf(workspaceId), path);
		if (Buffer.byteLength(contents, "utf8") > MAX_WRITE_BYTES)
			throw new Error(
				`Refusing to write ${JSON.stringify(path)}: larger than ${MAX_WRITE_BYTES / 1024 / 1024} MiB.`,
			);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, contents, "utf8");
	},

	async readTextFile(workspaceId, path) {
		if (VIRTUAL_PATHS.has(path)) return virtualRead(workspaceId, path);
		return readTextOrNull(resolveWithin(rootOf(workspaceId), path));
	},

	async readFile(workspaceId, path) {
		if (VIRTUAL_PATHS.has(path)) {
			const text = virtualRead(workspaceId, path);
			return text === null ? null : new TextEncoder().encode(text);
		}
		return readBytesOrNull(resolveWithin(rootOf(workspaceId), path));
	},

	async destroy() {
		throw new Error(
			"Adeloopcode Desktop never deletes your folder. Close the chat instead.",
		);
	},

	async ensureRunning(workspaceId) {
		const root = rootOf(workspaceId);
		if (!existsSync(root))
			throw new Error(
				`The workspace folder ${root} no longer exists. Choose a folder again.`,
			);
		return workspaceId;
	},

	async isRunning(workspaceId) {
		const workspace = workspaces.get(workspaceId);
		return Boolean(workspace && existsSync(workspace.folder));
	},

	async exposeHttp(workspaceId, port) {
		rootOf(workspaceId);
		// Local previews sit on loopback; there is no edge hostname to mint.
		return `http://127.0.0.1:${port}`;
	},

	async destroyOrphans() {
		return [];
	},

	async snapshotEnvironment(workspaceId) {
		const root = rootOf(workspaceId);
		// `git stash create` captures tracked changes as a commit object
		// without touching the user's index or working tree.
		const created = await git(root, ["stash", "create"]);
		let object = created.stdout.trim();
		if (!object) {
			const head = await git(root, ["rev-parse", "HEAD"]);
			object = head.stdout.trim();
		}
		if (!object)
			throw new Error(
				"This folder is not a Git repository yet, so Adeloopcode cannot checkpoint it. Initialize Git or choose a repository folder.",
			);
		const ref = `refs/adeloopcode/checkpoints/${randomUUID()}`;
		const updated = await git(root, ["update-ref", psQuote(ref), object]);
		if (updated.exitCode !== 0)
			throw new Error(
				`Could not create a checkpoint in ${root}: ${updated.stderr.trim()}`,
			);
		snapshots.set(ref, root);
		return ref as AuthSnapshotId;
	},

	async destroySnapshot(snapshotId) {
		const root = snapshots.get(snapshotId);
		if (!root) return;
		await git(root, ["update-ref", "-d", psQuote(snapshotId)]).catch(
			() => undefined,
		);
		snapshots.delete(snapshotId);
	},

	async provisionSession(slug) {
		const found = [...workspaces.entries()].find(
			([, workspace]) => workspace.slug === slug,
		);
		if (found) return found[0] as WorkspaceId;
		// One folder open (the desktop's common case): the slug the harness
		// derived cannot match a folder the user picked before the chat
		// existed, so the single registered workspace is the machine.
		if (workspaces.size === 1) return [...workspaces.keys()][0] as WorkspaceId;
		throw new Error(
			`No local folder is registered for ${JSON.stringify(slug)}. Choose a folder in Adeloopcode Desktop first.`,
		);
	},

	async createProofWorkspace(options) {
		const id = randomUUID();
		const dir = join(tmpdir(), "adeloopcode-desktop", id);
		mkdirSync(dir, { recursive: true });
		const workspaceId = registerLocalWorkspace(dir, `proof-${id.slice(0, 8)}`);
		return {
			workspaceId,
			state: "running",
			slug: `proof-${id.slice(0, 8)}`,
			bootedFromSnapshotId: options?.snapshotId ?? null,
		};
	},
};

/**
 * A terminal on the user's machine (ConPTY via node-pty), shaped like the
 * cloud PTY the terminal socket drives: write/resize/detach, with `onError`
 * when the shell ends underneath an attached terminal. The dynamic import
 * keeps node-pty (a native module) out of the cloud bundle's static graph.
 */
export async function openLocalPty(
	workspaceId: string,
	input: {
		readonly directory?: string;
		readonly cols: number;
		readonly rows: number;
	},
	events: {
		readonly onData: (data: Uint8Array) => void;
		readonly onError: (cause: unknown) => void;
	},
): Promise<{
	write(data: Uint8Array | string): void;
	resize(size: { cols: number; rows: number }): void;
	detach(): void;
}> {
	const root = rootOf(workspaceId);
	let cwd = root;
	if (input.directory) {
		try {
			cwd = resolveWithin(root, input.directory);
		} catch {
			// An absolute path inside the workspace (the UI may send one) is
			// honoured when it stays inside; anything else falls back to root.
			const requested = resolve(root, input.directory);
			if (requested === root || requested.startsWith(`${root}${sep}`))
				cwd = requested;
		}
	}
	const { spawn } = await import("node-pty");
	const proc = spawn(
		process.platform === "win32" ? "powershell.exe" : "bash",
		[],
		{
			name: "xterm-256color",
			cols: Math.max(1, input.cols),
			rows: Math.max(1, input.rows),
			cwd,
			env: { ...process.env, TERM: "xterm-256color" },
		},
	);
	let detached = false;
	proc.onData((data) => {
		events.onData(new TextEncoder().encode(data));
	});
	proc.onExit(({ exitCode }) => {
		if (!detached)
			events.onError(new Error(`Terminal exited (code ${exitCode}).`));
	});
	return {
		write(data) {
			proc.write(
				typeof data === "string" ? data : new TextDecoder().decode(data),
			);
		},
		resize({ cols, rows }) {
			try {
				proc.resize(Math.max(1, cols), Math.max(1, rows));
			} catch {
				// The shell may have exited between the socket's resize and now.
			}
		},
		detach() {
			detached = true;
			try {
				proc.kill();
			} catch {
				// Already gone.
			}
		},
	};
}
