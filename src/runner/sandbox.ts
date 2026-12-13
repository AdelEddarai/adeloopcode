/**
 * A coding tool run in a Docker sandbox (Arun, 2026-11-30, mock 1 in ACode Work HQ/product/designs/2026-11-30-sessions-plus, then
 * "focus on the other 4 stuff"): its session's folders are mounted at the same paths, and nothing else of the computer is. Full
 * access inside a sandbox can't reach the rest of the computer, which makes it the safe way to leave a run alone.
 *
 * - The image: ACode's own (Node, git, ripgrep, Claude Code and Codex), built once from SANDBOX_DOCKERFILE the first time one starts.
 * - A home of its own per lane, under ~/.acode/sandbox/homes, mounted as the tool's home: its conversation is kept from one turn to
 *   the next (each turn is a container of its own, removed when it ends).
 * - Signing in: the tool's own token, never this computer's keychain. Values come from ~/.acode/sandbox.env (KEY=value lines, read
 *   by Docker itself with --env-file, so no value is ever on a command line), or the tool's saved login file is copied into the
 *   lane's home (Codex's auth.json, Claude Code's .credentials.json where it keeps one).
 * - Not inside yet: ACode's own MCP server and the tool's hooks (they post to this runner on 127.0.0.1, which a container can't
 *   reach), so a sandboxed agent doesn't talk to the session's other agents.
 */
import { acodeHome } from "../home-dir.js";
import { createHash } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { chmod, copyFile, cp, mkdir, readdir, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { TOOL_INFO, type EngineTool } from "../types.js";
import { dockerBin } from "./sandbox-manage.js";

export const SANDBOX_IMAGE = "friday-sandbox:1";
/** The tools that run in one: those the image has. */
export const SANDBOX_TOOLS: ReadonlySet<EngineTool> = new Set<EngineTool>(["claude", "codex"]);

export const SANDBOX_DOCKERFILE = `FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates ripgrep openssh-client && rm -rf /var/lib/apt/lists/*
RUN npm install -g @anthropic-ai/claude-code @openai/codex && npm cache clean --force
ENV HOME=/home/friday
RUN mkdir -p /home/friday && chmod 0777 /home/friday
`;

const stateDir = () => process.env.ACODE_STATE_DIR || path.join(acodeHome());
/** Where a sandbox's own sign-in values are kept: KEY=value lines, only this person may read it. */
export const sandboxEnvFile = () => path.join(stateDir(), "sandbox.env");
/** A lane's own name in the sandbox's folders and its container's label: its key, hashed. */
export const laneHash = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);
const keyed = laneHash;
/** Where ACode keeps its sandboxes' homes, files and notes. */
export const sandboxStateDir = () => path.join(stateDir(), "sandbox");
/** A lane's home inside its sandbox, kept on this computer between turns. */
export const sandboxHome = (key: string) => path.join(stateDir(), "sandbox", "homes", keyed(key));
/**
 * The files ACode hands a sandboxed lane's tool (its standing note when too long for a command line, a message's attachments), in a
 * folder of its own under the home folder and mounted read-only at the same path: Colima shares only the home folder with its
 * containers, not the temp folder (/var/folders on a Mac), so a file left there was missing inside (live check, 2026-11-30).
 */
export const sandboxFiles = (key: string) => path.join(stateDir(), "sandbox", "files", keyed(key));

/** Its saved login, as a file it reads at start (copied into the lane's home when there is one), relative to its home. */
const LOGIN_FILE: Partial<Record<EngineTool, string>> = { claude: ".claude/.credentials.json", codex: ".codex/auth.json" };
/** The variables a sandbox.env may sign each tool in with: the first is the one a pasted token is kept as. */
export const TOKEN_VARS: Partial<Record<EngineTool, string[]>> = {
  claude: ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"],
  codex: ["OPENAI_API_KEY", "CODEX_API_KEY"],
  cursor: ["CURSOR_API_KEY"],
  copilot: ["GH_TOKEN", "GITHUB_TOKEN"],
  amp: ["AMP_API_KEY"],
  droid: ["FACTORY_API_KEY"],
};
/** A home signed in once by "Sign in inside" (sandbox-manage.ts signInInside): copied into each lane's home as it starts. */
export const signInHome = () => path.join(stateDir(), "sandbox", "signin");

export interface SandboxLaunch {
  command: string;
  prefix: string[];
}

/**
 * How to start `tool` in a sandbox for one turn: `docker run` with the folders, the lane's files folder (its system prompt and
 * attachments, read-only; sandboxFiles), the lane's home and the sign-in file mounted, then the tool's own arguments after it. Pure, for the tests.
 */
export function sandboxLaunch(o: {
  tool: EngineTool;
  cwd: string;
  dirs?: string[];
  home: string;
  files?: string;
  network: boolean;
  envFile?: string | null;
  platform?: NodeJS.Platform;
  uid?: number;
  gid?: number;
  label?: string;
  /** Its lane's hash (laneHash), so the page can stop it. */
  lane?: string;
  /** The image (sandbox-setup.ts imagePlan's tag); ACode's first one when not said. */
  image?: string;
  /** The tool's command in the image (sandbox-setup.ts binOf). */
  bin?: string;
  /** Named volumes over paths in its folders, `name:path` (a Node project's node_modules, kept apart from this computer's). */
  volumes?: string[];
  /** A shell line run instead of the tool (the folder's first command). */
  run?: string;
}): SandboxLaunch {
  const platform = o.platform ?? process.platform;
  const mounts = [o.cwd, ...(o.dirs ?? []).filter((d) => d !== o.cwd)].flatMap((d) => ["-v", `${d}:${d}`]);
  return {
    command: "docker",
    prefix: [
      "run",
      "--rm",
      "-i",
      "--init",
      ...(o.label ? ["--label", `friday.sandbox=${o.label}`] : []),
      ...(o.lane ? ["--label", `friday.lane=${o.lane}`] : []),
      ...mounts,
      "-v",
      o.files ? `${o.files}:${o.files}:ro` : `${tmpdir()}:${tmpdir()}:ro`,
      "-v",
      `${o.home}:/home/friday`,
      "-e",
      "HOME=/home/friday",
      // On Linux the folders keep their owner: the tool runs as this person, not as root. Docker Desktop maps it already.
      ...(platform === "linux" && o.uid !== undefined ? ["--user", `${o.uid}:${o.gid ?? o.uid}`] : []),
      ...(o.network ? [] : ["--network", "none"]),
      ...(o.envFile ? ["--env-file", o.envFile] : []),
      ...(o.volumes ?? []).flatMap((v) => ["-v", v]),
      ...(o.run ? ["--entrypoint", "sh"] : []),
      "-w",
      o.cwd,
      o.image ?? SANDBOX_IMAGE,
      ...(o.run ? ["-lc", o.run] : [o.bin ?? o.tool]),
    ],
  };
}

const run = (args: string[], timeout = 20_000) =>
  new Promise<{ ok: boolean; out: string }>((resolve) => {
    execFile(dockerBin(), args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout}${stderr}${err ? ` ${(err as NodeJS.ErrnoException).code ?? ""} ${err.message}` : ""}` }));
  });

/** `docker build`, the Dockerfile on stdin (no context) or a file with its folder; ok, and the end of what it said. */
export function dockerBuild(args: string[], stdin?: string, timeout = 20 * 60_000, onData?: (chunk: string) => void): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    // Plain progress, a line a step, so the page can say which step it's on (BuildKit; the old builder ignores it).
    const c = spawn(dockerBin(), ["build", ...args], { windowsHide: true, env: { ...process.env, BUILDKIT_PROGRESS: "plain" } });
    let out = "";
    const take = (d: Buffer) => ((out = (out + d).slice(-4000)), onData?.(String(d)));
    c.stdout.on("data", take);
    c.stderr.on("data", take);
    const t = setTimeout(() => c.kill(), timeout);
    c.on("close", (code) => (clearTimeout(t), resolve({ ok: code === 0, out })));
    c.on("error", (e) => (clearTimeout(t), resolve({ ok: false, out: e.message })));
    c.stdin.end(stdin ?? "");
  });
}
const lastWords = (out: string) => out.trim().split("\n").slice(-3).join(" ").slice(0, 300);

/**
 * Docker running, and the image here (built now when it isn't: a few minutes the first time). `plan` is the folder's own image
 * (sandbox-setup.ts imagePlan), built on its base when it has one; ACode's first image without. Why not, when it can't be.
 */
export async function sandboxReady(log: (l: string) => void, plan?: { tag: string; dockerfile: string; base?: { tag: string; dockerfile: string; context: string } | { image: string } }): Promise<string | null> {
  const info = await run(["info", "--format", "{{.ServerVersion}}"]);
  if (!info.ok) return /not found|ENOENT/i.test(info.out) ? "Docker isn't installed on this computer. Install Docker Desktop, then start the session again." : "Docker isn't running. Start Docker Desktop, then start the session again.";
  const tag = plan?.tag ?? SANDBOX_IMAGE;
  if ((await run(["image", "inspect", tag])).ok) return null;
  if (plan?.base && "dockerfile" in plan.base) {
    log(`building the folder's own image first (${path.basename(plan.base.dockerfile)})`);
    const b = await dockerBuild(["-f", plan.base.dockerfile, "-t", plan.base.tag, plan.base.context]);
    if (!b.ok) return `The folder's own image couldn't be built: ${lastWords(b.out)}`;
  }
  log(`building the sandbox's image (${tag}) with its tools; this takes a few minutes the first time`);
  const built = await dockerBuild(["-t", tag, "-"], plan?.dockerfile ?? SANDBOX_DOCKERFILE);
  if (!built.ok) return `The sandbox's image couldn't be built: ${lastWords(built.out)}`;
  log(`built ${tag}`);
  return null;
}

/** Names set in sandbox.env, never their values. */
async function envNames(file: string): Promise<Set<string>> {
  const { readFile } = await import("node:fs/promises");
  const text = await readFile(file, "utf8").catch(() => "");
  return new Set(text.split(/\r?\n/).flatMap((l) => (/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l)?.[1] ? [/^\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(l)![1]!] : [])));
}

/**
 * A lane's sandbox home made (only this person may read it), the tool's saved login copied in when it has one, and whether the tool
 * can sign in there at all: its sandbox.env token, or that login. Why not, in words that say how, when it can't.
 */
export async function prepareSandbox(tool: EngineTool, key: string, how?: "token" | "login" | "inside"): Promise<{ home: string; files: string; envFile: string | null } | { error: string }> {
  const home = sandboxHome(key);
  await mkdir(home, { recursive: true, mode: 0o700 });
  const files = sandboxFiles(key);
  await mkdir(files, { recursive: true, mode: 0o700 });
  const envFile = sandboxEnvFile();
  const names = (await stat(envFile).then((s) => s.isFile(), () => false)) ? await envNames(envFile) : new Set<string>();
  const login = how === "token" || how === "inside" ? undefined : LOGIN_FILE[tool];
  let signedIn = (TOKEN_VARS[tool] ?? []).some((v) => names.has(v));
  // Signed in once inside a sandbox (Set up › Sign in inside): that home's files, copied in where this lane has none of its own.
  const inside = signInHome();
  if (how === "inside" && (await readdir(inside).catch(() => [] as string[])).length) {
    await cp(inside, home, { recursive: true, force: false, errorOnExist: false }).catch(() => {});
    signedIn = true;
  }
  if (login) {
    const from = path.join(homedir(), login);
    const to = path.join(home, login);
    if (await stat(from).then((s) => s.isFile(), () => false)) {
      await mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
      await copyFile(from, to).then(() => chmod(to, 0o600)).catch(() => {});
      signedIn = true;
    } else if (await stat(to).then((s) => s.isFile(), () => false)) signedIn = true;
  }
  if (!signedIn && how === "inside") return { error: `${TOOL_INFO[tool].name} isn't signed in inside a sandbox yet. On the new-thread page, Sandbox › Set up › Tools: Sign in inside, then start the session again.` };
  if (!signedIn && tool !== "claude" && tool !== "codex") return { error: `${TOOL_INFO[tool].name} can't sign in inside a sandbox yet. On the new-thread page, Sandbox › Set up › Tools: pick how it signs in.` };
  if (!signedIn && tool === "claude" && how === "login") return { error: "Claude Code isn't signed in for sandboxes yet. On the new-thread page, Sandbox › Set up › Tools: Sign in, next to Claude Code (this computer's login, one click in the browser), then start the session again." };
  if (!signedIn) {
    const how =
      tool === "claude"
        ? "run `claude setup-token`, then put CLAUDE_CODE_OAUTH_TOKEN=<the token> on a line of"
        : "put OPENAI_API_KEY=<your key> on a line of";
    return { error: `${tool === "claude" ? "Claude Code" : "Codex"} signs in with its own token in a sandbox: ${how} ${envFile} (only you can read it), then start the session again.` };
  }
  return { home, files, envFile: names.size ? envFile : null };
}
