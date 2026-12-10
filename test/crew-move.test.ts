// Moving the crew to an always-on computer of your own and back (crew-move.ts, crew-home.ts, spec 24; Arun, 2026-12-08: "I WANT
// TO MAKE CREW SO ADVANCED AND BASICALLY 24/7 READY AGENTS"). Two Fridays' stores side by side, the host's crew routes on a real
// HTTP server: everything of the crew goes and comes back, its paths changed for each computer, a folder mapped or skipped, what
// stands in the way said first, and the crew never running on both.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import RedisMock from "ioredis-mock";
import type { Redis } from "ioredis";
import { CrewHomeKeeper, type MoveJob } from "../src/crew-home.js";
import { crewKeys, isCrewKey, mapPath, movePlan, nextHome, packSnapshot, remapRows, runsHere, unpackSnapshot, type CrewHome, type DumpRow, type HostCheck, type MoveSummary } from "../src/crew-move.js";
import { TeammateStore, type Room, type Teammate } from "../src/teammates.js";
import type { HostView } from "../src/local/hosts.js";

const P = "friday:";

test("which keys are the crew's: its own, and any about its sessions; never where it lives, a runner's lease or who's looking", () => {
  const sids = new Set(["team1", "room1"]);
  for (const k of ["friday:teammates", "friday:teammates:rooms", "friday:teammates:paused", "friday:teammates:skills", "friday:teammates:workflows", "friday:crew:memory", "friday:wake:t1:c1", "friday:{team1}:events", "friday:{room1}:control", "friday:tree:team1", "friday:teammates:workflow-board:room1:3", "friday:gone:{room1}", "friday:selfrun-spent:room1"]) assert.equal(isCrewKey(k, P, sids), true, k);
  for (const k of ["friday:crew:home", "friday:{team1}:runner", "friday:{team1}:runner:lane2", "friday:{team1}:presence", "friday:{other}:events", "friday:teammatesx", "friday:ws:local", "other:teammates", "friday:strengths:local"]) assert.equal(isCrewKey(k, P, sids), false, k);
});

test("paths: the home folder swapped, a mapped folder wins over it, a skipped one is dropped", () => {
  const plan = { fromHome: "/Users/arun", toHome: "/home/arun", map: { "/Users/arun/code/site": "/srv/site", "/Users/arun/code/old": null } as Record<string, string | null> };
  assert.equal(mapPath("/Users/arun/Friday/teammates/Nova", plan), "/home/arun/Friday/teammates/Nova");
  assert.equal(mapPath("/Users/arun/code/site/src", plan), "/srv/site/src");
  assert.equal(mapPath("/Users/arun/code/old", plan), null);
  assert.equal(mapPath("/opt/shared", plan), "/opt/shared");
  assert.equal(mapPath("/Users/arunx/y", plan), "/Users/arunx/y", "only the home folder itself, not a name starting the same");
  const rows: DumpRow[] = [
    { k: `${P}teammates`, t: "hash", v: { t1: JSON.stringify({ id: "t1", name: "Nova", folder: "/Users/arun/Friday/teammates/Nova", projects: ["/Users/arun/code/site", "/Users/arun/code/old"] }) } },
    { k: `${P}teammates:rooms`, t: "hash", v: { r1: JSON.stringify({ id: "r1", sid: "room1", folders: ["/Users/arun/code/old", "/Users/arun/notes"] }) } },
    { k: `${P}{room1}:events`, t: "list", v: [JSON.stringify({ text: "look at /Users/arun/code/site/README.md" })] },
  ];
  const out = remapRows(rows, P, plan);
  const nova = JSON.parse((out[0]!.v as Record<string, string>).t1!);
  assert.equal(nova.folder, "/home/arun/Friday/teammates/Nova");
  assert.deepEqual(nova.projects, ["/srv/site"]);
  assert.deepEqual(JSON.parse((out[1]!.v as Record<string, string>).r1!).folders, ["/home/arun/notes"]);
  assert.match((out[2]!.v as string[])[0]!, /\/srv\/site\/README\.md/);
  // A folder mapped to a place that happens to start with the old home folder is changed once, not swapped again.
  const twice = remapRows([{ k: `${P}{room1}:events`, t: "list", v: ["cd /Users/arun/code/site && ls /Users/arun/x"] }], P, { fromHome: "/Users/arun", toHome: "/home/arun", map: { "/Users/arun/code/site": "/Users/arun/box/site" } });
  assert.deepEqual(twice[0]!.v, ["cd /Users/arun/box/site && ls /home/arun/x"]);
});

test("what stands in the way: a tool missing or signed out there (with the command), folders that aren't there, a crew of its own", () => {
  const s: MoveSummary = { mates: [{ name: "Nova", tool: "claude", folder: "/Users/a/Friday/teammates/Nova", projects: ["/Users/a/code/site"] }, { name: "Ivy", tool: "codex", folder: "/Users/a/Friday/teammates/Ivy", projects: [] }, { name: "Sol", tool: "friday", folder: "/Users/a/F/Sol", projects: [] }, { name: "Max", tool: "cursor", folder: "/x", projects: [] }], rooms: 1, routines: 2, goals: 0, roomFolders: ["/Users/a/notes"] };
  const host: HostCheck = {
    name: "mini",
    platform: "linux",
    home: "/home/a",
    tools: [
      { tool: "claude", name: "Claude Code", installed: true, loggedIn: false, signIn: "claude /login" },
      { tool: "codex", name: "Codex", installed: false, loggedIn: false },
      { tool: "cursor", name: "Cursor", installed: true, loggedIn: null },
    ],
    exists: { "/home/a/code/site": false, "/home/a/notes": true },
    crew: { mates: 2, where: "here" },
  };
  const plan = movePlan(s, host, { ssh: "mini.local", fromHome: "/Users/a" });
  assert.deepEqual(
    plan.tools.map((t) => [t.text, t.command ?? null]),
    [
      ["Claude Code isn't signed in on mini: sign in there first.", "ssh -t mini.local claude /login"],
      ["Codex isn't installed on mini: install it there first.", null],
    ],
  );
  assert.deepEqual(plan.unsure, ["Cursor"]);
  assert.deepEqual(plan.folders, [{ path: "/Users/a/code/site", mates: ["Nova"], suggest: "/home/a/code/site" }]);
  assert.equal(plan.replaces, 2);
  assert.equal(movePlan(s, { ...host, crew: { mates: 2, where: "gone" } }, { ssh: "m", fromHome: "/Users/a" }).replaces, 0, "a crew that moved back from there is no crew of its own");
});

test("the move's steps: only from here, never back to here before the other computer stopped, and a failure puts it back", () => {
  const host = { id: "h1", label: "mini", ssh: "mini" };
  let h: CrewHome = { where: "here" };
  const go = (e: Parameters<typeof nextHome>[1]) => {
    const n = nextHome(h, e);
    if ("error" in n) throw new Error(n.error);
    h = n;
  };
  assert.ok("error" in nextHome(h, { type: "moved", at: 1 }));
  assert.ok("error" in nextHome(h, { type: "back", at: 1 }));
  go({ type: "move", host, id: "m1", wasPaused: false, at: 1 });
  assert.equal(runsHere(h), false, "stopped here before anything starts there");
  go({ type: "move-failed" });
  assert.equal(runsHere(h), true);
  go({ type: "move", host, id: "m2", wasPaused: false, at: 2 });
  go({ type: "moved", at: 3, mates: 2 });
  assert.equal(h.where, "host");
  assert.ok("error" in nextHome(h, { type: "move", host, id: "m3", wasPaused: false, at: 4 }), "can't move twice");
  assert.ok("error" in nextHome(h, { type: "came", from: "x", id: "m9", at: 4 }), "can't take another crew in while its own is away");
  go({ type: "back", at: 5 });
  assert.equal(runsHere(h), false);
  go({ type: "back-failed" });
  assert.equal((h as CrewHome).where, "host");
  go({ type: "back", at: 6 });
  go({ type: "back-done" });
  assert.equal(runsHere(h), true);
  // The host's side: it takes a crew in (runs it), then lets it go (stops) before the laptop runs it.
  let host2: CrewHome = { where: "here" };
  const n1 = nextHome(host2, { type: "came", from: "MacBook", id: "m2", at: 1 });
  assert.ok(!("error" in n1));
  host2 = n1 as CrewHome;
  assert.equal(runsHere(host2), true);
  const n2 = nextHome(host2, { type: "left", to: "MacBook", at: 2 });
  host2 = n2 as CrewHome;
  assert.equal(runsHere(host2), false);
  assert.ok(!("error" in nextHome(host2, { type: "came", from: "MacBook", id: "m3", at: 3 })), "and takes it in again later");
});

// ── two Fridays' crews, side by side ─────────────────────────────────────────────────────────────────────────────────────

interface Side {
  redis: Redis;
  store: TeammateStore;
  keeper: CrewHomeKeeper;
  home: string;
  data: string;
  /** Each pause(on) call, in order, with what both sides' stores said then. */
  log: string[];
  stops: number;
  reaped: string[];
}

let sides = 0;
async function side(name: string, home: string, o: { tools?: { tool: string; name: string; path: string | null; loggedIn: boolean | null }[]; hosts?: () => CrewHomeKeeper; port?: () => number; watch: () => void }): Promise<Side> {
  // Each side its own store: ioredis-mock shares one between instances on the same port.
  const redis = new (RedisMock as unknown as new (o: object) => Redis)({ port: 20_000 + ++sides });
  const store = new TeammateStore(redis, P);
  const data = path.join(home, ".friday");
  await mkdir(data, { recursive: true });
  const s = { redis, store, home, data, log: [] as string[], stops: 0, reaped: [] as string[] } as Side;
  s.keeper = new CrewHomeKeeper({
    redis,
    prefix: P,
    dataDir: data,
    userHome: home,
    platform: "darwin",
    machine: () => name,
    teammates: store,
    pause: async (on) => {
      await store.setPaused(on);
      o.watch();
    },
    stopAll: async () => void s.stops++,
    reap: async (sid) => void s.reaped.push(sid),
    crewNow: async () => ({ mates: (await store.list()).length, working: 0, needs: 0, nextAt: null, active: false, paused: await store.paused() }),
    toolsHere: async () => o.tools ?? [],
    signIn: (t) => (t === "claude" ? "claude /login" : undefined),
    exists: async (p) => existsSync(p),
    hosts: o.port
      ? {
          list: async () => [{ id: "h1", label: "mini", ssh: "mini", port: o.port!(), url: "", link: "up", addedAt: 1 } as HostView],
          call: async (_id, route, c = {}) => fetch(`http://127.0.0.1:${o.port!()}${route}`, { method: c.method ?? (c.body === undefined ? "GET" : "POST"), headers: c.type ? { "content-type": c.type } : {}, ...(c.body !== undefined ? { body: typeof c.body === "string" ? c.body : new Uint8Array(c.body) } : {}) }),
          kick: () => {},
        }
      : null,
  });
  // The store's own pause, as app.ts wraps it: the crew reads as paused wherever it doesn't live.
  const own = store.paused.bind(store);
  store.paused = async () => ((await s.keeper.runsHere()) ? own() : true);
  return s;
}

const readJson = (req: http.IncomingMessage) =>
  new Promise<Record<string, unknown>>((resolve) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      try {
        resolve(JSON.parse(b || "{}"));
      } catch {
        resolve({});
      }
    });
  });

const until = async (job: () => MoveJob | null, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    const j = job();
    if (j?.done) return j;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("the move didn't finish");
};

test("the whole crew moves to the host and runs there, the laptop's copy stops, and it comes back with what happened there", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "fb-move-"));
  const lapHome = path.join(root, "Users", "arun");
  const boxHome = path.join(root, "home", "arun");
  await mkdir(boxHome, { recursive: true });
  // The site the mate works in is on the box too, at another place: mapped. The notes folder isn't: skipped.
  await mkdir(path.join(root, "srv", "site"), { recursive: true });
  let both = false;
  let lap: Side;
  let box: Side;
  const watch = async () => {
    const [a, b] = [lap && (await lap.keeper.runsHere()) && !(await lap.store.paused()), box && (await box.keeper.runsHere()) && !(await box.store.paused())];
    if (a && b) both = true;
  };
  box = await side("mini", boxHome, { tools: [{ tool: "claude", name: "Claude Code", path: "/usr/bin/claude", loggedIn: true }], watch: () => void watch() });
  const server = http.createServer((req, res) => void box.keeper.http(req, res, new URL(req.url ?? "/", "http://x"), readJson).then((done) => done || (res.writeHead(404), res.end())));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  lap = await side("Arun's MacBook Pro", lapHome, { port: () => port, watch: () => void watch() });
  try {
    // The laptop's crew: two mates with memory and knowledge in their folders, a routine and a goal, a room, the Crew room's log, a wake key.
    const folder = (n: string) => path.join(lapHome, "Friday", "teammates", n);
    for (const n of ["Nova", "Ivy"]) {
      await mkdir(path.join(folder(n), "Knowledge"), { recursive: true });
      await writeFile(path.join(folder(n), "MEMORY.md"), `${n} remembers: Arun likes short answers.\n`);
      await writeFile(path.join(folder(n), "Knowledge", "brand.md"), "Cobalt blue.\n");
    }
    await mkdir(path.join(folder("Nova"), "node_modules", "x"), { recursive: true });
    await writeFile(path.join(folder("Nova"), "node_modules", "x", "big.js"), "skip me");
    await mkdir(path.join(lap.data, "artifacts", "a1"), { recursive: true });
    await writeFile(path.join(lap.data, "artifacts", "a1", "doc.md"), "# Launch plan\n");
    const nova = { id: "t1", name: "Nova", role: "Ships the site", tool: "claude", folder: folder("Nova"), projects: [path.join(lapHome, "code", "site")], lane: "nova", created: 1, checkins: [{ id: "c1", text: "check the deploy", every: "day", at: "09:00" }], goals: [{ id: "g1" }], budget: { daily: 5 } } as unknown as Teammate;
    const ivy = { id: "t2", name: "Ivy", role: "Writes", tool: "claude", folder: folder("Ivy"), projects: [], lane: "ivy", created: 2 } as unknown as Teammate;
    await lap.store.put(nova);
    await lap.store.put(ivy);
    await lap.store.setTeam("team1");
    await lap.store.putRoom({ id: "r1", sid: "room1", name: "Launch", lanes: { t1: "nova", t2: "ivy" }, created: 3, folders: [path.join(lapHome, "notes")] } as unknown as Room);
    await lap.redis.rpush(`${P}{team1}:events`, JSON.stringify({ seq: 1, body: { type: "instruction", text: `look in ${lapHome}/code/site` } }), JSON.stringify({ seq: 2, body: { type: "agent.message", text: "done" } }));
    await lap.redis.rpush(`${P}{room1}:events`, JSON.stringify({ seq: 1, body: { type: "chat", text: "room talk" } }));
    await lap.redis.hset(`${P}{room1}:control`, "driver:nova", "x");
    await lap.redis.set(`${P}{room1}:runner`, "lease");
    await lap.redis.set(`${P}wake:t1:c1`, "2026-12-08");
    await lap.redis.set(`${P}crew:memory`, JSON.stringify([{ at: 1 }]));
    await lap.redis.set(`${P}teammates:away`, JSON.stringify({ until: 9, since: 1 }));
    await lap.redis.set(`${P}unrelated`, "stays");

    // Asked first: the folders it works in that aren't on the box.
    const plan = await lap.keeper.plan("h1");
    assert.ok(!("error" in plan), JSON.stringify(plan));
    if ("error" in plan) return;
    assert.deepEqual(plan.tools, []);
    assert.deepEqual(plan.folders.map((f) => f.path).sort(), [path.join(lapHome, "code", "site"), path.join(lapHome, "notes")]);
    assert.equal(plan.summary.mates.length, 2);
    assert.equal(plan.summary.routines, 1);
    // A move that doesn't say where a folder is waits for it.
    const early = lap.keeper.move("h1", {});
    assert.ok(!("error" in early));
    const e1 = await until(() => lap.keeper.job());
    assert.match(e1.error ?? "", /Say where .* is on mini, or skip it\./);
    assert.equal(await lap.keeper.runsHere(), true, "nothing changed");

    const map = { [path.join(lapHome, "code", "site")]: path.join(root, "srv", "site"), [path.join(lapHome, "notes")]: null };
    lap.keeper.move("h1", map);
    const job = await until(() => lap.keeper.job());
    assert.equal(job.error, undefined, job.error);
    assert.deepEqual(job.steps.map((s) => s.state), ["done", "done", "done", "done", "done"]);
    assert.match(job.said ?? "", /^2 mates, 1 room, [\d.]+ MB$/);

    // The laptop: its crew stopped and gated, its home saying where it went.
    assert.equal((await lap.keeper.home()).where, "host");
    assert.equal(await lap.keeper.runsHere(), false);
    assert.equal(await lap.store.paused(), true, "reads as paused to every clock here");
    assert.ok(lap.stops >= 1);
    assert.equal((await lap.keeper.view()).words, "On mini · online");

    // The box: everything of the crew, its paths its own.
    assert.equal(await box.keeper.runsHere(), true);
    assert.equal(await box.store.paused(), false, "running there");
    const mates = await box.store.list();
    assert.deepEqual(mates.map((t) => t.name), ["Nova", "Ivy"]);
    const n2 = mates[0]!;
    assert.equal(n2.folder, path.join(boxHome, "Friday", "teammates", "Nova"));
    assert.deepEqual(n2.projects, [path.join(root, "srv", "site")]);
    assert.deepEqual((n2 as unknown as { budget: unknown }).budget, { daily: 5 });
    assert.equal(n2.checkins?.length, 1);
    assert.deepEqual((await box.store.rooms())[0]!.folders, [], "the skipped folder is off the room");
    assert.equal(await box.store.team(), "team1");
    assert.equal(await readFile(path.join(boxHome, "Friday", "teammates", "Nova", "MEMORY.md"), "utf8"), "Nova remembers: Arun likes short answers.\n");
    assert.equal(await readFile(path.join(boxHome, "Friday", "teammates", "Ivy", "Knowledge", "brand.md"), "utf8"), "Cobalt blue.\n");
    assert.equal(existsSync(path.join(boxHome, "Friday", "teammates", "Nova", "node_modules")), false, "a build's folders stay behind");
    assert.equal(await readFile(path.join(box.data, "artifacts", "a1", "doc.md"), "utf8"), "# Launch plan\n");
    assert.match((await box.redis.lrange(`${P}{team1}:events`, 0, -1))[0]!, new RegExp(`look in ${root}/srv/site`.replace(/[/.]/g, "\\$&")));
    assert.equal(await box.redis.get(`${P}wake:t1:c1`), "2026-12-08");
    assert.equal(await box.redis.get(`${P}crew:memory`), JSON.stringify([{ at: 1 }]));
    assert.equal(await box.redis.get(`${P}teammates:away`), JSON.stringify({ until: 9, since: 1 }));
    assert.equal(await box.redis.get(`${P}{room1}:runner`), null, "a runner's lease isn't carried");
    assert.equal(await box.redis.get(`${P}unrelated`), null, "only the crew's");
    assert.deepEqual(box.reaped.sort(), ["room1", "team1"], "its lanes looked over there");
    // The laptop can't lift the pause meanwhile, nor take another crew in.
    assert.equal(both, false);

    // Work happens on the box: a new line in the Crew room, a mate's memory grows.
    await box.redis.rpush(`${P}{team1}:events`, JSON.stringify({ seq: 3, body: { type: "agent.message", text: `wrote ${boxHome}/Friday/teammates/Nova/plan.md` } }));
    await writeFile(path.join(boxHome, "Friday", "teammates", "Nova", "MEMORY.md"), "Nova remembers: Arun likes short answers.\nThe deploy runs at 9.\n");

    // Back: the box stops first, then the laptop runs it, with what happened there and its own paths.
    lap.keeper.back();
    const back = await until(() => lap.keeper.job());
    assert.equal(back.error, undefined, back.error);
    assert.equal(await lap.keeper.runsHere(), true);
    assert.equal(await lap.store.paused(), false, "running here again");
    assert.equal((await box.keeper.home()).where, "gone");
    assert.equal(await box.keeper.runsHere(), false);
    assert.equal(await box.store.paused(), true, "the box's copy reads as paused");
    const log = await lap.redis.lrange(`${P}{team1}:events`, 0, -1);
    assert.equal(log.length, 3);
    assert.match(log[2]!, new RegExp(`wrote ${lapHome}/Friday/teammates/Nova/plan\\.md`.replace(/\//g, "\\/")));
    assert.match(await readFile(path.join(folder("Nova"), "MEMORY.md"), "utf8"), /The deploy runs at 9\./);
    assert.equal(await lap.redis.get(`${P}unrelated`), "stays");
    assert.deepEqual((await lap.store.list())[0]!.projects, [path.join(lapHome, "code", "site")], "the mapped folder mapped back");
    assert.equal(both, false, "never running on both");
    assert.equal((await lap.keeper.view()).where, "here");

    // A crew can't come back twice, and moving again works.
    assert.ok("error" in lap.keeper.back());
  } finally {
    server.close();
  }
});

test("a move the host refuses leaves the crew running here, as it was; a host that has its own crew needs the person's yes", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "fb-move2-"));
  let box: Side;
  let lap: Side;
  box = await side("mini", path.join(root, "box"), { tools: [{ tool: "claude", name: "Claude Code", path: "/x", loggedIn: true }], watch: () => {} });
  const server = http.createServer((req, res) => void box.keeper.http(req, res, new URL(req.url ?? "/", "http://x"), readJson).then((done) => done || (res.writeHead(404), res.end())));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  lap = await side("Lap", path.join(root, "lap"), { port: () => port, watch: () => {} });
  try {
    await mkdir(path.join(root, "lap", "F", "Nova"), { recursive: true });
    await lap.store.put({ id: "t1", name: "Nova", role: "", tool: "claude", folder: path.join(root, "lap", "F", "Nova"), lane: "nova", created: 1 } as unknown as Teammate);
    await lap.store.setTeam("team1");
    await box.store.put({ id: "b1", name: "Boxy", role: "", tool: "claude", folder: path.join(root, "box", "F", "Boxy"), lane: "boxy", created: 1 } as unknown as Teammate);
    await box.store.setTeam("boxteam");
    const plan = await lap.keeper.plan("h1");
    assert.ok(!("error" in plan) && plan.replaces === 1);
    lap.keeper.move("h1", {});
    const j = await until(() => lap.keeper.job());
    assert.match(j.error ?? "", /mini has a crew of its own \(1\)\. Moving replaces it\./);
    assert.equal(await lap.keeper.runsHere(), true);
    assert.equal(await lap.store.paused(), false);
    // Said yes: the box's own crew is replaced by this one.
    lap.keeper.move("h1", {}, { replace: true });
    const j2 = await until(() => lap.keeper.job());
    assert.equal(j2.error, undefined, j2.error);
    assert.deepEqual((await box.store.list()).map((t) => t.name), ["Nova"]);
    assert.equal(await box.store.team(), "team1");
    assert.equal(await box.redis.exists(`${P}{boxteam}:events`), 0);
    // A page can't drive the host's side: only a program through the tunnel.
    const r = await fetch(`http://127.0.0.1:${port}/api/crew/move/out`, { method: "POST", headers: { origin: "http://evil.example", "content-type": "application/json" }, body: "{}" });
    assert.equal(r.status, 403);
  } finally {
    server.close();
  }
});

test("a snapshot packs and unpacks, and something that isn't one is refused", () => {
  const s = { friday: "crew-move" as const, version: 1, id: "x", from: { name: "a", platform: "darwin", home: "/Users/a" }, made: 1, keys: [], files: [], skipped: [], summary: { mates: [], rooms: 0, routines: 0, goals: 0, roomFolders: [] } };
  assert.deepEqual(unpackSnapshot(packSnapshot(s)), s);
  assert.throws(() => unpackSnapshot(Buffer.from(JSON.stringify({ friday: "crew" }))), /isn't a crew/);
  assert.throws(() => unpackSnapshot(packSnapshot({ ...s, version: 99 })), /newer Friday/);
  void crewKeys;
});
