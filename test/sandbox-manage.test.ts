// Sandboxes managed from Friday (runner/sandbox-manage.ts; Arun, 2026-11-30: "we need to be able to spin up and manage the
// sandboxes within friday"): Docker found off and started with this computer's engine, then stopped; a tool's token pasted and kept
// in sandbox.env, every other line left as it was; each lane's sandbox listed, stopped and cleared. Stand-in docker and colima here.
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const skip = process.platform === "win32" ? "stand-in shell scripts" : false;
const DOCKER = `#!/bin/sh
S="$(dirname "$0")/state"
case "$1" in
  info) [ -f "$S/up" ] && echo 29.0 && exit 0; echo "Cannot connect to the Docker daemon" >&2; exit 1;;
  context) echo colima;;
  image) [ -f "$S/up" ] && echo "490000000|2026-11-30T10:00:00Z" && exit 0; exit 1;;
  ps) [ -f "$S/running" ] || exit 0; case "$*" in *-q*) cut -d'|' -f1 "$S/running";; *Image*) cat "$S/inuse" 2>/dev/null;; *) while IFS='|' read id h; do echo "$id|$h|2026-12-01 18:00:00 +0000 UTC"; done < "$S/running";; esac; exit 0;;
  stats) [ -f "$S/running" ] && cut -d'|' -f1 "$S/running" | while read id; do echo "$id|34.5%|1.2GiB / 7.7GiB"; done; exit 0;;
  images) [ -f "$S/images" ] && cat "$S/images"; exit 0;;
  rmi) grep -v "^$2|" "$S/images" > "$S/images.n"; mv "$S/images.n" "$S/images";;
  stop) rm -f "$S/running";;
  build) cat > /dev/null;;
esac
exit 0
`;
const COLIMA = `#!/bin/sh
S="$(dirname "$0")/state"
mkdir -p "$S"
case "$1" in start) sleep 1; touch "$S/up";; stop) rm -f "$S/up";; esac
`;

async function stage() {
  const dir = await mkdtemp(path.join(tmpdir(), "friday-sbm-"));
  const bin = path.join(dir, "bin");
  await mkdir(path.join(bin, "state"), { recursive: true });
  await writeFile(path.join(bin, "docker"), DOCKER);
  await writeFile(path.join(bin, "colima"), COLIMA);
  await chmod(path.join(bin, "docker"), 0o755);
  await chmod(path.join(bin, "colima"), 0o755);
  process.env.FRIDAY_SANDBOX_BIN_DIR = bin;
  process.env.FRIDAY_STATE_DIR = path.join(dir, "state");
  return { dir, bin, done: () => (delete process.env.FRIDAY_SANDBOX_BIN_DIR, delete process.env.FRIDAY_STATE_DIR, rm(dir, { recursive: true, force: true })) };
}

test("Docker found off is started with this computer's engine, and stopped again", { skip }, async () => {
  const s = await stage();
  try {
    const m = await import("../src/runner/sandbox-manage.js");
    assert.deepEqual(await m.dockerState(), { phase: "off", engine: "colima" });
    const starting = m.startDocker();
    assert.equal((await m.dockerState()).phase, "starting", "said while it comes up");
    assert.equal((await m.ensureDocker(() => {})), null, "a sandbox start waits on the same start");
    assert.equal((await starting).phase, "running");
    assert.equal((await m.dockerState()).engine, "colima");
    assert.equal((await m.stopDocker()).phase, "off");
  } finally {
    await s.done();
  }
});

test("with no engine at all, a sandbox says how to get one", { skip }, async () => {
  const s = await stage();
  try {
    await rm(path.join(s.bin, "colima"));
    const m = await import("../src/runner/sandbox-manage.js");
    assert.equal((await m.dockerState()).phase, "missing");
    assert.match((await m.ensureDocker(() => {})) ?? "", /isn't (installed|running)/);
    assert.match(m.missingWords("darwin"), /brew install colima docker/);
  } finally {
    await s.done();
  }
});

test("a token pasted is kept in sandbox.env, only by its own name, and a bad one is refused", { skip }, async () => {
  const s = await stage();
  try {
    const m = await import("../src/runner/sandbox-manage.js");
    const { sandboxEnvFile } = await import("../src/runner/sandbox.js");
    await mkdir(path.dirname(sandboxEnvFile()), { recursive: true });
    await writeFile(sandboxEnvFile(), "# mine\nOPENAI_API_KEY=sk-old\nCLAUDE_CODE_OAUTH_TOKEN=old-one\n");
    await m.saveToken("claude", "  sk-ant-oat01-abcdefgh  ");
    const text = await readFile(sandboxEnvFile(), "utf8");
    assert.match(text, /# mine/);
    assert.match(text, /OPENAI_API_KEY=sk-old/);
    assert.equal(text.match(/CLAUDE_CODE_OAUTH_TOKEN=/g)?.length, 1, "replaced, not added twice");
    assert.match(text, /CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-abcdefgh\n/);
    assert.equal(((await stat(sandboxEnvFile())).mode & 0o777).toString(8), "600");
    await assert.rejects(m.saveToken("claude", "two words here"), /one line/);
    await assert.rejects(m.saveToken("goose", "sk-12345678"), /sign it in inside/);
    const si = await m.signIns({ tools: ["claude"], signIn: { claude: "token" }, folders: {} });
    assert.deepEqual(si.find((x) => x.tool === "claude"), { tool: "claude", how: "token", ok: true, via: "token" });
  } finally {
    await s.done();
  }
});

test("each lane's sandbox is listed, stopped while it runs, and cleared once idle", { skip }, async () => {
  const s = await stage();
  try {
    const m = await import("../src/runner/sandbox-manage.js");
    const { laneHash, sandboxHome } = await import("../src/runner/sandbox.js");
    const key = "s1|main|codex";
    const hash = laneHash(key);
    await mkdir(sandboxHome(key), { recursive: true });
    await writeFile(path.join(sandboxHome(key), "history.jsonl"), "x".repeat(2048));
    await m.noteLane(hash, { key, session: "s1", lane: "main", tool: "codex", cwd: "/w/edge" });
    await writeFile(path.join(s.bin, "state", "up"), "");
    await writeFile(path.join(s.bin, "state", "running"), `abcdef123456|${hash}\n`);
    let rows = await m.listSandboxes(true);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0]!.session, rows[0]!.tool, rows[0]!.running, rows[0]!.size >= 2048], ["s1", "codex", true, true]);
    await assert.rejects(m.clearSandbox(hash, true), /Stop it first/);
    await m.stopSandbox(hash);
    rows = await m.listSandboxes(true);
    assert.equal(rows[0]!.running, false);
    await m.clearSandbox(hash, true);
    assert.equal((await m.listSandboxes(true)).length, 0);
    assert.equal(await stat(sandboxHome(key)).then(() => true, () => false), false, "its home is gone");
    await assert.rejects(m.stopSandbox("../etc"), /No such sandbox/);
  } finally {
    await s.done();
  }
});

test("under Colima as it comes, a folder outside the home folder is named, since its containers would see it empty", { skip }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "friday-sbm-home-"));
  const was = process.env.HOME;
  process.env.HOME = dir;
  try {
    const { notShared } = await import("../src/runner/sandbox-manage.js");
    await mkdir(path.join(dir, ".colima", "default"), { recursive: true });
    await writeFile(path.join(dir, ".colima", "default", "colima.yaml"), "cpu: 4\nmounts: []\n");
    assert.equal(await notShared("colima", [path.join(dir, "edge"), "/var/folders/x/edge"]), "/var/folders/x/edge");
    assert.equal(await notShared("colima", [path.join(dir, "edge")]), null);
    assert.equal(await notShared("docker-desktop", ["/var/folders/x/edge"]), null, "Docker Desktop shares /var/folders");
    await writeFile(path.join(dir, ".colima", "default", "colima.yaml"), "mounts:\n  - location: /var/folders\n");
    assert.equal(await notShared("colima", ["/var/folders/x/edge"]), null, "its own mounts: left to it");
  } finally {
    process.env.HOME = was;
    await rm(dir, { recursive: true, force: true });
  }
});

test("variables for every sandbox are kept by name, apart from the tools' tokens, and taken away", { skip }, async () => {
  const s = await stage();
  try {
    const m = await import("../src/runner/sandbox-manage.js");
    await m.saveToken("claude", "sk-ant-oat01-abcdefgh");
    await m.saveVar("DATABASE_URL", "postgres://localhost/edge");
    assert.deepEqual(await m.variables(), ["DATABASE_URL"]);
    await assert.rejects(m.saveVar("bad name", "x"), /letters, digits/);
    await assert.rejects(m.saveVar("X", "two\nlines"), /one line/);
    await m.saveVar("DATABASE_URL", null);
    assert.deepEqual(await m.variables(), []);
  } finally {
    await s.done();
  }
});

test("a folder's first command runs once in its sandbox, and again only when it changes", { skip }, async () => {
  const s = await stage();
  try {
    await writeFile(path.join(s.bin, "docker"), `#!/bin/sh\necho "$@" >> "$(dirname "$0")/state/runs"\nexit 0\n`);
    const m = await import("../src/runner/sandbox-manage.js");
    const launch = { command: "docker", prefix: ["run", "--rm", "friday-sandbox:x", "-lc", "npm install"] };
    await m.runFirstOnce("/w/edge", "friday-sandbox:x", "npm install", launch, () => {});
    await m.runFirstOnce("/w/edge", "friday-sandbox:x", "npm install", launch, () => {});
    await m.runFirstOnce("/w/edge", "friday-sandbox:x", "npm ci", launch, () => {});
    const runs = (await readFile(path.join(s.bin, "state", "runs"), "utf8")).trim().split("\n");
    assert.equal(runs.length, 2, "once, then again for the changed command");
    assert.ok(m.nodeModulesVolume("/w/edge").startsWith("friday-nm-") && m.nodeModulesVolume("/w/edge") !== m.nodeModulesVolume("/w/api"));
  } finally {
    await s.done();
  }
});

// Arun, 2026-12-01: "add support for claude computer login too and not just token". Claude Code itself hands a sandbox's sign-in
// over (claude setup-token, its colours and redraws and all), and it is kept like a pasted token; nothing of it is answered back.
const CLAUDE = `#!/bin/sh
[ "$1" = setup-token ] || exit 2
printf '\\033[2J\\033[1mOpening the browser\\033[0m https://claude.ai/oauth/authorize?code=true&client_id=x\\r\\n'
sleep 0.3
printf '\\033[32mYour token:\\033[0m sk-ant-oat01-'
sleep 0.2
printf 'FAKE_stand_in_value_0123456789abcdef\\r\\n'
sleep 0.2
`;
test("this computer's Claude login signs its sandboxes in, the token Claude Code gives kept in sandbox.env", { skip }, async () => {
  const s = await stage();
  try {
    await writeFile(path.join(s.bin, "claude"), CLAUDE);
    await chmod(path.join(s.bin, "claude"), 0o755);
    const m = await import("../src/runner/sandbox-manage.js");
    const { sandboxEnvFile } = await import("../src/runner/sandbox.js");
    const setup = { tools: ["claude" as const], signIn: {}, folders: {} };
    assert.equal(m.howSignIn(setup, "claude"), "login", "Claude Code installed here: its login first");
    assert.equal((await m.signIns(setup))[0]!.ok, false);
    await m.loginHere("claude");
    const st = m.loginState();
    assert.equal(st?.going, true);
    for (let i = 0; i < 50 && m.loginState(); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(m.loginState(), null, "done, and nothing kept to answer back");
    // Split, so the export's key scanner doesn't take a stand-in for a real one.
    const fake = ["sk", "ant", "oat01", "FAKE_stand_in_value_0123456789abcdef"].join("-");
    assert.ok((await readFile(sandboxEnvFile(), "utf8")).split("\n").includes(`CLAUDE_CODE_OAUTH_TOKEN=${fake}`));
    assert.deepEqual((await m.signIns(setup))[0], { tool: "claude", how: "login", ok: true, via: "login" });
    await assert.rejects(m.loginHere("codex"), /Only Claude Code/);
  } finally {
    await s.done();
  }
});

test("a Claude sign-in that hands nothing back says so, and can be tried again", { skip }, async () => {
  const s = await stage();
  try {
    await writeFile(path.join(s.bin, "claude"), "#!/bin/sh\necho 'Login cancelled'\nexit 1\n");
    await chmod(path.join(s.bin, "claude"), 0o755);
    const m = await import("../src/runner/sandbox-manage.js");
    await m.loginHere("claude");
    for (let i = 0; i < 50 && m.loginState()?.going; i++) await new Promise((r) => setTimeout(r, 100));
    assert.match(m.loginState()?.error ?? "", /didn't sign in/);
    await m.loginHere("claude", true);
    assert.equal(m.loginState(), null);
  } finally {
    await s.done();
  }
});

// The build's own lines, read for the page's Building step: which step of how many, and in words.
test("a build line says its step and what it does, BuildKit's or the old builder's", async () => {
  const { buildStep } = await import("../src/runner/sandbox-manage.js");
  assert.deepEqual(buildStep("#5 [1/9] FROM docker.io/library/node:22-bookworm-slim"), { step: 1, of: 9, what: "Getting the base image", line: "FROM docker.io/library/node:22-bookworm-slim" });
  assert.equal(buildStep("#9 [6/9] RUN npm install -g @openai/codex", ["codex"])?.what, "Installing Codex");
  assert.equal(buildStep("#9 [stage-1 3/9] RUN apt-get update && apt-get install -y git")?.what, "Installing system packages");
  assert.deepEqual(buildStep("Step 4/9 : RUN npm install -g @anthropic-ai/claude-code", ["claude"])?.what, "Installing Claude Code");
  assert.equal(buildStep("#9 sha256:abc 12.3MB / 40MB"), null);
  assert.equal(buildStep("#9 [6/9] RUN " + "x".repeat(200))?.line.length, 90);
});

// Arun, 2026-12-01: "more QoL features and stuff for managing running dockers, deleting them, etc along with what coding sessions
// are running on a docker sandbox". A running one says since when and what it takes; one whose note is gone still shows, to stop;
// all stopped or every idle one cleared at once; a thread finds its own; old images, nothing uses, removed.
test("running sandboxes say what they take, lost ones show, and they stop, clear and tidy up all at once", { skip }, async () => {
  const s = await stage();
  try {
    const m = await import("../src/runner/sandbox-manage.js");
    const { laneHash, sandboxHome } = await import("../src/runner/sandbox.js");
    const keys = ["s1|main|codex", "s2|main|claude", "s3|main|claude"];
    for (const [i, key] of keys.entries()) {
      await mkdir(sandboxHome(key), { recursive: true });
      await writeFile(path.join(sandboxHome(key), "history.jsonl"), "x".repeat(1024 * (i + 1)));
      await m.noteLane(laneHash(key), { key, session: `s${i + 1}`, lane: "main", tool: i ? "claude" : "codex", cwd: "/w/edge" });
    }
    await writeFile(path.join(s.bin, "state", "up"), "");
    // s1 runs, and so does a container whose note is gone.
    await writeFile(path.join(s.bin, "state", "running"), `abcdef123456|${laneHash(keys[0]!)}\nfedcba654321|00000000000000aa\n`);
    await m.listSandboxes(true);
    await new Promise((r) => setTimeout(r, 300));
    const rows = await m.listSandboxes(true);
    const s1 = rows.find((r) => r.session === "s1")!;
    assert.equal(s1.running, true);
    assert.equal(s1.startedAt, Date.parse("2026-12-01T18:00:00+0000"));
    assert.equal(s1.cpu, 34.5);
    assert.equal(s1.memory, Math.round(1.2 * 1024 ** 3));
    const lost = rows.find((r) => r.unknown)!;
    assert.deepEqual([lost.hash, lost.running], ["00000000000000aa", true]);
    assert.equal(rows.filter((r) => r.running).length, 2, "running ones first");
    assert.equal((await m.sandboxOf("s1", "main"))?.hash, laneHash(keys[0]!));
    assert.equal(await m.sandboxOf("nope"), undefined);
    // Clear idle: s2 and s3 go, s1 runs on, the lost one is left to stop.
    const cleared = await m.clearIdle(true);
    assert.deepEqual([cleared.cleared, cleared.bytes >= 1024 * 5], [2, true]);
    assert.deepEqual((await m.listSandboxes(true)).map((r) => r.session).sort(), ["", "s1"]);
    assert.equal(await m.stopAll(), 2);
    assert.equal((await m.listSandboxes(true)).filter((r) => r.running).length, 0);
    // Old images: the one built for edge's setup now stays; the rest go.
    const { imagePlan, loadSetup } = await import("../src/runner/sandbox-setup.js");
    const edge = path.join(s.dir, "edge");
    await mkdir(edge, { recursive: true });
    await m.noteLane(laneHash("s4|main|claude"), { key: "s4|main|claude", session: "s4", lane: "main", tool: "claude", cwd: edge });
    const now = (await imagePlan(await loadSetup(), edge)).tag;
    await writeFile(path.join(s.bin, "state", "images"), `${now}|1.1GB\nfriday-sandbox:aaaaaaaaaaaa|1.2GB\nfriday-sandbox-base:bbbbbbbbbbbb|300MB\nnode:22|200MB\n`);
    const old = await m.oldImages();
    assert.deepEqual(old.tags.sort(), ["friday-sandbox-base:bbbbbbbbbbbb", "friday-sandbox:aaaaaaaaaaaa"]);
    assert.equal(old.bytes, Math.round(1.2 * 1024 ** 3 + 300 * 1024 ** 2));
    assert.deepEqual(await m.removeOldImages(), { removed: 2, bytes: old.bytes });
    assert.match(await readFile(path.join(s.bin, "state", "images"), "utf8"), new RegExp(`^${now.replace(/[.:]/g, "\\$&")}\\|`));
    assert.equal((await m.oldImages()).tags.length, 0);
  } finally {
    await s.done();
  }
});

test("docker's sizes read as bytes", async () => {
  const { memBytes } = await import("../src/runner/sandbox-manage.js");
  assert.equal(memBytes("512MiB / 7.7GiB"), 512 * 1024 ** 2);
  assert.equal(memBytes("1.5GB"), Math.round(1.5 * 1024 ** 3));
  assert.equal(memBytes("900kB"), 900 * 1024);
  assert.equal(memBytes("0B / 0B"), 0);
  assert.equal(memBytes("--"), 0);
});
