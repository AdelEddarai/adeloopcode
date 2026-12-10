// Release as gates against a repository made for the test: its checklist read, each kind of gate checked, approvals kept per
// version, and Tag and publish running its command only after "Release v… now" and a second yes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { linePath, releaseOp } from "../src/runner/release.js";
import type { GateResult } from "../src/release-gates.js";

const scratch = await mkdtemp(path.join(tmpdir(), "friday-release-test-"));
after(() => rm(scratch, { recursive: true, force: true, maxRetries: 5 }));

interface Look {
  version: string;
  source: string;
  results: Record<string, GateResult>;
  said: boolean;
  ready: { ok: boolean; left: string[] };
  notes: { text: string | null; title: string | null };
  places: { label: string; ok: boolean }[];
  running: boolean;
  error?: string;
}
async function until(root: string, done: (l: Look) => boolean): Promise<Look> {
  for (let i = 0; i < 400; i++) {
    const l = (await releaseOp("release.read", { root })) as Look;
    if (done(l)) return l;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("never got there");
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

test("a release's gates: checked in order, approved by hand, and published only after two yeses", async () => {
  const dir = path.join(scratch, "web");
  execFileSync("git", ["init", "-q", dir]);
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "web", version: "1.4.2", devDependencies: { electron: "44.11.6" } }));
  await writeFile(path.join(dir, "package-lock.json"), JSON.stringify({ packages: { "node_modules/electron": { version: "44.11.6" } } }));
  await writeFile(path.join(dir, "NOTES.md"), "# v1.4.3: quieter\n\n- Less text\n");
  await mkdir(path.join(dir, "covers", "1.4.3"), { recursive: true });
  await writeFile(path.join(dir, "covers", "1.4.3", "cover.png"), PNG);
  await mkdir(path.join(dir, ".friday"));
  await writeFile(
    path.join(dir, ".friday", "release.json"),
    JSON.stringify({
      version: { from: "package.json", bump: "patch" },
      notes: "NOTES.md",
      gates: [
        { id: "tests", title: "Unit tests", kind: "command", run: "node -e \"console.log('ℹ pass 14'); console.log('ℹ fail 0')\"" },
        { id: "tmp", title: "Export check", kind: "command", run: "node -e \"require('fs').writeFileSync(process.argv[1] + '/x', '1')\" {tmp}" },
        { id: "notes", title: "Changelog", kind: "file", files: [{ label: "Release notes", path: "NOTES.md", contains: "v{version}" }, { label: "What's new", path: "whats-new.ts", contains: "{version}" }] },
        { id: "electron", title: "Electron pinned", kind: "pinned", package: "electron" },
        { id: "cover", title: "Cover image", kind: "approval", preview: "covers/{version}" },
        { id: "publish", title: "Tag and publish", kind: "locked", run: "node -e \"require('fs').writeFileSync('published.txt', process.argv[1])\" \"{title}\"" },
      ],
    }),
  );
  let l = (await releaseOp("release.read", { root: dir })) as Look;
  assert.equal(l.source, "repo");
  assert.equal(l.version, "1.4.3");
  assert.equal(l.notes.title, "v1.4.3: quieter");
  // Files and pins are read on every look; commands wait to be run; the approval waits on you; publish is locked.
  assert.deepEqual(
    Object.values(l.results).map((r) => [r.id, r.state]),
    [["tests", "wait"], ["tmp", "wait"], ["notes", "fail"], ["electron", "pass"], ["cover", "approve"], ["publish", "locked"]],
  );
  assert.equal(l.results.notes!.detail, "Not yet: What's new");
  assert.deepEqual(l.places, [{ label: "Release notes", ok: true }, { label: "What's new", ok: false }]);
  assert.equal(l.results.electron!.detail, "Electron held at 44.11.6: the package and its lock agree");
  assert.match(l.results.cover!.picture!, /cover\.png$/);
  assert.match(((await releaseOp("release.picture", { root: dir, id: "cover" })) as { url: string }).url, /^data:image\/png;base64,/);

  await releaseOp("release.run", { root: dir });
  l = await until(dir, (x) => !x.running);
  assert.equal(l.results.tests!.state, "pass");
  assert.equal(l.results.tests!.detail, "14 of 14 pass");
  assert.equal(l.results.tmp!.state, "pass");
  await writeFile(path.join(dir, "whats-new.ts"), 'export const v = "1.4.3";\n');
  l = (await releaseOp("release.read", { root: dir })) as Look;
  assert.equal(l.results.notes!.state, "pass");
  assert.deepEqual(l.ready, { ok: false, left: ["Cover image"] });

  // Not yet: the cover isn't approved, and the button names the version it was pressed for.
  await assert.rejects(releaseOp("release.say", { root: dir, version: "1.4.3" }), /Not yet: Cover image/);
  await releaseOp("release.approve", { root: dir, id: "cover" });
  await assert.rejects(releaseOp("release.say", { root: dir, version: "1.4.2" }), /This is v1\.4\.3 now/);
  await assert.rejects(releaseOp("release.publish", { root: dir, version: "1.4.3", confirm: true }), /Say "Release v1\.4\.3 now" first/);
  l = (await releaseOp("release.say", { root: dir, version: "1.4.3" })) as Look;
  assert.equal(l.said, true);
  assert.equal(l.results.publish!.state, "ready");
  assert.ok(!existsSync(path.join(dir, "published.txt")));
  await assert.rejects(releaseOp("release.publish", { root: dir, version: "1.4.3" }), /needs your confirm/);
  await releaseOp("release.publish", { root: dir, version: "1.4.3", confirm: true });
  l = await until(dir, (x) => x.results.publish!.state === "pass" || x.results.publish!.state === "fail");
  assert.equal(l.results.publish!.state, "pass", l.results.publish!.out);
  assert.equal(await readFile(path.join(dir, "published.txt"), "utf8"), "v1.4.3: quieter");
  // Kept in the git folder, per version: none of it shows in the repository's changes.
  assert.ok(existsSync(path.join(dir, ".git", "friday-release.json")));

  // A new version starts closed again.
  l = (await releaseOp("release.version", { root: dir, version: "v1.5.0" })) as Look;
  assert.equal(l.version, "1.5.0");
  assert.equal(l.results.cover!.state, "approve");
  assert.equal(l.results.publish!.state, "locked");
  assert.equal(l.said, false);
});

// On Windows a gate's line runs in Git Bash, which reads a backslash as an escape: the "Export check" gate above got a {tmp}
// folder with every separator gone and failed there (public CI, v0.4.11). sh reads the line the same way, so it shows it here.
test("a Windows folder filled into a gate's line reaches the program whole through Git Bash", { skip: process.platform === "win32" }, () => {
  const tmp = "C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\friday-release-ab12";
  const got = (p: string) => execFileSync("/bin/sh", ["-c", `node -e "process.stdout.write(process.argv[1])" ${p}`], { encoding: "utf8" });
  assert.equal(got(tmp), "C:UsersRUNNER~1AppDataLocalTempfriday-release-ab12", "filled in as it was");
  assert.equal(got(linePath(tmp, "win32")), "C:/Users/RUNNER~1/AppData/Local/Temp/friday-release-ab12");
  assert.equal(linePath("/tmp/friday-release-ab12", "darwin"), "/tmp/friday-release-ab12");
});

test("without a checklist: Friday's default, or Arun's for Friday's own repository; a broken one says why", async () => {
  const plain = path.join(scratch, "plain");
  execFileSync("git", ["init", "-q", plain]);
  await writeFile(path.join(plain, "package.json"), JSON.stringify({ version: "0.1.0" }));
  let l = (await releaseOp("release.read", { root: plain })) as Look & { checklist: { gates: { id: string }[] } };
  assert.equal(l.source, "default");
  assert.equal(l.version, "0.1.1");
  assert.deepEqual(l.checklist.gates.map((g) => g.id), ["types", "tests", "changelog", "look", "publish"]);


  await mkdir(path.join(plain, ".friday"));
  await writeFile(path.join(plain, ".friday", "release.json"), JSON.stringify({ gates: [{ title: "x", kind: "command" }] }));
  l = (await releaseOp("release.read", { root: plain })) as typeof l;
  assert.equal(l.source, "default");
  assert.match(l.error!, /\.friday\/release\.json: "x" is a command gate with nothing to run/);
  // Approvals and commands only for the gates of that kind.
  await assert.rejects(releaseOp("release.approve", { root: plain, id: "tests" }), /isn't one you approve/);
  await assert.rejects(releaseOp("release.run", { root: plain, id: "publish" }), /isn't one Friday checks/);
});
