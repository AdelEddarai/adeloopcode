// A session handed to another person as one file (session-handoff.ts; Arun, 2026-11-28): the work since what both clones share,
// what the agents did, nothing secret or of this computer's, and a pick-up that never touches the folder it's given.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkPickUp,
  cleanRemote,
  makeHandoff,
  pickUpText,
  readHandoff,
  type HandoffBundle,
} from "../src/session-handoff.js";
import type { SessionState } from "../src/session/projection.js";
import type { SessionEvent } from "../src/types.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=T",
      "-c",
      "user.email=t@example.com",
      "-c",
      "init.defaultBranch=main",
      ...args,
    ],
    { cwd, encoding: "utf8" },
  );

async function setUp(t: { after: (f: () => Promise<void>) => void }) {
  const root = await mkdtemp(path.join(tmpdir(), "friday-handoff-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = path.join(root, "origin.git");
  const mine = path.join(root, "mine");
  const theirs = path.join(root, "theirs");
  git(root, "init", "--bare", origin);
  git(root, "clone", origin, mine);
  await writeFile(
    path.join(mine, "auth.ts"),
    "export const login = () => false;\n",
  );
  git(mine, "add", ".");
  git(mine, "commit", "-m", "start");
  git(mine, "push", "origin", "HEAD:main");
  const shared = git(mine, "rev-parse", "HEAD").trim();
  git(root, "clone", origin, theirs);
  // Work here never pushed: a commit, an edit on top, a new file, and a key that must not travel.
  await writeFile(
    path.join(mine, "auth.ts"),
    "export const login = () => true;\n",
  );
  git(mine, "commit", "-am", "fix login");
  await writeFile(
    path.join(mine, "auth.ts"),
    "export const login = (ok: boolean) => ok;\n",
  );
  await writeFile(path.join(mine, "auth.test.ts"), "// the test\n");
  await writeFile(path.join(mine, ".env"), "SECRET=hunter2\n");
  return { root, origin, mine, theirs, shared };
}

const sessionIn = (cwd: string) =>
  ({
    title: "Fix login",
    lastSeq: 3,
    lanes: [],
    options: {},
    members: {},
    laneDrivers: {},
    laneRuns: {},
    engines: {
      main: {
        cwd,
        tool: "claude",
        hostId: "h",
        hostName: "h",
        online: true,
        sinceSeq: 0,
      },
    },
    diffs: {},
    board: {
      fromLane: "main",
      fromName: "Claude Code",
      seq: 1,
      tasks: [
        {
          id: "t1",
          title: "Write the test",
          detail: `In ${cwd}/auth.test.ts`,
          owns: [],
          after: [],
          status: "open",
          rounds: 0,
        },
      ],
    },
  }) as unknown as SessionState;
const said = (cwd: string): SessionEvent[] =>
  [
    {
      seq: 1,
      lane: "main",
      at: 1,
      actor: { id: "me", name: "Me", kind: "human" },
      body: { type: "instruction", text: "Fix the login bug" },
    },
    {
      seq: 2,
      lane: "main",
      at: 2,
      actor: { id: "main", name: "Claude Code", kind: "agent" },
      body: {
        type: "agent.message",
        text: `The bug was in ${cwd}/auth.ts: login always failed. Fixed.`,
        toolCalls: [],
      },
    },
  ] as unknown as SessionEvent[];

test("what leaves: the work since the shared commit, commits and edits and new files, no keys, no folder names, no logins", async (t) => {
  const { mine, origin, shared } = await setUp(t);
  const b = (await makeHandoff(sessionIn(mine), said(mine), {
    from: "Maya",
    note: "Tests still to write.",
  })) as HandoffBundle;
  assert.equal(typeof b, "object");
  assert.equal(b.repo.base, shared);
  assert.equal(b.repo.remote, origin);
  assert.match(b.patch, /\+export const login = \(ok: boolean\) => ok;/);
  assert.match(b.patch, /auth\.test\.ts/);
  assert.doesNotMatch(b.patch, /hunter2/);
  assert.deepEqual(b.left, [{ path: ".env", why: "looks like a secret" }]);
  assert.equal(b.agents.length, 1);
  assert.match(b.agents[0]!.brief, /The bug was in \.\/auth\.ts/);
  assert.ok(
    !JSON.stringify(b).includes(mine),
    "this computer's folder is named in it",
  );
  assert.equal(b.board[0]!.detail, "In ./auth.test.ts");
  assert.equal(
    cleanRemote("https://maya:ghp_secret@github.com/acme/app.git"),
    "https://github.com/acme/app.git",
  );
});

test("nothing to hand over when no agent has said anything", async (t) => {
  const { mine } = await setUp(t);
  assert.match(
    (await makeHandoff(sessionIn(mine), [], { from: "Maya" })) as string,
    /Nothing to hand over/,
  );
});

test("picking up: their clone is checked without being changed, and the agent is told how to bring the work in", async (t) => {
  const { mine, theirs, root } = await setUp(t);
  const b = readHandoff(
    JSON.stringify(
      await makeHandoff(sessionIn(mine), said(mine), { from: "Maya" }),
    ),
  ) as HandoffBundle;
  const before =
    git(theirs, "status", "--porcelain") + git(theirs, "rev-parse", "HEAD");
  const ok = await checkPickUp(b, theirs);
  assert.deepEqual(
    {
      repo: ok.repo,
      sameRemote: ok.sameRemote,
      hasBase: ok.hasBase,
      applies: ok.applies,
    },
    { repo: true, sameRemote: true, hasBase: true, applies: true },
  );
  assert.equal(
    git(theirs, "status", "--porcelain") + git(theirs, "rev-parse", "HEAD"),
    before,
  );
  assert.equal((await checkPickUp(b, root)).repo, false);

  const text = pickUpText(b, "/tmp/x.patch");
  assert.match(
    text,
    new RegExp(
      `git switch -c handoff-${b.repo.base!.slice(0, 8)} ${b.repo.base}`,
    ),
  );
  assert.match(text, /git apply --3way \/tmp\/x\.patch/);
  assert.match(text, /\.env \(looks like a secret\)/);
  assert.match(text, /run the tests/);
  // And the patch does what it says, in their clone.
  await writeFile(path.join(root, "p.patch"), b.patch);
  git(theirs, "apply", "--3way", path.join(root, "p.patch"));
  assert.equal(
    // Git on Windows may check the file out with CRLF line endings (core.autocrlf); the content is what's checked (CI, 2026-11-29).
    (await readFile(path.join(theirs, "auth.ts"), "utf8")).replace(/\r\n/g, "\n"),
    "export const login = (ok: boolean) => ok;\n",
  );
});

test("a handoff file is read carefully: not a commit isn't used as one, a newer Friday's says so", () => {
  const b = readHandoff({
    friday: "handoff",
    version: 1,
    title: "x",
    repo: { base: "abc123; rm -rf ~", remote: "https://u:p@github.com/a/b" },
  }) as HandoffBundle;
  assert.equal(b.repo.base, undefined);
  assert.equal(b.repo.remote, "https://github.com/a/b");
  assert.match(
    readHandoff({ friday: "handoff", version: 9 }) as string,
    /newer Friday/,
  );
  assert.match(readHandoff("nope") as string, /isn't JSON/);
});
