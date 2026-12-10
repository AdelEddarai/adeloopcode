// A crew in one file (crew-bundle.ts; Arun, 2026-11-28, layer 1 of people working together): made on one computer, looked at and
// added on another, never stronger than it would be set up by hand.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/app.js";
import {
  makeBundle,
  planImport,
  readBundle,
  type CrewBundle,
} from "../src/crew-bundle.js";
import { localKV } from "../src/local/kv.js";
import { NO_MODELS } from "../src/local/no-models.js";
import type { SkillView } from "../src/team-skills.js";
import { LEAD, type Workflow } from "../src/team-workflow-model.js";
import type { Teammate, TeammateView } from "../src/teammates.js";

process.env.FRIDAY_MINE = "1";
process.env.FRIDAY_TEAMMATES_DRY = "1";

const mate = (over: Partial<Teammate>): Teammate =>
  ({
    id: "t1",
    name: "Nova",
    role: "Reviews pull requests.",
    tool: "claude",
    folder: "/Users/me/Friday/teammates/Nova",
    lane: "l1",
    created: 1,
    turns: 0,
    minutes: 0,
    ...over,
  }) as Teammate;
const flow = (over: Partial<Workflow>): Workflow => ({
  id: "f1",
  name: "Review",
  on: true,
  room: "r-private",
  trigger: { kind: "webhook", secret: "s3cret" },
  steps: [
    { id: "a", mate: "t1", does: "Review the diff.", owns: [], col: 0 },
    { id: "b", mate: LEAD, does: "Merge it.", owns: [], col: 1 },
  ],
  outcomes: { brief: true, notify: true, pr: false, then: "" },
  limits: { perDay: 5, skipIfRunning: true },
  created: 1,
  updated: 1,
  ...over,
});

test("what leaves is the crew, not this computer: no folders, accounts, own models, secrets or rooms", () => {
  const b = makeBundle(
    {
      teammates: [
        mate({
          account: "acct-9x",
          machine: "mac-mini",
          projects: ["/Users/me/code/app"],
          model: "own:local:llama",
          checkins: [
            { id: "c1", text: "Stand-up", every: "daily", off: true } as never,
          ],
        }),
        mate({ id: "t2", name: "Kit", tool: "codex", mode: "full" }),
      ],
      workflows: [flow({})],
      skills: [],
    },
    { workflows: ["f1"] },
  );
  const text = JSON.stringify(b);
  for (const leak of [
    "/Users/me",
    "acct-9x",
    "mac-mini",
    "own:",
    "s3cret",
    "r-private",
    '"t1"',
  ])
    assert.ok(!text.includes(leak), `leaked ${leak}`);
  // The workflow brought the teammate it names, and only that one.
  assert.deepEqual(
    b.teammates.map((t) => t.name),
    ["Nova"],
  );
  assert.equal(b.workflows[0]!.steps[0]!.mate, b.teammates[0]!.ref);
  assert.equal(b.workflows[0]!.steps[1]!.mate, LEAD);
  assert.equal(b.teammates[0]!.checkins?.[0]?.text, "Stand-up");
  // Full access isn't something to hand someone else.
  assert.equal(
    makeBundle({
      teammates: [mate({ mode: "full" })],
      workflows: [],
      skills: [],
    }).teammates[0]!.mode,
    undefined,
  );
});

test("a file that isn't a crew, or is from a newer Friday, says so", () => {
  assert.match(readBundle("{nope") as string, /isn't JSON/);
  assert.match(
    readBundle({ friday: "other" }) as string,
    /isn't a Friday crew/,
  );
  assert.match(
    readBundle({
      friday: "crew",
      version: 99,
      teammates: [{ ref: "m1", name: "A", tool: "claude" }],
    }) as string,
    /newer Friday/,
  );
  assert.match(
    readBundle({ friday: "crew", version: 1 }) as string,
    /nothing in it/,
  );
});

test("the look before adding: a name you have is yours, someone's own model is left out, everything arrives off", () => {
  const b = readBundle({
    friday: "crew",
    version: 1,
    name: "Ship crew",
    teammates: [
      { ref: "m1", name: "nova", role: "x", tool: "claude" },
      {
        ref: "m2",
        name: "Kit",
        role: "Writes tests.",
        tool: "codex",
        checkins: [{ text: "Sweep", every: "daily" }],
      },
      { ref: "m3", name: "Loc", role: "y", tool: "friday" },
    ],
    workflows: [
      {
        ref: "w1",
        name: "Ship",
        trigger: { kind: "webhook" },
        steps: [{ id: "a", mate: "m2", does: "Test it.", owns: [], col: 0 }],
        outcomes: {},
        limits: {},
      },
    ],
    skills: [
      { name: "Cut a release", when: "Ready to ship.", steps: "Tag it." },
    ],
  }) as CrewBundle;
  const plan = planImport(b, {
    teammates: [{ name: "Nova" }],
    workflows: [],
    skills: [{ name: "cut a release" }],
    tools: ["claude", "codex"],
  });
  const by = (n: string) => plan.lines.find((l) => l.name === n)!;
  assert.equal(by("nova").does, "use");
  assert.equal(by("Kit").does, "add");
  assert.ok(by("Kit").notes.some((x) => /Asks before it changes/.test(x)));
  assert.ok(by("Kit").notes.some((x) => /turned off/.test(x)));
  assert.equal(by("Loc").does, "skip");
  assert.ok(by("Ship").notes.includes("Arrives turned off."));
  assert.equal(by("Cut a release").does, "skip");
  assert.equal(plan.adds, 2);
});

test("on two computers: a crew made on one is added on the other, its workflow pointing at the new teammates, off", async (t) => {
  const boot = async (name: string) => {
    const home = await mkdtemp(path.join(tmpdir(), `friday-bundle-${name}-`));
    const kv = await localKV(home);
    const app = await createApp({
      port: 0,
      redisUrl: "",
      prefix: "friday:",
      secret: "s",
      driverGraceMs: 15_000,
      llm: NO_MODELS,
      dataDir: path.join(home, "uploads"),
      local: {
        redis: kv.redis,
        sub: kv.sub,
        user: { id: "local", name: "Me" },
      },
      teammatesHome: home,
    });
    t.after(
      async () => (
        await app.close(),
        await kv.close(),
        await rm(home, { recursive: true, force: true })
      ),
    );
    return async <T = Record<string, unknown>>(
      p: string,
      method = "GET",
      json?: unknown,
    ) => {
      const r = await fetch(`${app.url}${p}`, {
        method,
        headers: { "Content-Type": "application/json", "x-friday-local": "1" },
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      });
      return {
        status: r.status,
        body: (await r.json()) as T & { error?: string },
      };
    };
  };
  const a = await boot("a");
  await a("/api/teammates", "POST", {
    name: "Nova",
    tool: "claude",
    role: "Reviews pull requests.",
    mode: "full",
  });
  const kit = (
    await a<{ teammates: TeammateView[] }>("/api/teammates", "POST", {
      name: "Kit",
      tool: "codex",
      role: "Writes tests.",
    })
  ).body.teammates.find((x) => x.name === "Kit")!;
  const wf = await a<{ workflow: Workflow }>("/api/workflows", "POST", {
    name: "Test then ship",
    trigger: { kind: "manual" },
    steps: [
      { id: "a", mate: kit.id, does: "Write the tests.", owns: [], col: 0 },
    ],
  });
  assert.equal(wf.status, 201, wf.body.error);
  const sk = await a("/api/teammates/skills", "POST", {
    name: "Cut a release",
    when: "Ready to ship.",
    steps: "Tag it.",
    for: [kit.id],
  });
  assert.equal(sk.status, 200, sk.body.error);

  const out = await a<{ bundle: CrewBundle }>("/api/teammates/bundle", "POST", {
    name: "Ship crew",
  });
  assert.equal(out.status, 200, out.body.error);
  assert.equal(out.body.bundle.teammates.length, 2);

  const b = await boot("b");
  const look = await b<{ plan: { adds: number } }>(
    "/api/teammates/bundle/preview",
    "POST",
    { bundle: JSON.stringify(out.body.bundle) },
  );
  assert.equal(look.status, 200, look.body.error);
  assert.equal(look.body.plan.adds, 4);
  // Looking adds nothing.
  assert.equal(
    (await b<{ teammates: TeammateView[] }>("/api/teammates")).body.teammates
      .length,
    0,
  );

  const add = await b<{
    teammates: TeammateView[];
    added: Record<string, number>;
    failed: unknown[];
  }>("/api/teammates/bundle/add", "POST", { bundle: out.body.bundle });
  assert.equal(add.status, 200, add.body.error);
  assert.deepEqual(add.body.failed, []);
  assert.deepEqual(add.body.added, { teammates: 2, workflows: 1, skills: 1 });
  const kitB = add.body.teammates.find((x) => x.name === "Kit")!;
  assert.notEqual(
    add.body.teammates.find((x) => x.name === "Nova")!.mode,
    "full",
  );
  const flows = (await b<{ workflows: Workflow[] }>("/api/workflows")).body
    .workflows;
  assert.equal(flows[0]!.on, false);
  assert.equal(flows[0]!.steps[0]!.mate, kitB.id);
  const skills = (await b<{ skills: SkillView[] }>("/api/teammates/skills"))
    .body.skills;
  assert.deepEqual(skills[0]!.for, [kitB.id]);

  // Added again: nothing doubles.
  const again = await b<{ added: Record<string, number> }>(
    "/api/teammates/bundle/add",
    "POST",
    { bundle: out.body.bundle },
  );
  assert.deepEqual(again.body.added, { teammates: 0, workflows: 0, skills: 0 });
});

test("from a project: .friday/friday-crew.json on this computer or on GitHub, and a plain answer when it isn't there", async (t) => {
  const { bundleTextFrom } = await import("../src/crew-bundle-source.js");
  const { mkdir, writeFile } = await import("node:fs/promises");
  const dir = await mkdtemp(path.join(tmpdir(), "friday-bundle-src-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, ".friday"));
  await writeFile(path.join(dir, ".friday", "friday-crew.json"), '{"friday":"crew"}');
  assert.deepEqual(await bundleTextFrom(dir), { text: '{"friday":"crew"}', from: path.join(dir, ".friday", "friday-crew.json") });
  assert.match((await bundleTextFrom(path.join(dir, "nope"))) as string, /There's no friday-crew.json/);

  const asked: string[] = [];
  const github = (async (url: string) => {
    asked.push(url);
    const there = url.endsWith("/HEAD/friday-crew.json");
    return { ok: there, status: there ? 200 : 404, text: async () => '{"friday":"crew"}', json: async () => ({}), headers: { get: () => null } };
  }) as never;
  const got = await bundleTextFrom("github.com/acme/app", github);
  assert.deepEqual(got, { text: '{"friday":"crew"}', from: "acme/app/friday-crew.json" });
  // .friday first, then the top of the repo.
  assert.deepEqual(asked, ["https://raw.githubusercontent.com/acme/app/HEAD/.friday/friday-crew.json", "https://raw.githubusercontent.com/acme/app/HEAD/friday-crew.json"]);
  const missing = (async () => ({ ok: false, status: 404, text: async () => "", json: async () => ({}), headers: { get: () => null } })) as never;
  assert.match((await bundleTextFrom("acme/app", missing)) as string, /There's no friday-crew.json in acme\/app/);
  const private_ = (async () => ({ ok: false, status: 403, text: async () => "", json: async () => ({}), headers: { get: () => null } })) as never;
  assert.match((await bundleTextFrom("acme/app", private_)) as string, /private repository/);
  assert.match((await bundleTextFrom("not a repo at all")) as string, /doesn't look like a GitHub repository/);
});
