/**
 * Jupyter on this computer, for the notebook panel and the Plugins connector (local-api ops `jupyter.*`): what is
 * installed here, a Jupyter server ACode starts itself (managed: generated token, this person's home as its root,
 * bound to 127.0.0.1, registered with owned.ts so quitting ACode takes it down), or the person's own running server
 * by address and token. The connection is kept in ~/.acode/jupyter.json (0600, like outside-token); the token is
 * handed only to ACode's own local client, which needs it for the kernel socket — never to a page or a log.
 *
 * Agents get the same server over MCP: the Plugins sheet adds Datalayer's jupyter-mcp-server as a stdio connection
 * (notebook.ts jupyterMcpCommand) pointed at this address, so a coding tool can open, edit and run cells in a live
 * kernel while the panel shows the same cells.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { acodeHome } from "../home-dir.js";
import { chooseLauncher, type McpLauncher } from "../notebook.js";
import { own } from "./owned.js";

export interface JupyterInfo {
  connected: boolean;
  url?: string;
  /** Only when connected: the local client's kernel credential. */
  token?: string;
  managed?: boolean;
  rootDir?: string;
}

export interface JupyterDetect {
  python?: string;
  jupyter?: string;
  uvx: boolean;
  docker: boolean;
  /** The jupyter-mcp-server command itself, from a pip install. */
  pip: boolean;
  /** How agents would get the MCP server, when any way exists. */
  mcp: McpLauncher | null;
  /** A Jupyter server already answering on the usual local port. */
  running?: string;
}

interface Stored {
  url: string;
  token: string;
  managed: boolean;
  rootDir?: string;
}

const PORT = 8888;
const storeFile = () => join(acodeHome(), "jupyter.json");

function loadStore(): Stored | null {
  try {
    const raw = JSON.parse(readFileSync(storeFile(), "utf8")) as Stored;
    return raw && typeof raw.url === "string" ? raw : null;
  } catch {
    return null;
  }
}

function saveStore(s: Stored): void {
  try {
    writeFileSync(storeFile(), JSON.stringify(s), { mode: 0o600 });
  } catch {
    /* a blocked store: the server still runs for this session of ACode */
  }
}

function forgetStore(): void {
  try {
    unlinkSync(storeFile());
  } catch {
    /* already gone */
  }
}

const run = (cmd: string, args: string[], ms = 6_000): Promise<string | null> =>
  new Promise((resolve) => {
    // Some version commands answer on stdout yet exit oddly (`jupyter --version` among them): output is the answer.
    execFile(cmd, args, { timeout: ms, windowsHide: true }, (_e, stdout, stderr) => {
      const out = `${stdout}${stderr}`.trim();
      resolve(out ? out : null);
    });
  });

const onPath = (cmd: string): Promise<boolean> =>
  new Promise((res) => {
    execFile(process.platform === "win32" ? "where" : "which", [cmd], { timeout: 6_000, windowsHide: true }, (e) => res(!e));
  });

/** Whether a Jupyter server answers at `url` (with this token, when given). */
export async function jupyterAnswers(url: string, token = "", ms = 2_500): Promise<boolean> {
  try {
    const r = await fetch(`${url.replace(/\/+$/, "")}/api/status`, {
      headers: { accept: "application/json", ...(token ? { authorization: `token ${token}` } : {}) },
      signal: AbortSignal.timeout(ms),
    });
    return r.ok;
  } catch {
    return false;
  }
}

/** What this machine has for Jupyter: python and jupyter versions, the MCP launchers, a server already running. */
export async function jupyterDetect(): Promise<JupyterDetect> {
  const [pythonOut, jupyterOut, uvxV, dockerV, pip] = await Promise.all([
    run("python", ["--version"]).then((v) => v ?? run("python3", ["--version"])),
    run("jupyter", ["--version"]).then((v) => v ?? run("jupyter", ["lab", "--version"])),
    run("uvx", ["--version"]),
    run("docker", ["--version"]),
    onPath("jupyter-mcp-server"),
  ]);
  const python = pythonOut?.split("\n")[0]?.trim() || undefined;
  const jupyter = jupyterOut
    ? (jupyterOut.split("\n").find((l) => /jupyter[_ ]server\s*:/i.test(l) || /jupyterlab\s*:/i.test(l))?.trim() ?? jupyterOut.split("\n")[0]?.trim())
    : undefined;
  const running = (await jupyterAnswers(`http://127.0.0.1:${PORT}`, "", 900)) ? `http://127.0.0.1:${PORT}` : undefined;
  const has = { uvx: !!uvxV, docker: !!dockerV, pip };
  return {
    ...(python ? { python } : {}),
    ...(jupyter ? { jupyter } : {}),
    uvx: has.uvx,
    docker: has.docker,
    pip: has.pip,
    mcp: chooseLauncher(has),
    ...(running ? { running } : {}),
  };
}

let child: ChildProcess | null = null;
let unown: (() => void) | null = null;

const childAlive = (): boolean => !!child && child.exitCode === null && !child.killed;

async function waitAnswers(url: string, token: string, ms = 25_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await jupyterAnswers(url, token, 1_200)) return true;
    if (child && !childAlive()) return false;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/**
 * Start ACode's own Jupyter server: bound to this computer, its own token, this person's home as root (so project
 * notebooks under it open by path), CORS open to ACode's own local origin. Registered with owned.ts: quitting ACode
 * stops it. Throws in plain words when Jupyter is not installed or the port is already taken.
 */
export async function jupyterStart(): Promise<JupyterInfo> {
  const prior = loadStore();
  if (prior && (await jupyterAnswers(prior.url, prior.token))) return infoOf(prior);
  if (childAlive()) throw new Error("Jupyter is starting; try again in a moment.");
  const det = await jupyterDetect();
  if (!det.jupyter) throw new Error("Jupyter isn't installed on this computer yet. Install it with `pip install jupyterlab`, then try again.");
  const url = `http://127.0.0.1:${PORT}`;
  if (await jupyterAnswers(url, "", 900)) throw new Error(`Something is already answering on port ${PORT} — Jupyter may already be running there. Use “Use my Jupyter server” below with its address and token.`);
  const token = randomBytes(24).toString("hex");
  const rootDir = homedir();
  const labArgs = [
    "--no-browser",
    "--ServerApp.ip=127.0.0.1",
    `--ServerApp.port=${PORT}`,
    "--ServerApp.open_browser=False",
    `--ServerApp.token=${token}`,
    "--ServerApp.password=",
    `--ServerApp.root_dir=${rootDir}`,
    "--ServerApp.allow_origin=*",
    "--ServerApp.disable_check_xsrf=True",
  ];
  // Spawned as `python -m jupyterlab`, not the `jupyter` shim: on Windows the shim's kill leaves its Python child
  // (the real server) orphaned on the port, which quitting ACode must not do. No shell either (home paths have spaces).
  const py = (await run("python", ["--version"])) ? "python" : "python3";
  child = spawn(py, ["-m", "jupyterlab", ...labArgs], { stdio: "ignore", windowsHide: true });
  const mine = child;
  unown = own({
    alive: () => child === mine && childAlive(),
    signal: (sig) => {
      try {
        mine.kill(sig === "SIGKILL" ? "SIGKILL" : "SIGTERM");
      } catch {
        /* already gone */
      }
    },
  });
  if (!(await waitAnswers(url, token))) {
    try {
      mine.kill();
    } catch {
      /* already gone */
    }
    child = null;
    unown?.();
    unown = null;
    throw new Error("Jupyter didn't start. Check it runs in a terminal with `jupyter lab`, then try again.");
  }
  const stored: Stored = { url, token, managed: true, rootDir };
  saveStore(stored);
  return infoOf(stored);
}

/** Connect to a Jupyter server the person already runs, by address and token. Refused plainly when it doesn't answer. */
export async function jupyterConnect(urlRaw: string, tokenRaw: string): Promise<JupyterInfo> {
  let url = urlRaw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("That address doesn't look like a Jupyter server address.");
  }
  const token = tokenRaw.trim();
  if (!(await jupyterAnswers(url, token))) throw new Error("That Jupyter server didn't answer with this token. Check the address and token, then try again.");
  const stored: Stored = { url: parsed.href.replace(/\/+$/, ""), token, managed: false };
  saveStore(stored);
  return infoOf(stored);
}

/** Forget the connection, and stop the server when ACode started it. */
export async function jupyterStop(): Promise<{ ok: true }> {
  if (childAlive()) {
    try {
      child!.kill();
    } catch {
      /* already gone */
    }
  }
  child = null;
  unown?.();
  unown = null;
  forgetStore();
  return { ok: true };
}

function infoOf(s: Stored): JupyterInfo {
  return { connected: true, url: s.url, token: s.token, managed: s.managed, ...(s.rootDir ? { rootDir: s.rootDir } : {}) };
}

/** The saved connection, when its server answers: the panel's kernel address. The token travels only then. */
export async function jupyterInfo(): Promise<JupyterInfo> {
  const s = loadStore();
  if (!s) return { connected: false };
  if (!(await jupyterAnswers(s.url, s.token, 1_500))) return { connected: false, url: s.url, managed: s.managed, ...(s.rootDir ? { rootDir: s.rootDir } : {}) };
  return infoOf(s);
}

export const jupyterStoreExists = (): boolean => existsSync(storeFile());
