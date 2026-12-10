// A turn cut short by Friday or its runner restarting (restart-continue.ts): resumed with one line where its conversation holds
// it, at most three times in five minutes on a lane.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTINUE_RESTART, cutShortTurn, RESTART_LIMIT, restartsLately } from "../src/restart-continue.js";
import { MAIN_LANE, type ActorRef, type EventBody, type SessionEvent } from "../src/types.js";

const ada: ActorRef = { id: "u-ada", name: "Ada", kind: "human" };
const tool: ActorRef = { id: "engine", name: "Claude Code", kind: "agent" };
const NOW = Date.UTC(2026, 11, 7, 12);

function log(rows: [ActorRef, EventBody, number?][]): SessionEvent[] {
  return rows.map(([actor, body, ts], i) => ({ seq: i + 1, ts: ts ?? NOW - 60_000, actor, body }) as SessionEvent);
}
const asked: EventBody = { type: "instruction", text: "Fix the cart total.", interrupt: false };

test("a turn the tool had got going on is resumed with a line; one cut before it did anything is sent again whole", () => {
  assert.equal(CONTINUE_RESTART, "Continue where you left off. Your last turn was cut short when Friday restarted.");
  const worked = log([
    [ada, asked],
    [tool, { type: "run.started", causedBy: 1 }],
    [tool, { type: "instructions.delivered", seqs: [1], turn: "t1" }],
    [tool, { type: "agent.message", text: "Looking at the cart.", toolCalls: [] }],
    [tool, { type: "instructions.requeued", seqs: [1], turn: "t1" }],
  ]);
  assert.equal(cutShortTurn(worked, MAIN_LANE, [1]), true);
  const nothingYet = log([
    [ada, asked],
    [tool, { type: "run.started", causedBy: 1 }],
    [tool, { type: "instructions.delivered", seqs: [1], turn: "t1" }],
    [tool, { type: "instructions.requeued", seqs: [1], turn: "t1" }],
  ]);
  assert.equal(cutShortTurn(nothingYet, MAIN_LANE, [1]), false);
  // A message a running turn couldn't take (a steer put back) is no cut turn.
  const steer = log([
    [ada, asked],
    [tool, { type: "instructions.delivered", seqs: [1], turn: "t1" }],
    [tool, { type: "agent.message", text: "On it.", toolCalls: [] }],
    [tool, { type: "instructions.requeued", seqs: [1], steer: true }],
  ]);
  assert.equal(cutShortTurn(steer, MAIN_LANE, [1]), false);
  // Something else queued with it since: a new turn, sent whole.
  assert.equal(cutShortTurn(worked, MAIN_LANE, [1, 9]), false);
});

test("restarts are counted per lane over the last five minutes", () => {
  const cut = (ts: number, lane?: string) => ({ seq: 1, ts, actor: tool, body: { type: "instructions.requeued", seqs: [1], turn: "t" }, ...(lane ? { lane } : {}) }) as SessionEvent;
  const events = [cut(NOW - 60_000), cut(NOW - 120_000), cut(NOW - 180_000), cut(NOW - 240_000), cut(NOW - 10 * 60_000), cut(NOW - 1000, "lx")];
  assert.equal(restartsLately(events, MAIN_LANE, NOW), 4);
  assert.ok(restartsLately(events, MAIN_LANE, NOW) > RESTART_LIMIT, "a fourth in five minutes isn't carried on by itself");
  assert.equal(restartsLately(events, "lx", NOW), 1);
});
