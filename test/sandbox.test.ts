// A coding tool run in a Docker sandbox (runner/sandbox.ts; Arun, 2026-11-30, mock 1): the command mounts only its folders, its files
// folder read-only (under the home folder, which Colima shares, unlike the temp folder) and the lane's own home; no network when off; this person's own user on Linux; values only through --env-file,
// never on the command line; and it won't start without a way to sign in, saying how.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

test("the sandbox's docker run mounts its folders and nothing else, and carries no secret on the command line", async () => {
  const { sandboxLaunch, SANDBOX_IMAGE } = await import("../src/runner/sandbox.js");
  const l = sandboxLaunch({ tool: "claude", cwd: "/w/web", dirs: ["/w/api", "/w/web"], home: "/h/abc", files: "/h/files/abc", network: false, envFile: "/h/sandbox.env", platform: "linux", uid: 1000, gid: 1000, label: "s1" });
  assert.equal(l.command, "docker");
  const a = l.prefix;
  assert.deepEqual(a.slice(0, 4), ["run", "--rm", "-i", "--init"]);
  const mounts = a.flatMap((x, i) => (a[i - 1] === "-v" ? [x] : []));
  assert.deepEqual(mounts, ["/w/web:/w/web", "/w/api:/w/api", "/h/files/abc:/h/files/abc:ro", "/h/abc:/home/friday"], "its folders, its files folder read-only and its home, once each");
  assert.ok(a.includes("--network") && a[a.indexOf("--network") + 1] === "none");
  assert.equal(a[a.indexOf("--user") + 1], "1000:1000");
  assert.equal(a[a.indexOf("--env-file") + 1], "/h/sandbox.env");
  assert.equal(a[a.indexOf("-w") + 1], "/w/web");
  assert.deepEqual(a.slice(-2), [SANDBOX_IMAGE, "claude"], "the tool's own arguments follow");
  assert.ok(!a.some((x) => /TOKEN=|KEY=/.test(x)), "no value on the command line");
  const mac = sandboxLaunch({ tool: "codex", cwd: "/w/web", home: "/h/x", network: true, platform: "darwin", uid: 501 });
  assert.ok(!mac.prefix.includes("--network") && !mac.prefix.includes("--user") && !mac.prefix.includes("--env-file"));
  assert.equal(mac.prefix.at(-1), "codex");
});

test("a sandbox won't start without a way to sign in, and says how; with a token in sandbox.env it does, naming none", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "friday-sandbox-"));
  process.env.FRIDAY_STATE_DIR = dir;
  const home = process.env.HOME;
  process.env.HOME = path.join(dir, "home");
  try {
    const { prepareSandbox, sandboxEnvFile } = await import("../src/runner/sandbox.js");
    const none = await prepareSandbox("claude", "s|main|claude");
    assert.ok("error" in none && /claude setup-token/.test(none.error) && none.error.includes(sandboxEnvFile()), JSON.stringify(none));
    await writeFile(sandboxEnvFile(), "# mine\nCLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat-fake\n", { mode: 0o600 });
    const ok = await prepareSandbox("claude", "s|main|claude");
    assert.ok(!("error" in ok), JSON.stringify(ok));
    if (!("error" in ok)) {
      assert.equal(ok.envFile, sandboxEnvFile());
      // Windows keeps who may read a folder in its ACLs, not these mode bits (Node reports 666 there), so they are asked of the rest.
      if (process.platform !== "win32") {
        assert.equal(((await stat(ok.home)).mode & 0o777).toString(8), "700", "only this person can read the lane's home");
        assert.equal(((await stat(ok.files)).mode & 0o777).toString(8), "700", "nor its files folder");
      }
      assert.ok(ok.files.startsWith(dir) && !ok.files.startsWith(tmpdir() + path.sep + "friday-system"), ok.files);
    }
    const codex = await prepareSandbox("codex", "s|main|codex");
    assert.ok("error" in codex && /OPENAI_API_KEY/.test(codex.error));
    assert.match(await readFile(sandboxEnvFile(), "utf8"), /CLAUDE_CODE_OAUTH_TOKEN/, "the file is left as it was");
  } finally {
    process.env.HOME = home;
    delete process.env.FRIDAY_STATE_DIR;
    await rm(dir, { recursive: true, force: true });
  }
});
