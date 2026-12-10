import assert from "node:assert/strict";
import { test } from "node:test";
import { answerable, AWAY_ANSWER, CHECK_BEFORE_DONE, ASK_LESS, doneInTask, doneNudge, failedVerdicts, parseDone, readRepoFacts, repoBriefText, riskyChange, splitHold, splitWay, strayFiles, switchNote, turnEvidence, wantsDone } from "../src/agentic.js";
import { SYSTEM_NOTE } from "../src/engine/hub.js";
import { keepGoingNote, mayKeepGoing, MAX_KEEP_GOING } from "../src/keep-going.js";
import { project } from "../src/session/projection.js";
import { MAIN_LANE, type ActorRef, type EventBody, type HubTask, type SessionEvent } from "../src/types.js";

/** Spec 25, agentic coding sessions (Arun, 2026-12-09: "so agentic and advanced in the coding sessions"): the pure parts. */

const human: ActorRef = { id: "u-ada", name: "Ada", kind: "human" };
const tool: ActorRef = { id: "engine", name: "Claude Code", kind: "agent" };
const friday: ActorRef = { id: "friday", name: "Friday", kind: "system" };
const log = (rows: [ActorRef, EventBody, string?][]): SessionEvent[] => rows.map(([actor, body, lane], i) => ({ seq: i + 1, ts: Date.now(), actor, body, ...(lane && lane !== MAIN_LANE ? { lane } : {}) }) as SessionEvent);
const said = (text: string): EventBody => ({ type: "agent.message", text, toolCalls: [] });
const todo = (...status: string[]): EventBody => ({ type: "agent.message", text: "", toolCalls: [{ id: `t${Math.random()}`, name: "todo", arguments: JSON.stringify({ todos: status.map((s, i) => ({ content: `step ${i}`, status: s })) }) }] });
const start: [ActorRef, EventBody][] = [
  [human, { type: "session.created", title: "t", ownerId: human.id, ownerName: human.name }],
  [human, { type: "instruction", text: "Build the parser and its tests.", interrupt: false }],
  [tool, { type: "run.started", causedBy: 2 }],
  [tool, { type: "instructions.delivered", seqs: [2] }],
];

test("item 1 and 5: every coding tool is told to run the check before its summary and to decide what it reasonably can", () => {
  assert.ok(SYSTEM_NOTE.includes(CHECK_BEFORE_DONE));
  assert.ok(SYSTEM_NOTE.includes(ASK_LESS));
  assert.match(CHECK_BEFORE_DONE, /run the project's own check/);
  assert.match(CHECK_BEFORE_DONE, /preview_screenshot/);
  assert.match(ASK_LESS, /make the reasonable choice, state it in one line, and carry on/);
});

test("item 2: a done condition comes from the task's own Done when lines, or the maker's lines; questions get none", () => {
  assert.equal(doneInTask("Add CSV export.\n\nDone when:\n- toCsv quotes commas\n- a test covers it\n"), "- toCsv quotes commas\n- a test covers it");
  assert.equal(doneInTask("Add CSV export."), null);
  assert.equal(parseDone("NONE"), null);
  assert.equal(parseDone("- `npm test` passes\n- src/csv.js exports toCsv\n- extra\n- dropped"), "- `npm test` passes\n- src/csv.js exports toCsv\n- extra");
  assert.equal(parseDone("Sure! Here you go."), null);
  assert.ok(wantsDone("Add a toCsv encoder to src/csv.js with tests"));
  assert.ok(!wantsDone("why does this fail?"));
  assert.ok(!wantsDone("/compact"));
  const nudge = doneNudge("- npm test passes", { met: false, why: "No test ran.", next: "Run npm test." });
  assert.match(nudge, /^Keep going: the task isn't done yet/);
  assert.match(nudge, /No test ran\. Next: Run npm test\./);
});

test("item 2: the judge's evidence is the run's commands, files and last words", () => {
  const events = log([
    ...start,
    [tool, { type: "agent.message", text: "", toolCalls: [{ id: "c1", name: "shell", arguments: JSON.stringify({ command: "npm test" }) }] }],
    [tool, { type: "tool.result", callId: "c1", name: "shell", output: "ok", isError: false } as EventBody],
    [tool, said("Done: the parser is in.")],
  ]);
  const ev = turnEvidence(events, project("s", events), MAIN_LANE, 3);
  assert.equal(ev.answer, "Done: the parser is in.");
  assert.equal(ev.tests, "pass");
  assert.deepEqual(ev.commands, [{ command: "npm test", ok: true }]);
});

test("item 3: a heavy task splits by itself only under Full access, is offered otherwise, and never where it doesn't belong", () => {
  const base = { heavy: true, lane: MAIN_LANE, freehand: false, folder: true, byPerson: true };
  assert.equal(splitWay({ ...base, mode: "full" }), "auto");
  assert.equal(splitWay({ ...base, mode: "edits" }), "offer");
  assert.equal(splitWay({ ...base, mode: "plan" }), null);
  assert.equal(splitWay({ ...base, mode: "full", freehand: true }), null, "Freehand adds nothing");
  assert.equal(splitWay({ ...base, mode: "full", team: true }), null);
  assert.equal(splitWay({ ...base, mode: "full", captain: true }), null);
  assert.equal(splitWay({ ...base, mode: "full", hub: "running" }), null);
  assert.equal(splitWay({ ...base, mode: "full", lane: "l2" }), null);
  assert.equal(splitWay({ ...base, mode: "full", heavy: false }), null);
});

test("item 3: the message a plan was made from is held while it waits, taken once it runs, and given back if cancelled", () => {
  const task: HubTask = { id: "t1", title: "A", instruction: "Do the first part well", files: ["a.ts"], dependsOn: [], tier: "standard" };
  const planned: [ActorRef, EventBody] = [friday, { type: "hub.planned", id: "h1", goal: "Refactor", tasks: [task, { ...task, id: "t2", files: ["b.ts"] }], width: 2, tools: ["claude"], by: "Ada", from: 2 }];
  const e1 = log([...start.slice(0, 2), planned]);
  assert.equal(splitHold(project("s", e1), e1, 2), "hold");
  const e2 = log([...start.slice(0, 2), planned, [friday, { type: "hub.approved", id: "h1", tasks: [task] }]]);
  assert.equal(splitHold(project("s", e2), e2, 2), "taken");
  const e3 = log([...start.slice(0, 2), planned, [friday, { type: "hub.ended", id: "h1", outcome: "cancelled", tasks: 2, done: 0 }]]);
  assert.equal(splitHold(project("s", e3), e3, 2), null);
  assert.equal(splitHold(project("s", e1), e1, 99), null, "another message isn't held");
  assert.equal(project("s", e1).hub?.from, 2);
});

test("item 4: the live brief reads the script's output into PRs touching the task's files, issues, CI, commits and known failures", () => {
  const out = [
    "$ echo '@@commits'; git log …",
    "@@commits",
    "a1b2c3d Fix cart totals (Bea, 2 hours ago)",
    "e4f5a6b Add coupons (Ada, 1 day ago)",
    "@@branch",
    "main",
    "@@tree",
    "0123456789abcdef0123456789abcdef01234567",
    "@@prs",
    JSON.stringify([{ number: 12, title: "Rework cart", files: [{ path: "src/cart.ts" }] }, { number: 13, title: "Docs", files: [{ path: "README.md" }] }]),
    "@@issues",
    JSON.stringify([{ number: 7, title: "Cart rounds wrong" }]),
    "@@ci",
    JSON.stringify([{ name: "test", status: "completed", conclusion: "failure" }]),
    "(exit 0)",
  ].join("\n");
  const facts = readRepoFacts(out);
  assert.equal(facts.tree, "0123456789abcdef0123456789abcdef01234567");
  assert.equal(facts.commits.length, 2);
  const text = repoBriefText({ ...facts, failing: ["cart rounds"], check: "npm test" }, "Fix rounding in cart.ts");
  assert.match(text, /Open pull requests touching the same files: #12 Rework cart \(src\/cart\.ts\)/);
  assert.match(text, /Other open pull requests: #13 Docs/);
  assert.match(text, /Issues assigned to the person: #7 Cart rounds wrong/);
  assert.match(text, /CI on main: failure \(test\)/);
  assert.match(text, /a1b2c3d Fix cart totals/);
  assert.match(text, /Already failing before you start .*cart rounds/);
  assert.match(text, /This project's check: `npm test`/);
  assert.equal(repoBriefText({ commits: [], prs: [], issues: [], ci: [], failing: [] }, "x"), "", "nothing known: nothing said");
});

test("item 5: a question is answered for the person only when it can be, never one on the go-ahead list", () => {
  assert.ok(answerable("Which should I use for the cache, (a) Redis or (b) an in-memory map? I recommend (a)."));
  assert.ok(answerable("Shall I continue with the rest?"));
  assert.ok(answerable("Should the file live in src/lib or src/util?"));
  assert.ok(!answerable("Should I push this to main?"));
  assert.ok(!answerable("Ready to merge the PR?"));
  assert.ok(!answerable("Which API key should I use?"));
  assert.ok(!answerable("Shall I delete the old migrations?"));
  assert.ok(!answerable("Done: all set."));
  assert.match(AWAY_ANSWER, /nobody will answer that/, "settles the question card (projection.ts)");
  assert.match(AWAY_ANSWER, /Use your recommended option/);
  // The away answer counts as the question's answer, so the card goes once it is read.
  const e = log([...start, [tool, { type: "agent.question", question: "Redis or a map?", options: ["Redis", "Map"], to: "u-ada", toName: "Ada" } as EventBody], [friday, { type: "instruction", text: AWAY_ANSWER, interrupt: false, keepGoing: true }]]);
  assert.equal(project("s", e).openQuestions[MAIN_LANE]?.answer, 6);
});

test("item 5: a run ending on a question may still be told to go on with an away answer, but never past a command to approve", () => {
  const e = log([...start, [tool, said("Redis or a map?")]]);
  const s = project("s", e);
  const asking = { ...s, openQuestions: { [MAIN_LANE]: { seq: 5, lane: MAIN_LANE, question: "Redis or a map?", to: "u", toName: "Ada" } } };
  assert.equal(mayKeepGoing(asking, e, MAIN_LANE), false);
  assert.equal(mayKeepGoing(asking, e, MAIN_LANE, { asking: true }), true);
  assert.equal(mayKeepGoing({ ...asking, approvals: { [MAIN_LANE]: { id: "a" } } } as never, e, MAIN_LANE, { asking: true }), false);
});

test("item 6: two failed checks since the person last spoke move the task on; a person's word starts the count again", () => {
  const verdict = (run: number, phase: string): EventBody => ({ type: "proof.verdict", run, root: run, try: 1, phase, claims: 0, stages: [], checks: [], files: [], lines: { add: 0, del: 0 }, notChecked: [], where: "x", started: 0 }) as unknown as EventBody;
  const e = log([...start, [friday, verdict(4, "checking")], [friday, verdict(4, "failed")], [friday, verdict(9, "failed")]]);
  assert.equal(failedVerdicts(e, MAIN_LANE), 2);
  const after = log([...start, [friday, verdict(4, "failed")], [human, { type: "instruction", text: "try again", interrupt: false }], [friday, verdict(9, "failed")]]);
  assert.equal(failedVerdicts(after, MAIN_LANE), 1);
  assert.equal(switchNote("Claude Code", "Codex", "verdicts"), "Claude Code missed the check twice, so Friday handed the task to Codex to carry on.");
});

test("item 7: a nudge counts against the cap only when nothing moved since the last one", () => {
  const nudge = (): [ActorRef, EventBody] => [friday, { type: "instruction", text: "Keep going", interrupt: false, keepGoing: true }];
  // Eight nudges, each followed by new words and a step closed: still told to go on.
  const moving: [ActorRef, EventBody][] = [];
  for (let i = 0; i < 8; i++) moving.push([tool, todo(...Array.from({ length: 10 }, (_, k) => (k <= i ? "completed" : "pending")))], [tool, said(`Step ${i} done.`)], nudge());
  moving.push([tool, todo(...Array.from({ length: 10 }, (_, k) => (k <= 8 ? "completed" : "pending")))], [tool, said("Step 8 done.")]);
  const e = log([...start, ...moving]);
  assert.ok(MAX_KEEP_GOING < 8);
  assert.match(keepGoingNote(project("s", e), e, MAIN_LANE) ?? "", /your plan still has 1 step open/);
  // Five in a row with nothing between them: the end.
  const still = log([...start, ...Array.from({ length: MAX_KEEP_GOING }, nudge), [tool, todo("pending")], [tool, said("Started.")]]);
  assert.equal(keepGoingNote(project("s", still), still, MAIN_LANE), null);
});

test("item 8: a change to what guards access, money, data or what ships, or a big one, is risky", () => {
  const f = (path: string, add = 5, status: "modified" | "deleted" = "modified") => ({ path, additions: add, deletions: 0, status });
  assert.match(riskyChange([f("src/auth/session.ts")]) ?? "", /src\/auth\/session\.ts/);
  assert.ok(riskyChange([f("db/migrations/001_users.sql")]));
  assert.ok(riskyChange([f("package.json")]));
  assert.ok(riskyChange([f("src/a.ts", 700)]));
  assert.equal(riskyChange([f("src/format.ts"), f("README.md")]), null);
});

test("item 9: a part's change to another part's file is stray, unless that part already landed", () => {
  const tasks = [
    { id: "t1", title: "Cart", files: ["src/cart.ts"] },
    { id: "t2", title: "Totals", files: ["src/totals.ts", "src/money/"] },
  ];
  assert.deepEqual(strayFiles({ id: "t1" }, tasks, ["src/cart.ts", "src/totals.ts", "src/money/round.ts", "src/new.ts"]), [
    { path: "src/totals.ts", owner: "Totals" },
    { path: "src/money/round.ts", owner: "Totals" },
  ]);
  assert.deepEqual(strayFiles({ id: "t1" }, tasks, ["src/totals.ts"], new Set(["t2"])), []);
});
