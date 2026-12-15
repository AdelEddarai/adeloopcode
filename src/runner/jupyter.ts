/**
 * Jupyter on this computer, for the notebook panel and the Plugins connector (local-api ops `jupyter.*`): what is
 * installed here, a Jupyter server ACode starts itself (managed: generated token, this person's home as its root,
 * bound to 127.0.0.1, registered with owned.ts so quitting ACode takes it down), or the person's own running server
 * by address and token. The connection is kept in ~/.acode/jupyter.json (0600, like outside-token); the token is
 * handed only to ACode's own local client, which needs it for the kernel socket — never to a page or a log.
 *
 * Agents get the same server over MCP: the Plugins sheet adds Datalayer's jupyter-mcp-server as a stdio connection
 * (notebook.ts jupyterMcpCommand) pointed at this address, so a coding tool can open, edit and run cells in a live
 * kernel while the panel shows the same cells. A managed server gets a fresh token on every (re)start — including
 * the restart that widens its root to cover a project — so each start/connect re-points that connection's env at
 * the live server (syncAgents): with a stale token the agent tools fail and the agent goes looking for some other
 * Jupyter instead of editing the notebook on screen. The notebook tab also reports which notebook it opened
 * (jupyterOpened), which becomes the MCP server's default notebook (DOCUMENT_ID), and agents reach that server
 * through ACode's proxy (jupyter-proxy.ts): the open notebook answers to "default", its path or its file name, and
 * a `current_notebook` tool identifies it — so cell tools (read/insert/edit/delete/execute) land on the notebook on
 * screen however the agent phrases the call.
 *
 * The tab follows ACode's theme (jupyterTheme): JupyterLab's own theme setting is written through its settings API
 * to JupyterLab Dark/Light before the tab loads, the person's other theme settings kept.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, parse, resolve } from "node:path";
import { acodeHome } from "../home-dir.js";
import { chooseLauncher, JUPYTER_THEMES_PLUGIN, jupyterThemeName, mergeJupyterThemeSettings, type JupyterProxy, type McpLauncher } from "../notebook.js";
import { ensureJupyterProxy } from "./jupyter-proxy.js";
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
  /** The python command that answered ("python" | "python3" | "py"), for installs and managed starts. */
  pythonCmd?: string;
  jupyter?: string;
  uvx: boolean;
  docker: boolean;
  /** The jupyter-mcp-server command itself, from a pip install. */
  pip: boolean;
  /** How agents would get the MCP server, when any way exists. */
  mcp: McpLauncher | null;
  /** ACode's proxy in front of that server (jupyter-proxy.ts), written to disk by detect: new agent connections launch through it. */
  proxy?: JupyterProxy;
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

/** The first python that answers, by the usual candidates, found once per ACode run (it does not move under a running app). */
let pyFound: Promise<string | null> | null = null;
function pyOf(): Promise<string | null> {
  if (!pyFound)
    pyFound = (async () => {
      for (const py of ["python", "python3"] as const) if (await run(py, ["--version"])) return py;
      return (await run("py", ["-3", "--version"])) ? "py" : null;
    })();
  return pyFound;
}

const pyArgs = (py: string, args: string[]): string[] => (py === "py" ? ["-3", ...args] : args);

/**
 * Whether this python can run JupyterLab, by importing it — the exe on PATH is not the only way Jupyter gets installed.
 * Importing JupyterLab costs seconds and the answer doesn't change under a running ACode, so a found version is
 * remembered per python (a pip install through ACode clears it) instead of re-importing on every detect and start.
 */
let moduleCache: { py: string; value: string } | null = null;
async function moduleProbe(py: string): Promise<string | null> {
  if (moduleCache?.py === py) return moduleCache.value;
  const value = await new Promise<string | null>((res) => {
    execFile(py, pyArgs(py, ["-c", "import jupyterlab, jupyter_server, ipykernel; print(jupyter_server.__version__)"]), { timeout: 20_000, windowsHide: true }, (e, stdout) => {
      const v = String(stdout).trim();
      res(!e && v ? `jupyter_server : ${v.split("\n")[0]!.trim()}` : null);
    });
  });
  if (value) moduleCache = { py, value };
  return value;
}

type DetectFacts = Omit<JupyterDetect, "running">;

/**
 * The installed-facts half of detect (versions, launchers, proxy): six process spawns whose slowest (importing
 * JupyterLab) takes seconds, re-answered identically until ACode itself installs something — which clears the
 * cache. Remembered per ACode run and shared between concurrent callers; the running-server probe below stays
 * fresh on every detect, since a server can start or stop at any moment.
 */
let detectFactsCache: Promise<DetectFacts> | null = null;
function invalidateDetect(): void {
  detectFactsCache = null;
  moduleCache = null;
}
function detectFacts(): Promise<DetectFacts> {
  if (!detectFactsCache)
    detectFactsCache = (async (): Promise<DetectFacts> => {
      const py = await pyOf();
      const [pythonOut, jupyterOut, uvxV, dockerV, pip, mod] = await Promise.all([
        py ? run(py, pyArgs(py, ["--version"])) : Promise.resolve(null),
        run("jupyter", ["--version"]).then((v) => v ?? run("jupyter", ["lab", "--version"])),
        run("uvx", ["--version"]),
        run("docker", ["--version"]),
        onPath("jupyter-mcp-server"),
        py ? moduleProbe(py) : Promise.resolve(null),
      ]);
      const python = pythonOut?.split("\n")[0]?.trim() || undefined;
      const fromExe = jupyterOut
        ? (jupyterOut.split("\n").find((l) => /jupyter[_ ]server\s*:/i.test(l) || /jupyterlab\s*:/i.test(l))?.trim() ?? jupyterOut.split("\n")[0]?.trim())
        : undefined;
      const jupyter = mod ?? fromExe;
      const has = { uvx: !!uvxV, docker: !!dockerV, pip };
      const proxy = await ensureJupyterProxy()
        .then((script): JupyterProxy => ({ node: process.execPath, script }))
        .catch(() => undefined);
      return {
        ...(python ? { python } : {}),
        ...(py ? { pythonCmd: py } : {}),
        ...(jupyter ? { jupyter } : {}),
        uvx: has.uvx,
        docker: has.docker,
        pip: has.pip,
        mcp: chooseLauncher(has),
        ...(proxy ? { proxy } : {}),
      };
    })().catch((e: unknown) => {
      detectFactsCache = null;
      throw e;
    });
  return detectFactsCache;
}

/**
 * What this machine has for Jupyter: python and jupyter versions (the `jupyter` exe, or the python module — pip
 * installs often put the exe in a Scripts folder the app's PATH never sees), the MCP launchers, a server already running.
 */
export async function jupyterDetect(): Promise<JupyterDetect> {
  const facts = await detectFacts();
  const running = (await jupyterAnswers(`http://127.0.0.1:${PORT}`, "", 900)) ? `http://127.0.0.1:${PORT}` : undefined;
  return { ...facts, ...(running ? { running } : {}) };
}

/** pip-install one package with this python, in the background of the connect click. Resolves with its tail for plain errors. */
async function pipInstall(py: string, pkg: string): Promise<{ ok: boolean; tail: string }> {
  return await new Promise((resolvePromise) => {
    const child = spawn(py, pyArgs(py, ["-m", "pip", "install", pkg]), { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }, 6 * 60_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolvePromise({ ok: false, tail: e.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ ok: code === 0, tail: out.trim().split("\n").slice(-12).join(" ").slice(0, 600) });
    });
  });
}

/** Install the agents' Jupyter MCP server with this machine's python (the one-click connect's background step). */
export async function jupyterInstallMcp(): Promise<{ ok: true }> {
  const py = await pyOf();
  if (!py) throw new Error("Python wasn't found on this computer, so the agent tools can't be installed. Install Python, then connect again.");
  if (await onPath("jupyter-mcp-server")) {
    invalidateDetect(); // the remembered facts may still say the pip launcher is missing
    return { ok: true };
  }
  // Judged by the outcome, not pip's exit code alone: a network hiccup mid-install retries once, and a landed
  // install counts even when pip exits oddly over dependency conflicts elsewhere in the environment.
  let last = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await pipInstall(py, "jupyter-mcp-server");
    last = r.tail;
    if (await onPath("jupyter-mcp-server")) {
      invalidateDetect();
      return { ok: true };
    }
  }
  throw new Error(`The agent tools couldn't be installed (pip): ${last || "try again"}`);
}

let child: ChildProcess | null = null;
let unown: (() => void) | null = null;

const childAlive = (): boolean => !!child && child.exitCode === null && !child.killed;

/** The folder a fresh managed server serves: the whole drive on Windows (projects often live outside the user
 * profile, as C:\MyProject does), the home folder elsewhere. jupyterStart can move it to cover another volume. */
const defaultRoot = (): string => (process.platform === "win32" ? parse(homedir()).root : homedir());

const sameRoot = (a: string, b: string): boolean => {
  const norm = (p: string) => {
    const r = resolve(p).replace(/[\\/]+$/, "") || resolve(p);
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
};

/** Stop the managed server this process started and wait for it to be gone (so the port is free for a new one). */
async function reapChild(): Promise<void> {
  const mine = child;
  const release = unown;
  child = null;
  unown = null;
  if (!mine) {
    release?.();
    return;
  }
  const exited =
    mine.exitCode !== null
      ? Promise.resolve()
      : new Promise<void>((r) => {
          mine.once("exit", () => r());
          setTimeout(r, 4_000);
        });
  try {
    if (mine.exitCode === null) mine.kill();
  } catch {
    /* already gone */
  }
  await exited;
  release?.();
}

async function waitAnswers(url: string, token: string, ms = 45_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await jupyterAnswers(url, token, 1_200)) return true;
    if (child && !childAlive()) return false;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/**
 * Point the agents' Jupyter MCP connection at this server: its JUPYTER_URL/JUPYTER_TOKEN env rewritten whenever
 * they differ (a restart rotated the token, the address changed), and its launch upgraded to ACode's proxy
 * (jupyter-proxy.ts) the first time, wrapping whatever launcher command it already has. The retest that proves it
 * answers runs in the background — a handshake can take up to half a minute when the MCP server is slow to boot,
 * and opening a notebook must not wait on it — and turns the connection on when it answers. Best-effort
 * throughout: a failure here never holds up the notebook itself.
 */
async function syncAgents(s: Stored): Promise<void> {
  try {
    const { readStore, updateConnection, retestConnection } = await import("./connections.js");
    const script = await ensureJupyterProxy().catch(() => null);
    const st = await readStore();
    for (const c of st.servers.filter((x) => x.catalog === "jupyter" && x.env)) {
      const want: Record<string, string> = { JUPYTER_URL: s.url, ...(s.token ? { JUPYTER_TOKEN: s.token } : {}) };
      const diff = Object.fromEntries(Object.entries(want).filter(([k, v]) => c.env![k] !== v));
      const alreadyProxied = !!script && c.command === process.execPath && c.args?.[0] === script;
      const wrap = script && !alreadyProxied && c.command ? { command: process.execPath, args: [script, "--", c.command, ...(c.args ?? [])] } : null;
      if (!Object.keys(diff).length && !wrap) continue;
      await updateConnection(c.id, { env: diff, ...(wrap ?? {}) });
      void retestConnection(c.id)
        .then(async (r) => {
          if (r.status?.ok && !r.enabled) await updateConnection(c.id, { enabled: true }).catch(() => undefined);
        })
        .catch(() => undefined);
    }
  } catch {
    /* the agents' env is synced at the next start or connect instead */
  }
}

/** The notebook the tab has open, as its server-relative path: the agents' MCP default notebook (DOCUMENT_ID). */
export async function jupyterOpened(rawPath: string): Promise<{ ok: true }> {
  const rel = rawPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!rel) throw new Error("That notebook path doesn't look right.");
  const s = loadStore();
  if (s) await syncAgents(s);
  try {
    const { readStore, updateConnection } = await import("./connections.js");
    const st = await readStore();
    for (const c of st.servers.filter((x) => x.catalog === "jupyter" && x.env)) {
      if (c.env!.DOCUMENT_ID !== rel) await updateConnection(c.id, { env: { DOCUMENT_ID: rel } });
    }
  } catch {
    /* next open of the tab sets it again */
  }
  return { ok: true };
}

/** ACode's dark or light, written into JupyterLab's own theme setting (`theme`), its other settings kept whole. */
export async function jupyterTheme(wantRaw: string): Promise<{ ok: true; theme: string }> {
  if (wantRaw !== "dark" && wantRaw !== "light") throw new Error("That theme doesn't look right.");
  const s = loadStore();
  if (!s) throw new Error("Jupyter isn't connected.");
  const name = jupyterThemeName(wantRaw);
  const url = `${s.url.replace(/\/+$/, "")}/lab/api/settings/${JUPYTER_THEMES_PLUGIN}`;
  const headers = { accept: "application/json", ...(s.token ? { authorization: `token ${s.token}` } : {}) };
  const cur = await fetch(url, { headers, signal: AbortSignal.timeout(6_000) }).catch(() => null);
  if (!cur?.ok) throw new Error("Jupyter didn't answer, so its theme couldn't be set to match ACode.");
  const body = (await cur.json().catch(() => null)) as { settings?: Record<string, unknown>; data?: Record<string, unknown> } | null;
  const merged = mergeJupyterThemeSettings(body?.settings ?? body?.data ?? {}, name);
  // Already wearing this theme (a server restart kept its settings): the PUT would only rewrite the same words.
  if (body && JSON.stringify(merged) === JSON.stringify(body.settings ?? body.data)) return { ok: true, theme: name };
  const put = await fetch(url, {
    method: "PUT",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ raw: JSON.stringify(merged) }),
    signal: AbortSignal.timeout(6_000),
  }).catch(() => null);
  if (!put?.ok) throw new Error(`Jupyter didn't accept the theme (HTTP ${put?.status ?? "no answer"}).`);
  return { ok: true, theme: name };
}

/** One start at a time: two notebook tabs opening outside the root at once must not race to kill and spawn servers. */
let startGate: Promise<unknown> = Promise.resolve();

/**
 * Start ACode's own Jupyter server: bound to this computer, its own token, a root folder wide enough for this
 * person's projects (the drive on Windows, home elsewhere, or `rootDirWanted` when the notebook panel opens a file
 * outside the current root — a managed server is restarted once to cover that volume), CORS open to ACode's local
 * origin. Registered with owned.ts: quitting ACode stops it. Throws in plain words when Jupyter is not installed or
 * the port is already taken.
 */
export function jupyterStart(rootDirWanted?: string): Promise<JupyterInfo> {
  const mine = startGate.then(
    () => jupyterStartNow(rootDirWanted),
    () => jupyterStartNow(rootDirWanted),
  );
  startGate = mine.catch(() => undefined);
  return mine;
}

async function jupyterStartNow(rootDirWanted?: string): Promise<JupyterInfo> {
  const wanted = rootDirWanted && rootDirWanted.trim() ? resolve(rootDirWanted.trim()) : null;
  if (wanted && !existsSync(wanted)) throw new Error(`That folder doesn't exist: ${wanted}`);
  const prior = loadStore();
  if (prior && (await jupyterAnswers(prior.url, prior.token))) {
    // A server ACode started can be moved to cover a file outside its root (another volume, or a store written
    // before Windows roots defaulted to the drive). The person's own server is respected as it runs.
    if (!wanted || !prior.managed || (prior.rootDir && sameRoot(prior.rootDir, wanted))) {
      await syncAgents(prior);
      return infoOf(prior);
    }
    const tokenGone = prior.token;
    await reapChild();
    const end = Date.now() + 6_000;
    while (Date.now() < end && (await jupyterAnswers(prior.url, tokenGone, 400))) await new Promise((r) => setTimeout(r, 250));
  }
  if (childAlive()) throw new Error("Jupyter is starting; try again in a moment.");
  await reapChild();
  const url = `http://127.0.0.1:${PORT}`;
  if (await jupyterAnswers(url, "", 900)) throw new Error(`Something is already answering on port ${PORT} — Jupyter may already be running there. Use “Use my Jupyter server” below with its address and token.`);
  // One click, in the background: find this machine's python, install JupyterLab into it when it is missing there,
  // then start the server from that python (`python -m jupyterlab` — direct spawn, so stop/quit reaps the server;
  // the `jupyter` shim's kill leaves its Python child orphaned on Windows). The exe on PATH is only a fallback.
  const py = await pyOf();
  let viaModule = py ? await moduleProbe(py) : null;
  if (py && !viaModule) {
    const installed = await pipInstall(py, "jupyterlab");
    if (installed.ok) {
      invalidateDetect(); // what pip just landed is not what the remembered facts (or import probe) saw
      viaModule = await moduleProbe(py);
    }
    if (!viaModule && !installed.ok) throw new Error(`Jupyter couldn't be installed (pip): ${installed.tail || "try again"}`);
  }
  const det = viaModule ? null : await jupyterDetect();
  if (!viaModule && !det?.jupyter) throw new Error(py ? "Jupyter still isn't available after installing. Install it with `pip install jupyterlab`, then try again." : "Python wasn't found on this computer. Install Python (with pip), then connect Jupyter again.");
  const token = randomBytes(24).toString("hex");
  // A server left on a wider root (another volume) keeps that root across a restart, so the notebook on that
  // volume opens in this one start instead of booting to the drive root and immediately rerooting again.
  const keptRoot = prior?.managed && prior.rootDir && existsSync(prior.rootDir) ? prior.rootDir : null;
  const rootDir = wanted ?? keptRoot ?? defaultRoot();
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
    // Jupyter sends frame-ancestors 'self' by default, which stops the browser edition's iframe (ACode is another
    // loopback origin); allow ACode's own loopback pages to frame it. The desktop's webview is not framed anyway.
    `--ServerApp.tornado_settings=${JSON.stringify({ headers: { "Content-Security-Policy": "frame-ancestors 'self' http://localhost:* http://127.0.0.1:*" } })}`,
  ];
  child = viaModule && py ? spawn(py, pyArgs(py, ["-m", "jupyterlab", ...labArgs]), { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }) : spawn("jupyter", ["lab", ...labArgs], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const mine = child;
  // The boot log, kept only so a failed start can say why (the person's terminal would have shown it). Capped:
  // JupyterLab logs for the server's whole life, and this tap stays attached after a successful start.
  let bootLog = "";
  const tap = (d: Buffer) => {
    bootLog = (bootLog + d.toString()).slice(-4000);
  };
  mine.stdout?.on("data", tap);
  mine.stderr?.on("data", tap);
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
    const tail = bootLog.trim().split("\n").slice(-3).join(" ").slice(0, 300);
    throw new Error(`Jupyter didn't start${tail ? `: ${tail}` : ""}. Check it runs in a terminal with \`jupyter lab\`, then try again.`);
  }
  const stored: Stored = { url, token, managed: true, rootDir };
  saveStore(stored);
  await syncAgents(stored);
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
  await syncAgents(stored);
  return infoOf(stored);
}

/** Forget the connection, and stop the server when ACode started it. */
export async function jupyterStop(): Promise<{ ok: true }> {
  await reapChild();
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
