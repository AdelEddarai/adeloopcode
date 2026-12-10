import { callsOf, turnCardsText } from "../ade.js";
import { randomBytes } from "node:crypto";
import { describeCall } from "../activity-line.js";
import type { CommandActor, CommandResult } from "../session/core.js";
import type { Command } from "../session/core.js";
import { laneName } from "../session/core.js";
import { runOf, type SessionState } from "../session/projection.js";
import type { SessionStore } from "../session/store.js";
import { ENGINE_NAMES, MAIN_LANE, type EngineMode, type EngineTool, type SessionEvent } from "../types.js";
import { planEntries } from "./linear.js";
import { RACE_PREFIX } from "../client/race-prefix.js";

/**
 * Where a Friday thread came from, when it came from Slack or Linear, and what it tells that side as it works (spec 08). One
 * thread per Slack thread or Linear agent session. Friday's events are read once here and turned into a few plain updates, so
 * each side only says them its own way: Linear as activities and a plan, Slack as a status line and buttons.
 *
 * Only the person at this computer starts work (personal plans run their owner's work only). A teammate's ask is put in the
 * thread as a suggestion: nothing runs until the person sends it to the agent, and the side says it is waiting for them.
 */

export type Side = "linear" | "slack";

export interface ChannelLink {
  side: Side;
  /** The side's own key: a Linear agent session's id, a Slack "team:channel:thread_ts". */
  ref: string;
  sid: string;
  /** The agent the work runs on: where the side's replies go. A hand-off moves it to the agent that carried on (spec 11). */
  lane: string;
  /** Every agent the side follows in the thread (spec 11): the first one, those it handed on to and those it pulled in to help. */
  lanes?: string[];
  /** When the ask was taken, for the time the result card says it took. */
  at?: number;
  /** Who asked, as the side named them. */
  by: { id: string; name: string; me: boolean };
  /** Where it is on that side, for the thread's "From Linear, ENG-142" line. */
  label: string;
  url?: string;
  /** The PR already told, so it's said once. */
  pr?: string;
  /** Extra the side keeps (Linear: the issue and its team; Slack: the status message). */
  meta?: Record<string, unknown>;
  /**
   * A race from the side (Arun, 2026-12-09: "Close gaps too"): the same ask to two or three tools, each in a copy of its own, by
   * lane. Each racer's end is said on its own, and the thread waits for the person's Keep rather than ending with the first.
   */
  race?: string[];
}

/** What a finished ask did, in numbers, for the result card (spec 11): who worked on it, how long, what changed, the tests. */
export interface Facts {
  agents: string[];
  ms: number;
  files: number;
  added: number;
  removed: number;
  tests?: { passed: number; failed: number; runs: number };
}

export type Update =
  | { kind: "working"; text: string; lane?: string; agent?: string }
  | { kind: "step"; text: string; lane?: string; agent?: string }
  | { kind: "plan"; entries: { content: string; status: string }[] }
  /** One agent handed the work to another (a usage limit, or on purpose): the side's replies go to the new one from here. */
  | { kind: "handoff"; lane: string; from: string; to: string; why: string }
  /** The thread's agent pulled another in (an ask or a task on the board): followed too. */
  | { kind: "helper"; lane: string; agent: string; why: string }
  /** A helper's run ended; the thread's own goes on. */
  | { kind: "laneEnded"; lane: string; agent: string; outcome: "done" | "waiting" | "error" | "stopped" }
  | { kind: "approval"; lane: string; agent: string; id: string; items: string[]; why?: string }
  | { kind: "question"; lane: string; agent: string; question: string; options: string[] }
  | { kind: "pr"; url: string }
  /** Proof (spec 10): a clip of the page working; its GIFs are the session's uploads, read with `file`. */
  | { kind: "clip"; page: string; gif?: string; gifBefore?: string; summary?: string }
  /** Proof for a change that draws nothing: the tests that ran on it. */
  | { kind: "tests"; runs: { command: string; ok: boolean; passed?: number; failed?: number; failing?: string[] }[] }
  | { kind: "ended"; outcome: "done" | "waiting" | "error" | "stopped"; reply: string; error?: string; facts?: Facts }
  /** A plain line about the work that isn't a step: an agent's connection lost and its turn kept for when it's back. */
  | { kind: "note"; text: string }
  /** One racer finished (a race from the side): what it came to. `all` when it was the last one running. */
  | { kind: "racerEnded"; lane: string; agent: string; outcome: "done" | "waiting" | "error" | "stopped"; facts: Facts; reply: string; all: boolean };

export interface SideAdapter {
  side: Side;
  update(link: ChannelLink, u: Update, s: SessionState): Promise<void>;
  /** An approval or a question in a thread that didn't come from any side (Slack's "needs you" DMs, when on). */
  elsewhere?(sid: string, u: Extract<Update, { kind: "approval" | "question" }>, s: SessionState): Promise<void>;
}

export interface BridgeDeps {
  store: SessionStore;
  handle(sid: string, actor: CommandActor, cmd: Command): Promise<CommandResult>;
  me(): Promise<{ id: string; name: string }>;
  workspaceId: string;
  startTool(sid: string, owner: { id: string; name: string }, p: { tool: EngineTool; cwd: string; mode: EngineMode; copy: boolean; project: string; model?: string; newLane?: string; lane?: string }): Promise<unknown>;
  pickTool(ownerId: string, task: string): Promise<EngineTool | null>;
  folder(p: string): Promise<{ dir: boolean; repo: boolean }>;
  /** An upload of the session's (a proof clip's GIF, for the side to post). */
  fileData?(sid: string, id: string): Promise<Buffer | null>;
  /** Test it (spec 10): proof of a lane's finished work, asked for from the side. */
  testIt?(sid: string, lane: string): Promise<CommandResult>;
  /** Where the thread's pull request stands on GitHub. */
  prStatus?(sid: string, url: string): Promise<{ state: "open" | "merged" | "closed"; checks: "passing" | "failing" | "pending" | "none"; mergeable: boolean | null } | null>;
  /** The pull request merged, as the person, through this computer's GitHub login (runner/pr-actions.ts). */
  merge?(url: string): Promise<{ ok: true; note?: string } | { ok: false; error: string }>;
  /** The crew (teammates.ts): who can be asked by name. */
  crew?(): Promise<{ id: string; name: string }[]>;
  /** A crew mate's own thread on the ask (app.ts makeRoom, as a routine's is): its session and its lane there. */
  startMate?(mateId: string, o: { title: string; folder: string }): Promise<{ sid: string; lane: string }>;
  /** The coding tools ready on this computer (signed in, installed), for a side's menus. */
  readyTools?(ownerId: string): Promise<EngineTool[]>;
  /** A racer let go (a race's Keep): its run stopped, its lane gone and its copy deleted. */
  dropLane?(sid: string, lane: string): Promise<void>;
}

const KEY = (prefix: string) => ({
  bySid: (sid: string) => `${prefix}chan:sid:${sid}`,
  byRef: (side: Side, ref: string) => `${prefix}chan:ref:${side}:${ref}`,
  list: (side: Side) => `${prefix}chan:list:${side}`,
});

/** A side's name as a session actor's `via`: "Linear, for Arun". */
const SIDE_NAME: Record<Side, string> = { linear: "Linear", slack: "Slack" };

/** Steps said at most this often per thread: a coding tool takes several a second, and each side is a person's feed. */
const STEP_EVERY_MS = 4000;

export class ChannelBridge {
  private sides = new Map<Side, SideAdapter>();
  private lastStep = new Map<string, number>();
  private k: ReturnType<typeof KEY>;

  constructor(private d: BridgeDeps) {
    this.k = KEY(d.store.prefix);
  }

  add(a: SideAdapter): void {
    this.sides.set(a.side, a);
  }

  async link(sid: string): Promise<ChannelLink | null> {
    const raw = await this.d.store.redis.get(this.k.bySid(sid));
    return raw ? (JSON.parse(raw) as ChannelLink) : null;
  }

  async sidOf(side: Side, ref: string): Promise<string | null> {
    return this.d.store.redis.get(this.k.byRef(side, ref));
  }

  async save(l: ChannelLink): Promise<void> {
    await this.d.store.redis.set(this.k.bySid(l.sid), JSON.stringify(l));
    await this.d.store.redis.set(this.k.byRef(l.side, l.ref), l.sid);
    await this.d.store.redis.zadd(this.k.list(l.side), Date.now(), l.sid);
  }

  /** A side's threads, newest first. */
  async links(side: Side, limit = 20): Promise<ChannelLink[]> {
    const sids = await this.d.store.redis.zrevrange(this.k.list(side), 0, limit - 1);
    return (await Promise.all(sids.map((sid) => this.link(sid)))).filter((l): l is ChannelLink => !!l);
  }

  /** Someone else's ask, sent on to the agent by the person: the newest one not yet sent. */
  async promote(sid: string): Promise<CommandResult> {
    const link = await this.link(sid);
    const s = await this.d.store.state(sid);
    const sug = s.suggestions.filter((x) => !x.promoted && !x.dismissed).at(-1);
    if (!sug) return { ok: false, error: "There's nothing waiting to send." };
    const me = await this.d.me();
    return this.d.handle(sid, { id: me.id, name: me.name, via: SIDE_NAME[link?.side ?? "slack"] }, { type: "promote", seq: sug.seq });
  }

  /** Someone else's ask, put aside by the person. */
  async decline(sid: string): Promise<CommandResult> {
    const link = await this.link(sid);
    const s = await this.d.store.state(sid);
    const sug = s.suggestions.filter((x) => !x.promoted && !x.dismissed).at(-1);
    if (!sug) return { ok: false, error: "There's nothing waiting." };
    const me = await this.d.me();
    return this.d.handle(sid, { id: me.id, name: me.name, via: SIDE_NAME[link?.side ?? "slack"] }, { type: "suggestion.dismiss", seq: sug.seq });
  }

  /**
   * A thread for an ask from a side: made, its tool started on the folder, and the ask sent to it when the person at this
   * computer asked; held as a suggestion for them to send when someone else did.
   */
  async start(o: { side: Side; ref: string; title: string; task: string; folder: string; tool?: EngineTool | null; model?: string; mode?: EngineMode; mate?: { id: string; name: string }; by: { id: string; name: string; me: boolean }; label: string; url?: string; meta?: Record<string, unknown> }): Promise<{ sid: string; held: boolean; tool?: EngineTool; agent: string }> {
    const me = await this.d.me();
    const via = SIDE_NAME[o.side];
    const at = await this.d.folder(o.folder);
    if (!at.dir) throw new Error(`There's no folder at ${o.folder} on this computer.`);
    // Asked of a crew mate by name (spec 11): its own thread, in the folder, as a routine's is; it takes the ask on its lane there.
    if (o.mate && this.d.startMate) {
      const place = await this.d.startMate(o.mate.id, { title: o.title, folder: o.folder });
      const link: ChannelLink = { side: o.side, ref: o.ref, sid: place.sid, lane: place.lane, lanes: [place.lane], at: Date.now(), by: o.by, label: o.label, ...(o.url ? { url: o.url } : {}), ...(o.meta ? { meta: o.meta } : {}) };
      await this.save(link);
      if (o.by.me) {
        const sent = await this.d.handle(place.sid, { id: me.id, name: me.name, via }, { type: "instruct", text: o.task, lane: place.lane });
        if (!sent.ok) throw new Error(sent.error);
      } else await this.d.store.append(place.sid, { id: `${o.side}:${o.by.id}`, name: `${o.by.name} (${via})`, kind: "human" }, { type: "suggestion", text: o.task }, { lane: place.lane });
      return { sid: place.sid, held: !o.by.me, agent: o.mate.name };
    }
    const tool = o.tool ?? (await this.d.pickTool(me.id, o.task));
    if (!tool) throw new Error("No coding tool is ready on this computer.");
    const sid = randomBytes(6).toString("base64url");
    const owner = { id: me.id, name: me.name, role: "owner" as const };
    await this.d.store.create(sid, o.title.slice(0, 120), owner, { controlMode: "ask", mcp: true }, this.d.workspaceId);
    await this.d.store.append(sid, { id: me.id, name: me.name, kind: "human", via }, { type: "engine.expected", tool, hostId: me.id, hostName: me.name });
    const link: ChannelLink = { side: o.side, ref: o.ref, sid, lane: MAIN_LANE, lanes: [MAIN_LANE], at: Date.now(), by: o.by, label: o.label, ...(o.url ? { url: o.url } : {}), ...(o.meta ? { meta: o.meta } : {}) };
    await this.save(link);
    if (o.by.me) {
      const sent = await this.d.handle(sid, { id: me.id, name: me.name, via }, { type: "instruct", text: o.task });
      if (!sent.ok) throw new Error(sent.error);
    } else {
      // Someone else's ask, as they wrote it, from them: the person reads it and sends it to the agent, or doesn't.
      await this.d.store.append(sid, { id: `${o.side}:${o.by.id}`, name: `${o.by.name} (${via})`, kind: "human" }, { type: "suggestion", text: o.task });
    }
    await this.d.startTool(sid, me, { tool, cwd: o.folder, mode: o.mode ?? "full", copy: at.repo, project: o.title, ...(o.model ? { model: o.model } : {}) });
    return { sid, held: !o.by.me, tool, agent: ENGINE_NAMES[tool] };
  }

  /**
   * A race from a side (Arun, 2026-12-09: "Close gaps too"; the IDE's race, Race.tsx): one thread, the same ask to each tool, each
   * on a lane named "Race · A · Codex" in a copy of its own, with full access since it's a copy. Only the person's own ask races (it
   * runs on their plans several times over), and only in a git folder, which the copies are made from.
   */
  async startRace(o: { side: Side; ref: string; title: string; task: string; folder: string; tools: { tool: EngineTool; model?: string }[]; by: { id: string; name: string; me: boolean }; label: string; url?: string; meta?: Record<string, unknown> }): Promise<{ sid: string; lanes: { lane: string; agent: string }[] }> {
    if (!o.by.me) throw new Error("Only the person whose Friday this is can start a race.");
    const tools = o.tools.slice(0, 3);
    if (tools.length < 2) throw new Error("A race needs two coding tools ready on this computer.");
    const me = await this.d.me();
    const via = SIDE_NAME[o.side];
    const at = await this.d.folder(o.folder);
    if (!at.dir) throw new Error(`There's no folder at ${o.folder} on this computer.`);
    if (!at.repo) throw new Error(`${o.folder} isn't a git repository, and each racer needs a copy of its own. Race in a git folder.`);
    const sid = randomBytes(6).toString("base64url");
    const owner = { id: me.id, name: me.name, role: "owner" as const };
    await this.d.store.create(sid, o.title.slice(0, 120), owner, { controlMode: "ask", mcp: true }, this.d.workspaceId);
    const lanes: { lane: string; agent: string }[] = [];
    const letters = ["A", "B", "C"];
    for (const [i, t] of tools.entries()) {
      const agent = ENGINE_NAMES[t.tool];
      const before = new Set((await this.d.store.state(sid)).lanes.map((l) => l.id));
      const started = (await this.d.startTool(sid, me, { tool: t.tool, cwd: o.folder, mode: "full", copy: true, project: o.title, newLane: `${RACE_PREFIX}${letters[i]} · ${agent}`, ...(t.model ? { model: t.model } : {}) })) as { lane?: string } | undefined;
      const lane = started?.lane ?? (await this.d.store.state(sid)).lanes.find((l) => !before.has(l.id))?.id;
      if (!lane) throw new Error(`${agent} didn't start.`);
      lanes.push({ lane, agent });
    }
    const link: ChannelLink = { side: o.side, ref: o.ref, sid, lane: lanes[0]!.lane, lanes: lanes.map((l) => l.lane), race: lanes.map((l) => l.lane), at: Date.now(), by: o.by, label: o.label, ...(o.url ? { url: o.url } : {}), ...(o.meta ? { meta: o.meta } : {}) };
    await this.save(link);
    for (const l of lanes) {
      const sent = await this.d.handle(sid, { id: me.id, name: me.name, via }, { type: "instruct", text: o.task, lane: l.lane });
      if (!sent.ok) throw new Error(sent.error);
    }
    return { sid, lanes };
  }

  /**
   * The racer the person keeps: the others stopped and their copies thrown away (as the IDE's race card does), and the thread's
   * work is the kept one's from here, so a reply, Follow up and its pull request go to it.
   */
  async keep(sid: string, lane: string): Promise<CommandResult & { agent?: string }> {
    const link = await this.link(sid);
    const s = await this.d.store.state(sid).catch(() => null);
    const me = await this.d.me();
    if (!link?.race || !s) return { ok: false, error: "That race is over." };
    if (s.ownerId !== me.id) return { ok: false, error: "That thread isn't yours." };
    if (!link.race.includes(lane)) return { ok: false, error: "That racer isn't in this race any more." };
    if (runOf(s, lane).status === "running") return { ok: false, error: "Let it finish first." };
    for (const other of link.race) if (other !== lane) await this.d.dropLane?.(sid, other).catch((e) => console.error("[channels] race", e));
    const agent = laneName(s, lane).replace(RACE_PREFIX, "").replace(/^[A-C] · /, "");
    await this.save({ ...link, lane, lanes: [lane], race: undefined, meta: { ...link.meta, kept: lane } });
    return { ok: true, seq: s.lastSeq, agent } as CommandResult & { agent: string };
  }

  /** What one lane came to, for a racer's row: its changes and the tests it ran since the ask. */
  async laneFacts(sid: string, link: ChannelLink, lane: string): Promise<Facts> {
    return this.facts(sid, { ...link, lanes: [lane], lane });
  }

  /** How the thread's lane runs now: its tool, model, way of working and folder, from its engine. */
  async runOf(sid: string): Promise<{ tool?: EngineTool; model?: string; mode: EngineMode; cwd?: string; folder?: string } | null> {
    const link = await this.link(sid);
    const s = await this.d.store.state(sid).catch(() => null);
    if (!link || !s) return null;
    const e = s.engines[link.lane];
    return e ? { ...(e.tool ? { tool: e.tool } : {}), ...(e.model ? { model: e.model } : {}), mode: e.mode, cwd: e.cwd, folder: e.copyOf ?? e.root ?? e.cwd } : { mode: "full" };
  }

  /**
   * Changed from the side (Slack's Change): a new model or way of working restarts the lane's tool in place, on the same copy, as
   * the app's model picker does; another tool is brought in on a lane of its own on the same code, told to carry the task on, and
   * the thread follows it there, as a hand-off does (the first tool's work and history stay where they are).
   */
  async change(sid: string, to: { tool?: EngineTool; model?: string; mode?: EngineMode }): Promise<CommandResult & { agent?: string }> {
    const link = await this.link(sid);
    const s = await this.d.store.state(sid).catch(() => null);
    const me = await this.d.me();
    if (!link || !s) return { ok: false, error: "That thread isn't linked." };
    if (s.ownerId !== me.id) return { ok: false, error: "That thread isn't yours." };
    const e = s.engines[link.lane];
    if (!e?.tool || !e.cwd) return { ok: false, error: "Nothing is running in this thread to change." };
    const mode = to.mode ?? e.mode;
    if (!to.tool || to.tool === e.tool) {
      await this.d.startTool(sid, me, { tool: e.tool, cwd: e.cwd, mode, copy: false, project: s.title, lane: link.lane, ...(to.model ?? e.model ? { model: (to.model ?? e.model)! } : {}) });
      return { ok: true, seq: 0, agent: ENGINE_NAMES[e.tool] } as CommandResult & { agent: string };
    }
    const folder = e.copyOf ?? e.cwd;
    const at = await this.d.folder(folder);
    const name = ENGINE_NAMES[to.tool];
    const before = new Set(s.lanes.map((l) => l.id));
    const started = (await this.d.startTool(sid, me, { tool: to.tool, cwd: folder, mode, copy: at.repo, project: s.title, newLane: name, ...(to.model ? { model: to.model } : {}) })) as { lane?: string } | undefined;
    const lane = started?.lane ?? (await this.d.store.state(sid)).lanes.find((l) => !before.has(l.id))?.id;
    if (!lane) return { ok: false, error: `${name} didn't start.` };
    const from = laneName(s, link.lane);
    const sent = await this.d.handle(sid, { id: me.id, name: me.name, via: SIDE_NAME[link.side] }, { type: "instruct", text: `Carry on this thread's task from ${from}, from where it is. Read what ${from} did here first.`, lane, handoff: { fromLane: link.lane, reason: `Moved to ${name} from ${SIDE_NAME[link.side]}` } });
    if (!sent.ok) return sent;
    await this.save({ ...link, lane, lanes: [...new Set([...(link.lanes ?? [link.lane]), lane])] });
    return { ok: true, seq: sent.seq, agent: name } as CommandResult & { agent: string };
  }

  /** What was said on the side, to the thread: the person's word to its agent, or a teammate's suggestion. */
  async say(sid: string, text: string, by: { id: string; name: string; me: boolean }): Promise<CommandResult> {
    const link = await this.link(sid);
    if (!link) return { ok: false, error: "That thread isn't linked." };
    const me = await this.d.me();
    const via = SIDE_NAME[link.side];
    if (!by.me) {
      const r = await this.d.store.append(sid, { id: `${link.side}:${by.id}`, name: `${by.name} (${via})`, kind: "human" }, { type: "suggestion", text }, { lane: link.lane });
      return r.ok ? ({ ok: true, seq: r.seq } as CommandResult) : { ok: false, error: "The thread is gone." };
    }
    const s = await this.d.store.state(sid);
    // A yes or no to what the agent is asking permission for.
    const ask = s.approvals[link.lane];
    if (ask) {
      const yes = /^\s*(y|yes|yep|approve[d]?|allow|ok(ay)?|go( ahead)?|do it|sure)\b/i.test(text);
      const no = /^\s*(n|no|nope|deny|denied|don'?t|stop)\b/i.test(text);
      if (yes || no) return this.d.handle(sid, { id: me.id, name: me.name, via }, { type: "approval.answer", id: ask.id, approve: yes, lane: link.lane });
    }
    return this.d.handle(sid, { id: me.id, name: me.name, via }, { type: "instruct", text, lane: link.lane });
  }

  /** A yes or no to a permission an agent asked for: in a linked thread, or (a "needs you" DM) any thread of the person's. */
  async approve(sid: string, id: string, approve: boolean, o: { task?: boolean; lane?: string; side?: Side } = {}): Promise<CommandResult> {
    const link = await this.link(sid);
    const s = await this.d.store.state(sid).catch(() => null);
    const me = await this.d.me();
    if (!s || s.ownerId !== me.id) return { ok: false, error: "That thread isn't yours." };
    const lane = o.lane ?? link?.lane ?? MAIN_LANE;
    return this.d.handle(sid, { id: me.id, name: me.name, via: SIDE_NAME[link?.side ?? o.side ?? "slack"] }, { type: "approval.answer", id, approve, lane, ...(o.task ? { task: true } : {}) });
  }

  /** An answer to an agent's question, in any thread of the person's. */
  async answer(sid: string, text: string, o: { lane?: string; side?: Side } = {}): Promise<CommandResult> {
    const link = await this.link(sid);
    const s = await this.d.store.state(sid).catch(() => null);
    const me = await this.d.me();
    if (!s || s.ownerId !== me.id) return { ok: false, error: "That thread isn't yours." };
    return this.d.handle(sid, { id: me.id, name: me.name, via: SIDE_NAME[link?.side ?? o.side ?? "slack"] }, { type: "instruct", text, lane: o.lane ?? link?.lane ?? MAIN_LANE });
  }

  async stop(sid: string): Promise<CommandResult> {
    const link = await this.link(sid);
    if (!link) return { ok: false, error: "That thread isn't linked." };
    const me = await this.d.me();
    const actor = { id: me.id, name: me.name, via: SIDE_NAME[link.side] };
    // A race's Stop stops every racer still going.
    if (link.race) {
      const s = await this.d.store.state(sid);
      const going = link.race.filter((l) => runOf(s, l).status === "running");
      let last: CommandResult = { ok: false, error: "Nothing in this race is running." };
      for (const l of going) last = await this.d.handle(sid, actor, { type: "run.cancel", lane: l });
      return last;
    }
    return this.d.handle(sid, actor, { type: "run.cancel", lane: link.lane });
  }

  /** Every event of every session: those of a linked thread become updates for its side. */
  hear(sid: string, ev: SessionEvent): void {
    if (!WATCHED.has(ev.body.type)) return;
    void this.heard(sid, ev).catch((e) => console.error("[channels]", e));
  }

  private async heard(sid: string, ev: SessionEvent): Promise<void> {
    const link = await this.link(sid);
    if (!link) {
      if (ev.body.type !== "engine.approval" && ev.body.type !== "agent.question") return;
      const others = [...this.sides.values()].filter((x) => x.elsewhere);
      if (!others.length) return;
      const s = await this.d.store.state(sid);
      const lane = ev.lane ?? MAIN_LANE;
      const b = ev.body;
      const u = b.type === "engine.approval" ? ({ kind: "approval", lane, agent: laneName(s, lane), id: b.id, items: b.items.slice(0, 10), ...(b.why ? { why: b.why } : {}) } as const) : ({ kind: "question", lane, agent: laneName(s, lane), question: b.question, options: (b.options ?? []).slice(0, 8) } as const);
      for (const x of others) await x.elsewhere!(sid, u, s);
      return;
    }
    const side = this.sides.get(link.side);
    if (!side) return;
    const s = await this.d.store.state(sid);
    const lane = ev.lane ?? MAIN_LANE;
    const out: Update[] = [];
    const b = ev.body;
    const followed = () => link.lanes ?? [link.lane];
    const name = (l: string) => laneName(s, l);
    // Another agent on the work (spec 11): one this thread's agent handed it to, or pulled in to help. Followed from here.
    if (b.type === "instruction" && !followed().includes(lane)) {
      const from = b.handoff?.fromLane ?? b.mesh?.carriedFrom ?? (b.mesh && (b.mesh.kind === "ask" || b.mesh.kind === "task") ? b.mesh.fromLane : undefined);
      if (from && followed().includes(from)) {
        link.lanes = [...followed(), lane];
        if (b.handoff || b.mesh?.carriedFrom) {
          const was = link.lane;
          link.lane = lane;
          out.push({ kind: "handoff", lane, from: b.handoff?.fromName ?? name(was), to: b.handoff?.toName ?? name(lane), why: b.handoff?.reason ?? "it ran out of usage" });
        } else out.push({ kind: "helper", lane, agent: name(lane), why: (b.mesh?.title ?? b.text.split("\n")[0] ?? "").slice(0, 120) });
        await this.save(link);
      }
    }
    // A big task split into parts (spec 25 item 3, agentic.ts splitWay): the main lane doesn't run it; the hub's parts do, each on a
    // lane of its own, and the hub's end is the work's end. Followed as helpers, so Slack's card and Linear's issue don't go quiet
    // (2026-12-09 pass: a heavy ask from Linear was split, and the issue heard nothing after "starting").
    if (b.type === "hub.planned") {
      const approved = s.hub?.id === b.id && s.hub.status !== "planned";
      out.push({ kind: "note", text: `Split into ${b.tasks.length} parts, each in its own copy: ${b.tasks.map((t) => t.title).slice(0, 6).join("; ")}.${approved ? "" : " Approve the plan in Friday to start them, or Cancel to run it as one task."}` });
    }
    if (b.type === "hub.task.started" && !followed().includes(b.lane)) {
      link.lanes = [...followed(), b.lane];
      await this.save(link);
      out.push({ kind: "helper", lane: b.lane, agent: name(b.lane), why: s.hub?.tasks.find((t) => t.id === b.task)?.title ?? "" });
    }
    if (b.type === "hub.task.ended") {
      const at = s.hub?.id === b.id ? s.hub.runs[b.task]?.lane : undefined;
      if (at) out.push({ kind: "laneEnded", lane: at, agent: name(at), outcome: b.outcome === "done" ? "done" : b.outcome === "failed" ? "error" : "stopped" });
    }
    if (b.type === "hub.ended") {
      const tasks = s.hub?.id === b.id ? s.hub.tasks : [];
      const runs = s.hub?.id === b.id ? s.hub.runs : {};
      const lines = tasks.map((t) => `- ${runs[t.id]?.status === "done" ? "✓" : runs[t.id]?.status === "failed" ? "✕" : "–"} ${t.title}${runs[t.id]?.summary ? `: ${runs[t.id]!.summary!.split("\n")[0]!.slice(0, 200)}` : ""}`);
      const head = b.outcome === "done" ? `All ${b.tasks} parts done and brought together.` : b.outcome === "cancelled" ? "The split was cancelled." : `${b.done} of ${b.tasks} parts done${b.why ? `: ${b.why}` : "."}`;
      // Cancelled before it ran: the task runs as one on the main lane, whose own end says how it went.
      if (!(b.outcome === "cancelled" && !b.done)) out.push({ kind: "ended", outcome: b.outcome === "done" ? "done" : b.outcome === "failed" ? "error" : "stopped", reply: [head, ...lines, b.prUrl ? `Pull request: ${b.prUrl}` : ""].filter(Boolean).join("\n"), facts: await this.facts(sid, link) });
    }
    const mine = lane === link.lane;
    const ours = followed().includes(lane);
    if (b.type === "run.started" && ours) out.push({ kind: "working", text: `${name(lane)} is on it`, lane, agent: name(lane) });
    if (b.type === "agent.message" && ours) {
      const plan = b.toolCalls.filter((c) => /^(update_plan|todo|todowrite|todo_write)$/i.test(c.name)).at(-1);
      const entries = plan && mine ? planEntries(plan.arguments) : null;
      if (entries?.length) out.push({ kind: "plan", entries });
      const step = b.toolCalls.filter((c) => c !== plan).at(-1);
      const now = Date.now();
      const key = `${sid}:${lane}`;
      if (step && now - (this.lastStep.get(key) ?? 0) >= STEP_EVERY_MS) {
        this.lastStep.set(key, now);
        out.push({ kind: "step", text: describeCall(step), lane, agent: name(lane) });
      }
    }
    if (b.type === "engine.approval") out.push({ kind: "approval", lane, agent: name(lane), id: b.id, items: b.items.slice(0, 10), ...(b.why ? { why: b.why } : {}) });
    if (b.type === "agent.question") out.push({ kind: "question", lane, agent: name(lane), question: b.question, options: (b.options ?? []).slice(0, 8) });
    // Proof (spec 10), as it lands on one of the thread's agents.
    if (b.type === "proof.tests" && ours && b.runs.length) out.push({ kind: "tests", runs: b.runs.map((r) => ({ command: r.command, ok: r.ok, ...(r.passed !== undefined ? { passed: r.passed } : {}), ...(r.failed !== undefined ? { failed: r.failed } : {}), ...(r.failing?.length ? { failing: r.failing } : {}) })) });
    if (b.type === "proof.clip" && ours) out.push({ kind: "clip", page: b.page, ...(b.gif ? { gif: b.gif } : {}), ...(b.gifBefore ? { gifBefore: b.gifBefore } : {}), ...(b.summary ? { summary: b.summary } : {}) });
    // Stopped (from the side, or in Friday): said now, since a stopped run may not write an end of its own.
    // A race: each racer's end is its own row, and the thread waits for the person's Keep (Arun, 2026-12-09: "Close gaps too").
    const racing = !!link.race?.includes(lane);
    // A run cut off by a lost connection (Friday restarting mid-turn, a tool's process gone) carries on when it's back: not the end
    // of the work. Said as a note; the run's real end, when it comes, replaces it (EngineHub.settleEnded).
    if (b.type === "run.ended" && b.cut && ours) out.push({ kind: "note", text: `${name(lane)} lost its connection mid-turn. It carries on where it was when it's back.` });
    else if (b.type === "run.cancel" && racing) out.push({ kind: "racerEnded", lane, agent: name(lane), outcome: "stopped", facts: await this.facts(sid, { ...link, lanes: [lane] }), reply: "", all: this.raceOver(s, link, lane) });
    else if (b.type === "run.ended" && racing) {
      const recent = (await this.d.store.events(sid, Math.max(1, ev.seq - 600))).filter((e) => e.seq <= ev.seq && (e.lane ?? MAIN_LANE) === lane && e.body.type === "agent.message" && e.body.text.trim());
      const reply = recent.length ? String((recent.at(-1)!.body as { text: string }).text) : "";
      out.push({ kind: "racerEnded", lane, agent: name(lane), outcome: b.outcome, facts: await this.facts(sid, { ...link, lanes: [lane] }), reply: reply.slice(0, 1500), all: this.raceOver(s, link, lane) });
    } else if (b.type === "run.cancel" && mine) out.push({ kind: "ended", outcome: "stopped", reply: "" });
    else if (b.type === "run.ended" && ours && !mine) out.push({ kind: "laneEnded", lane, agent: name(lane), outcome: b.outcome });
    else if (b.type === "run.ended" && mine) {
      // An agent out of usage is handed on a moment after its run ends (limit-handoff.ts): that isn't the end of the work.
      if (b.outcome === "error" && (await this.handedOn(sid, lane))) out.push({ kind: "laneEnded", lane, agent: name(lane), outcome: "error" });
      else {
        // This run's own events: from its start to its end.
        const recent = (await this.d.store.events(sid, Math.max(1, ev.seq - 600))).filter((e) => e.seq <= ev.seq && (e.lane ?? MAIN_LANE) === lane);
        const from = recent.findLastIndex((e) => e.body.type === "run.started");
        const run = from >= 0 ? recent.slice(from) : recent;
        const said = run.filter((e) => e.body.type === "agent.message" && e.body.text.trim());
        // What its cards say (ade.ts turnCardsText; phase 3): a test run's failure, a long log's errors, a query, a page, under the reply.
        const cards = turnCardsText(callsOf(run, lane, run[0]?.seq ?? 0, ev.seq));
        const reply = (said.length ? String((said.at(-1)!.body as { text: string }).text) : "") + (cards.length ? `\n\n${cards.join("\n\n")}` : "");
        const cancelled = run.some((e) => e.body.type === "run.cancel");
        // A stopped run was said when it was stopped.
        if (!cancelled) out.push({ kind: "ended", outcome: b.outcome, reply: reply.slice(0, 6000), ...(b.error ? { error: b.error } : {}), facts: await this.facts(sid, link) });
      }
    }
    // A pull request, the first time the thread has one (or a new one).
    const pr = s.pr?.url;
    if (pr && pr !== link.pr) {
      link.pr = pr;
      await this.save(link);
      out.unshift({ kind: "pr", url: pr });
    }
    if (!out.length) return;
    // Said to the thread one event at a time per session: each update reads the thread's link and saves it back, and two at once (a
    // run's start and its first step, a moment apart) each saved over what the other set, so the card lost "working" and its Stop
    // (spec 13). Only this part: working out what to say stays side by side, since a run's end waits there for the hand-off after it.
    const before = this.saying.get(sid) ?? Promise.resolve();
    const p = before.then(async () => {
      for (const u of out) await side.update(link, u, s);
    });
    const done = p.catch(() => {});
    this.saying.set(sid, done);
    try {
      await p;
    } finally {
      if (this.saying.get(sid) === done) this.saying.delete(sid);
    }
  }
  /** Whether every racer but `ending` has stopped running: the one ending now was the last. */
  private raceOver(s: SessionState, link: ChannelLink, ending: string): boolean {
    return (link.race ?? []).every((l) => l === ending || runOf(s, l).status !== "running");
  }

  /** What is being said to each session's thread now (heard). */
  private saying = new Map<string, Promise<void>>();

  /** Whether an agent whose run ended on an error was handed on (limit-handoff.ts): it happens a moment after, so it's waited for. */
  private async handedOn(sid: string, lane: string): Promise<boolean> {
    const until = Date.now() + HANDOFF_WAIT_MS;
    for (;;) {
      const l = await this.link(sid);
      if (l && l.lane !== lane) return true;
      if (Date.now() >= until) return false;
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  /** What the ask came to, in numbers: every agent on it, how long since it was asked, what changed, the tests that ran. */
  async facts(sid: string, link: ChannelLink): Promise<Facts> {
    const s = await this.d.store.state(sid);
    const lanes = link.lanes ?? [link.lane];
    const files = new Map<string, { a: number; d: number }>();
    for (const l of lanes) for (const f of s.diffs?.[l]?.files ?? []) files.set(f.path, { a: f.additions, d: f.deletions });
    const since = link.at ?? 0;
    const evs = since ? (await this.d.store.events(sid)).filter((e) => e.ts >= since && lanes.includes(e.lane ?? MAIN_LANE)) : [];
    // The last test run of each command, across the thread's agents.
    const last = new Map<string, { ok: boolean; passed?: number; failed?: number }>();
    for (const e of evs) if (e.body.type === "proof.tests") for (const r of e.body.runs) last.set(r.command, r);
    const runs = [...last.values()];
    return {
      agents: [...new Set(lanes.map((l) => laneName(s, l)))],
      ms: since ? Date.now() - since : 0,
      files: files.size,
      added: [...files.values()].reduce((n, f) => n + f.a, 0),
      removed: [...files.values()].reduce((n, f) => n + f.d, 0),
      ...(runs.length ? { tests: { runs: runs.length, passed: runs.reduce((n, r) => n + (r.passed ?? (r.ok ? 1 : 0)), 0), failed: runs.reduce((n, r) => n + (r.failed ?? (r.ok ? 0 : 1)), 0) } } : {}),
    };
  }

  /** One of a thread's uploads (a proof clip's GIF). */
  async file(sid: string, id: string): Promise<Buffer | null> {
    return this.d.fileData ? this.d.fileData(sid, id).catch(() => null) : null;
  }

  /** Test it, from the side: proof of the thread's work, as the person. */
  async testIt(sid: string): Promise<CommandResult> {
    const link = await this.link(sid);
    if (!link) return { ok: false, error: "That thread isn't linked." };
    if (!this.d.testIt) return { ok: false, error: "Test it isn't here." };
    return this.d.testIt(sid, link.lane);
  }

  /** Where the thread's pull request stands. */
  async prState(sid: string) {
    const link = await this.link(sid);
    return link?.pr && this.d.prStatus ? this.d.prStatus(sid, link.pr).catch(() => null) : null;
  }

  /** The thread's pull request merged, as the person: only when GitHub says its checks passed (or it has none) and it can merge. */
  async merge(sid: string): Promise<{ ok: true; note?: string } | { ok: false; error: string }> {
    const link = await this.link(sid);
    if (!link?.pr) return { ok: false, error: "This thread has no pull request." };
    if (!this.d.merge) return { ok: false, error: "Merging isn't here." };
    const st = await this.prState(sid);
    if (st?.state === "merged") return { ok: false, error: "It's already merged." };
    if (st?.state === "closed") return { ok: false, error: "That pull request is closed." };
    if (st?.checks === "failing") return { ok: false, error: "Its checks failed. Ask Friday to fix them first." };
    if (st?.checks === "pending") return { ok: false, error: "Its checks are still running. Try again when they pass." };
    if (st?.mergeable === false) return { ok: false, error: "It conflicts with its base branch. Ask Friday to resolve it first." };
    return this.d.merge(link.pr);
  }

  /** The crew, for the sides to know a crew mate's name when it's asked for. */
  async crew(): Promise<{ id: string; name: string }[]> {
    return this.d.crew ? this.d.crew().catch(() => []) : [];
  }

  /** The coding tools ready on this computer, for a side's menus; empty when that isn't known. */
  async tools(): Promise<EngineTool[]> {
    const me = await this.d.me();
    return this.d.readyTools ? this.d.readyTools(me.id).catch(() => []) : [];
  }
}

/** How long an agent's error is given to turn out to be a hand-off (limit-handoff.ts picks and tells the next one). */
const HANDOFF_WAIT_MS = Number(process.env.FRIDAY_CHANNELS_HANDOFF_MS) || 4000;

/** The events anything is said about: the rest are read past without a lookup. */
const WATCHED = new Set(["hub.planned", "hub.task.started", "hub.task.ended", "hub.ended", "run.started", "agent.message", "engine.approval", "agent.question", "run.ended", "run.cancel", "folder.committed", "pr.shepherd", "instruction", "proof.tests", "proof.clip"]);
