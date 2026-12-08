/**
 * Builds the desktop server bundle (`.output/`) from the repository root:
 *
 *   node desktop/scripts/build.mjs
 *
 * Wraps `YTIMESY_TARGET=desktop vite build` plus the output layout step, and
 * sets the environment itself — `VAR=value cmd` does not work in PowerShell,
 * and spawning `pnpm.cmd` without a shell fails on Windows, so Vite is run
 * through its node_modules binary. No CI: run it before `pnpm boot`.
 */
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const env = { ...process.env, YTIMESY_TARGET: "desktop" };

function run(command, args, extraEnv) {
	const result = spawnSync(command, args, {
		cwd: root,
		env: { ...env, ...extraEnv },
		stdio: "inherit",
	});
	if (result.error) {
		console.error(`Could not run ${command}: ${String(result.error)}`);
		process.exit(1);
	}
	if (result.status !== 0) process.exit(result.status ?? 1);
}

run(
	process.execPath,
	[join(root, "node_modules", "vite", "bin", "vite.js"), "build"],
	{},
);
run(process.execPath, ["--import", "tsx", "scripts/build-node-output.ts"], {
	YTIMESY_SERVER_ENTRY: "server-entry",
});
