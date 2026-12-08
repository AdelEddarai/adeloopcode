/**
 * Server entry of the desktop build (`YTIMESY_TARGET=desktop`, see
 * vite.config.ts). Same web entry as the Node origin, plus the two things the
 * desktop adds: the job runner inside this process, with the user's folder as
 * the machine instead of a cloud VM.
 *
 * The registry and machines are re-exported so the host process (boot check
 * today, Electron shell later) registers folders against the SAME module
 * instance the bundle uses — not a second copy.
 */
import webEntry from "../src/server";
import {
	localMachines,
	openLocalPty,
	registerLocalWorkspace,
	registerWorkspacesFile,
} from "../src/server/adapters/local-workspace/machines";
import {
	startWorkspaceWorker,
	stopWorkspaceWorker,
} from "../src/server/jobs/worker";
import { startNodeOrigin as startWebOrigin } from "../src/server-node";

export default webEntry;
export { localMachines, openLocalPty, registerLocalWorkspace };

export async function startNodeOrigin(env: Record<string, string | undefined>) {
	// Folders the shell picked before boot (Electron's folder dialog writes
	// the file; a respawn picks changes up). In-process hosts register directly.
	const workspacesFile = env.ADELOOPCODE_WORKSPACES_FILE;
	if (workspacesFile) registerWorkspacesFile(workspacesFile);
	const origin = await startWebOrigin(env);
	const queue = await startWorkspaceWorker(localMachines);
	return {
		port: origin.port,
		async close() {
			await stopWorkspaceWorker(queue);
			await origin.close();
		},
	};
}
