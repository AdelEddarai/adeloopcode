/**
 * A project row for a folder on this PC.
 *
 * The `project` table is GitHub-shaped (`repository_id`/`installation_id`
 * positive bigints, `full_name`, `branch`) because cloud projects clone a
 * repository. A local folder has no repository id, so one is derived stably
 * from the canonical path (same folder → same id → the row is reused), the
 * installation is the constant 1 ("this device"), and the name is the folder
 * basename. The branch is the folder's current git branch, or `main`.
 *
 * Runs against the embedded database from the host process (the Electron
 * shell's folder picker, the turn check). Nothing here touches the folder
 * except reading its branch.
 */
import { createHash, randomUUID } from "node:crypto";
import { basename, resolve } from "node:path";
import {
	execLocal,
	findGit,
	GIT_ENV,
	psQuote,
} from "../../src/server/adapters/local-workspace/exec.ts";

export type SqlQuery = <T>(
	sql: string,
	params?: unknown[],
) => Promise<{ rows: T[] }>;

/** Stable positive repository id for a folder path (the table requires > 0). */
export function localRepositoryId(folder: string): string {
	const digest = createHash("sha256")
		.update(resolve(folder).toLowerCase())
		.digest();
	return String((digest.readUInt32BE(0) % 900_000_000) + 1_000_000_000);
}

async function currentBranch(root: string): Promise<string> {
	try {
		const result = await execLocal(
			`& ${psQuote(findGit())} rev-parse --abbrev-ref HEAD`,
			root,
			15_000,
			undefined,
			GIT_ENV,
		);
		const branch = result.stdout.trim();
		return result.exitCode === 0 && branch && branch !== "HEAD"
			? branch
			: "main";
	} catch {
		return "main";
	}
}

/**
 * The project for a folder, created on first use. Idempotent: the same
 * folder always resolves to the same row for this user. Also creates the
 * project's workspace (environment) record, ready with no template: a chat
 * refuses to start without one, and without a template its machine boots
 * fresh — which for a local folder means opening it in place.
 */
export async function ensureLocalProject(
	query: SqlQuery,
	userId: string,
	folder: string,
): Promise<{ readonly id: string; readonly branch: string }> {
	const root = resolve(folder);
	const repositoryId = localRepositoryId(root);
	const existing = await query<{ id: string; branch: string }>(
		"select id, branch from project where user_id = $1 and repository_id = $2",
		[userId, repositoryId],
	);
	let project = existing.rows[0];
	if (!project) {
		const branch = await currentBranch(root);
		const id = randomUUID();
		await query(
			`insert into project (id, user_id, repository_id, installation_id, full_name, branch)
			 values ($1, $2, $3, 1, $4, $5)`,
			[id, userId, repositoryId, basename(root) || "local", branch],
		);
		project = { id, branch };
	}
	await query(
		`insert into workspace (id, user_id, project_id, status)
		 values ($1, $2, $3, 'ready')
		 on conflict (project_id) do nothing`,
		[randomUUID(), userId, project.id],
	);
	return project;
}
