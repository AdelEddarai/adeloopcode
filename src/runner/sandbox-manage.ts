/**
 * Sandboxes managed from Friday (Arun, 2026-11-30: "we need to be able to spin up and manage the sandboxes within friday", then
 * "keep the sandbox management in the new thread page and it will disappear if the sandbox is closed"; mock in Friday Work
 * HQ/product/designs/2026-11-30-sessions-plus/sandbox-manage.html): Docker itself, started and stopped from here (Colima, OrbStack or
 * Docker Desktop, whichever this computer has); the tools' sign-in inside a sandbox, a token pasted into ~/.friday/sandbox.env;
 * each lane's sandbox, stopped or cleared; and Friday's image, rebuilt to update its tools.
 */
import { execFile, spawn } from "node:child_process";
import { chmod, lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { TOOL_INFO, type EngineTool } from "../types.js";
import { createHash } from "node:crypto";
import { ADAPTERS } from "./adapters.js";
import { dockerBuild, signInHome, TOKEN_VARS, sandboxEnvFile, sandboxStateDir } from "./sandbox.js";
import { binOf, cleanFolder, LOGIN_FILE, detectFolder, folderSetup, imagePlan, installLine, loadSetup, SANDBOXABLE, saveSetup, type FolderSetup, type ImagePlan, type SandboxSetup, type SignIn } from "./sandbox-setup.js";
import { openInTerminal } from "./terminal.js";
import { loadPty, type Pty } from "./terminals.js";

export type DockerEngine = "colima" | "orbstack" | "docker-desktop";
export type DockerPhase = "running" | "starting" | "stopping" | "off" | "missing";
export interface DockerState {
  phase: DockerPhase;
  /** The engine running, or the one Friday would start. */
  engine: DockerEngine | null;
  /** When it started starting or stopping, for the page's counting clock. */
  since?: number;
  /** Why the last start or stop didn't work. */
  error?: string;
}
export const ENGINE_NAME: Record<DockerEngine, string> = { colima: "Colima", orbstack: "OrbStack", "docker-desktop": "Docker Desktop" };

/** Where a GUI app's PATH often doesn't reach: Homebrew's and the usual system folders. */
const EXTRA_BIN = process.platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];
/** Only this folder is looked in for docker, colima and orb, and no app is looked for: the e2e stage's stand-ins (e2e/local.ts). */
const binDir = () => process.env.FRIDAY_SANDBOX_BIN_DIR;
function which(bin: string): string | null {
  for (const dir of binDir() ? [binDir()!] : [...(process.env.PATH ?? "").split(path.delimiter), ...EXTRA_BIN]) {
    if (!dir) continue;
    for (const ext of process.platform === "win32" ? [".exe", ".cmd", ""] : [""]) {
      const p = path.join(dir, bin + ext);
      if (existsSync(p)) return p;
    }
  }
  return null;
}
const envWithBins = (): NodeJS.ProcessEnv => ({ ...process.env, PATH: [binDir() ?? "", process.env.PATH ?? "", ...(binDir() ? [] : EXTRA_BIN)].filter(Boolean).join(path.delimiter) });

/** Docker's own command, found where a GUI app's PATH may not look. */
export const dockerBin = () => which("docker") ?? "docker";
/** `docker` with its arguments; ok, and what it said. */
export const docker = (args: string[], timeout = 20_000) =>
  new Promise<{ ok: boolean; out: string }>((resolve) => {
    execFile(which("docker") ?? "docker", args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: envWithBins() }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: `${stdout}${stderr}${err ? ` ${(err as NodeJS.ErrnoException).code ?? ""} ${err.message}` : ""}` }),
    );
  });

const DESKTOP_WIN = path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Docker", "Docker", "Docker Desktop.exe");
/** The engines this computer has, in the order Friday prefers to start one. */
export function enginesHere(platform = process.platform): DockerEngine[] {
  const out: DockerEngine[] = [];
  if (platform !== "win32" && which("colima")) out.push("colima");
  const apps = !binDir();
  if (platform === "darwin" && ((apps && existsSync("/Applications/OrbStack.app")) || which("orb"))) out.push("orbstack");
  if (apps && ((platform === "darwin" && existsSync("/Applications/Docker.app")) || (platform === "win32" && existsSync(DESKTOP_WIN)))) out.push("docker-desktop");
  return out;
}

/** The engine Docker's current context belongs to, while it runs. */
async function runningEngine(): Promise<DockerEngine | null> {
  const ctx = (await docker(["context", "show"], 5000)).out.trim().split(/\s/)[0] ?? "";
  if (/colima/.test(ctx)) return "colima";
  if (/orbstack/.test(ctx)) return "orbstack";
  if (/desktop/.test(ctx)) return "docker-desktop";
  return null;
}

let state: DockerState = { phase: "off", engine: null };
let moving: Promise<DockerState> | null = null;

/** How Docker stands now (asked of it each time, unless a start or stop is under way). */
export async function dockerState(): Promise<DockerState> {
  if (moving) return state;
  const now = await probe();
  // Asked again while it was checking: a start or stop under way says so instead.
  return moving ? state : (state = now);
}
/** How Docker stands, asked of it, without touching what a start or stop under way says. */
async function probe(): Promise<DockerState> {
  const up = (await docker(["info", "--format", "{{.ServerVersion}}"], 8000)).ok;
  const here = enginesHere();
  if (up) return { phase: "running", engine: (await runningEngine()) ?? here[0] ?? null };
  return { phase: here.length ? "off" : "missing", engine: here[0] ?? null, ...(state.error ? { error: state.error } : {}) };
}

const run = (cmd: string, args: string[], timeout: number) =>
  new Promise<{ ok: boolean; out: string }>((resolve) => {
    const c = spawn(cmd, args, { windowsHide: true, env: envWithBins() });
    let out = "";
    c.stdout?.on("data", (d) => (out = (out + d).slice(-2000)));
    c.stderr?.on("data", (d) => (out = (out + d).slice(-2000)));
    const t = setTimeout(() => c.kill(), timeout);
    c.on("close", (code) => (clearTimeout(t), resolve({ ok: code === 0, out })));
    c.on("error", (e) => (clearTimeout(t), resolve({ ok: false, out: e.message })));
  });

async function waitUp(ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if ((await docker(["info", "--format", "{{.ServerVersion}}"], 5000)).ok) return true;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

/** Start Docker with this computer's engine, and wait until it answers. Once at a time; a second ask waits on the first. */
export function startDocker(log: (l: string) => void = () => {}): Promise<DockerState> {
  if (moving && state.phase === "starting") return moving;
  // Said at once, so a look while it checks doesn't read "off" after Start was pressed.
  state = { phase: "starting", engine: state.engine ?? enginesHere()[0] ?? null, since: Date.now() };
  moving = (async () => {
    const now = await probe();
    if (now.phase === "running") return (state = now);
    const engine = enginesHere()[0];
    if (!engine) return (state = { phase: "missing", engine: null, error: missingWords() });
    state = { phase: "starting", engine, since: state.since ?? Date.now() };
    log(`starting Docker (${ENGINE_NAME[engine]}) for a sandbox`);
    let started: { ok: boolean; out: string };
    if (engine === "colima") started = await run(which("colima") ?? "colima", ["start"], 5 * 60_000);
    else if (engine === "orbstack") started = await run(which("orb") ?? "orb", ["start"], 3 * 60_000);
    else if (process.platform === "darwin") started = await run("open", ["-a", "Docker"], 30_000);
    else {
      spawn(DESKTOP_WIN, [], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      started = { ok: true, out: "" };
    }
    const up = started.ok && (await waitUp(engine === "docker-desktop" ? 3 * 60_000 : 60_000));
    if (!up) {
      const why = started.out.trim().split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 240);
      log(`Docker didn't start: ${why || "no answer"}`);
      return (state = { phase: "off", engine, error: `${ENGINE_NAME[engine]} didn't start${why ? `: ${why}` : "."}` });
    }
    log(`Docker is up (${ENGINE_NAME[engine]})`);
    return (state = { phase: "running", engine });
  })().finally(() => (moving = null));
  return moving;
}

/** Stop Docker's engine (only one Friday can stop: Colima, OrbStack, Docker Desktop on a Mac). */
export function stopDocker(): Promise<DockerState> {
  if (moving) return moving;
  state = { ...state, phase: "stopping", since: Date.now() };
  moving = (async () => {
    const was = await probe();
    const engine = was.engine;
    if (!engine || was.phase !== "running") return (state = was);
    state = { phase: "stopping", engine, since: Date.now() };
    if (engine === "colima") await run(which("colima") ?? "colima", ["stop"], 2 * 60_000);
    else if (engine === "orbstack") await run(which("orb") ?? "orb", ["stop"], 60_000);
    else if (process.platform === "darwin") await run("osascript", ["-e", 'quit app "Docker"'], 30_000);
    else return (state = { phase: "running", engine, error: "Quit Docker Desktop from its icon in the taskbar." });
    for (let i = 0; i < 15 && (await docker(["info", "--format", "{{.ServerVersion}}"], 4000)).ok; i++) await new Promise((r) => setTimeout(r, 2000));
    return (state = { phase: "off", engine });
  })().finally(() => (moving = null));
  return moving;
}

export const missingWords = (platform = process.platform) =>
  platform === "darwin"
    ? "Docker isn't installed. Install Colima (brew install colima docker) or Docker Desktop, then turn Sandbox on again."
    : platform === "win32"
      ? "Docker isn't installed. Install Docker Desktop, then turn Sandbox on again."
      : "Docker isn't running. Start it (sudo systemctl start docker), then start the session again.";

/** What to install for Docker here, for the panel's first step: in words, and the command to copy. */
export const installWords = (platform = process.platform): { words: string; command: string } =>
  platform === "darwin"
    ? { words: "Install Colima, a small free Docker, from the terminal (or Docker Desktop if you'd rather).", command: "brew install colima docker" }
    : platform === "win32"
      ? { words: "Install Docker Desktop, then open it once.", command: "winget install Docker.DockerDesktop" }
      : { words: "Install Docker and start it.", command: "sudo apt install docker.io && sudo systemctl start docker" };

/** Docker up for a sandbox, started now if it can be. Why not, in words that say how, when it can't. */
export async function ensureDocker(log: (l: string) => void): Promise<string | null> {
  const now = moving ? await moving : await dockerState();
  if (now.phase === "running") return null;
  if (now.phase === "missing") return missingWords();
  const after = await startDocker(log);
  return after.phase === "running" ? null : (after.error ?? `${after.engine ? ENGINE_NAME[after.engine] : "Docker"} didn't start.`);
}

/**
 * A folder its containers can't see: Colima, as it comes, shares only the home folder (and /tmp/colima), so a folder elsewhere is
 * empty inside (live check, 2026-11-30). Only when its settings still say so (mounts: []); null when every folder is shared.
 */
export async function notShared(engine: DockerEngine | null, dirs: string[]): Promise<string | null> {
  if (engine !== "colima") return null;
  const yaml = await readFile(path.join(homedir(), ".colima", "default", "colima.yaml"), "utf8").catch(() => "");
  if (!/^mounts:\s*\[\]\s*$/m.test(yaml)) return null;
  const home = path.resolve(homedir()) + path.sep;
  return dirs.find((d) => !(path.resolve(d) + path.sep).startsWith(home) && !path.resolve(d).startsWith("/tmp/colima")) ?? null;
}

// ── The image ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface Building {
  tag: string;
  since: number;
  error?: string;
  /** The step it's on, of how many, and in words: from the build's own lines. */
  step?: number;
  of?: number;
  what?: string;
  line?: string;
  done?: Promise<string | null>;
}
let building: Building | null = null;
/** The folder's image (imagePlan): whether it's built, how big and when, and whether it's being built now, which step. Null while Docker is down. */
export async function imageState(tag: string): Promise<{ tag: string; built: boolean; size: number; created: string; building: boolean; since?: number; error?: string; step?: number; of?: number; what?: string; line?: string }> {
  const r = await docker(["image", "inspect", tag, "--format", "{{.Size}}|{{.Created}}"], 8000);
  const [size, created] = r.ok ? r.out.trim().split("|") : [];
  const mine = building?.tag === tag ? building : null;
  const going = !!mine && !mine.error;
  if (r.ok) await noteBuilt(tag);
  return {
    tag,
    built: r.ok,
    size: Number(size) || 0,
    created: created ?? "",
    building: going,
    ...(mine ? { since: mine.since, ...(mine.error ? { error: mine.error } : {}) } : {}),
    ...(going && mine.of ? { step: mine.step, of: mine.of, what: mine.what, line: mine.line } : {}),
  };
}

/** Images seen built, by tag: so with Docker off the page still knows the sandbox is ready, and starts Docker when you send. */
const builtFile = () => path.join(sandboxStateDir(), "built.json");
async function knownBuilt(): Promise<string[]> {
  return JSON.parse(await readFile(builtFile(), "utf8").catch(() => "[]")) as string[];
}
async function noteBuilt(tag: string): Promise<void> {
  const all = await knownBuilt();
  if (all.includes(tag)) return;
  await mkdir(path.dirname(builtFile()), { recursive: true });
  await writeFile(builtFile(), JSON.stringify([...all, tag].slice(-40))).catch(() => {});
}

/** A build line's step and what it does, in words: "#7 [4/9] RUN npm install -g @openai/codex" (BuildKit) or "Step 4/9 : RUN …". */
export function buildStep(line: string, tools: EngineTool[] = []): { step: number; of: number; what: string; line: string } | null {
  const m = line.match(/^#\d+ \[(?:[\w.-]+ )?(\d+)\/(\d+)\] (.+)$/) ?? line.match(/^Step (\d+)\/(\d+) : (.+)$/);
  if (!m) return null;
  const cmd = m[3]!.trim();
  const body = cmd.replace(/^RUN\s+/, "");
  const tool = tools.find((t) => body.includes(installLine(t)) || body.includes(installLine(t).replace(/^npm install -g /, "")));
  const what = /^FROM\b/.test(cmd) ? "Getting the base image" : tool ? `Installing ${TOOL_INFO[tool].name}` : /apt-get/.test(body) ? "Installing system packages" : /ln -sf|chmod|mkdir/.test(body) ? "Finishing up" : "Building";
  return { step: Number(m[1]), of: Number(m[2]), what, line: body.length > 90 ? `${body.slice(0, 89)}…` : body };
}

/**
 * Build a folder's image now, in the background (imageState says how it goes): with its tools as picked. `fresh` rebuilds it from
 * scratch, so its tools are the latest ("Get the latest tools"). One build at a time: a send that needs it waits on the same one
 * (readyImage), so the page counts it either way. Answers why it didn't build, or null.
 */
export function buildImage(plan: ImagePlan, fresh = false, tools: EngineTool[] = []): Promise<string | null> {
  if (building && !building.error && building.done) return building.tag === plan.tag ? building.done : building.done.then(() => buildImage(plan, fresh, tools));
  const me: Building = { tag: plan.tag, since: Date.now() };
  building = me;
  let rest = "";
  const onData = (chunk: string) => {
    const lines = (rest + chunk).split(/\r?\n/);
    rest = lines.pop() ?? "";
    for (const l of lines) {
      const st = buildStep(l.trim(), tools);
      if (st) Object.assign(me, st);
    }
  };
  me.done = (async () => {
    if (plan.base && "dockerfile" in plan.base) {
      me.what = "Building the folder's own image";
      const b = await dockerBuild([...(fresh ? ["--pull", "--no-cache"] : []), "-f", plan.base.dockerfile, "-t", plan.base.tag, plan.base.context]);
      if (!b.ok) return (me.error = `The folder's own image didn't build: ${b.out.trim().split("\n").slice(-2).join(" ").slice(0, 240)}`);
      me.step = me.of = undefined;
    }
    const r = await dockerBuild([...(fresh ? ["--pull", "--no-cache"] : []), "-t", plan.tag, "-"], plan.dockerfile, undefined, onData);
    if (r.ok) {
      if (building === me) building = null;
      return null;
    }
    return (me.error = r.out.trim().split("\n").slice(-2).join(" ").slice(0, 240) || "The build stopped.");
  })();
  return me.done;
}
/** The folder's image there for a sandbox, built now when it isn't (the page counting): why not, or null. */
export async function readyImage(plan: ImagePlan, tools: EngineTool[], log: (l: string) => void): Promise<string | null> {
  if ((await docker(["image", "inspect", plan.tag], 8000)).ok) return null;
  log(`building the sandbox's image (${plan.tag}) with its tools; a few minutes the first time`);
  const why = await buildImage(plan, false, tools);
  return why ? `The sandbox's image couldn't be built: ${why}` : null;
}

/** A Node project's node_modules volume, one per folder: kept from one sandbox to the next, apart from this computer's own. */
export const nodeModulesVolume = (folder: string) => `friday-nm-${createHash("sha256").update(path.resolve(folder)).digest("hex").slice(0, 12)}`;

/**
 * The folder's first command (npm install and the like) run once in a sandbox of its image before a tool starts there: again only
 * when the command or the image changes. Its output's end is logged; one that fails doesn't stop the tool starting.
 */
export async function runFirstOnce(folder: string, image: string, command: string, launch: { command: string; prefix: string[] }, log: (l: string) => void): Promise<void> {
  const mark = path.join(sandboxStateDir(), "first", createHash("sha256").update(`${path.resolve(folder)}|${image}|${command}`).digest("hex").slice(0, 16));
  if (existsSync(mark)) return;
  log(`running the folder's first command in the sandbox: ${command}`);
  const r = await run(dockerBin(), launch.prefix, 15 * 60_000);
  log(r.ok ? `first command done` : `the first command didn't finish: ${r.out.trim().split("\n").slice(-2).join(" ").slice(0, 240)}`);
  if (r.ok) {
    await mkdir(path.dirname(mark), { recursive: true });
    await writeFile(mark, new Date().toISOString());
  }
}

// ── Sign-in ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The names set in sandbox.env, never their values. */
export async function envNames(file = sandboxEnvFile()): Promise<Set<string>> {
  const text = await readFile(file, "utf8").catch(() => "");
  return new Set(text.split(/\r?\n/).flatMap((l) => /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l)?.[1] ?? []));
}
const signedInside = () => path.join(signInHome(), ".friday-signed-in.json");
let insidePending: { tool: EngineTool; before: string[] } | null = null;
/** Tools signed in by Sign in inside: noted once that home changed after its terminal opened. */
async function insideTools(): Promise<EngineTool[]> {
  const kept = JSON.parse(await readFile(signedInside(), "utf8").catch(() => "[]")) as EngineTool[];
  if (insidePending) {
    const now = await readdir(signInHome()).catch(() => [] as string[]);
    if (now.some((n) => n !== ".friday-signed-in.json" && !insidePending!.before.includes(n))) {
      const next = [...new Set([...kept, insidePending.tool])];
      insidePending = null;
      await writeFile(signedInside(), JSON.stringify(next)).catch(() => {});
      return next;
    }
  }
  return kept;
}
/** How a tool signs in, said or not: Codex and Claude Code by this computer's login when there's one to copy, else a token or inside. */
export function howSignIn(s: SandboxSetup, tool: EngineTool): SignIn {
  const said = s.signIn[tool];
  if (said && signInWays(tool).includes(said)) return said;
  if (LOGIN_FILE[tool] && existsSync(path.join(homedir(), LOGIN_FILE[tool]!))) return "login";
  if (tool === "claude" && claudeHere()) return "login";
  return TOKEN_VARS[tool] ? "token" : "inside";
}
/** The ways a tool can sign in inside a sandbox: a token when it takes one, this computer's login when it keeps one in a file, always inside. */
export const signInWays = (tool: EngineTool): SignIn[] => [...(TOKEN_VARS[tool] ? (["token"] as const) : []), ...(LOGIN_FILE[tool] ? (["login"] as const) : []), "inside"];
/** Each tool in the sandbox, how it signs in and whether it can now. */
export async function signIns(s?: SandboxSetup): Promise<{ tool: EngineTool; how: SignIn; ok: boolean; via: "token" | "login" | "inside" | null }[]> {
  const setup = s ?? (await loadSetup());
  const names = await envNames();
  const inside = await insideTools();
  return setup.tools.map((tool) => {
    const how = howSignIn(setup, tool);
    const token = (TOKEN_VARS[tool] ?? []).some((v) => names.has(v));
    // This computer's login: its file copied in, or for Claude Code the token it handed over for sandboxes (loginHere).
    const ok = how === "token" ? token : how === "login" ? (!!LOGIN_FILE[tool] && existsSync(path.join(homedir(), LOGIN_FILE[tool]!))) || (tool === "claude" && token) : inside.includes(tool);
    return { tool, how, ok, via: ok ? how : null };
  });
}
/**
 * A tool's token, pasted on the page, kept in sandbox.env (only this person may read it): its line replaced, every other line as it
 * was. The value is never logged or sent back.
 */
export async function saveToken(tool: EngineTool, value: string): Promise<void> {
  const name = TOKEN_VARS[tool]?.[0];
  if (!name) throw new Error("That tool doesn't take a token in a sandbox: sign it in inside instead.");
  await saveVar(name, value, true);
}
const VAR = /^[A-Za-z_][A-Za-z0-9_]{0,80}$/;
/** A variable for every sandbox, in sandbox.env: its line replaced, or taken away with no value. */
export async function saveVar(name: string, value: string | null, token = false): Promise<void> {
  if (!VAR.test(name)) throw new Error("A variable's name is letters, digits and _, like DATABASE_URL.");
  const v = value?.trim() ?? null;
  if (v !== null && (token ? !/^[\x21-\x7e]{8,600}$/.test(v) : !/^[^\r\n]{0,2000}$/.test(v))) throw new Error(token ? "That doesn't look like a token: paste it on one line, as the tool printed it." : "A value is one line.");
  const file = sandboxEnvFile();
  await mkdir(path.dirname(file), { recursive: true });
  const kept = (await readFile(file, "utf8").catch(() => "")).split(/\r?\n/).filter((l) => l.trim() && !new RegExp(`^\\s*${name}\\s*=`).test(l));
  await writeFile(file, [...kept, ...(v !== null ? [`${name}=${v}`] : []), ""].join("\n"), { mode: 0o600 });
  await chmod(file, 0o600).catch(() => {});
}
/** The variables passed to every sandbox, by name: those in sandbox.env that aren't a tool's token. */
export async function variables(): Promise<string[]> {
  const tokens = new Set(Object.values(TOKEN_VARS).flat());
  return [...(await envNames())].filter((n) => !tokens.has(n));
}

/**
 * Sign a tool in inside a sandbox: a terminal opens running it in the folder's image, its home the one every lane's is started from
 * (signInHome), where the person signs in as the tool asks. Noted as signed in once that home changes.
 */
export async function signInInside(tool: EngineTool, image: string): Promise<{ command: string }> {
  const home = signInHome();
  await mkdir(home, { recursive: true, mode: 0o700 });
  const login = ADAPTERS[tool]?.login ?? [];
  const line = `${[binOf(tool), ...login].join(" ")}; echo; echo "Signed in? You can close this window."; exec sh`;
  const argv = [dockerBin(), "run", "-it", "--rm", "-v", `${home}:/home/friday`, "-e", "HOME=/home/friday", ...(process.platform === "linux" && process.getuid ? ["--user", `${process.getuid()}:${process.getgid?.() ?? process.getuid()}`] : []), "--entrypoint", "sh", image, "-lc", line];
  insidePending = { tool, before: await readdir(home).catch(() => []) };
  const opened = await openInTerminal(argv);
  if (!opened.opened) throw new Error(`Couldn't open a terminal. Run this yourself: ${opened.command}`);
  return { command: opened.command };
}

// ── Claude Code's login on this computer ──────────────────────────────────────────────────────────────────────

/**
 * Claude Code in its sandboxes on this computer's login (Arun, 2026-12-01: "add support for claude computer login too and not just
 * token"). Where Claude Code keeps its login in a file (Linux, Windows: ~/.claude/.credentials.json) that file is copied in
 * (prepareSandbox). On a Mac it is in the Keychain, which Friday never reads (Anthropic's terms; own-plan.ts), and a copy would sign
 * this computer out the first time the copy refreshed it. So Claude Code itself is asked for a sandbox's sign-in: `claude
 * setup-token`, its own way for containers. It opens the browser this computer is signed in on, one click there, and the token it
 * hands back goes to sandbox.env like a pasted one: never logged, shown or answered back.
 */
interface HostLogin {
  tool: EngineTool;
  since: number;
  /** The sign-in page, for when the browser didn't open by itself. */
  url?: string;
  error?: string;
  pty?: Pty;
}
let hostLogin: HostLogin | null = null;
/** Where the installer puts Claude Code, which a GUI app's PATH often misses. */
const claudeDirs = () => [path.join(homedir(), ".local", "bin"), path.join(homedir(), ".claude", "local")];
function claudeHere(): string | null {
  if (binDir()) return which("claude");
  return which("claude") ?? claudeDirs().map((d) => path.join(d, process.platform === "win32" ? "claude.exe" : "claude")).find((p) => existsSync(p)) ?? null;
}
/** The sign-in going on now, or how the last one ended. */
export const loginState = () => (hostLogin ? { tool: hostLogin.tool, since: hostLogin.since, ...(hostLogin.url ? { url: hostLogin.url } : {}), ...(hostLogin.error ? { error: hostLogin.error } : {}), going: !!hostLogin.pty } : null);
/** A terminal's colours and cursor moves, gone: what's left is the text. */
const plain = (s: string) => s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\x1b[()][0-9A-Za-z]|\x1b[=>78]/g, "");
const TOKEN = /sk-ant-oat\d{2}-[A-Za-z0-9_-]{20,}/g;
const SIGN_IN_PAGE = /https:\/\/(?:claude\.ai|claude\.com|console\.anthropic\.com|platform\.claude\.com)\/[^\s"'<>]+/;

/** Starts it: answered at once, and loginState says how it goes. Stop ends one that's waiting. */
export async function loginHere(tool: EngineTool, stop = false): Promise<void> {
  if (stop) {
    hostLogin?.pty?.kill();
    hostLogin = null;
    return;
  }
  if (tool !== "claude") throw new Error("Only Claude Code signs in this way: pick its token or Sign in inside.");
  if (hostLogin?.pty) return;
  const bin = claudeHere();
  if (!bin) throw new Error("Claude Code isn't installed on this computer. Install it, or pick Its token.");
  const spawn = await loadPty(() => {});
  if (!spawn) throw new Error("Couldn't run Claude Code here. Run claude setup-token in a terminal and paste what it gives under Its token.");
  const me: HostLogin = { tool, since: Date.now() };
  hostLogin = me;
  const win = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
  // Wide, so the token Claude Code prints isn't broken over two lines.
  const p = spawn(win ? "cmd.exe" : bin, win ? ["/d", "/c", bin, "setup-token"] : ["setup-token"], { name: "xterm-256color", cols: 400, rows: 50, cwd: homedir(), env: envWithBins() });
  me.pty = p;
  let out = "";
  let found = "";
  let settle: NodeJS.Timeout | undefined;
  const end = async (error?: string) => {
    if (!me.pty) return;
    clearTimeout(settle);
    clearTimeout(limit);
    me.pty = undefined;
    try {
      p.kill();
    } catch {}
    if (found) {
      await saveVar("CLAUDE_CODE_OAUTH_TOKEN", found, true).catch((e: Error) => (me.error = e.message));
      found = "";
      out = "";
      if (hostLogin === me && !me.error) hostLogin = null;
      return;
    }
    out = "";
    if (hostLogin === me) me.error = error ?? "Claude Code didn't sign in. Try again, or pick Its token.";
  };
  // The browser step can wait: five minutes, then it's given up.
  const limit = setTimeout(() => void end("Not signed in: the browser step wasn't finished in 5 minutes. Try again."), 5 * 60_000);
  p.onData((d) => {
    out = (out + d).slice(-64_000);
    const text = plain(out);
    me.url ??= text.match(SIGN_IN_PAGE)?.[0];
    const all = text.match(TOKEN);
    if (all) {
      // The longest seen, a moment after it last grew: it may come in pieces.
      found = all.reduce((a, b) => (b.length > a.length ? b : a), found);
      clearTimeout(settle);
      settle = setTimeout(() => void end(), 1500);
    }
  });
  p.onExit(() => void end());
}

// ── Docker's size ────────────────────────────────────────────────────────────────────────────────────────────────

/** Colima's CPUs, memory and disk, when Colima is the engine. */
export async function resources(): Promise<{ cpus: number; memory: number; disk: number } | null> {
  const bin = which("colima");
  if (!bin) return null;
  const r = await run(bin, ["list", "--json"], 8000);
  const row = r.out.split(/\n/).map((l) => JSON.parse(l.trim() || "null") as { name?: string; cpus?: number; memory?: number; disk?: number } | null).find((x) => x?.name === "default");
  return row ? { cpus: row.cpus ?? 0, memory: Math.round((row.memory ?? 0) / 1024 ** 3), disk: Math.round((row.disk ?? 0) / 1024 ** 3) } : null;
}
/** Colima restarted with more or fewer CPUs and memory: not while a sandbox runs. */
export async function setResources(cpus: number, memory: number): Promise<void> {
  if (![2, 4, 6, 8, 12, 16].includes(cpus) || ![2, 4, 8, 12, 16, 24, 32].includes(memory)) throw new Error("Pick one of the sizes offered.");
  if ((await listSandboxes(true)).some((x) => x.running)) throw new Error("A sandbox is running. Stop it first.");
  const bin = which("colima");
  if (!bin) throw new Error("Only Colima's size is set here. Docker Desktop's is in its own settings.");
  state = { phase: "stopping", engine: "colima", since: Date.now() };
  moving = (async () => {
    await run(bin, ["stop"], 2 * 60_000);
    state = { phase: "starting", engine: "colima", since: Date.now() };
    const r = await run(bin, ["start", "--cpu", String(cpus), "--memory", String(memory)], 5 * 60_000);
    return (state = r.ok && (await waitUp(60_000)) ? { phase: "running", engine: "colima" } : { phase: "off", engine: "colima", error: `Colima didn't start again: ${r.out.trim().split("\n").slice(-1)[0] ?? ""}` });
  })().finally(() => (moving = null));
}

// ── Each lane's sandbox ──────────────────────────────────────────────────────────────────────────────────────────

export interface LaneMeta {
  key: string;
  session: string;
  lane: string;
  tool: EngineTool;
  cwd: string;
  at: number;
}
const lanesDir = () => path.join(sandboxStateDir(), "lanes");
/** A lane's sandbox noted as it starts, so the page can list it with its thread and folder. */
export async function noteLane(hash: string, meta: Omit<LaneMeta, "at">): Promise<void> {
  await mkdir(lanesDir(), { recursive: true, mode: 0o700 });
  await writeFile(path.join(lanesDir(), `${hash}.json`), JSON.stringify({ ...meta, at: Date.now() }), { mode: 0o600 });
}

/** A folder's size in bytes, stopping after 20,000 entries (a lane's home is small; this is for the page's "180 MB"). */
async function sizeOf(dir: string): Promise<number> {
  let total = 0;
  let seen = 0;
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (++seen > 20_000) return;
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else total += (await lstat(p).catch(() => null))?.size ?? 0;
    }
  };
  await walk(dir);
  return total;
}

export interface SandboxRow extends LaneMeta {
  hash: string;
  running: boolean;
  size: number;
  /** While it runs: for how long, and what it takes of the computer now (docker stats, read every few seconds at most). */
  container?: string;
  startedAt?: number;
  cpu?: number;
  memory?: number;
  /** A container of Friday's whose note is gone (its thread deleted, or noted on another install): it can only be stopped. */
  unknown?: boolean;
}
interface Running {
  id: string;
  hash: string;
  startedAt?: number;
}
/** Friday's sandbox containers running now: id, lane and since when. */
async function runningNow(): Promise<Running[]> {
  const ps = await docker(["ps", "--filter", "label=friday.lane", "--format", '{{.ID}}|{{.Label "friday.lane"}}|{{.CreatedAt}}'], 8000);
  if (!ps.ok) return [];
  return ps.out
    .split(/\r?\n/)
    .map((l) => l.trim().split("|"))
    .filter(([id, hash]) => /^[0-9a-f]{6,64}$/.test(id ?? "") && /^[0-9a-f]{16}$/.test(hash ?? ""))
    .map(([id, hash, created]) => {
      // "2026-12-01 18:02:11 +0000 UTC": Date reads it once the zone's name is gone.
      const at = Date.parse((created ?? "").replace(/ [A-Z]{2,5}$/, "").replace(" ", "T").replace(" ", ""));
      return { id: id!, hash: hash!, ...(Number.isFinite(at) ? { startedAt: at } : {}) };
    });
}
/** `docker stats` for the running ones, kept a few seconds: the page asks every second and a half while one runs. */
let statsSeen: { at: number; by: Map<string, { cpu: number; memory: number }> } | null = null;
let statsGoing: Promise<void> | null = null;
/** "1.2GiB / 7.7GiB" or "512MiB / …" in bytes. */
export function memBytes(s: string): number {
  const m = s.trim().match(/^([\d.]+)\s*([KMGT]?i?B)/i);
  if (!m) return 0;
  const unit = m[2]!.toUpperCase().replace("I", "");
  const mult = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 }[unit as "B"] ?? 1;
  return Math.round(Number(m[1]) * mult);
}
function readStats(ids: string[]): Map<string, { cpu: number; memory: number }> {
  if ((!statsSeen || Date.now() - statsSeen.at > 4000) && !statsGoing && ids.length)
    statsGoing = docker(["stats", "--no-stream", "--format", "{{.ID}}|{{.CPUPerc}}|{{.MemUsage}}", ...ids], 15_000)
      .then((r) => {
        const by = new Map<string, { cpu: number; memory: number }>();
        for (const l of r.out.split(/\r?\n/)) {
          const [id, cpu, mem] = l.trim().split("|");
          if (id && cpu) by.set(id.slice(0, 12), { cpu: Number.parseFloat(cpu) || 0, memory: memBytes(mem ?? "") });
        }
        statsSeen = { at: Date.now(), by };
      })
      .finally(() => (statsGoing = null));
  return statsSeen?.by ?? new Map();
}

/** Each lane's sandbox on this computer, running ones first then newest, with what the running ones take. */
export async function listSandboxes(up: boolean): Promise<SandboxRow[]> {
  const running = up ? await runningNow() : [];
  const stats = readStats(running.map((r) => r.id));
  const live = (hash: string) => {
    const r = running.find((x) => x.hash === hash);
    if (!r) return {};
    const st = stats.get(r.id.slice(0, 12));
    return { container: r.id, ...(r.startedAt ? { startedAt: r.startedAt } : {}), ...(st ? { cpu: st.cpu, memory: st.memory } : {}) };
  };
  const rows: SandboxRow[] = [];
  for (const f of await readdir(lanesDir()).catch(() => [] as string[])) {
    const hash = f.replace(/\.json$/, "");
    if (!/^[0-9a-f]{16}$/.test(hash)) continue;
    const meta = JSON.parse(await readFile(path.join(lanesDir(), f), "utf8").catch(() => "null")) as LaneMeta | null;
    if (!meta) continue;
    rows.push({ ...meta, hash, running: running.some((r) => r.hash === hash), size: await sizeOf(path.join(sandboxStateDir(), "homes", hash)), ...live(hash) });
  }
  for (const r of running)
    if (!rows.some((x) => x.hash === r.hash)) rows.push({ key: "", session: "", lane: "", tool: "claude", cwd: "", at: r.startedAt ?? Date.now(), hash: r.hash, running: true, size: 0, unknown: true, ...live(r.hash) });
  return rows.sort((a, b) => Number(b.running) - Number(a.running) || b.at - a.at);
}

/** Stop a lane's container now: its turn ends there. */
export async function stopSandbox(hash: string): Promise<void> {
  if (!/^[0-9a-f]{16}$/.test(hash)) throw new Error("No such sandbox.");
  const ps = await docker(["ps", "-q", "--filter", `label=friday.lane=${hash}`], 8000);
  for (const id of ps.out.split(/\s+/).filter((x) => /^[0-9a-f]{6,64}$/.test(x))) await docker(["stop", "-t", "3", id], 30_000);
}
/** Every running sandbox stopped. How many. */
export async function stopAll(): Promise<number> {
  const all = await runningNow();
  await Promise.all(all.map((r) => docker(["stop", "-t", "3", r.id], 30_000)));
  return all.length;
}

/** Clear an idle lane's sandbox: its home (the tool's conversation) and files, gone from this computer. */
export async function clearSandbox(hash: string, up: boolean): Promise<void> {
  if (!/^[0-9a-f]{16}$/.test(hash)) throw new Error("No such sandbox.");
  if ((await listSandboxes(up)).some((r) => r.hash === hash && r.running)) throw new Error("It's running. Stop it first.");
  for (const p of [path.join(sandboxStateDir(), "homes", hash), path.join(sandboxStateDir(), "files", hash), path.join(lanesDir(), `${hash}.json`)])
    await rm(p, { recursive: true, force: true });
}
/** Every idle sandbox cleared at once: how many, and what that gave back. */
export async function clearIdle(up: boolean): Promise<{ cleared: number; bytes: number }> {
  const idle = (await listSandboxes(up)).filter((r) => !r.running && !r.unknown);
  for (const r of idle) await clearSandbox(r.hash, up);
  return { cleared: idle.length, bytes: idle.reduce((n, r) => n + r.size, 0) };
}

/** A lane's sandbox from its thread: the newest noted for that session (and lane, when said). */
export async function sandboxOf(session: string, lane?: string): Promise<SandboxRow | undefined> {
  return (await listSandboxes((await dockerState()).phase === "running")).find((r) => r.session === session && (!lane || r.lane === lane));
}

/** A shell inside a running sandbox, in a terminal window: to look around as the tool sees it. */
export async function shellIn(hash: string): Promise<{ command: string }> {
  const r = (await runningNow()).find((x) => x.hash === hash);
  if (!r) throw new Error("It isn't running. A shell opens in a sandbox while its tool works.");
  const opened = await openInTerminal([dockerBin(), "exec", "-it", r.id, "sh", "-c", "command -v bash >/dev/null && exec bash -l || exec sh -l"]);
  if (!opened.opened) throw new Error(`Couldn't open a terminal. Run this yourself: ${opened.command}`);
  return { command: opened.command };
}

/**
 * The sandbox images here that nothing uses now: built for a setup since changed, or a folder gone. Kept: each folder's current
 * image (and its base), and any a container runs on.
 */
export async function oldImages(): Promise<{ tags: string[]; bytes: number }> {
  const ls = await docker(["images", "--format", "{{.Repository}}:{{.Tag}}|{{.Size}}", "--filter", "reference=friday-sandbox*"], 10_000);
  if (!ls.ok) return { tags: [], bytes: 0 };
  const setup = await loadSetup();
  const keep = new Set<string>();
  // Each folder set up, and each a sandbox has worked in: its image as it would be built now.
  const used = new Set(Object.keys(setup.folders));
  for (const f of await readdir(lanesDir()).catch(() => [] as string[])) {
    const meta = JSON.parse(await readFile(path.join(lanesDir(), f), "utf8").catch(() => "null")) as LaneMeta | null;
    if (meta?.cwd) used.add(path.resolve(meta.cwd));
  }
  for (const folder of used) {
    if (!existsSync(folder)) continue;
    const plan = await imagePlan(setup, folder).catch(() => null);
    if (!plan) continue;
    keep.add(plan.tag);
    if (plan.base && "tag" in plan.base) keep.add(plan.base.tag);
  }
  const ps = await docker(["ps", "--format", "{{.Image}}"], 8000);
  for (const img of ps.out.split(/\s+/)) if (img) keep.add(img);
  if (building) keep.add(building.tag);
  const rows = ls.out.split(/\r?\n/).map((l) => l.trim().split("|")).filter(([t]) => t && /^friday-sandbox(-base)?:[0-9a-f]{12}$/.test(t));
  const old = rows.filter(([t]) => !keep.has(t!));
  return { tags: old.map(([t]) => t!), bytes: old.reduce((n, [, size]) => n + memBytes(size ?? ""), 0) };
}
/** Those images removed: what that gave back. */
export async function removeOldImages(): Promise<{ removed: number; bytes: number }> {
  const { tags, bytes } = await oldImages();
  for (const t of tags) await docker(["rmi", t], 60_000);
  return { removed: tags.length, bytes };
}

/** Everything the page's sandbox panel shows, for the folder it's on. */
export async function sandboxStatus(folder?: string) {
  const d = await dockerState();
  const up = d.phase === "running";
  const setup = await loadSetup();
  // No folder picked (Friday makes a new one as the thread starts): the image of a folder with nothing in it, Friday's own.
  const plan = await imagePlan(setup, folder || path.join(sandboxStateDir(), "new-folder")).catch((e: Error) => ({ error: e.message }));
  return {
    docker: { ...d, ...(d.engine ? { engineName: ENGINE_NAME[d.engine] } : {}), ...(d.phase === "missing" ? { install: installWords() } : {}) },
    image: plan && "tag" in plan ? (up ? await imageState(plan.tag) : { tag: plan.tag, built: (await knownBuilt()).includes(plan.tag), size: 0, created: "", building: false, offline: true }) : null,
    variables: await variables(),
    ...(plan && "error" in plan ? { imageError: plan.error } : {}),
    tools: setup.tools,
    // Every tool that can go in, for step 2's Add chips.
    choices: SANDBOXABLE,
    signIns: (await signIns(setup)).map((x) => ({ ...x, ways: signInWays(x.tool) })),
    login: loginState(),
    // The folder's setup, and whether it was looked over and kept (Set up's step 3), with what was found in it.
    ...(folder ? { folder: folderSetup(setup, folder), folderKept: !!setup.folders[path.resolve(folder)], found: detectFolder(folder) } : {}),
    sandboxes: await listSandboxes(up),
    // Sandbox images nothing uses now, for Manage's clean-up (only while Docker runs: it's Docker that knows).
    old: up ? await oldImages() : { tags: [], bytes: 0 },
    canStop: d.engine === "colima" || d.engine === "orbstack" || (d.engine === "docker-desktop" && process.platform === "darwin"),
  };
}

/** What Set up shows: every tool that can go in, and the folder's setup with what it found there. */
export async function setupView(folder?: string) {
  const setup = await loadSetup();
  const si = await signIns(setup);
  return {
    tools: SANDBOXABLE.map((tool) => ({ tool, on: setup.tools.includes(tool), how: howSignIn(setup, tool), ways: signInWays(tool), ok: si.find((x) => x.tool === tool)?.ok ?? false })),
    ...(folder ? { folder: folderSetup(setup, folder), found: detectFolder(folder) } : {}),
    login: loginState(),
    variables: await variables(),
    resources: await resources(),
    engine: (await dockerState()).engine,
  };
}
/** Set up's changes: tools on or off, how one signs in, the folder's setup. */
export async function saveSetupFrom(p: { tools?: unknown; signIn?: unknown; folder?: string; setup?: unknown }): Promise<void> {
  const s = await loadSetup();
  if (Array.isArray(p.tools)) s.tools = (p.tools as EngineTool[]).filter((t) => SANDBOXABLE.includes(t));
  if (p.signIn && typeof p.signIn === "object") for (const [t, v] of Object.entries(p.signIn)) if (SANDBOXABLE.includes(t as EngineTool) && signInWays(t as EngineTool).includes(v as SignIn)) s.signIn[t as EngineTool] = v as SignIn;
  if (p.folder && p.setup && typeof p.setup === "object") s.folders[path.resolve(p.folder)] = cleanFolder(p.setup as Partial<FolderSetup>);
  await saveSetup(s);
}
