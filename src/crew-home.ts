import type http from "node:http";
import path from "node:path";
import type { Redis } from "ioredis";
import { clockWords, crewInHand, hostDownPush, homeWords, machineWord, type CrewNow } from "./crew-always-on.js";
import {
  clearKeys,
  crewKeys,
  dumpKeys,
  FILES_MAX,
  mapPath,
  movePlan,
  moveId,
  nextHome,
  packFolder,
  packSnapshot,
  remapRows,
  runsHere,
  summarize,
  unpackFiles,
  unpackSnapshot,
  writeRows,
  MOVE_KIND,
  MOVE_VERSION,
  type CrewHome,
  type CrewSnapshot,
  type HomeEvent,
  type HostCheck,
  type HostRef,
  type MoveFile,
  type MovePlan,
} from "./crew-move.js";
import type { HostView } from "./local/hosts.js";
import type { Room, Teammate } from "./teammates.js";

/**
 * Where this computer's crew lives, and moving it (spec 24, wave 1; Arun, 2026-12-08: "I WANT TO MAKE CREW SO ADVANCED AND
 * BASICALLY 24/7 READY AGENTS"): on this computer, or on an always-on computer of the person's own reached over SSH (a host,
 * local/hosts.ts, spec 15), which runs it as a service so it survives reboots there and keeps going with the laptop shut.
 *
 * Both ends are this same Friday. The laptop asks the host what it has (its coding tools and whether they are signed in, the
 * folders the mates work in), stops its own crew, sends it (crew-move.ts), and the host takes it in and starts it; the laptop's
 * Crew page then opens the host's crew. Bringing it back is the same the other way: the host stops and hands it over first.
 * The crew runs only where its home says "here" (runsHere): never on both.
 *
 * Kept in the store beside the crew (`crew:home`), so a restart in the middle of a move comes back knowing where it is.
 */

export interface CrewHomeDeps {
  redis: Redis;
  prefix: string;
  /** Friday's data folder here (FRIDAY_HOME): where the crew's artifacts are. */
  dataDir: string;
  /** The person's home folder here: what the mates' paths are said from. */
  userHome: string;
  platform: NodeJS.Platform;
  /** What this computer is called ("Maya's MacBook Pro"). */
  machine: () => string;
  teammates: { list(): Promise<Teammate[]>; rooms(): Promise<Room[]>; sessions(): Promise<string[]>; paused(): Promise<boolean> };
  /** The whole crew held (true) or let go on (false): its queues, routines and wakes. */
  pause(on: boolean): Promise<void>;
  /** Every turn of the crew's stopped. */
  stopAll(): Promise<unknown>;
  /** A session's lanes looked over: a tool that isn't running here any more said gone (EngineHub.reap). */
  reap(sid: string): Promise<unknown>;
  /** Every mate's tool started here, in the Crew room and each room it's in, as Friday does when it opens (app.ts restored). */
  up?(): Promise<unknown>;
  crewNow(): Promise<CrewNow>;
  /** This computer's coding tools: installed (a path), signed in. */
  toolsHere(): Promise<{ tool: string; name: string; path: string | null; loggedIn: boolean | null }[]>;
  /** The command that signs a tool in ("claude /login"). */
  signIn(tool: string): string | undefined;
  exists(p: string): Promise<boolean>;
  hosts?: {
    list(): Promise<HostView[]>;
    call(id: string, route: string, o?: { method?: string; body?: Buffer | string; type?: string; ms?: number }): Promise<Response | null>;
    kick(id?: string): void;
  } | null;
  /** The phone told, once by its key (local/phone-push.ts PhonePush.done). */
  push?: (once: string, note: { title: string; body: string }) => Promise<unknown>;
  log?: (line: string) => void;
}

export interface MoveStep {
  id: "check" | "stop" | "pack" | "send" | "start" | "open";
  state: "waiting" | "doing" | "done" | "failed";
  text: string;
}

export interface MoveJob {
  id: string;
  kind: "move" | "back";
  host: HostRef;
  steps: MoveStep[];
  done: boolean;
  error?: string;
  /** What went: mates, files, size. */
  said?: string;
}

/** What the Crew page shows of where the crew lives (GET /api/crew/home). */
export interface HomeView {
  where: CrewHome["where"];
  words: string;
  platform: string;
  machine: string;
  host?: HostRef & { link: "up" | "connecting" | "down"; offlineSince: number | null; error?: string };
  since?: number;
  came?: { from: string; at: number };
  to?: string;
  job?: MoveJob | null;
  /** Hosts there are to move to, from Settings › Other computers. */
  hosts: { id: string; label: string; ssh: string; link: "up" | "connecting" | "down" }[];
  /** Hosts can be added here (this computer's own Friday, not a host). */
  canHost: boolean;
}

const bodyOf = (req: http.IncomingMessage, max: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let n = 0;
    req.on("data", (c: Buffer) => {
      n += c.length;
      if (n > max) {
        req.destroy();
        reject(new Error("too big"));
      } else parts.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(parts)));
    req.on("error", reject);
  });

const send = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

export class CrewHomeKeeper {
  private cached: CrewHome | null = null;
  private loading: Promise<CrewHome> | null = null;
  private running: MoveJob | null = null;
  /** The host's outage the phone was told about (its start), so it is said once. */
  private downSaid: number | null = null;
  private downSince: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly d: CrewHomeDeps) {}

  private key = () => `${this.d.prefix}crew:home`;

  async home(): Promise<CrewHome> {
    if (this.cached) return this.cached;
    return (this.loading ??= (async () => {
      const raw = await this.d.redis.get(this.key()).catch(() => null);
      let h: CrewHome = { where: "here" };
      try {
        const x = raw ? (JSON.parse(raw) as CrewHome) : null;
        if (x && typeof x.where === "string") h = x;
      } catch {
        // A broken record: the crew is here, as it always was before moves.
      }
      // Cut off in the middle of a move by a restart: the crew wasn't started there yet unless it says so (resolved on the next
      // look by asking the host, recover).
      this.cached = h;
      this.loading = null;
      return h;
    })());
  }

  private async set(h: CrewHome): Promise<void> {
    this.cached = h;
    if (h.where === "here" && !h.came) await this.d.redis.del(this.key());
    else await this.d.redis.set(this.key(), JSON.stringify(h));
  }

  private async step(e: HomeEvent): Promise<CrewHome> {
    const next = nextHome(await this.home(), e);
    if ("error" in next) throw new Error(next.error);
    await this.set(next);
    return next;
  }

  /** Whether the crew runs on this computer now: what every crew clock and queue asks (app.ts). */
  async runsHere(): Promise<boolean> {
    return runsHere(await this.home());
  }

  /** The host's label for the crew's home, when it lives on one. */
  async elsewhere(): Promise<string | undefined> {
    const h = await this.home();
    return h.where === "host" || h.where === "moving" || h.where === "back" ? h.host.label : h.where === "gone" ? h.to : undefined;
  }

  async view(): Promise<HomeView> {
    const h = await this.home();
    const hosts = (await this.d.hosts?.list().catch(() => [] as HostView[])) ?? [];
    const base = { platform: this.d.platform, machine: machineWord(this.d.platform), job: this.running, hosts: hosts.map((x) => ({ id: x.id, label: x.label, ssh: x.ssh, link: x.link })), canHost: !!this.d.hosts };
    if (h.where === "here") return { ...base, where: "here", words: homeWords({ where: "here", platform: this.d.platform }), ...(h.came ? { came: { from: h.came.from, at: h.came.at } } : {}) };
    if (h.where === "gone") return { ...base, where: "gone", words: homeWords({ where: "gone", to: h.to }), to: h.to, since: h.at };
    const v = hosts.find((x) => x.id === h.host.id);
    const link = v?.link ?? "down";
    const offlineSince = link === "up" ? null : (v?.lastSeen ?? this.downSince ?? h.since);
    return {
      ...base,
      where: h.where,
      words: homeWords({ where: h.where, label: h.host.label, link, offlineSince }),
      host: { ...h.host, link, offlineSince, ...(v?.error ? { error: v.error } : {}) },
      since: h.since,
    };
  }

  job(): MoveJob | null {
    return this.running;
  }

  // ── on this computer: moving the crew out, and bringing it back ──────────────────────────────────────────────────────────

  private async hostRef(id: string): Promise<{ ref: HostRef; view: HostView } | { error: string }> {
    const v = (await this.d.hosts?.list().catch(() => [] as HostView[]))?.find((x) => x.id === id);
    if (!v) return { error: "There's no such computer. Add it in Settings › Devices › Other computers first." };
    return { ref: { id: v.id, label: v.label, ssh: v.ssh }, view: v };
  }

  private async callJson<T>(host: string, route: string, o: { body?: unknown; raw?: Buffer; ms?: number } = {}): Promise<T> {
    const r = await this.d.hosts?.call(host, route, o.raw ? { body: o.raw, type: "application/octet-stream", ms: o.ms ?? 10 * 60_000 } : o.body !== undefined ? { body: JSON.stringify(o.body), type: "application/json", ms: o.ms ?? 60_000 } : { ms: o.ms ?? 20_000 });
    if (!r) throw new Error("There's no such computer.");
    const text = await r.text();
    let j: unknown;
    try {
      j = JSON.parse(text);
    } catch {
      j = null;
    }
    if (!r.ok) throw new Error((j as { error?: string } | null)?.error ?? (r.status === 404 ? "The Friday there is older and can't take a crew. Update it from Settings › Devices › Other computers first." : `It answered ${r.status}.`));
    return j as T;
  }

  /** What the crew is, said before a move. */
  private async summary() {
    return summarize(await this.d.teammates.list(), await this.d.teammates.rooms());
  }

  /** What stands in the way of moving to a host (its tools, the folders), asked of it now. */
  async plan(hostId: string): Promise<MovePlan | { error: string }> {
    const h = await this.home();
    if (h.where !== "here") return { error: h.where === "gone" ? "This crew moved back to another computer." : "The crew is on another computer already." };
    const got = await this.hostRef(hostId);
    if ("error" in got) return got;
    if (got.view.link !== "up") return { error: `${got.ref.label} isn't reachable right now${got.view.error ? `: ${got.view.error}` : "."}` };
    const s = await this.summary();
    if (!s.mates.length) return { error: "There's no crew here to move yet." };
    const folders = [...new Set([...s.mates.flatMap((m) => m.projects), ...s.roomFolders])];
    try {
      const check = await this.callJson<HostCheck>(hostId, "/api/crew/move/check", { body: { tools: [...new Set(s.mates.map((m) => m.tool))], folders, fromHome: this.d.userHome } });
      return movePlan(s, check, { ssh: got.ref.ssh, fromHome: this.d.userHome });
    } catch (e) {
      return { error: `Couldn't ask ${got.ref.label}: ${(e as Error).message}` };
    }
  }

  private newJob(kind: MoveJob["kind"], host: HostRef): MoveJob {
    const there = host.label;
    const steps: MoveStep[] =
      kind === "move"
        ? [
            { id: "check", state: "doing", text: `Checking ${there} again` },
            { id: "stop", state: "waiting", text: `Stopping the crew on this ${machineWord(this.d.platform)}` },
            { id: "pack", state: "waiting", text: "Packing its mates, memory and rooms" },
            { id: "send", state: "waiting", text: `Sending it to ${there}` },
            { id: "start", state: "waiting", text: `Starting it on ${there}` },
          ]
        : [
            { id: "stop", state: "doing", text: `Stopping the crew on ${there}` },
            { id: "send", state: "waiting", text: `Bringing it to this ${machineWord(this.d.platform)}` },
            { id: "start", state: "waiting", text: "Starting it here" },
          ];
    return { id: moveId(), kind, host, steps, done: false };
  }

  private mark(job: MoveJob, id: MoveStep["id"], state: MoveStep["state"], text?: string) {
    const s = job.steps.find((x) => x.id === id);
    if (!s) return;
    s.state = state;
    if (text) s.text = text;
  }

  private fail(job: MoveJob, error: string) {
    const s = job.steps.find((x) => x.state === "doing");
    if (s) s.state = "failed";
    job.error = error;
    job.done = true;
    this.d.log?.(`[crew home] ${job.kind === "move" ? "move to" : "back from"} ${job.host.label} failed: ${error}`);
  }

  /** The crew's snapshot: every key of its own, its mates' folders, its artifacts. */
  async snapshot(id: string, extra: Partial<CrewSnapshot> = {}): Promise<CrewSnapshot> {
    const sids = new Set(await this.d.teammates.sessions());
    const keys = await crewKeys(this.d.redis, this.d.prefix, sids);
    const rows = await dumpKeys(this.d.redis, keys);
    const mates = await this.d.teammates.list();
    const budget = { left: FILES_MAX, skipped: [] as string[], count: 0 };
    const files: MoveFile[] = [];
    const home = this.d.userHome.replace(/[\\/]+$/, "");
    for (const folder of [...new Set(mates.map((t) => t.folder).filter(Boolean))]) {
      const under = folder === home || folder.startsWith(home + path.sep) || folder.startsWith(home + "/");
      const got = await packFolder(folder, under ? { root: "home", base: home } : { root: "abs", base: path.parse(folder).root }, budget);
      files.push(...(under ? got : got.map((f) => ({ ...f, path: path.parse(folder).root + f.path }))));
    }
    files.push(...(await packFolder(path.join(this.d.dataDir, "artifacts"), { root: "data", base: this.d.dataDir }, budget)));
    return {
      friday: MOVE_KIND,
      version: MOVE_VERSION,
      id,
      from: { name: this.d.machine(), platform: this.d.platform, home },
      made: Date.now(),
      keys: rows,
      files,
      skipped: budget.skipped,
      summary: summarize(mates, await this.d.teammates.rooms()),
      ...extra,
    };
  }

  /**
   * Moving the crew to a host: checked again, stopped here, packed, sent, and started there. Any failure before the host says it
   * has it running puts it back here as it was; a lost answer is settled by asking the host which move it last took.
   */
  move(hostId: string, map: Record<string, string | null>, o: { replace?: boolean } = {}): MoveJob | { error: string } {
    if (this.running && !this.running.done) return this.running;
    const job: MoveJob = this.newJob("move", { id: hostId, label: hostId, ssh: "" });
    this.running = job;
    void (async () => {
      const got = await this.hostRef(hostId);
      if ("error" in got) return this.fail(job, got.error);
      job.host = got.ref;
      job.steps = this.newJob("move", got.ref).steps;
      const plan = await this.plan(hostId);
      if ("error" in plan) return this.fail(job, plan.error);
      if (plan.tools.length) return this.fail(job, plan.tools.map((t) => t.text).join(" "));
      const unmapped = plan.folders.filter((f) => !(f.path in map));
      if (unmapped.length) return this.fail(job, `Say where ${unmapped[0]!.path} is on ${got.ref.label}, or skip it.`);
      if (plan.replaces && !o.replace) return this.fail(job, `${got.ref.label} has a crew of its own (${plan.replaces}). Moving replaces it.`);
      this.mark(job, "check", "done", `${got.ref.label} is ready`);
      // Stopped here before anything starts there.
      this.mark(job, "stop", "doing");
      const wasPaused = await this.d.teammates.paused();
      await this.step({ type: "move", host: got.ref, id: job.id, wasPaused, at: Date.now() });
      let started = false;
      try {
        await this.d.pause(true);
        await this.d.stopAll().catch(() => {});
        this.mark(job, "stop", "done");
        this.mark(job, "pack", "doing");
        const snap = await this.snapshot(job.id, { plan: { map }, paused: wasPaused, replace: !!o.replace } as Partial<CrewSnapshot>);
        const raw = packSnapshot(snap);
        const mb = (raw.length / 1048576).toFixed(raw.length > 10 * 1048576 ? 0 : 1);
        job.said = `${snap.summary.mates.length} mate${snap.summary.mates.length === 1 ? "" : "s"}, ${snap.summary.rooms} room${snap.summary.rooms === 1 ? "" : "s"}, ${mb} MB${snap.skipped.length ? `, ${snap.skipped.length} file${snap.skipped.length === 1 ? "" : "s"} left behind` : ""}`;
        this.mark(job, "pack", "done", `Packed ${job.said}`);
        this.mark(job, "send", "doing");
        let took: { ok?: boolean; mates?: number } | null = null;
        try {
          took = await this.callJson<{ ok: boolean; mates: number }>(hostId, "/api/crew/move/in", { raw });
        } catch (e) {
          // The answer lost (a timeout on a big crew): the host says whether it took this move.
          const there = await this.callJson<{ id?: string; where?: string }>(hostId, "/api/crew/move/state").catch(() => null);
          if (there?.id !== job.id || there.where !== "here") throw e;
          took = { ok: true };
        }
        started = !!took?.ok;
        this.mark(job, "send", "done");
        this.mark(job, "start", "done", `Running on ${got.ref.label}`);
        await this.step({ type: "moved", at: Date.now(), ...(took?.mates !== undefined ? { mates: took.mates } : {}) });
        job.done = true;
        this.d.log?.(`[crew home] moved to ${got.ref.label} (${job.said})`);
      } catch (e) {
        if (started) return;
        await this.step({ type: "move-failed" }).catch(() => {});
        await this.d.pause(wasPaused).catch(() => {});
        this.fail(job, `It stayed on this ${machineWord(this.d.platform)}: ${(e as Error).message}`);
      }
    })().catch((e: Error) => this.fail(job, e.message));
    return job;
  }

  /** Bringing it back: the host stops it and hands it over, and only then does it start here. */
  back(): MoveJob | { error: string } {
    if (this.running && !this.running.done) return this.running;
    const h = this.cached;
    if (!h || h.where !== "host") return { error: "The crew isn't on another computer." };
    const job = this.newJob("back", h.host);
    this.running = job;
    void (async () => {
      const v = (await this.d.hosts?.list().catch(() => [] as HostView[]))?.find((x) => x.id === h.host.id);
      if (!v || v.link !== "up") return this.fail(job, `${h.host.label} isn't reachable right now, so its crew can't be stopped there. Bringing it back now would run it twice: try again once it's online.`);
      await this.step({ type: "back", at: Date.now() });
      let snap: CrewSnapshot;
      try {
        const r = await this.d.hosts!.call(h.host.id, "/api/crew/move/out", { body: JSON.stringify({ id: h.id, to: this.d.machine() }), type: "application/json", ms: 10 * 60_000 });
        if (!r) throw new Error("There's no such computer.");
        if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `It answered ${r.status}.`);
        snap = unpackSnapshot(Buffer.from(await r.arrayBuffer()));
      } catch (e) {
        await this.step({ type: "back-failed" }).catch(() => {});
        return this.fail(job, `It's still on ${h.host.label}: ${(e as Error).message}`);
      }
      this.mark(job, "stop", "done", `Stopped on ${h.host.label}`);
      this.mark(job, "send", "doing");
      try {
        await this.takeIn(snap, { local: true });
      } catch (e) {
        // Stopped there, not started here: said plainly, with the crew's data safe on both computers.
        return this.fail(job, `It stopped on ${h.host.label} but couldn't start here: ${(e as Error).message}. Its data is still there; try again.`);
      }
      this.mark(job, "send", "done");
      this.mark(job, "start", "done", "Running here");
      job.done = true;
      this.d.log?.(`[crew home] back from ${h.host.label}`);
    })().catch((e: Error) => this.fail(job, e.message));
    return job;
  }

  /**
   * A crew taken in: from another computer (sent here to run), or back from a host (`local`). Whatever crew was here is stopped
   * and replaced, its paths changed to this computer's, its tools' lanes looked over, and it is started (unless it was paused).
   */
  async takeIn(s: CrewSnapshot & { plan?: { map: Record<string, string | null> }; paused?: boolean }, o: { local?: boolean } = {}): Promise<{ mates: number }> {
    const cur = await this.home();
    if (!o.local) {
      const ok = nextHome(cur, { type: "came", from: s.from.name, id: s.id, at: Date.now() });
      if ("error" in ok) throw new Error(ok.error);
    } else if (cur.where !== "back") throw new Error("The crew isn't on its way back.");
    await this.d.pause(true);
    await this.d.stopAll().catch(() => {});
    const before = new Set(await this.d.teammates.sessions());
    const plan = { fromHome: s.from.home, toHome: this.d.userHome.replace(/[\\/]+$/, ""), map: s.plan?.map ?? {} };
    const rows = remapRows(s.keys, this.d.prefix, plan);
    const incoming = new Set<string>();
    // The sessions it brings, read from its own keys, so what was here and isn't in it goes.
    for (const r of rows) {
      if (r.k === `${this.d.prefix}teammates:team` && typeof r.v === "string") incoming.add(r.v);
      if (r.k === `${this.d.prefix}teammates:rooms` && r.t === "hash") for (const raw of Object.values(r.v as Record<string, string>)) incoming.add(String((JSON.parse(raw) as { sid?: string }).sid ?? ""));
    }
    await clearKeys(this.d.redis, await crewKeys(this.d.redis, this.d.prefix, new Set([...before, ...incoming])));
    await writeRows(this.d.redis, rows);
    await unpackFiles(s.files, { home: plan.toHome, data: this.d.dataDir }, (p) => mapPath(p, plan));
    if (o.local) await this.step({ type: "back-done" });
    else await this.step({ type: "came", from: s.from.name, id: s.id, at: Date.now(), ...(s.plan?.map ? { map: s.plan.map } : {}) });
    for (const sid of await this.d.teammates.sessions()) await this.d.reap(sid).catch(() => {});
    const paused = o.local ? cur.where === "back" && (s.paused ?? cur.wasPaused) : !!s.paused;
    await this.d.pause(paused);
    // Its mates ready here at once, as after a restart, rather than offline until their next piece of work.
    if (!paused) void this.d.up?.().catch(() => {});
    return { mates: (await this.d.teammates.list()).length };
  }

  // ── on the host: what the laptop asks ───────────────────────────────────────────────────────────────────────────────────

  async check(b: { tools?: unknown; folders?: unknown; fromHome?: unknown }): Promise<HostCheck> {
    const tools = await this.d.toolsHere().catch(() => []);
    const want = Array.isArray(b.tools) ? b.tools.filter((t): t is string => typeof t === "string").slice(0, 40) : [];
    const fromHome = typeof b.fromHome === "string" ? b.fromHome : "";
    const exists: Record<string, boolean> = {};
    for (const f of (Array.isArray(b.folders) ? b.folders : []).filter((x): x is string => typeof x === "string").slice(0, 200)) {
      const there = mapPath(f, { fromHome, toHome: this.d.userHome, map: {} }) ?? f;
      exists[there] = await this.d.exists(there);
    }
    const h = await this.home();
    const mates = (await this.d.teammates.list()).length;
    return {
      name: this.d.machine(),
      platform: this.d.platform,
      home: this.d.userHome,
      tools: want.map((tool) => {
        const t = tools.find((x) => x.tool === tool);
        const sign = this.d.signIn(tool);
        return { tool, name: t?.name ?? tool, installed: !!t?.path, loggedIn: t?.path ? t.loggedIn : false, ...(sign ? { signIn: sign } : {}) };
      }),
      exists,
      crew: { mates, where: h.where, ...(h.where === "here" && h.came ? { from: h.came.from } : {}) },
    };
  }

  /** The host's side of bringing it back: stopped here, then handed over; its home then says where it went. */
  async giveBack(b: { id?: unknown; to?: unknown }): Promise<Buffer> {
    const h = await this.home();
    if (h.where !== "here") throw new Error("This computer isn't running that crew.");
    if (typeof b.id === "string" && h.came && h.came.id !== b.id) throw new Error("This computer is running a crew from another move.");
    const paused = await this.d.teammates.paused();
    await this.d.pause(true);
    await this.d.stopAll().catch(() => {});
    // The folders mapped on the way here, mapped back (a skipped one stays off the lists).
    const back = Object.fromEntries(Object.entries(h.came?.map ?? {}).flatMap(([from, to]) => (to ? [[to, from]] : [])));
    const snap = await this.snapshot(h.came?.id ?? moveId(), { paused, plan: { map: back } } as Partial<CrewSnapshot>);
    await this.step({ type: "left", to: typeof b.to === "string" ? b.to.slice(0, 80) : "your other computer", at: Date.now() });
    return packSnapshot(snap);
  }

  // ── health: the host out of reach with crew work due there ─────────────────────────────────────────────────────────────

  async tick(now = Date.now()): Promise<void> {
    const h = await this.home();
    if (h.where !== "host") {
      this.downSince = null;
      return;
    }
    const v = (await this.d.hosts?.list().catch(() => [] as HostView[]))?.find((x) => x.id === h.host.id);
    const link = v?.link ?? "down";
    if (link === "up") {
      this.downSince = null;
      return;
    }
    this.downSince ??= v?.lastSeen ?? now;
    const crew = v?.crew ? { mates: v.crew.mates, working: v.crew.working, needs: v.crew.needs, nextAt: v.crew.nextAt, active: v.crew.active, paused: v.crew.paused } : null;
    if (!hostDownPush({ link, downSince: this.downSince, crew, said: this.downSaid, now })) return;
    this.downSaid = this.downSince;
    this.d.hosts?.kick(h.host.id);
    await this.d.push?.(`crew-host-down:${h.host.id}:${this.downSince}`, { title: "Crew out of reach", body: `${h.host.label} hasn't answered since ${clockWords(this.downSince, now)}, and your crew has work due there.` }).catch(() => {});
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick().catch(() => {}), 60_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** The crew's routes, here and on a host. True when it answered. */
  async http(req: http.IncomingMessage, res: http.ServerResponse, url: URL, readJson: (req: http.IncomingMessage) => Promise<Record<string, unknown>>): Promise<boolean> {
    const p = url.pathname;
    if (!p.startsWith("/api/crew/home") && !p.startsWith("/api/crew/move")) return false;
    const m = req.method ?? "GET";
    if (m === "GET" && p === "/api/crew/home") return send(res, 200, await this.view()), true;
    if (m === "POST" && p === "/api/crew/move/plan") {
      const b = await readJson(req);
      const got = await this.plan(String(b.host ?? ""));
      return send(res, "error" in got ? 400 : 200, got), true;
    }
    if (m === "POST" && p === "/api/crew/move") {
      const b = await readJson(req);
      const map: Record<string, string | null> = {};
      if (b.map && typeof b.map === "object")
        for (const [k, v] of Object.entries(b.map as Record<string, unknown>)) if (path.isAbsolute(k) && (v === null || (typeof v === "string" && path.isAbsolute(v)))) map[k] = v as string | null;
      const got = this.move(String(b.host ?? ""), map, { replace: b.replace === true });
      return send(res, "error" in got ? 400 : 200, got), true;
    }
    if (m === "POST" && p === "/api/crew/move/back") {
      const got = this.back();
      return send(res, "error" in got ? 400 : 200, got), true;
    }
    if (m === "GET" && p === "/api/crew/move/job") return send(res, 200, { job: this.running }), true;
    // What another computer of the person's asks of this one, through its SSH tunnel with this install's key: never a page.
    const fromProgram = req.headers.origin === undefined;
    if (p === "/api/crew/move/check" && m === "POST") {
      if (!fromProgram) return send(res, 403, { error: "Not from a page." }), true;
      return send(res, 200, await this.check(await readJson(req))), true;
    }
    if (p === "/api/crew/move/state" && m === "GET") {
      if (!fromProgram) return send(res, 403, { error: "Not from a page." }), true;
      const h = await this.home();
      return send(res, 200, { where: h.where, ...(h.where === "here" && h.came ? { id: h.came.id, from: h.came.from } : {}) }), true;
    }
    if (p === "/api/crew/move/in" && m === "POST") {
      if (!fromProgram) return send(res, 403, { error: "Not from a page." }), true;
      try {
        const s = unpackSnapshot(await bodyOf(req, 1024 * 1024 * 1024));
        const cur = await this.home();
        const mates = (await this.d.teammates.list()).length;
        if (mates && !(s as { replace?: boolean }).replace && !(cur.where === "here" && cur.came) && cur.where !== "gone") return send(res, 409, { error: "This computer has a crew of its own." }), true;
        const got = await this.takeIn(s as CrewSnapshot & { plan?: { map: Record<string, string | null> }; paused?: boolean });
        this.d.log?.(`[crew home] took in ${s.summary.mates.length} mates from ${s.from.name}`);
        return send(res, 200, { ok: true, mates: got.mates }), true;
      } catch (e) {
        return send(res, 400, { error: (e as Error).message }), true;
      }
    }
    if (p === "/api/crew/move/out" && m === "POST") {
      if (!fromProgram) return send(res, 403, { error: "Not from a page." }), true;
      try {
        const buf = await this.giveBack(await readJson(req));
        res.writeHead(200, { "content-type": "application/octet-stream", "cache-control": "no-store" });
        res.end(buf);
      } catch (e) {
        send(res, 400, { error: (e as Error).message });
      }
      return true;
    }
    return false;
  }
}

/** For the crew's own clocks (app.ts): whether something of the crew's would run now, given where it lives. */
export const crewWorkHere = (n: CrewNow | null, here: boolean) => here && crewInHand(n);
