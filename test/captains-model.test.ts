// The Captains page's numbers (src/client/captains-model.ts; Arun, 2026-12-04: goals, Captains and the agent board in one page,
// "maximum visibility"): read from a Captain's record as GET /api/managers sends it. Proof per task, estimates from finished tasks,
// goals in order, every ask in one list (a Captain's question, a hold, a plan for Start, an agent's go-ahead, a session's ask, with
// a Captain's own never twice), what a row says now, lanes on one time axis, a task's trail, landing, insights, away and the loose
// sessions. Demo data only.
import assert from "node:assert/strict";
import test from "node:test";
import { asksOf, awayOf, estimator, eventsOf, goalsOf, insightsOf, landingOf, lanesOf, looseSids, nobodyBlocked, nowOf, numbersOf, planLeft, proofCounts, proofOfTask, rowOf, ticksOf, trailOf, type Cap } from "../src/client/captains-model.js";
import type { Need } from "../src/needs-rank.js";

const MIN = 60_000;
const NOW = new Date("2026-12-04T14:07:00").getTime();
const at = (m: number) => NOW + m * MIN;
type T = NonNullable<Cap["plans"]>[number]["tasks"][number];
const task = (id: string, extra: Partial<T>): T => ({ id, text: `${id} title: do the ${id} work`, role: "Coder", after: [], status: "queued", tries: 1, ...extra });

function shop(): Cap {
  return {
    id: "mgr_shop",
    project: { key: "shop", name: "shop-app", folder: "/w/shop" },
    look: "mgr:shop",
    on: true,
    tool: "claude",
    model: "opus",
    autonomy: "run",
    sid: "s_cap",
    log: [{ at: at(-12), kind: "for-you", text: "Show this month or the last 30 days first?", lane: "l_cu" }],
    goals: [{ id: "g1", title: "Add CSV export to Reports", ask: "export", at: at(-50), status: "working", threads: [], notebook: [] }, { id: "g2", title: "Discount codes at checkout", ask: "codes", at: at(-70), status: "working", threads: [] }],
    agents: [
      { id: "a1", name: "Ada", role: "Coder", look: "ada", tool: "claude", model: "claude-opus-5-5", brief: "", status: "done", made: at(-50), task: "t1", sid: "s_cap", lane: "l_op" },
      { id: "a2", name: "Rex", role: "Coder", look: "rex", tool: "codex", model: "gpt-5.5", brief: "", status: "working", state: "running", since: at(-5), activity: "Writing portal.ts", made: at(-50), task: "t2", sid: "s_cap", lane: "l_cx" },
      { id: "a3", name: "Cy", role: "Coder", look: "cy", tool: "cursor", brief: "", status: "working", state: "waiting", since: at(-9), made: at(-50), task: "t3", sid: "s_cap", lane: "l_cu", goAhead: "npm install csv-stringify" },
    ],
    plans: [
      {
        id: "p1",
        goal: "g1",
        at: at(-46),
        status: "running",
        tasks: [
          task("t1", { status: "done", agent: "a1", started: at(-46), ended: at(-40), checked: "14 tests pass", copy: true, applied: true }),
          task("t2", { status: "running", agent: "a2", started: at(-5), after: ["t1"] }),
          task("t3", { status: "running", agent: "a3", started: at(-20), tries: 2, lastError: "400 from /api/export at step 4" }),
          task("t4", { status: "queued", after: ["t2"] }),
        ],
      },
      { id: "p0", goal: "g2", at: at(-60), status: "draft", tasks: [task("d1", {}), task("d2", { after: ["d1"] })] },
      { id: "pold", goal: "g_gone", at: at(-2000), status: "done", tasks: [task("o1", { status: "done", started: at(-2000), ended: at(-1990), checked: "3 tests" }), task("o2", { status: "done", started: at(-1990), ended: at(-1978) })] },
    ],
    threads: [{ sid: "s_loose_kept", title: "Fix flaky cart test", state: "working", since: at(-12), tool: "claude" }],
    chat: [{ at: at(-70), who: "you", text: "add discount codes" }],
  };
}

test("proof per task: proven only with a passing Checked line, checking, failed, else not run", () => {
  assert.equal(proofOfTask({ status: "done", checked: "22 tests pass" }), "ok");
  assert.equal(proofOfTask({ status: "done", checked: "0 failed, 12 passed" }), "ok", "0 failed is a pass");
  assert.equal(proofOfTask({ status: "done", checked: "2 tests failed" }), "bad");
  assert.equal(proofOfTask({ status: "done" }), "nr", "done with nothing run to prove it");
  assert.equal(proofOfTask({ status: "done", checked: "skipped", skipped: true }), "nr");
  assert.equal(proofOfTask({ status: "checking" }), "ck");
  assert.equal(proofOfTask({ status: "failed" }), "bad");
  assert.equal(proofOfTask({ status: "running" }), "nr");
  assert.deepEqual(proofCounts(shop().plans![0]!.tasks), { ok: 1, ck: 0, bad: 0, nr: 3 });
});

test("estimates: the median of finished tasks, per tool with two, overall with three, else none", () => {
  const m = shop();
  const est = estimator([m]);
  // Finished with times: t1 (claude, 6 min), o1 (no tool, 10), o2 (no tool, 12).
  assert.equal(est("claude"), 10 * MIN, "one claude run is too few: the overall median of three");
  assert.equal(est("claude", "mgr_shop:pold:o2"), null, "two runs left overall: no guess");
  const two = estimator([{ ...m, plans: [...m.plans!, { id: "px", goal: "g1", at: at(-300), status: "done", tasks: [task("x1", { status: "done", agent: "a1", started: at(-300), ended: at(-292) })] }] }]);
  assert.equal(two("claude"), 7 * MIN, "two claude runs: their own median");
  // Wall clock left on the running plan: t2 and t3 running (est 10 each) and t4 queued, shared by the two running.
  const left = planLeft(m, m.plans![0]!, est, NOW)!;
  assert.ok(left > 0 && left < 30 * MIN, `about a quarter hour left (${left / MIN} min)`);
});

test("goals: live first, a plan for Start next, done last; a plan whose goal record is gone still shows", () => {
  const gs = goalsOf(shop());
  assert.deepEqual(gs.map((g) => [g.key, g.state]), [["g1", "running"], ["g2", "plan"], ["p:pold", "done"]]);
  assert.equal(gs[0]!.done, 1);
  assert.equal(gs[0]!.total, 4);
  assert.equal(gs[2]!.title, "o1 title", "named by its first task when the goal record is gone");
});

test("asks: a Captain's question, its plan for Start and an agent's go-ahead, then sessions' asks, its own never twice", () => {
  const m = shop();
  const needs: Need[] = [
    { id: "cap~mgr_shop~1", kind: "crew", who: "Captain", where: { title: "shop-app", sid: "s_cap" }, text: "dup", choices: [], free: true, since: at(-12), blocks: { agents: 1, tasks: 0 }, score: 0, why: "" },
    { id: "n1", kind: "approval", who: "Codex", where: { title: "api", sid: "s_api" }, text: "Run rm -rf dist?", detail: "rm -rf dist", choices: [{ label: "Run it", value: "yes" }, { label: "Don't", value: "no" }], free: false, since: at(-20), blocks: { agents: 1, tasks: 1 }, score: 0, why: "Stops an agent" },
    { id: "n2", kind: "question", who: "Claude Code", where: { title: "kept", sid: "s_loose_kept" }, text: "Which file?", choices: [{ label: "A", value: "a" }, { label: "B", value: "b" }], free: true, since: at(-3), blocks: { agents: 0, tasks: 0 }, suggestion: { answer: "b", reason: "B is newer", by: "model" }, score: 0, why: "" },
  ] as Need[];
  const asks = asksOf([m], needs, NOW);
  const kinds = asks.map((a) => a.id.split(":")[0]);
  assert.ok(!asks.some((a) => a.need?.id.startsWith("cap~")), "a Captain's own question comes from its record, not the Needs you list too");
  assert.ok(kinds.includes("ask") && kinds.includes("plan") && kinds.includes("go") && kinds.includes("need"));
  const q = asks.find((a) => a.id.startsWith("ask:"))!;
  assert.equal(q.who, "Cursor", "asked from Cursor's lane");
  assert.equal(q.cap, "mgr_shop");
  const plan = asks.find((a) => a.kind === "plan")!;
  assert.equal(plan.goal, "g2");
  assert.match(plan.question, /Discount codes at checkout/);
  const rm = asks.find((a) => a.need?.id === "n1")!;
  assert.equal(rm.kind, "approval");
  assert.equal(rm.cap, undefined, "a session no Captain minds");
  const kept = asks.find((a) => a.need?.id === "n2")!;
  assert.equal(kept.cap, "mgr_shop", "a thread the Captain keeps going is its");
  assert.deepEqual(kept.options?.find((o) => o.recommended)?.id, "b", "the suggestion is preselected");
  assert.equal(asks[0]!.since <= asks.at(-1)!.since, true, "oldest first");
  assert.equal(nobodyBlocked(asks), false, "the rm ask stops an agent");
  assert.equal(nobodyBlocked(asks.filter((a) => !a.need)), true);
});

test("now: can't start, then a failed task, then a question, then the longest-running live step", () => {
  const m = shop();
  assert.match(nowOf(m, NOW).text, /^Cursor asks: Show this month/);
  assert.equal(nowOf(m, NOW).dot, "need");
  const failed = { ...m, plans: m.plans!.map((p) => (p.id === "p1" ? { ...p, tasks: p.tasks.map((t) => (t.id === "t3" ? { ...t, status: "failed" as const, tries: 2, result: "Walk failed on Upgrade (400)" } : t)) } : p)) };
  assert.equal(nowOf(failed, NOW).dot, "bad");
  assert.match(nowOf(failed, NOW).text, /t3 title failed on try 2/);
  assert.equal(nowOf({ ...m, stall: { at: NOW, why: "Couldn't find Claude Code" } }, NOW).text, "Couldn't find Claude Code");
  const quiet = { ...m, log: [], agents: m.agents!.map((a) => (a.id === "a3" ? { ...a, state: "running" } : a)) };
  const n = nowOf(quiet, NOW);
  assert.equal(n.dot, "live");
  assert.match(n.text, /^Cursor /, "the one at it longest leads");
  assert.equal(n.faces.length, 2);
  assert.equal(nowOf({ ...m, on: false }, NOW).text, "Off");
});

test("a Captain's row: goal and progress, what waits on it, about how long, when it last did something", () => {
  const m = shop();
  const asks = asksOf([m], [], NOW);
  const r = rowOf(m, asks, estimator([m]), NOW);
  assert.equal(r.goal?.title, "Add CSV export to Reports");
  assert.equal(r.goalSub, "1 of 4");
  assert.equal(r.prog, 25);
  assert.equal(r.you, 3, "its question, its plan for Start and Cursor's go-ahead");
  assert.equal(r.eta, "", "no time to go while an agent waits on you (the audit, 2026-12-04)");
  assert.equal(r.last, "now", "an agent is at work");
  assert.equal(r.sub, "Opus", "the model only: fewer grey words (the audit, 2026-12-04)");
  const away = rowOf({ ...m, away: { since: at(-60), until: at(120) } }, asks, estimator([m]), NOW);
  assert.match(away.sub, /^Away until /);
});

test("numbers: agents running, proven today, failed, waiting on you", () => {
  const m = shop();
  const asks = asksOf([m], [], NOW);
  const n = numbersOf([m], asks, NOW);
  assert.equal(n.running, 1, "Codex runs; Cursor waits on you");
  assert.equal(n.proven, 1);
  assert.equal(n.failed, 0);
  assert.equal(n.waiting, 3);
  assert.ok(n.worked >= 6 + 5 + 20 - 1, `minutes of agent time today (${n.worked})`);
});

test("lanes: a lane per agent, a running task spans its estimate, the question pinned, the end check on the Captain's lane", () => {
  const m = shop();
  const p = m.plans![0]!;
  const l = lanesOf(m, p, estimator([m]), NOW)!;
  assert.deepEqual(l.agents.map((a) => a.name), ["Claude Code", "Codex", "Cursor"]);
  assert.equal(l.agents[0]!.model, "Opus 5.5");
  assert.equal(l.agents.find((a) => a.name === "Cursor")!.tag, "needs");
  const t3 = l.tasks.find((t) => t.id === "t3")!;
  assert.equal(t3.status, "waiting");
  assert.match(t3.title, /try 2$/);
  assert.equal(t3.ask?.q, "Show this month or the last 30 days first?");
  assert.equal(t3.est! < NOW, true, "overdue: its estimate is behind it, so no dashed tail");
  const t2 = l.tasks.find((t) => t.id === "t2")!;
  assert.ok(t2.est && t2.est > NOW, "its estimate runs past now: the dashed tail");
  assert.equal(l.tasks.find((t) => t.id === "t1")!.meta, "14 tests pass");
  assert.equal(l.tasks.some((t) => t.id === "t4"), false, "not started: no block yet");
  assert.equal(l.now, NOW);
  assert.ok(l.from < at(-46) && l.to > NOW);
  const done = lanesOf(m, { ...p, status: "done", final: { status: "passed", at: at(-1) }, tasks: p.tasks.map((t) => ({ ...t, status: "done" as const, started: t.started ?? at(-4), ended: at(-2) })) }, estimator([m]), NOW)!;
  assert.equal(done.agents.at(-1)!.name, "Captain");
  assert.equal(done.tasks.at(-1)!.title, "End check");
  assert.equal(done.now, undefined, "a finished goal has no now line");
  assert.equal(lanesOf(m, m.plans![1]!, estimator([m]), NOW), null, "a draft has nothing on the axis");
  const ticks = ticksOf(at(-60), NOW);
  assert.ok(ticks.length >= 3 && ticks.length <= 7);
  assert.equal(ticks[1]! - ticks[0]!, 10 * MIN);
});

test("trail: turns with their files, the failed try, the question, and bringing it in; the record alone when no turns are read", () => {
  const m = shop();
  const t3 = m.plans![0]!.tasks[2]!;
  const bare = trailOf(m, t3, { now: NOW });
  assert.deepEqual(bare.map((s) => s.state), ["failed", "done", "running", "waiting", "pending"]);
  assert.equal(bare[0]!.note, "400 from /api/export at step 4");
  assert.equal(bare[3]!.title, "Show this month or the last 30 days first?");
  const runStart = at(-60);
  const full = trailOf(m, t3, {
    turns: [
      { ask: "Build BillingSection.tsx", start: at(-20), end: at(-14), state: "done", steps: 9 },
      { ask: "", start: at(-13), end: null, state: "running", steps: 3 },
      { ask: "elsewhere", start: at(-59), end: at(-55), state: "done", steps: 1 },
    ],
    edits: [{ at: (at(-16) - runStart) / 1000, file: "src/BillingSection.tsx", added: 40, removed: 2 }],
    runStart,
    now: NOW,
  });
  assert.equal(full[1]!.title, "Build BillingSection.tsx");
  assert.equal(full[1]!.duration, "6m 00s");
  assert.deepEqual(full[1]!.substeps, [{ title: "BillingSection.tsx", detail: "+40 −2" }]);
  assert.equal(full[2]!.title, "Carried on");
  assert.equal(full[2]!.state, "running");
  assert.ok(!full.some((s) => s.title === "elsewhere"), "a turn before the task started isn't its");
  const t1 = trailOf(m, m.plans![0]!.tasks[0]!, { now: NOW });
  assert.ok(t1.some((s) => s.id === "proof" && s.state === "done"));
  assert.ok(!t1.some((s) => s.id === "bring"), "already in the project folder");
});

test("landing, insights, away, events and loose sessions", () => {
  const m = shop();
  const land = landingOf(m, m.plans![0]!);
  assert.deepEqual(land.parts, ["1 in shop-app", "3 still at work", "then it lands in the project folder"]);
  assert.equal(land.hold, false);
  const held = landingOf(m, { ...m.plans![0]!, hold: { kind: "merge", tasks: ["t2"], at: NOW } });
  assert.equal(held.hold, true);
  assert.ok(held.parts.includes("1 wait for your go"));
  const ins = insightsOf(m, estimator([m]), NOW);
  assert.deepEqual(ins.tools.map((t) => t.tool).sort(), ["Claude Code", "Codex", "Cursor"]);
  assert.equal(ins.retries.n, 1);
  assert.equal(ins.asked, 1);
  assert.equal(awayOf([m], NOW), null, "not back from Away");
  const back = awayOf([{ ...m, away: { since: at(-50), until: at(-1), back: at(-1) } }], NOW)!;
  assert.deepEqual(back.items.map((i) => i.kind), ["needs-you", "done"]);
  assert.equal(awayOf([{ ...m, away: { since: at(-50), until: at(-1), back: at(-1), seen: true } }], NOW), null, "seen: gone");
  const evs = eventsOf(m, NOW);
  assert.ok(evs.every((e, i) => i === 0 || evs[i - 1]!.at >= e.at), "newest first");
  assert.ok(evs.some((e) => e.kind === "ok" && e.lead === "Claude Code" && /proved/.test(e.text)));
  assert.ok(evs.some((e) => e.kind === "need" && e.lead === "Cursor"));
  assert.ok(evs.some((e) => e.kind === "plan" && e.lead === "Plan ready" && e.goal === "g2"));
  assert.ok(evs.some((e) => e.kind === "you"));
  assert.deepEqual(looseSids([m], ["s_cap", "s_loose_kept", "s_other", "s_other"]), ["s_other"]);
});
