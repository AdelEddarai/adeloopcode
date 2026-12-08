/**
 * Adeloopcode desktop shell (Windows first).
 *
 * The Electron main process owns the embedded database and spawns the built
 * server bundle as a child (Electron-as-Node here; a utility process when
 * packaged). The window loads the real web app from loopback — the same UI,
 * routes and harness as the cloud build, with the user's folder as the
 * machine. Folders the user picks are recorded as local projects in the
 * embedded database and handed to the server via `workspaces.json` at boot
 * (a respawn picks changes up).
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	app,
	BrowserWindow,
	dialog,
	ipcMain,
	Menu,
	safeStorage,
	shell,
} from "electron";
import { ensureLocalProject } from "../common/local-project.ts";
import {
	type LocalEnvironment,
	prepareLocalEnvironment,
	serverProcessEnv,
	waitForHealth,
} from "../server/local-server.ts";

app.setName("Adeloopcode");

const here = dirname(fileURLToPath(import.meta.url));
// Dev runs from desktop/dist-electron (repo root is ../..); packaged runs
// from resources/app/dist-electron (the app root is ..). Try packaged first.
const appRootCandidates = [resolve(here, ".."), resolve(here, "../..")];
const serverRoot =
	appRootCandidates.find((root) =>
		existsSync(join(root, ".output", "server", "index.mjs")),
	) ?? appRootCandidates[1];
const serverEntry = join(serverRoot, ".output", "server", "index.mjs");

let prepared: LocalEnvironment | undefined;
let serverChild: ChildProcess | undefined;
let mainWindow: BrowserWindow | undefined;
let quitting = false;

function workspacesFile(env: LocalEnvironment): string {
	return join(env.dataDir, "workspaces.json");
}

/** The auth secret as stored by the OS keychain (DPAPI on Windows), if any. */
function loadStoredSecret(dataDir: string): string | undefined {
	const path = join(dataDir, "auth-secret.enc");
	if (!existsSync(path) || !safeStorage.isEncryptionAvailable())
		return undefined;
	try {
		return safeStorage.decryptString(readFileSync(path));
	} catch {
		return undefined;
	}
}

/**
 * Encrypts the shared secret into the OS keychain store and removes the
 * plaintext copy prepare wrote. Best-effort: without keychain encryption the
 * plaintext file (mode 0600, user-only directory) remains the fallback.
 */
function storeSecret(dataDir: string, secret: string): void {
	if (!safeStorage.isEncryptionAvailable()) return;
	try {
		writeFileSync(
			join(dataDir, "auth-secret.enc"),
			safeStorage.encryptString(secret),
		);
		rmSync(join(dataDir, "auth-secret.txt"), { force: true });
	} catch {
		// The plaintext file stays; the next boot retries the migration.
	}
}

async function spawnServer(env: LocalEnvironment): Promise<void> {
	const childEnv = serverProcessEnv(env, {
		ADELOOPCODE_WORKSPACES_FILE: workspacesFile(env),
		// The server runs as plain Node inside the Electron binary.
		ELECTRON_RUN_AS_NODE: "1",
	});
	serverChild = spawn(process.execPath, [serverEntry], {
		cwd: serverRoot,
		env: childEnv,
		stdio: ["ignore", "pipe", "pipe"],
		windowsHide: true,
	});
	serverChild.stdout?.on("data", (chunk: Buffer) =>
		process.stdout.write(`[server] ${chunk}`),
	);
	serverChild.stderr?.on("data", (chunk: Buffer) =>
		process.stderr.write(`[server] ${chunk}`),
	);
	const exited = new Promise<void>((done) =>
		serverChild?.once("exit", () => done()),
	);
	try {
		await waitForHealth(env.baseUrl);
	} catch (error) {
		serverChild.kill("SIGKILL");
		await exited.catch(() => undefined);
		throw error;
	}
}

async function stopServer(): Promise<void> {
	const child = serverChild;
	if (!child) return;
	serverChild = undefined;
	const exited = new Promise<void>((done) => child.once("exit", () => done()));
	child.kill("SIGTERM");
	const graceful = await Promise.race([
		exited.then(() => true),
		new Promise<boolean>((done) => setTimeout(() => done(false), 10_000)),
	]);
	if (!graceful) {
		child.kill("SIGKILL");
		await exited.catch(() => undefined);
	}
}

async function pickFolder(): Promise<void> {
	if (!prepared || !mainWindow) return;
	const result = await dialog.showOpenDialog(mainWindow, {
		title: "Open a folder in Adeloopcode",
		properties: ["openDirectory"],
	});
	const folder = result.filePaths[0];
	if (!folder) return;
	await ensureLocalProject(
		prepared.database.query,
		prepared.database.userId,
		folder,
	);
	writeFileSync(
		workspacesFile(prepared),
		`${JSON.stringify([{ folder: resolve(folder) }], null, 2)}\n`,
		"utf8",
	);
	await stopServer();
	await spawnServer(prepared);
	mainWindow.webContents.reload();
}

function openWindow(url: string): BrowserWindow {
	const window = new BrowserWindow({
		width: 1280,
		height: 800,
		show: false,
		title: "Adeloopcode",
		backgroundColor: "#111318",
		webPreferences: {
			preload: join(here, "preload.js"),
			contextIsolation: true,
			sandbox: true,
			nodeIntegration: false,
		},
	});
	window.once("ready-to-show", () => window.show());
	window.on("page-title-updated", (event) => {
		event.preventDefault();
		window.setTitle("Adeloopcode");
	});
	window.webContents.once("did-finish-load", () => {
		window.setTitle("Adeloopcode");
		console.log(
			`[desktop] loaded ${window.webContents.getURL()} title=${window.webContents.getTitle()}`,
		);
	});
	window.webContents.once("did-fail-load", (_event, code, description) => {
		console.error(`[desktop] load failed (${code}): ${description}`);
	});
	// Links out leave the app for the browser; the app itself never navigates
	// away from its loopback origin.
	const origin = new URL(url).origin;
	window.webContents.setWindowOpenHandler(({ url: target }) => {
		if (target.startsWith(origin)) return { action: "allow" };
		void shell.openExternal(target);
		return { action: "deny" };
	});
	window.webContents.on("will-navigate", (event, target) => {
		if (!target.startsWith(origin)) {
			event.preventDefault();
			void shell.openExternal(target);
		}
	});
	void window.loadURL(url);
	return window;
}

async function start(): Promise<void> {
	if (!existsSync(serverEntry)) {
		dialog.showErrorBox(
			"Adeloopcode Desktop build missing",
			`The server bundle was not found at ${serverEntry}.\n\nRun \`pnpm build:desktop\` from the repo root, then start the app again.`,
		);
		app.quit();
		return;
	}
	try {
		const dataDir = app.getPath("userData");
		const storedSecret = loadStoredSecret(dataDir);
		prepared = await prepareLocalEnvironment({
			dataDir,
			...(storedSecret ? { authSecret: storedSecret } : {}),
		});
		if (!storedSecret) storeSecret(dataDir, prepared.authSecret);
		await spawnServer(prepared);
	} catch (error) {
		dialog.showErrorBox(
			"Adeloopcode could not start",
			`The local server failed to start:\n\n${error instanceof Error ? error.message : String(error)}`,
		);
		app.quit();
		return;
	}
	mainWindow = openWindow(prepared.baseUrl);

	Menu.setApplicationMenu(
		Menu.buildFromTemplate([
			{
				label: "File",
				submenu: [
					{
						label: "Open Folder…",
						accelerator: "CmdOrCtrl+O",
						click: () => void pickFolder(),
					},
					{ type: "separator" },
					{
						label: "Quit",
						accelerator: "CmdOrCtrl+Q",
						click: () => app.quit(),
					},
				],
			},
			{
				label: "View",
				submenu: [
					{
						label: "Reload",
						accelerator: "CmdOrCtrl+R",
						click: () => mainWindow?.webContents.reload(),
					},
				],
			},
		]),
	);
	ipcMain.handle("adeloopcode:pick-folder", () => pickFolder());
	// Smoke mode for manual verification without CI: quit shortly after load
	// so a scripted run terminates on its own.
	const smokeSeconds = Number(process.env.ADELOOPCODE_SMOKE_SECONDS);
	if (Number.isFinite(smokeSeconds) && smokeSeconds > 0)
		setTimeout(() => app.quit(), smokeSeconds * 1000);
}

if (!app.requestSingleInstanceLock()) {
	app.quit();
} else {
	app.on("second-instance", () => {
		if (mainWindow) {
			if (mainWindow.isMinimized()) mainWindow.restore();
			mainWindow.focus();
		}
	});
	void app
		.whenReady()
		.then(start)
		.catch((error: unknown) => {
			console.error("[desktop] startup failed", error);
			app.quit();
		});
}

app.on("before-quit", (event) => {
	if (quitting) return;
	quitting = true;
	event.preventDefault();
	void (async () => {
		// Window first, so page teardown never races a dead server.
		mainWindow?.destroy();
		await stopServer().catch(() => undefined);
		await prepared?.database.stop().catch(() => undefined);
		app.quit();
	})();
});

app.on("window-all-closed", () => {
	// Windows convention: closing the last window quits.
	app.quit();
});
