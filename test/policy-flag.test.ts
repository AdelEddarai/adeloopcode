import assert from "node:assert/strict";
import { test } from "node:test";
import { AgentMesh } from "../src/agent-mesh.js";
import { plainError } from "../src/agent-state.js";
import { offProvider, limitTargets } from "../src/limit-handoff.js";
import { policyFlagged } from "../src/limit-reset.js";
import { ADAPTERS } from "../src/runner/adapters.js";
import { project, type LaneEngine } from "../src/session/projection.js";
import type { ActorRef, EventBody, SessionEvent } from "../src/types.js";

/**
 * A turn Claude's safeguards stopped (Arun, 2026-11-28: "it still flags even when im asking for something else", "you will give it
 * out to qwen"): said plainly, the flagged conversation dropped (runner.ts), and the task handed to an agent here that doesn't run
 * on Claude, the person's own model first. Never retried on Claude.
 */

const FLAG =
  "API Error: Opus 5.5's safeguards flagged this session (https://www.anthropic.com/legal/aup). You may be seeing this for the first time. Try rephrasing the request in a new session or change your model.\nDetails: [cyber]\nRequest ID: req_011ChV429noTXT5JfCzbH144";

test("the flag is read as itself, before a limit or a sign-in, even when its ids hold 429", () => {
  assert.ok(policyFlagged(FLAG));
  assert.ok(!policyFlagged("Claude AI usage limit reached. Try again in 2 hours."));
  assert.ok(!policyFlagged("Not logged in · Please run /login"));
  const said = ADAPTERS.claude.explain(FLAG);
  assert.match(said, /^Claude's safeguards flagged this session \[cyber\], so Claude Code can't go on in this conversation\. Its next instruction starts a new one\.$/);
  assert.ok(policyFlagged(said), "the runner's words are still read as the flag on the server");
  assert.equal(plainError(said), "its model's safeguards stopped this conversation");
  assert.ok(!/—/.test(said));
});

const ada: ActorRef = { id: "u-ada", name: "Ada", kind: "human" };
const tool: ActorRef = { id: "engine", name: "Claude Code", kind: "agent" };
const NOW = Date.UTC(2026, 10, 28, 12);
const laneDef = (id: string, name: string) => ({ type: "lane.added", lane: { id, name, agent: null, control: { kind: "open" }, controlMode: "ask", trigger: { kind: "manual" } } }) as EventBody;
const engine = (over: Partial<LaneEngine>): LaneEngine => ({ tool: "claude", hostId: ada.id, hostName: "Ada", cwd: "/w/lab", online: true, sinceSeq: 0, mode: "edits", ...over }) as LaneEngine;

function run(engines: Record<string, LaneEngine>, error = FLAG) {
  const rows: [ActorRef, EventBody, string?][] = [
    [ada, { type: "session.created", title: "t", ownerId: ada.id, ownerName: ada.name } as EventBody],
    [ada, laneDef("lc", "Claude")],
    [ada, laneDef("lc2", "Claude 2")],
    [ada, laneDef("lq", "lab-coder-27b")],
    [ada, { type: "instruction", text: "Run the recall test on the lab's replay harness.", interrupt: false } as EventBody, "lc"],
    [tool, { type: "run.started", causedBy: 5 } as EventBody, "lc"],
    [tool, { type: "instructions.delivered", seqs: [5] } as EventBody, "lc"],
    [tool, { type: "run.ended", outcome: "error", error } as EventBody, "lc"],
  ];
  const events = rows.map(([actor, body, lane], i) => ({ seq: i + 1, ts: NOW - 60_000, actor, body, ...(lane ? { lane } : {}) }) as SessionEvent);
  const state = { ...project("s", events), engines };
  const appended: EventBody[] = [];
  const handed: { to: string; reason: string; task: string }[] = [];
  const store = { state: async () => state, events: async () => events, append: async (_s: string, _a: ActorRef, body: EventBody) => (appended.push(body), { ok: true, seq: 99 }) };
  const mesh = new AgentMesh(store as never, null as never, async (_sid: string, _lane: string, h: { to: string; reason: string; task: string }) => (handed.push(h), { ok: true as const, toName: h.to }));
  return { mesh, state, events, appended, handed };
}

const own = engine({ tool: undefined, model: "own:u-ada:q01" });

test("a flagged task goes to the person's own model first, never to another Claude Code or Friday Code on Claude", async () => {
  const r = run({ lc: engine({}), lc2: engine({ tool: "claude" }), lq: own, main: engine({ tool: undefined }) });
  const all = limitTargets(r.state, r.events, "lc", NOW).map((t) => t.id);
  assert.ok(all.includes("lq"));
  assert.deepEqual(offProvider(r.state, limitTargets(r.state, r.events, "lc", NOW)).map((t) => t.id), ["lq"], "Friday Code on the session's Claude model and the other Claude are left out");
  await r.mesh.onLimit("s", "lc", NOW);
  assert.equal(r.handed.length, 1);
  assert.equal(r.handed[0]!.to, "lq");
  assert.match(r.handed[0]!.reason, /was stopped by its provider's safeguards, so Friday handed it to lab-coder-27b/);
  assert.match(r.handed[0]!.task, /its provider's safeguards stopped it/);
  assert.match(r.handed[0]!.task, /recall test/);
});

test("with no agent off Claude here, nothing is handed on and nothing is retried on Claude", async () => {
  const r = run({ lc: engine({}), lc2: engine({ tool: "claude" }) });
  await r.mesh.onLimit("s", "lc", NOW);
  assert.equal(r.handed.length, 0);
  assert.equal(r.appended.length, 0, "no resume scheduled: the flag doesn't lift by itself");
});

test("another tool counts when no own model is here", async () => {
  const r = run({ lc: engine({}), lc2: engine({ tool: "codex" }) });
  await r.mesh.onLimit("s", "lc", NOW);
  assert.equal(r.handed[0]?.to, "lc2");
});

test("in a crew's room: a flagged mate's task goes to a mate on another provider in a folder of its own; with none, Needs you says so", async () => {
  const { attentionIn } = await import("../src/attention.js");
  const crew = (engines: Record<string, LaneEngine>) => {
    const r = run(engines);
    // A crew's room: options.team, the person driving each mate.
    const team = { ...r.state, options: { ...r.state.options, team: true } };
    const store = { state: async () => team, events: async () => r.events, append: async (_s: string, _a: ActorRef, body: EventBody) => (r.appended.push(body), { ok: true, seq: 99 }) };
    const mesh = new AgentMesh(store as never, null as never, async (_sid: string, _lane: string, h: { to: string; reason: string; task: string }) => (r.handed.push(h), { ok: true as const, toName: h.to }));
    return { ...r, team, mesh };
  };
  // Each mate in its own folder (~/Friday/teammates/<name>): Kit on Codex takes it all the same.
  const r = crew({ lc: engine({ cwd: "/home/ada/Friday/teammates/Nova" }), lc2: engine({ tool: "codex", cwd: "/home/ada/Friday/teammates/Kit" }) });
  await r.mesh.onLimit("s", "lc", NOW);
  assert.equal(r.handed[0]?.to, "lc2");
  assert.match(r.handed[0]!.task, /recall test/);
  assert.ok(!r.appended.some((b) => b.type === "resume.scheduled"), "never tried on Claude again");
  // Handed on: nothing waits on the person (projection handedOn).
  const after = project("s", [...r.events, { seq: 9, ts: NOW, actor: ada, lane: "lc2", body: { type: "instruction", text: "Carry on", interrupt: false, handoff: { fromLane: "lc", fromName: "Claude", toName: "Kit", reason: "flagged", carried: [] } } } as SessionEvent]);
  const driven = (s: typeof after) => ({ ...s, options: { ...s.options, team: true }, engines: r.team.engines, laneDrivers: { ...s.laneDrivers, lc: { id: ada.id, name: ada.name } } }) as never;
  assert.equal(after.handedOn?.lc, 9);
  assert.ok(!attentionIn(driven(after), ada.id).some((a) => a.lane === "lc" && /safeguards/.test(a.text)));
  // Only Claude mates here: nothing handed on, and Needs you says why and what to do.
  const none = crew({ lc: engine({ cwd: "/home/ada/Friday/teammates/Nova" }), lc2: engine({ tool: "claude", cwd: "/home/ada/Friday/teammates/Kit" }) });
  await none.mesh.onLimit("s", "lc", NOW);
  assert.equal(none.handed.length, 0);
  const item = attentionIn(driven(project("s", none.events)), ada.id).find((a) => a.lane === "lc");
  assert.match(item?.text ?? "(none)", /safeguards stopped this conversation, and no crew mate here runs on another provider: give the task to one, or put it another way/);
});
