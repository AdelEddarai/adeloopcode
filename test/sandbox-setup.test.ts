// How a sandbox is set up (runner/sandbox-setup.ts; Arun, 2026-12-01: "setup coding tools in the sandbox ... giving the users
// options"): the image holds the tools picked, built from Friday's, the repo's dev container or a Dockerfile, with packages on top,
// named by what it's built from; a folder's lockfile suggests its first command; a setup that isn't safe to build is refused.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

test("the image holds the tools picked and the packages asked for, and its name changes with them", async () => {
  const { imagePlan, installLine } = await import("../src/runner/sandbox-setup.js");
  const dir = await mkdtemp(path.join(tmpdir(), "friday-setup-"));
  try {
    const base = { tools: ["claude", "codex"] as const, signIn: {}, folders: {} };
    const a = await imagePlan({ ...base, tools: [...base.tools] }, dir);
    assert.match(a.tag, /^friday-sandbox:[0-9a-f]{12}$/);
    assert.match(a.dockerfile, /^FROM node:22-bookworm-slim/);
    assert.match(a.dockerfile, /npm install -g @anthropic-ai\/claude-code/);
    assert.match(a.dockerfile, /npm install -g @openai\/codex/);
    assert.equal((await imagePlan({ ...base, tools: ["codex", "claude"] }, dir)).tag, a.tag, "the same tools in another order: the same image");
    const more = await imagePlan({ ...base, tools: ["claude", "codex", "cursor"], folders: { [path.resolve(dir)]: { base: "friday", packages: ["python3"] } } }, dir);
    assert.notEqual(more.tag, a.tag);
    assert.match(more.dockerfile, /python3/);
    assert.match(installLine("cursor"), /^HOME=\/opt\/friday-tools bash -c "curl .*cursor\.com\/install/, "a tool with only its own script installs under /opt/friday-tools");
    assert.match(more.dockerfile, /ENV PATH=\/opt\/friday-tools\/\.local\/bin/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a dev container or a Dockerfile of the folder's own is the base, and one that isn't there says so", async () => {
  const { imagePlan, devcontainerBase } = await import("../src/runner/sandbox-setup.js");
  const dir = await mkdtemp(path.join(tmpdir(), "friday-setup-"));
  try {
    const s = (base: "devcontainer" | "dockerfile") => ({ tools: ["codex" as const], signIn: {}, folders: { [path.resolve(dir)]: { base, packages: [] } } });
    await assert.rejects(imagePlan(s("devcontainer"), dir), /no dev container/);
    await mkdir(path.join(dir, ".devcontainer"));
    await writeFile(path.join(dir, ".devcontainer", "devcontainer.json"), '{\n  // the team\'s\n  "image": "mcr.microsoft.com/devcontainers/typescript-node:22", /* ok */\n  "features": {},\n}\n');
    const dc = await imagePlan(s("devcontainer"), dir);
    assert.match(dc.dockerfile, /^FROM mcr\.microsoft\.com\/devcontainers\/typescript-node:22/);
    assert.match(dc.dockerfile, /apt-get/, "its own base gets git, curl and Node when it has none");
    // Paths on this computer, in its own spelling (D:\w\edge on Windows).
    const dcDir = path.resolve("/w/edge/.devcontainer");
    assert.deepEqual(devcontainerBase('{"build": {"dockerfile": "Dockerfile", "context": ".."}}', dcDir), { dockerfile: path.join(dcDir, "Dockerfile"), context: path.dirname(dcDir) });
    await assert.rejects(imagePlan(s("dockerfile"), dir), /There's no \.friday\/sandbox\.Dockerfile/);
    await mkdir(path.join(dir, ".friday"));
    await writeFile(path.join(dir, ".friday", "sandbox.Dockerfile"), "FROM ubuntu:24.04\n");
    const df = await imagePlan(s("dockerfile"), dir);
    assert.ok(df.base && "dockerfile" in df.base && df.base.tag.startsWith("friday-sandbox-base:"));
    assert.match(df.dockerfile, new RegExp(`^FROM ${df.base && "tag" in df.base ? df.base.tag : "x"}`));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a folder's lockfile suggests its first command, and a setup that isn't safe is refused", async () => {
  const { cleanFolder, detectFolder } = await import("../src/runner/sandbox-setup.js");
  const dir = await mkdtemp(path.join(tmpdir(), "friday-setup-"));
  try {
    assert.equal(detectFolder(dir).first, undefined);
    await writeFile(path.join(dir, "package.json"), "{}");
    await writeFile(path.join(dir, "pnpm-lock.yaml"), "");
    assert.deepEqual([detectFolder(dir).first, detectFolder(dir).node], ["corepack enable && pnpm install", true]);
    assert.throws(() => cleanFolder({ packages: ["python3; rm -rf /"] }), /isn't a package name/);
    assert.throws(() => cleanFolder({ base: "dockerfile", dockerfile: "../../etc/Dockerfile", packages: [] }), /inside the folder/);
    assert.throws(() => cleanFolder({ packages: [], first: "npm install\nrm -rf ~" }), /one line/);
    assert.deepEqual(cleanFolder({ base: "friday", packages: ["python3", "python3"], first: " npm ci " }), { base: "friday", packages: ["python3"], first: "npm ci" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("each tool's ways to sign in: a token when it takes one, this computer's login when it keeps one, always inside", async () => {
  const { signInWays } = await import("../src/runner/sandbox-manage.js");
  assert.deepEqual(signInWays("claude"), ["token", "login", "inside"]);
  assert.deepEqual(signInWays("cursor"), ["token", "inside"]);
  assert.deepEqual(signInWays("goose"), ["inside"]);
});

test("the launch runs the folder's image and the tool's own command, with a node_modules volume, or a shell line instead", async () => {
  const { sandboxLaunch } = await import("../src/runner/sandbox.js");
  const l = sandboxLaunch({ tool: "cursor", cwd: "/w/edge", home: "/h/x", files: "/h/f", network: true, image: "friday-sandbox:abc", bin: "cursor-agent", volumes: ["friday-nm-1:/w/edge/node_modules"] });
  assert.deepEqual(l.prefix.slice(-2), ["friday-sandbox:abc", "cursor-agent"]);
  assert.ok(l.prefix.join(" ").includes("-v friday-nm-1:/w/edge/node_modules"));
  const r = sandboxLaunch({ tool: "cursor", cwd: "/w/edge", home: "/h/x", network: true, image: "friday-sandbox:abc", run: "npm install" });
  assert.deepEqual(r.prefix.slice(-3), ["friday-sandbox:abc", "-lc", "npm install"]);
  assert.equal(r.prefix[r.prefix.indexOf("--entrypoint") + 1], "sh");
});
