import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { bump, checkable, DEFAULT_CHECKLIST, exactVersion, fill, FRIDAY_CHECKLIST, globTest, holds, isFridayRepo, notesTitle, parseChecklist, pinnedCheck, readyToPublish, releaseState, words, type GateResult } from "../src/release-gates.js";
import { expandGlobs, runStep } from "../src/runner/step-run.js";

test("a checklist is read, its gates checked, and what's wrong said", () => {
  const list = parseChecklist(
    JSON.stringify({
      name: "web",
      version: { from: "package.json", bump: "minor" },
      gates: [
        { title: "Unit tests", run: "npm test" },
        { title: "Notes written", kind: "file", path: "CHANGELOG.md", contains: "{version}" },
        { id: "look", title: "Looked over", kind: "approval" },
        { title: "Tag and publish", kind: "locked", run: "git tag v{version}" },
      ],
    }),
  );
  assert.deepEqual(
    list.gates.map((g) => [g.id, g.kind]),
    [["unit-tests", "command"], ["notes-written", "file"], ["look", "approval"], ["tag-and-publish", "locked"]],
  );
  assert.deepEqual(list.gates[1]!.files, [{ label: "Notes written", path: "CHANGELOG.md", contains: "{version}" }]);
  assert.deepEqual(list.version, { from: "package.json", bump: "minor" });
  assert.deepEqual(checkable(list).map((g) => g.id), ["unit-tests", "notes-written"]);
  assert.throws(() => parseChecklist({}), /list of gates/);
  assert.throws(() => parseChecklist({ gates: [{ kind: "command" }] }), /no title/);
  assert.throws(() => parseChecklist({ gates: [{ title: "x", kind: "nope" }] }), /no kind/);
  assert.throws(() => parseChecklist({ gates: [{ title: "x", kind: "command" }] }), /nothing to run/);
  assert.throws(() => parseChecklist({ gates: [{ title: "a", kind: "locked" }, { title: "b", kind: "approval" }] }), /goes last/);
  assert.throws(() => parseChecklist({ gates: [{ title: "a", kind: "pinned" }] }), /no package/);
  assert.throws(() => parseChecklist("not json"));
  // Two gates with one title get two ids.
  const twice = parseChecklist({ gates: [{ title: "Check", run: "a" }, { title: "Check", run: "b" }] });
  assert.notEqual(twice.gates[0]!.id, twice.gates[1]!.id);
});

test("the shipped checklists parse: Friday's default and Arun's own", () => {
  assert.equal(DEFAULT_CHECKLIST.gates.at(-1)!.kind, "locked");
  assert.ok(isFridayRepo(JSON.stringify({ scripts: { "oss:publish": "tsx scripts/oss-publish.mts" } }), true));
  assert.ok(!isFridayRepo(JSON.stringify({ scripts: { test: "x" } }), true));
  assert.ok(!isFridayRepo(JSON.stringify({ scripts: { "oss:publish": "x" } }), false));
});

test("versions, words filled in, and what a file must hold", () => {
  assert.equal(bump("0.4.10"), "0.4.11");
  assert.equal(bump("v1.9.3", "minor"), "1.10.0");
  assert.equal(bump("1.2.3", "major"), "2.0.0");
  assert.equal(bump("next", "patch"), "next");
  assert.equal(fill("~/notes/v{version}.md", { version: "0.4.11", home: "/Users/a" }), "/Users/a/notes/v0.4.11.md");
  assert.equal(fill("~\\notes", { version: "1", home: "C:\\Users\\a" }), "C:\\Users\\a\\notes");
  assert.equal(fill('-m "{title}"', { version: "1", home: "/h", title: 'Done "means" $proven' }), '-m "Done means proven"');
  const json = '[\n  {\n    "version": "0.4.11",\n    "date": "2026-12-03"\n  },\n  {\n    "version": "0.4.10"';
  assert.ok(holds(json, { contains: '"version": "{version}"', within: 200 }, "0.4.11", "/h"));
  // At the top, not further down: an older entry with the version doesn't count.
  assert.ok(!holds(json, { contains: '"version": "{version}"', within: 20 }, "0.4.11", "/h"));
  assert.ok(holds("anything", {}, "1", "/h"));
  assert.equal(notesTitle("# v0.4.11: done means proven\n\nEvery run…"), "v0.4.11: done means proven");
  assert.equal(notesTitle("no heading"), null);
});

test("pinned: exact in package.json and the same in the lock", () => {
  const pkg = (v: string) => JSON.stringify({ devDependencies: { electron: v } });
  const lock = (v: string) => JSON.stringify({ packages: { "node_modules/electron": { version: v } } });
  assert.deepEqual(pinnedCheck("electron", pkg("44.11.6"), lock("44.11.6")), { ok: true, detail: "held at 44.11.6: the package and its lock agree" });
  assert.match(pinnedCheck("electron", pkg("^44.11.6"), lock("44.11.6")).detail, /not one exact version/);
  assert.match(pinnedCheck("electron", pkg("44.11.6"), lock("44.12.0")).detail, /the lock has 44\.12\.0/);
  assert.match(pinnedCheck("electron", pkg("44.11.6"), null).detail, /no package-lock/);
  assert.match(pinnedCheck("react", pkg("44.11.6"), lock("44.11.6")).detail, /isn't in package\.json/);
  assert.ok(exactVersion("1.2.3-beta.1"));
  assert.ok(!exactVersion("~1.2"));
});

test("Tag and publish waits for every gate above it; the header says where things stand", () => {
  const list = parseChecklist({
    gates: [
      { id: "tests", title: "Unit tests", kind: "command", run: "npm test" },
      { id: "e2e", title: "End-to-end", kind: "command", run: "npm run e2e" },
      { id: "cover", title: "Cover image", kind: "approval" },
      { id: "publish", title: "Tag and publish", kind: "locked", run: "git tag v{version}" },
    ],
  });
  const all = (state: GateResult["state"]): Record<string, GateResult> => Object.fromEntries(list.gates.map((g) => [g.id, { id: g.id, state: g.kind === "locked" ? "locked" : state }]));
  assert.deepEqual(readyToPublish(list, all("pass")), { ok: true, left: [] });
  const r = all("pass");
  r.cover = { id: "cover", state: "approve" };
  assert.deepEqual(readyToPublish(list, r).left, ["Cover image"]);
  assert.deepEqual(releaseState(list, r), { text: "Waiting on you", tone: "warn" });
  r.e2e = { id: "e2e", state: "run" };
  assert.equal(releaseState(list, r).text, "Checking");
  r.e2e = { id: "e2e", state: "fail" };
  assert.deepEqual(releaseState(list, r), { text: "1 failed", tone: "fail" });
  assert.deepEqual(releaseState(list, all("pass")), { text: "Ready to release", tone: "ok" });
  assert.equal(releaseState(list, {}).text, "Not checked yet");
});

test("globs in a gate's command are expanded the same on every platform, quoted words never", async () => {
  assert.deepEqual(words(`npm run e2e -- "a b" 'c*' e2e/x-*.ts`), [
    { text: "npm", quoted: false },
    { text: "run", quoted: false },
    { text: "e2e", quoted: false },
    { text: "--", quoted: false },
    { text: "a b", quoted: true },
    { text: "c*", quoted: true },
    { text: "e2e/x-*.ts", quoted: false },
  ]);
  assert.ok(globTest("local-*.spec.ts").test("local-land.spec.ts"));
  assert.ok(!globTest("local-*.spec.ts").test("hosted-home.spec.ts"));
  const dir = await mkdtemp(path.join(tmpdir(), "friday-globs-"));
  try {
    await mkdir(path.join(dir, "e2e"));
    for (const f of ["local-b.spec.ts", "local-a.spec.ts", "hosted.spec.ts"]) await writeFile(path.join(dir, "e2e", f), "");
    assert.equal(await expandGlobs(dir, "npm run e2e -- e2e/local-*.spec.ts"), "npm run e2e -- e2e/local-a.spec.ts e2e/local-b.spec.ts");
    assert.equal(await expandGlobs(dir, "echo nothing/*.x"), "echo nothing/*.x");
    assert.equal(await expandGlobs(dir, "npm test"), "npm test");
    // A step runs in the platform's shell, its output kept, its exit code said.
    const ok = await runStep(dir, "node -e \"console.log('ℹ pass 3')\"").done;
    assert.equal(ok.code, 0);
    assert.match(ok.out, /pass 3/);
    const bad = await runStep(dir, "node -e \"process.exit(3)\"").done;
    assert.equal(bad.code, 3);
    // Stopped: it ends, said as stopped.
    const long = runStep(dir, "node -e \"setTimeout(() => {}, 60000)\"");
    setTimeout(() => long.stop(), 200);
    assert.equal((await long.done).stopped, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
