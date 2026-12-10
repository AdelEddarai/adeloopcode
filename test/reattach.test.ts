import assert from "node:assert/strict";
import test from "node:test";
import { lanesToReattach, reattachParams, recentEnough, REATTACH_WINDOW_MS } from "../src/reattach.js";
import type { LaneEngine, SessionState } from "../src/session/projection.js";
import { MAIN_LANE } from "../src/types.js";

/**
 * A computer linking brings back the lanes its coding tools held and lost (reattach.ts): its own offline lanes with a folder,
 * never a teammate's, never one that is online, never one with nowhere to come back to.
 */

const engine = (over: Partial<LaneEngine>): LaneEngine => ({ tool: "codex", hostId: "ada", hostName: "Ada's Mac", cwd: "/Users/ada/app", mode: "full", online: false, sinceSeq: 7, ...over });

test("only this computer's offline lanes with a folder come back, main lane first", () => {
  const state = {
    lanes: [{ id: "l1" }, { id: "l2" }, { id: "l3" }, { id: "l4" }],
    engines: {
      [MAIN_LANE]: engine({}),
      l1: engine({ online: true }),
      l2: engine({ hostId: "ben", hostName: "Ben's PC" }),
      l3: engine({ cwd: "" }),
      l4: engine({ tool: "claude", model: "opus", account: { id: "work", label: "Work" }, copyOf: "/Users/ada/app", handMode: "edits" }),
    },
  } as unknown as SessionState;
  const lanes = lanesToReattach(state, "ada");
  assert.deepEqual(lanes.map((l) => l.lane), [MAIN_LANE, "l4"]);
  assert.deepEqual(reattachParams("s1", "inv", "l4", lanes[1]!.engine, "tok"), {
    sid: "s1",
    invite: "inv",
    actorToken: "tok",
    tool: "claude",
    cwd: "/Users/ada/app",
    mode: "full",
    handMode: "edits",
    lane: "l4",
    model: "opus",
    account: "work",
    copyOf: "/Users/ada/app",
    ifOffline: true,
  });
  // A lane sharing its folder with another by choice comes back sharing it.
  assert.equal(reattachParams("s1", "inv", "l5", engine({ shared: true }), "tok").share, true);
  assert.equal(reattachParams("s1", "inv", "l5", engine({}), "tok").share, undefined);
  // A lent folder with no tool behind it is nobody's to bring back.
  assert.deepEqual(lanesToReattach({ lanes: [], engines: { [MAIN_LANE]: engine({ tool: undefined }) } } as unknown as SessionState, "ada"), []);
});

test("sessions untouched for a week wait to be opened", () => {
  const now = 1_000_000_000_000;
  assert.ok(recentEnough(now - REATTACH_WINDOW_MS + 1, now));
  assert.ok(!recentEnough(now - REATTACH_WINDOW_MS - 1, now));
});

test("only the lanes this computer held come back here: another computer's come back there, by its own runner", async () => {
  const { lanesToReattach } = await import("../src/reattach.js");
  const engine = (machine: string) => ({ hostId: "local", hostName: "Maya", tool: "claude", cwd: "/x", online: false, mode: "full", machine }) as never;
  const state = { lanes: [{ id: "l2", name: "Mini" }], engines: { main: engine("maya-mbp"), l2: engine("maya-mini") } } as never;
  assert.deepEqual(lanesToReattach(state, "local", "maya-mbp").map((x) => x.lane), ["main"]);
  // Without a name for this computer (the hosted service's links), as before: every lane of the host's.
  assert.deepEqual(lanesToReattach(state, "local").map((x) => x.lane), ["main", "l2"]);
});

test("a restart's lanes with work waiting come back first and always, and one start that hangs doesn't hold the rest", async () => {
  // Arun's edge Captain, 2026-12-04: four idle lanes came back, the fifth (cut mid-turn) never did, nor any after it.
  const { reattachAll } = await import("../src/reattach.js");
  const ids = Array.from({ length: 10 }, (_, i) => `l${i}`);
  const state = {
    members: { ada: { role: "owner" } },
    lanes: ids.map((id) => ({ id })),
    engines: Object.fromEntries([[MAIN_LANE, engine({})], ...ids.map((id) => [id, engine({})])]),
    pendingInstructions: [],
    // l8 had its turn cut and put back; l9 was sent a message while it was gone.
    lanePending: { l8: [40], l9: [41] },
    run: { status: "idle", sinceSeq: 0 },
    laneRuns: { l8: { status: "error", sinceSeq: 39, error: "lost its connection when the server restarted" } },
  } as unknown as SessionState;
  const started: string[] = [];
  const lines: string[] = [];
  await reattachAll(
    { id: "ada", name: "Ada" },
    {
      mine: async () => [{ sid: "s1", at: Date.now() }],
      state: async () => state,
      invite: () => "inv",
      actorToken: () => "tok",
      // The first lane's start never settles.
      start: (p) => (started.push(String(p.lane)), p.lane === "l8" ? new Promise(() => {}) : Promise.resolve({})),
      startWaitMs: 20,
      log: (l) => lines.push(l),
    },
  );
  assert.deepEqual(started.slice(0, 2), ["l8", "l9"], "work waiting first");
  assert.equal(started.length, 8, "the idle ones still capped, and every one after the hung start reached");
  assert.ok(!lines.some((l) => l.includes("l8")), "the hung one isn't said brought back");
});

test("a message for this computer's offline coding tool names it to bring back; not one online, another computer's, or one with no folder", async () => {
  const { laneToWake } = await import("../src/reattach.js");
  const state = {
    lanes: [{ id: "l1" }, { id: "l2" }, { id: "l3" }, { id: "l4" }],
    engines: { [MAIN_LANE]: engine({}), l1: engine({ online: true }), l2: engine({ computer: "dev-2" }), l3: engine({ cwd: "" }), l4: engine({ machine: "ada-mini" }) },
  } as unknown as SessionState;
  assert.equal(laneToWake(state, MAIN_LANE, "ada", "ada-mbp")?.cwd, "/Users/ada/app");
  for (const lane of ["l1", "l2", "l3", "l4", "l9"]) assert.equal(laneToWake(state, lane, "ada", "ada-mbp"), null, lane);
  assert.equal(laneToWake(state, MAIN_LANE, "ben", "ada-mbp"), null, "another person's");
});
