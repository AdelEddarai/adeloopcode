/**
 * How a sandbox is set up (Arun, 2026-12-01: "how am i able to setup coding tools in the sandbox and stuff as well giving the users
 * options", then "Build it" from Friday Work HQ/product/designs/2026-11-30-sessions-plus/sandbox-setup.html): which coding tools
 * its image has and how each signs in, and, for each folder, what the image starts from (Friday's, the repo's dev container or a
 * Dockerfile), what else it installs, and the command run first in a new sandbox. Kept in ~/.friday/sandbox/setup.json; the image
 * is named by a hash of what it is built from, so a change builds a new one and an unchanged setup reuses the last.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ADAPTERS } from "./adapters.js";
import { TOOL_INFO, type EngineTool } from "../types.js";
import { sandboxStateDir } from "./sandbox.js";

export type SignIn = "token" | "login" | "inside";
export type Base = "friday" | "devcontainer" | "dockerfile";
export interface FolderSetup {
  base: Base;
  /** The Dockerfile, relative to the folder, when base is "dockerfile". */
  dockerfile?: string;
  /** Debian packages installed on top. */
  packages: string[];
  /** Run once, first, in a new sandbox for this folder (npm install and the like). */
  first?: string;
}
export interface SandboxSetup {
  tools: EngineTool[];
  signIn: Partial<Record<EngineTool, SignIn>>;
  folders: Record<string, FolderSetup>;
}

/** Where npm is the better way in a container than the tool's own script. */
const NPM: Partial<Record<EngineTool, string>> = { claude: "@anthropic-ai/claude-code" };
/** The tools that can be put in a sandbox: each one Friday runs, with an npm package or a Unix install script. */
export const SANDBOXABLE: EngineTool[] = (Object.keys(TOOL_INFO) as EngineTool[]).filter((t) => t !== "acp" && (TOOL_INFO[t].install.npm || TOOL_INFO[t].install.unix || NPM[t]));
/** A tool's command inside the image. */
export const binOf = (tool: EngineTool) => ADAPTERS[tool]?.bins[0] ?? tool;
/** Its saved login, as a file under the home folder, when it keeps one there (copied in by "This computer's login"). */
export const LOGIN_FILE: Partial<Record<EngineTool, string>> = { claude: ".claude/.credentials.json", codex: ".codex/auth.json" };
/** How each signs in when nobody has said. */
export const defaultSignIn = (tool: EngineTool): SignIn => (tool === "codex" ? "login" : tool === "claude" ? "token" : "inside");

const DEFAULT: SandboxSetup = { tools: ["claude", "codex"], signIn: {}, folders: {} };
const file = () => path.join(sandboxStateDir(), "setup.json");

export async function loadSetup(): Promise<SandboxSetup> {
  const raw = JSON.parse(await readFile(file(), "utf8").catch(() => "null")) as Partial<SandboxSetup> | null;
  if (!raw) return structuredClone(DEFAULT);
  return {
    tools: (raw.tools ?? DEFAULT.tools).filter((t) => SANDBOXABLE.includes(t)),
    signIn: Object.fromEntries(Object.entries(raw.signIn ?? {}).filter(([t, v]) => SANDBOXABLE.includes(t as EngineTool) && ["token", "login", "inside"].includes(v as string))) as SandboxSetup["signIn"],
    folders: raw.folders ?? {},
  };
}
export async function saveSetup(s: SandboxSetup): Promise<void> {
  await mkdir(path.dirname(file()), { recursive: true, mode: 0o700 });
  await writeFile(file(), JSON.stringify(s, null, 2), { mode: 0o600 });
}

const PACKAGE = /^[a-z0-9][a-z0-9.+-]{0,60}$/;
/** A folder's setup checked: a package that isn't a Debian name, a Dockerfile outside the folder or a command on several lines is refused. */
export function cleanFolder(raw: Partial<FolderSetup>): FolderSetup {
  const base: Base = raw.base === "devcontainer" || raw.base === "dockerfile" ? raw.base : "friday";
  const packages = [...new Set((raw.packages ?? []).map((p) => String(p).trim()).filter(Boolean))];
  const bad = packages.find((p) => !PACKAGE.test(p));
  if (bad) throw new Error(`"${bad}" isn't a package name: one word, like python3 or postgresql-client.`);
  const dockerfile = raw.dockerfile ? path.normalize(String(raw.dockerfile)) : undefined;
  if (dockerfile && (path.isAbsolute(dockerfile) || dockerfile.startsWith(".."))) throw new Error("The Dockerfile has to be inside the folder.");
  const first = raw.first ? String(raw.first).trim() : undefined;
  if (first && (/[\r\n]/.test(first) || first.length > 400)) throw new Error("The first command is one line.");
  return { base, packages: packages.slice(0, 40), ...(dockerfile ? { dockerfile } : {}), ...(first ? { first } : {}) };
}

/** What a folder has that its setup can use: a dev container, a Dockerfile of Friday's, and the install command its lockfile suggests. */
export function detectFolder(folder: string): { devcontainer?: string; dockerfile?: string; first?: string; node: boolean } {
  const at = (p: string) => existsSync(path.join(folder, p));
  const devcontainer = [".devcontainer/devcontainer.json", ".devcontainer.json"].find(at);
  const dockerfile = [".friday/sandbox.Dockerfile"].find(at);
  const first = at("pnpm-lock.yaml") ? "corepack enable && pnpm install" : at("yarn.lock") ? "corepack enable && yarn install" : at("bun.lockb") || at("bun.lock") ? "npm install -g bun && bun install" : at("package-lock.json") || at("package.json") ? "npm install" : at("requirements.txt") ? "pip install -r requirements.txt" : at("pyproject.toml") && at("uv.lock") ? "pip install uv && uv sync" : undefined;
  return { ...(devcontainer ? { devcontainer } : {}), ...(dockerfile ? { dockerfile } : {}), ...(first ? { first } : {}), node: at("package.json") };
}

/** A folder's setup: what was saved for it, else what it suggests (Friday's image, its lockfile's install). */
export function folderSetup(s: SandboxSetup, folder: string): FolderSetup {
  const kept = s.folders[path.resolve(folder)];
  if (kept) return kept;
  const d = detectFolder(folder);
  return { base: "friday", packages: [], ...(d.first ? { first: d.first } : {}) };
}

/** A tool's install line in the image: npm where it has a package, its own script otherwise, put under /opt/friday-tools. */
export function installLine(tool: EngineTool): string {
  const npm = NPM[tool] ?? TOOL_INFO[tool].install.npm;
  if (npm) return `npm install -g ${npm}`;
  return `HOME=/opt/friday-tools bash -c ${JSON.stringify(TOOL_INFO[tool].install.unix!)}`;
}

/** The parts of a devcontainer.json the base needs: its image, or its Dockerfile and context. Comments allowed, as VS Code allows. */
export function devcontainerBase(text: string, dir: string): { image: string } | { dockerfile: string; context: string } | null {
  const json = JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s: string | undefined) => s ?? "").replace(/,(\s*[}\]])/g, "$1")) as { image?: string; build?: { dockerfile?: string; context?: string }; dockerFile?: string; context?: string };
  if (json.image) return { image: json.image };
  const df = json.build?.dockerfile ?? json.dockerFile;
  if (!df) return null;
  return { dockerfile: path.resolve(dir, df), context: path.resolve(dir, json.build?.context ?? json.context ?? ".") };
}

export interface ImagePlan {
  /** The image's name: friday-sandbox:<hash of what it is built from>. */
  tag: string;
  dockerfile: string;
  /** Built first, when the image starts from the folder's own: its Dockerfile and context, tagged `tag`-base. */
  base?: { tag: string; dockerfile: string; context: string } | { image: string };
}

/**
 * The image for `folder`: from Friday's (Node 22 and git), the repo's dev container or a Dockerfile, with the tools picked and the
 * packages asked for. One not built from Friday's needs apt (Debian or Ubuntu), and Node is added when it has none.
 */
export async function imagePlan(s: SandboxSetup, folder: string): Promise<ImagePlan> {
  const f = folderSetup(s, folder);
  let base: ImagePlan["base"];
  let baseKey = "friday";
  if (f.base === "devcontainer") {
    const dc = detectFolder(folder).devcontainer;
    if (!dc) throw new Error(`There's no dev container in ${path.basename(folder)}: .devcontainer/devcontainer.json.`);
    const parsed = devcontainerBase(await readFile(path.join(folder, dc), "utf8"), path.dirname(path.join(folder, dc)));
    if (!parsed) throw new Error("Its devcontainer.json names no image or Dockerfile.");
    base = "image" in parsed ? parsed : { tag: "", ...parsed };
    baseKey = "image" in parsed ? parsed.image : await readFile(parsed.dockerfile, "utf8").catch(() => parsed.dockerfile);
  } else if (f.base === "dockerfile") {
    const df = path.join(folder, f.dockerfile ?? ".friday/sandbox.Dockerfile");
    // Said as the project writes its paths (.friday/sandbox.Dockerfile), on Windows too.
    if (!existsSync(df)) throw new Error(`There's no ${path.relative(folder, df).split(path.sep).join("/")} in ${path.basename(folder)}.`);
    base = { tag: "", dockerfile: df, context: folder };
    baseKey = await readFile(df, "utf8");
  }
  const tools = [...s.tools].sort();
  const extra = [...f.packages].sort();
  const own = !!base;
  const lines = [
    own ? `FROM ${"image" in base! ? base!.image : "BASE"}` : "FROM node:22-bookworm-slim",
    "USER root",
    own
      ? `RUN command -v apt-get >/dev/null || { echo "Friday's sandbox needs a Debian or Ubuntu image (apt-get)."; exit 1; }; apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git bash ripgrep openssh-client ${extra.join(" ")} && (command -v npm >/dev/null || (curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs)) && rm -rf /var/lib/apt/lists/*`
      : `RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl bash ripgrep openssh-client ${extra.join(" ")} && rm -rf /var/lib/apt/lists/*`,
    "RUN mkdir -p /opt/friday-tools",
    ...tools.map((t) => `RUN ${installLine(t)}`),
    // Linked where every shell looks: a login shell (sh -l, the first command's and Sign in inside's) resets PATH from /etc/profile.
    "RUN chmod -R a+rX /opt/friday-tools && for f in /opt/friday-tools/.local/bin/* /opt/friday-tools/bin/*; do [ -e \"$f\" ] && ln -sf \"$f\" /usr/local/bin/; done; npm cache clean --force 2>/dev/null; true",
    "ENV PATH=/opt/friday-tools/.local/bin:/opt/friday-tools/bin:$PATH",
    "ENV HOME=/home/friday",
    "RUN mkdir -p /home/friday && chmod 0777 /home/friday",
    "",
  ];
  const hash = createHash("sha256").update(JSON.stringify({ lines, baseKey })).digest("hex").slice(0, 12);
  const tag = `friday-sandbox:${hash}`;
  if (base && !("image" in base)) base = { ...base, tag: `friday-sandbox-base:${hash}` };
  const dockerfile = lines.join("\n").replace(/^FROM BASE$/m, `FROM ${base && !("image" in base) ? base.tag : ""}`);
  return { tag, dockerfile, ...(base ? { base } : {}) };
}
