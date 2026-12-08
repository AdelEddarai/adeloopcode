/**
 * Runs one shell command on the user's machine: output caps, a timeout that
 * kills the whole process tree, and stdout/stderr decoded as UTF-8.
 *
 * Windows has no `timeout(1)` and no process-group kill, so a timeout ends the
 * tree with `taskkill /T /F` (the same class of tooling the rest of the app
 * uses for git). A Job Object would be cleaner; it needs a native helper,
 * which the desktop does not ship in v1.
 */
import { spawn } from "node:child_process";

export type ExecResult = {
	/** Exit code, or 124 when the command was killed for exceeding its timeout. */
	readonly exitCode: number;
	readonly stdout: string;
	readonly stderr: string;
	readonly timedOut: boolean;
	readonly truncated: boolean;
};

/** Per-stream output cap; past it the text is cut and the result says so. */
export const MAX_OUTPUT_CHARS = 256 * 1024;

const DEFAULT_TIMEOUT_MS = 120_000;

function shellScript(command: string): string {
	// Force UTF-8 so PowerShell's formatted output decodes instead of garbling.
	return [
		"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
		"$OutputEncoding = [System.Text.Encoding]::UTF8",
		command,
	].join("\n");
}

function killTree(pid: number | undefined) {
	if (!pid) return;
	try {
		const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
			stdio: "ignore",
			windowsHide: true,
		});
		killer.on("error", () => {});
	} catch {
		// The process is already gone; nothing to kill.
	}
}

export async function execLocal(
	command: string,
	cwd: string,
	timeoutMs: number = DEFAULT_TIMEOUT_MS,
	signal?: AbortSignal,
	extraEnv: Record<string, string> = {},
): Promise<ExecResult> {
	const encoded = Buffer.from(shellScript(command), "utf16le").toString(
		"base64",
	);
	const env: NodeJS.ProcessEnv = {
		...process.env,
		...extraEnv,
		GIT_CONFIG_NOSYSTEM: "1",
		// Never block on a credential prompt: git fails with a visible error.
		GIT_TERMINAL_PROMPT: "0",
		PYTHONIOENCODING: "utf-8",
	};
	return await new Promise<ExecResult>((resolve, reject) => {
		const child = spawn(
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-ExecutionPolicy",
				"Bypass",
				"-EncodedCommand",
				encoded,
			],
			{ cwd, env, windowsHide: true },
		);

		const stdout: Buffer[] = [];
		const stderr: Buffer[] = [];
		let stdoutChars = 0;
		let stderrChars = 0;
		let truncated = false;
		let timedOut = false;
		let settled = false;

		const timer = setTimeout(
			() => {
				timedOut = true;
				killTree(child.pid);
			},
			Math.max(1, timeoutMs),
		);
		const onAbort = () => {
			timedOut = true;
			killTree(child.pid);
		};
		signal?.addEventListener("abort", onAbort, { once: true });

		child.stdout?.on("data", (chunk: Buffer) => {
			stdoutChars += chunk.length;
			if (stdoutChars > MAX_OUTPUT_CHARS) truncated = true;
			else stdout.push(chunk);
		});
		child.stderr?.on("data", (chunk: Buffer) => {
			stderrChars += chunk.length;
			if (stderrChars > MAX_OUTPUT_CHARS) truncated = true;
			else stderr.push(chunk);
		});
		child.on("error", (error) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal?.removeEventListener("abort", onAbort);
			reject(error);
		});
		child.on("close", (code) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal?.removeEventListener("abort", onAbort);
			const note = timedOut
				? `\n[adeloopcode-desktop] command timed out after ${Math.round(timeoutMs / 1000)}s\n`
				: truncated
					? "\n[adeloopcode-desktop] output truncated\n"
					: "";
			resolve({
				exitCode: timedOut ? 124 : (code ?? 1),
				stdout: Buffer.concat(stdout).toString("utf8"),
				stderr: Buffer.concat(stderr).toString("utf8") + note,
				timedOut,
				truncated,
			});
		});
	});
}

/** Hermetic git environment: no hooks, no system config, no prompt, SSH never asks. */
export const GIT_ENV: Record<string, string> = {
	GIT_CONFIG_NOSYSTEM: "1",
	GIT_TERMINAL_PROMPT: "0",
	GIT_ASKPASS: "echo",
	SSH_ASKPASS: "echo",
};

import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

/**
 * The `git` executable: PATH first, then the standard install locations. A
 * packaged app cannot assume Git is on PATH (many Windows installs are not).
 */
export function findGit(): string {
	if (process.platform !== "win32") return "git";
	const onPath = (process.env.PATH ?? "")
		.split(delimiter)
		.map((dir) => dir.trim())
		.filter(Boolean)
		.map((dir) => join(dir, "git.exe"))
		.find((candidate) => existsSync(candidate));
	if (onPath) return onPath;
	for (const candidate of [
		join(
			process.env.ProgramFiles ?? "C:\\Program Files",
			"Git",
			"cmd",
			"git.exe",
		),
		join(
			process.env.ProgramFiles ?? "C:\\Program Files",
			"Git",
			"bin",
			"git.exe",
		),
	]) {
		if (existsSync(candidate)) return candidate;
	}
	return "git";
}

/** A PowerShell single-quoted literal (apostrophes doubled). */
export function psQuote(value: string): string {
	return `'${value.replace(/'/g, "''")}'`;
}
