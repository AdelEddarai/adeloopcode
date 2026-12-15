/**
 * Marimo on this computer, for the notebook panel and the Plugins connector (local-api ops `marimo.*`): whether it is
 * installed, a Marimo server ACode starts itself (generated token, a root wide enough for the person's projects, bound
 * to 127.0.0.1, registered with owned.ts so quitting ACode takes it down), or the person's own running server by
 * address and token. The connection is kept in ~/.acode/marimo.json (0600); the token only travels to ACode's own
 * local client and to the agents' MCP connection, never to a page or a log.
 *
 * Marimo notebooks are Python files, so agents edit them with the same file tools they use for code — and the server
 * runs with `--watch`, streaming those edits into the open editor. When the installed Marimo has its code-mode MCP
 * (0.26+), the server also exposes `list_sessions` and `execute_code`, which lets agents name the notebook on screen
 * and run code in its kernel; that endpoint needs the `mcp` dependencies and is enabled with a hidden `--mcp=code-mode`
 * flag. An older Marimo still runs notebooks, it just doesn't get those tools: missing packages are installed once, in
 * the background of the connect click, like Jupyter's.
 *
 * The tab follows ACode's theme: the managed server gets a private XDG config home whose marimo.toml carries
 * display.theme (Marimo reads it per request, so a toggle is a config write and a frame reload, not a restart).
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, parse, resolve } from "node:path";
import { acodeHome } from "../home-dir.js";
import { marimoMcpUrl, marimoThemeConfig, mergeMarimoAutoInstantiate, mergeMarimoThemeConfig, mergeMarimoWatcherOnSave } from "../notebook.js";
import { own } from "./owned.js";

export interface MarimoInfo {
  connected: boolean;
  url?: string;
  /** Only when connected: the local server's token. */
  token?: string;
  managed?: boolean;
  rootDir?: string;
}

export interface MarimoDetect {
  python?: string;
  /** The python command that answered ("python" | "python3" | "py"), for installs and managed starts. */
  pythonCmd?: string;
  /** "marimo 0.26.1", when it is installed for that python. */
  marimo?: string;
  /** Marimo's code-mode MCP: agents can list the open notebook and run code in its kernel. */
  mcp: boolean;
  /** A Marimo server already answering on the usual local port. */
  running?: string;
}

export interface MarimoInstall {
  version?: string;
  mcp: boolean;
  /** Plain words when the agent tools couldn't be installed but Marimo itself still runs. */
  note?: string;
}

interface Stored {
  url: string;
  token: string;
  managed: boolean;
  rootDir?: string;
  mcp?: boolean;
  /** The notebook the tab has open (absolute path), reported by the panel so agent tools aim at it. */
  file?: string;
}

const PORT = 2718;
const storeFile = () => join(acodeHome(), "marimo.json");
const configHome = () => join(acodeHome(), "marimo-config");
const configFile = () => join(configHome(), "marimo", "marimo.toml");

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
  new Promise((resolvePromise) => {
    execFile(cmd, args, { timeout: ms, windowsHide: true }, (_e, stdout, stderr) => {
      const out = `${stdout}${stderr}`.trim();
      resolvePromise(out ? out : null);
    });
  });

const pyArgs = (py: string, args: string[]): string[] => (py === "py" ? ["-3", ...args] : args);

/** The first python that answers, found once per ACode run (it does not move under a running app). */
let pyFound: Promise<string | null> | null = null;
function pyOf(): Promise<string | null> {
  if (!pyFound) {
    pyFound = (async () => {
      for (const py of ["python", "python3"] as const) if (await run(py, ["--version"])) return py;
      return (await run("py", ["-3", "--version"])) ? "py" : null;
    })();
  }
  return pyFound;
}

/** A Marimo server answers at `url` (with this token, when it has one). */
export async function marimoAnswers(url: string, token = "", ms = 2_500): Promise<boolean> {
  try {
    const q = token ? `?access_token=${encodeURIComponent(token)}` : "";
    const r = await fetch(`${url.replace(/\/+$/, "")}/api/status${q}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(ms),
    });
    return r.ok;
  } catch {
    return false;
  }
}

/** Just whether something healthy answers there, token unseen: a detection probe, not a connection check. */
async function marimoHealth(url: string, ms = 1_200): Promise<boolean> {
  try {
    const r = await fetch(`${url.replace(/\/+$/, "")}/health`, { signal: AbortSignal.timeout(ms) });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * Marimo's version for this python, and whether its code-mode MCP can be imported: one probe, both answers.
 * Importing Marimo costs seconds (measured ~8 s cold on this machine) and the answer doesn't change under a
 * running ACode — a pip install through ACode clears the cache — so a found version is remembered per python
 * instead of re-importing on every detect and start. A probe that finds nothing is not cached: missing is
 * cheap to re-ask and may be fixed by an install outside ACode.
 */
let probeCache: { py: string; value: MarimoInstall } | null = null;
async function probeCached(py: string): Promise<MarimoInstall> {
  if (probeCache?.py === py) return probeCache.value;
  const value = await probe(py);
  if (value.version) probeCache = { py, value };
  return value;
}

/** The python version line, remembered with the probe: re-spawning `python --version` for it every detect adds up. */
let pyVersionCache: { py: string; value: string | null } | null = null;
async function pythonVersion(py: string): Promise<string | null> {
  if (pyVersionCache?.py === py) return pyVersionCache.value;
  const value = (await run(py, pyArgs(py, ["--version"])))?.split("\n")[0]?.trim() || null;
  pyVersionCache = { py, value };
  return value;
}

async function probe(py: string): Promise<MarimoInstall> {
  return await new Promise((resolvePromise) => {
    execFile(
      py,
      pyArgs(py, ["-c", 'import marimo\ntry:\n import marimo._mcp.code_server.main\n print(marimo.__version__, "mcp")\nexcept Exception:\n print(marimo.__version__, "nomcp")']),
      { timeout: 30_000, windowsHide: true },
      (e, stdout) => {
        const line = String(stdout).trim().split("\n").pop()?.trim() ?? "";
        if (e || !line) return resolvePromise({ mcp: false });
        const [version, mode] = line.split(/\s+/);
        resolvePromise({ ...(version ? { version } : {}), mcp: mode === "mcp" });
      },
    );
  });
}

/** pip-install Marimo (with its MCP extra) in the background of a connect click. */
async function pipInstall(py: string): Promise<{ ok: boolean; tail: string }> {
  return await new Promise((resolvePromise) => {
    const child = spawn(py, pyArgs(py, ["-m", "pip", "install", "--upgrade", "marimo[mcp]"]), { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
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

let installGate: Promise<MarimoInstall> | null = null;
/** The last outcome, remembered: without this every start after a failed MCP-extra install re-runs both pip attempts. */
let installedCache: { py: string; value: MarimoInstall } | null = null;

/**
 * Make sure this python has a Marimo whose code-mode MCP can run. Judged by the outcome, not pip's exit code: a
 * network hiccup retries once, and a landed install counts even when pip exits oddly over conflicts elsewhere in the
 * environment. When only the MCP extra is missing, Marimo itself is still usable and the caller starts it without
 * the tools rather than refusing to open notebooks. The outcome (tools or the note) is remembered for this ACode
 * run; an explicit install (the Connect click) forces a fresh try with `force`.
 */
function ensureMarimo(py: string, force = false): Promise<MarimoInstall> {
  if (!force && installedCache?.py === py) return Promise.resolve(installedCache.value);
  if (!installGate)
    installGate = (async () => {
      let p = await probeCached(py);
      if (p.version && p.mcp) {
        installedCache = { py, value: p };
        return p;
      }
      let tail = "";
      for (let attempt = 0; attempt < 2; attempt++) {
        const r = await pipInstall(py);
        tail = r.tail;
        probeCache = null; // what pip just landed is not what the cached probe saw
        p = await probeCached(py);
        if (p.version && p.mcp) {
          installedCache = { py, value: p };
          return p;
        }
      }
      if (p.version) {
        const value = { ...p, note: `Marimo's agent tools couldn't be installed (pip): ${tail || "try Connect again"}. Notebooks still open.` };
        installedCache = { py, value };
        return value;
      }
      throw new Error(`Marimo couldn't be installed (pip): ${tail || "try again"}`);
    })().finally(() => (installGate = null));
  return installGate;
}

/**
 * What this machine has for Marimo: python, Marimo's version (its module, not the exe on PATH), whether its agent
 * tools are there, and a server already answering on the usual local port.
 */
export async function marimoDetect(): Promise<MarimoDetect> {
  const py = await pyOf();
  const [python, p, running] = await Promise.all([py ? pythonVersion(py) : Promise.resolve(null), py ? probeCached(py) : Promise.resolve<MarimoInstall>({ mcp: false }), marimoHealth(`http://127.0.0.1:${PORT}`, 700)]);
  return {
    ...(python ? { python } : {}),
    ...(py ? { pythonCmd: py } : {}),
    ...(p.version ? { marimo: `marimo ${p.version}` } : {}),
    mcp: p.mcp,
    ...(running ? { running: `http://127.0.0.1:${PORT}` } : {}),
  };
}

/** The one-click install's own step: Marimo and its agent tools, in the background of the connect click. */
export async function marimoInstall(): Promise<MarimoInstall> {
  const py = await pyOf();
  if (!py) throw new Error("Python wasn't found on this computer, so Marimo can't be installed. Install Python, then connect again.");
  // The explicit click is the retry: a remembered outcome (say, the MCP extra that failed earlier) is not enough.
  return ensureMarimo(py, true);
}

let child: ChildProcess | null = null;
let unown: (() => void) | null = null;

const childAlive = (): boolean => !!child && child.exitCode === null && !child.killed;

/** The folder a fresh managed server serves: the whole drive on Windows, the home folder elsewhere. */
const defaultRoot = (): string => (process.platform === "win32" ? parse(homedir()).root : homedir());

const sameRoot = (a: string, b: string): boolean => {
  const norm = (p: string) => {
    const r = resolve(p).replace(/[\\/]+$/, "") || resolve(p);
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
};

/** Stop the managed server this process started and wait for the port to be free. */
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

async function waitAnswers(url: string, token: string, ms = 60_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await marimoAnswers(url, token, 1_200)) return true;
    if (child && !childAlive()) return false;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/**
 * Hand the open notebook to agents through ACode's Marimo shim (marimo-proxy.ts), a stdio MCP in front of
 * Marimo's code-mode endpoint: the shim resolves the open session, states the scratchpad's limits, and can
 * append a cell the editor then shows. The endpoint URL (token included) and the open file travel in its env,
 * rewritten whenever they differ (a restart rotated the token, another notebook opened). A connection added by
 * an older ACode pointed straight at the HTTP endpoint: it is migrated in place to the shim launch. The test
 * that proves the shim answers runs in the background when only an existing connection needs re-proving, and
 * turns it on when it does. Best-effort throughout: a failure never holds up the notebook.
 */
async function syncAgents(s: Stored): Promise<void> {
  // A Marimo without its code-mode dependencies still runs notebooks; there is no endpoint to hand agents.
  if (!s.mcp) return;
  try {
    const { readStore, addConnection, updateConnection, retestConnection } = await import("./connections.js");
    const { ensureMarimoProxy } = await import("./marimo-proxy.js");
    const script = await ensureMarimoProxy().catch(() => null);
    if (!script) return; // without the shim there is no launch worth handing on; the next start retries
    const st = await readStore();
    const existing = st.servers.filter((c) => c.catalog === "marimo");
    const env: Record<string, string> = { MARIMO_MCP_URL: marimoMcpUrl(s.url, s.token), ...(s.file ? { MARIMO_FILE: s.file } : {}) };
    if (!existing.length) {
      await addConnection({ name: "Marimo (agents)", transport: "stdio", command: process.execPath, args: [script], env, needs: [], catalog: "marimo" });
      return;
    }
    for (const c of existing) {
      const isShim = c.transport === "stdio" && c.command === process.execPath && c.args?.[0] === script;
      const envDiff = Object.fromEntries(Object.entries(env).filter(([k, v]) => c.env?.[k] !== v));
      const hasEnvDiff = Object.keys(envDiff).length > 0;
      // Unchanged and already on: nothing to prove again. A full MCP handshake on every notebook open is seconds
      // of the person's time spent re-confirming what the last start already confirmed.
      if (isShim && !hasEnvDiff && c.enabled) continue;
      await updateConnection(c.id, {
        ...(isShim ? {} : { transport: "stdio" as const, command: process.execPath, args: [script], url: "" }),
        ...(hasEnvDiff ? { env: envDiff } : {}),
      });
      void retestConnection(c.id)
        .then(async (r) => {
          if (r.status?.ok && !r.enabled) await updateConnection(c.id, { enabled: true }).catch(() => undefined);
        })
        .catch(() => undefined);
    }
  } catch {
    /* the connection is set up at the next start or connect instead */
  }
}

/** The notebook the tab has open, as its absolute path: the agents' Marimo tools aim at it (MARIMO_FILE). */
export async function marimoOpened(rawPath: string): Promise<{ ok: true }> {
  const raw = rawPath.trim();
  if (!raw) throw new Error("That notebook path doesn't look right.");
  const file = resolve(raw.replace(/\\/g, "/"));
  const s = loadStore();
  if (!s) return { ok: true };
  const next: Stored = { ...s, file };
  saveStore(next);
  await syncAgents(next);
  return { ok: true };
}

/** ACode's dark or light, written to the managed server's own Marimo config (read per request, no restart). */
export async function marimoTheme(wantRaw: string): Promise<{ ok: true; theme: string }> {
  if (wantRaw !== "dark" && wantRaw !== "light") throw new Error("That theme doesn't look right.");
  try {
    mkdirSync(join(configHome(), "marimo"), { recursive: true });
    // Marimo's own settings screen writes this file too: keep what it put there, change only the theme.
    let current = "";
    try {
      current = readFileSync(configFile(), "utf8");
    } catch {
      /* first theme for this config home */
    }
    const merged = mergeMarimoThemeConfig(current, wantRaw);
    if (merged !== current) writeFileSync(configFile(), merged, "utf8");
  } catch (e) {
    throw new Error(`Marimo's theme couldn't be set: ${e instanceof Error ? e.message : "the config folder is blocked"}.`);
  }
  return { ok: true, theme: wantRaw };
}

/** One start at a time: two tabs opening outside the root must not race to kill and spawn servers. */
let startGate: Promise<unknown> = Promise.resolve();

/**
 * Start ACode's own Marimo server: bound to this computer, its own token, a root wide enough for this person's
 * projects (the drive on Windows, home elsewhere, or `rootDirWanted` to cover another volume), `--watch` so agent
 * edits appear in the open notebook, and its code-mode MCP when the installed Marimo has it. Registered with
 * owned.ts: quitting ACode stops it.
 */
export function marimoStart(rootDirWanted?: string): Promise<MarimoInfo> {
  const mine = startGate.then(
    () => marimoStartNow(rootDirWanted),
    () => marimoStartNow(rootDirWanted),
  );
  startGate = mine.catch(() => undefined);
  return mine;
}

async function marimoStartNow(rootDirWanted?: string): Promise<MarimoInfo> {
  const wanted = rootDirWanted && rootDirWanted.trim() ? resolve(rootDirWanted.trim()) : null;
  if (wanted && !existsSync(wanted)) throw new Error(`That folder doesn't exist: ${wanted}`);
  const prior = loadStore();
  if (prior && (await marimoAnswers(prior.url, prior.token))) {
    // Still running (left by an ACode that crashed, or a server the person keeps): its token is the one agents need.
    if (!wanted || !prior.managed || (prior.rootDir && sameRoot(prior.rootDir, wanted))) {
      await syncAgents(prior);
      return infoOf(prior);
    }
    const tokenGone = prior.token;
    await reapChild();
    const end = Date.now() + 6_000;
    while (Date.now() < end && (await marimoAnswers(prior.url, tokenGone, 400))) await new Promise((r) => setTimeout(r, 250));
  }
  if (childAlive()) throw new Error("Marimo is starting; try again in a moment.");
  await reapChild();
  const url = `http://127.0.0.1:${PORT}`;
  if (await marimoHealth(url, 900)) throw new Error(`Something is already answering on port ${PORT} — Marimo may already be running there. Use “Use my Marimo server” below with its address and token.`);
  const py = await pyOf();
  if (!py) throw new Error("Python wasn't found on this computer. Install Python (with pip), then connect Marimo again.");
  const installed = await ensureMarimo(py);
  if (!installed.version) throw new Error("Marimo still isn't available after installing. Install it with `pip install marimo`, then try again.");
  const token = randomBytes(24).toString("hex");
  // A server that was left running on a wider root (another volume) keeps that root across a restart, so a notebook
  // on that volume opens without a second start; a root that's gone falls back to the default.
  const keptRoot = prior?.managed && prior.rootDir && existsSync(prior.rootDir) ? prior.rootDir : null;
  const rootDir = wanted ?? keptRoot ?? defaultRoot();
  mkdirSync(join(configHome(), "marimo"), { recursive: true });
  if (!existsSync(configFile())) writeFileSync(configFile(), marimoThemeConfig("dark"), "utf8");
  /* Cells run when the editor connects (notebook.ts mergeMarimoAutoInstantiate): a .py stores no outputs, so
     without this the editor opens blank and agent reads see an empty kernel. And cells edited outside the
     editor run on save (watcher_on_save, Marimo's documented agent workflow) instead of only being marked
     stale — the agent's edits show their outputs in the editor by themselves. Both only where the installed
     Marimo knows the keys (watcher_on_save since at least 0.25.2); an existing setting in the config — the
     person's own choice — is kept either way. */
  {
    const minor = installed.version ? Number(installed.version.split(".")[1] ?? 0) : 0;
    if (minor >= 16) {
      let current = "";
      try {
        current = readFileSync(configFile(), "utf8");
      } catch {
        /* created above */
      }
      let merged = mergeMarimoAutoInstantiate(current);
      if (minor >= 24) merged = mergeMarimoWatcherOnSave(merged);
      if (merged !== current) writeFileSync(configFile(), merged, "utf8");
    }
  }
  const args = ["-m", "marimo", "edit", "--headless", `--port=${PORT}`, "--host=127.0.0.1", "--token-password", token, "--watch", "--skip-update-check", "--no-sandbox"];
  if (installed.mcp) args.push("--mcp=code-mode");
  /* A session outlives a dropped editor connection for an hour instead of Marimo's two minutes: put the pane (or
     the whole session) away, come back to a reconnect whenever it happens, and the kernel with its variables is
     still there instead of starting the analysis from scratch. Only where the installed Marimo knows the flag —
     an older one would refuse to start over an unknown option, and keeps its old behaviour instead. */
  if (installed.version && Number(installed.version.split(".")[1] ?? 0) >= 16) args.push("--session-ttl", "3600");
  child = spawn(py, pyArgs(py, args), { cwd: rootDir, env: { ...process.env, XDG_CONFIG_HOME: configHome() }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const mine = child;
  // A spawn that fails (python gone, its folder removed between the checks) must not take the runner down.
  mine.on("error", () => undefined);
  // The boot log, capped, so a failed start can say why instead of insisting the person reproduce it in a terminal.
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
    throw new Error(`Marimo didn't start${tail ? `: ${tail}` : ""}. Check it runs in a terminal with \`marimo edit\`, then try again.`);
  }
  const stored: Stored = { url, token, managed: true, rootDir, mcp: installed.mcp };
  saveStore(stored);
  await syncAgents(stored);
  return infoOf(stored);
}

/** Connect to a Marimo server the person already runs, by address and token. Refused plainly when it doesn't answer. */
export async function marimoConnect(urlRaw: string, tokenRaw: string): Promise<MarimoInfo> {
  let url = urlRaw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("That address doesn't look like a Marimo server address.");
  }
  const token = tokenRaw.trim();
  if (!(await marimoAnswers(url, token))) throw new Error("That Marimo server didn't answer with this token. Check the address and token, then try again.");
  // Reconnecting to the same server keeps the notebook the panel last had open there.
  const prior = loadStore();
  const stored: Stored = { url: parsed.href.replace(/\/+$/, ""), token, managed: false, mcp: true, ...(prior?.file && prior.url === parsed.href.replace(/\/+$/, "") ? { file: prior.file } : {}) };
  saveStore(stored);
  await syncAgents(stored);
  return infoOf(stored);
}

/**
 * Convert a Jupyter notebook to a Marimo .py notebook, keeping the original .ipynb. Refused when the target
 * exists, unless `overwrite` — then the current target is first backed up beside it (`<name>.py.bak`, numbered
 * when taken) and the conversion replaces it, so the choice to replace never destroys the only copy of a file.
 */
export async function marimoConvert(fromRaw: string, toRaw: string, overwrite = false): Promise<{ ok: true; path: string; backup?: string }> {
  const from = resolve(fromRaw);
  const to = resolve(toRaw);
  if (!/\.ipynb$/i.test(from)) throw new Error("Only a Jupyter notebook (.ipynb) can be converted.");
  if (!/\.py$/i.test(to)) throw new Error("A Marimo notebook has to end in .py.");
  if (!existsSync(from)) throw new Error(`There's no file at ${from}.`);
  if (existsSync(to) && !overwrite) throw new Error(`There's already a file at ${to}.`);
  const py = await pyOf();
  if (!py) throw new Error("Python wasn't found on this computer, so the notebook can't be converted.");
  // Converting is the first thing someone may ask of Marimo (an .ipynb opened in its environment): install it once,
  // in this click's background, like connecting does.
  await ensureMarimo(py);
  // Replacing: the current target survives beside it first (marimo convert happily overwrites, so the backup is
  // ours to make — numbered when a .bak is already there, never clobbering an older backup either).
  let backup: string | undefined;
  if (overwrite && existsSync(to)) {
    backup = `${to}.bak`;
    for (let n = 1; existsSync(backup); n++) backup = `${to}.${n}.bak`;
    copyFileSync(to, backup);
  }
  const { failed, tail } = await new Promise<{ failed: boolean; tail: string }>((resolvePromise) => {
    execFile(py, pyArgs(py, ["-m", "marimo", "convert", from, "-o", to]), { timeout: 180_000, windowsHide: true }, (e, stdout, stderr) => resolvePromise({ failed: !!e, tail: `${stdout}${stderr}`.trim() }));
  });
  // Judged by the command, not the target's existence: with an overwrite the old file is still there to pass an
  // existence check even when the conversion died — that reported success while nothing had been converted.
  if (failed || !existsSync(to))
    throw new Error(
      `The notebook couldn't be converted: ${tail.split("\n").slice(-3).join(" ").slice(0, 300) || "try again"}.${backup ? ` Your previous file is backed up at ${backup}.` : ""}`,
    );
  return { ok: true, path: to, ...(backup ? { backup } : {}) };
}

/** Forget the connection, and stop the server when ACode started it. */
export async function marimoStop(): Promise<{ ok: true }> {
  await reapChild();
  forgetStore();
  return { ok: true };
}

function infoOf(s: Stored): MarimoInfo {
  return { connected: true, url: s.url, token: s.token, managed: s.managed, ...(s.rootDir ? { rootDir: s.rootDir } : {}) };
}

/** The saved connection, when its server answers. The token travels only then. */
export async function marimoInfo(): Promise<MarimoInfo> {
  const s = loadStore();
  if (!s) return { connected: false };
  if (!(await marimoAnswers(s.url, s.token, 1_500))) return { connected: false, url: s.url, managed: s.managed, ...(s.rootDir ? { rootDir: s.rootDir } : {}) };
  return infoOf(s);
}

export const marimoStoreExists = (): boolean => existsSync(storeFile());
