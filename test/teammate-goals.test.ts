// A crew mate's goals (teammate-goals.ts, goal-tool.ts; Arun, 2026-11-30: "truly enhance capabilities of these crew mates").
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isCheckIn, quietCheckIns } from "../src/teammate-checkins.js";
import { checkWord, goAnswers, isStepGo, stepGoText, cleanGoal, cleanStep, daysLeft, goalCheckText, goalDue, goalsNote, goalsNow, goalStatus, MAX_READINGS, progress, weekChange, type Goal } from "../src/teammate-goals.js";
import { teammateNote, type Teammate } from "../src/teammates.js";
import { goalCall, type GoalCall } from "../src/goal-tool.js";
import { whyRun } from "../src/run-why.js";
import type { SessionEvent } from "../src/types.js";

const DAY = 86_400_000;
const NOW = Date.parse("2026-11-30T12:00:00Z");
const base = (more: Record<string, unknown> = {}): Goal => cleanGoal({ title: "Reach 1,500 downloads a week", target: 1500, unit: "downloads a week", metric: "GitHub release downloads, last 7 days", due: "2027-01-01", every: "daily", at: "09:00", tz: "UTC", ...more }, "g1", NOW)!;

describe("cleanGoal", () => {
  it("keeps a goal with a number, a source and a date, and its schedule as a routine's", () => {
    const g = base();
    const { id, title, target, direction, unit, due, every, at, tz, readings, steps, created } = g;
    assert.deepEqual({ id, title, target, direction, unit, due, every, at, tz, readings, steps, created }, { id: "g1", title: "Reach 1,500 downloads a week", target: 1500, direction: "up", unit: "downloads a week", due: "2027-01-01", every: "daily", at: "09:00", tz: "UTC", readings: [], steps: [], created: NOW });
  });
  it("takes a number written with commas, a goal to stay under, and one with no number", () => {
    assert.equal(cleanGoal({ title: "x", target: "1,500" }, "g")!.target, 1500);
    assert.equal(cleanGoal({ title: "Keep the docs queue under 5", target: 5, direction: "down" }, "g")!.direction, "down");
    const plain = cleanGoal({ title: "Ship the landing page", due: "2026-12-04" }, "g")!;
    assert.equal(plain.target, undefined);
    assert.equal(plain.direction, undefined);
  });
  it("refuses one with no title, and drops a bad date, a bad time and a bad zone", () => {
    assert.equal(cleanGoal({ target: 5 }, "g"), null);
    const g = cleanGoal({ title: "x", due: "Friday", at: "25:00", tz: "Mars/Base" }, "g")!;
    assert.equal(g.due, undefined);
    assert.equal(g.at, "09:00");
    assert.equal(g.tz, "UTC");
  });
  it("keeps the newest readings, in order", () => {
    const readings = Array.from({ length: MAX_READINGS + 5 }, (_, i) => ({ at: NOW - i * DAY, value: i }));
    const g = base({ readings });
    assert.equal(g.readings.length, MAX_READINGS);
    assert.equal(g.readings.at(-1)!.at, NOW);
  });
  it("never has a step that needs a go-ahead standing as doing before the person said go", () => {
    assert.equal(cleanStep({ text: "Post the notes on X", state: "doing", needs: "outside" }, "s1")!.state, "waiting");
    assert.equal(cleanStep({ text: "Post the notes on X", state: "doing", needs: "outside", go: { at: NOW } }, "s1")!.state, "doing");
    assert.equal(cleanStep({ text: "x", needs: "nonsense" }, "s1")!.needs, undefined);
    assert.equal(cleanStep({ text: "" }, "s1"), null);
  });
});

describe("goalStatus", () => {
  it("is new with no reading, on track on the line to the target, behind under it, reached at it", () => {
    assert.equal(goalStatus(base(), NOW), "new");
    // From 1,000 a month before the due day's month, the line is at about 1,250 halfway.
    const start = Date.parse("2026-12-01T00:00:00Z");
    const half = start + (Date.parse("2027-01-01T23:59:59") - start) / 2;
    const g = (v: number) => base({ readings: [{ at: start, value: 1000 }, { at: half, value: v }] });
    assert.equal(goalStatus(g(1260), half), "on-track");
    assert.equal(goalStatus(g(1100), half), "behind");
    assert.equal(goalStatus(g(1500), half), "reached");
  });
  it("with no date, is behind while the number falls", () => {
    const g = base({ due: undefined, readings: [{ at: NOW - DAY, value: 10 }, { at: NOW, value: 8 }] });
    assert.equal(goalStatus(g, NOW), "behind");
    assert.equal(goalStatus({ ...g, readings: [...g.readings, { at: NOW + 1, value: 9 }] }, NOW), "on-track");
  });
  it("for a number to stay under, is on track under it and behind over it", () => {
    const g = (v: number) => base({ target: 5, direction: "down", readings: [{ at: NOW, value: v }] });
    assert.equal(goalStatus(g(3), NOW), "on-track");
    assert.equal(goalStatus(g(7), NOW), "behind");
    assert.equal(progress(g(10)), 0.5);
  });
  it("for one with no number, is on track until its day passes", () => {
    const g = cleanGoal({ title: "Ship the landing page", due: "2026-12-04" }, "g")!;
    assert.equal(goalStatus(g, NOW), "on-track");
    assert.equal(goalStatus(g, Date.parse("2026-12-06T00:00:00Z")), "behind");
  });
  it("is behind once the mate said it has nothing new to try, paused when off, done when marked", () => {
    const g = base({ due: undefined, readings: [{ at: NOW, value: 900 }], stuck: { at: NOW } });
    assert.equal(goalStatus(g, NOW), "behind");
    assert.equal(goalStatus({ ...g, off: true }, NOW), "paused");
    assert.equal(goalStatus({ ...g, done: NOW }, NOW), "done");
  });
  it("counts the days left and the change over the week", () => {
    assert.equal(daysLeft(base(), NOW), 32);
    const g = base({ readings: [{ at: NOW - 8 * DAY, value: 1000 }, { at: NOW - 7 * DAY, value: 1084 }, { at: NOW, value: 1182 }] });
    assert.ok(Math.abs((weekChange(g, NOW))! - 0.0904) < 1e-3);
  });
});

describe("goalDue", () => {
  it("is due once a slot at its time, never paused or done", () => {
    const at9 = new Date("2026-11-30T09:05:00Z");
    const g = base();
    assert.equal(goalDue(g, at9), "2026-11-30");
    assert.equal(goalDue({ ...g, last: "2026-11-30" }, at9), null);
    assert.equal(goalDue({ ...g, off: true }, at9), null);
    assert.equal(goalDue({ ...g, done: NOW }, at9), null);
    assert.equal(goalDue(g, new Date("2026-11-30T08:00:00Z")), null);
  });
});

describe("the goal check", () => {
  const text = goalCheckText(base({ readings: [{ at: NOW - DAY, value: 1100 }], steps: [{ id: "s1", text: "Post the notes on X", state: "waiting", needs: "outside", at: NOW }, { id: "s2", text: "Tweet daily", state: "declined", at: NOW }] }), NOW);
  it("reads as a check-in: quiet when nothing changed, and its reply's why is the goal", () => {
    assert.equal(isCheckIn(text), true);
    assert.ok(text.includes("NO_UPDATE"), text);
    assert.ok(text.includes("Read the number: GitHub release downloads"), text);
    assert.ok(text.includes("Last reading: 1,100"), text);
    assert.ok(text.includes("[s1] Post the notes on X (waiting, needs the person's go)"), text);
    assert.ok(text.includes("Don't suggest these again"), text);
    assert.equal(checkWord(text), "daily check");
    const ev = (seq: number, body: SessionEvent["body"], kind: "system" | "human" = "system") => ({ seq, ts: seq, lane: "l1", actor: { id: "friday", name: "Friday", kind }, body }) as SessionEvent;
    const events = [ev(1, { type: "instruction", text, interrupt: false } as SessionEvent["body"]), ev(2, { type: "run.started", causedBy: 1 } as SessionEvent["body"]), ev(3, { type: "agent.message", text: "NO_UPDATE", toolCalls: [] } as unknown as SessionEvent["body"]), ev(4, { type: "run.ended", outcome: "done" } as SessionEvent["body"])];
    assert.deepEqual(whyRun(events, events[1]!), { kind: "goal", label: "Goal · daily check" });
    assert.deepEqual([...quietCheckIns(events).quiet].sort(), [1, 2, 3, 4]);
  });
  it("once stuck, asks for the number and quiet unless something moved, not new tries", () => {
    const t = goalCheckText(base({ stuck: { at: NOW, note: "tried posts and the README" } }), NOW);
    assert.ok(t.includes("you said you had nothing new to try (tried posts and the README)"), t);
    assert.ok(!t.includes("action stuck) and in one line"));
  });
  it("on a goal set to suggest only, says not to do the steps", () => {
    assert.ok(goalCheckText(base({ act: false }), NOW).includes("Don't do the steps yourself"), goalCheckText(base({ act: false }), NOW));
  });
});

describe("the mate's note", () => {
  const t: Teammate = { id: "t1", name: "Ivy", role: "Growth", tool: "claude", folder: "/tmp/ivy", lane: "l1", created: NOW };
  it("says nothing of goals when it has none, and keeps never starting new work", () => {
    const note = teammateNote(t, [t]);
    assert.ok(!note.includes("Your goals"));
    assert.ok(note.includes("Never start new work of your own accord."), note);
    assert.equal(goalsNote([{ ...base(), off: true }]), "");
  });
  it("lists its goals and the rule for acting on its own, the numbers coming with its turns", () => {
    const note = teammateNote({ ...t, goals: [base({ readings: [{ at: NOW, value: 1182 }] })] }, [t]);
    assert.ok(note.includes('Your goals, set by the person: "Reach 1,500 downloads a week" [id g1] (reach 1,500 downloads a week), due 2027-01-01.'), note);
    assert.ok(note.includes("you never do before the person says go"), note);
    // The number isn't in the note (its cache would break every check): it leads the turn.
    assert.ok(!note.includes("1,182"));
    assert.ok(goalsNow([base({ readings: [{ at: NOW, value: 1182 }] })], NOW).includes("1,182 now"), goalsNow([base({ readings: [{ at: NOW, value: 1182 }] })], NOW));
  });
});

describe("manage_goal", () => {
  let n = 0;
  const as = (own = true, now = NOW): GoalCall => ({ name: "Ivy", own, now, tz: "UTC", newId: (p) => `${p}${++n}x` });
  it("makes a goal when the person asks the mate to own one, asking how to read a number", () => {
    assert.ok(goalCall([], { action: "create", title: "Reach 1,500 downloads a week", target: 1500 }, as()).isError);
    const r = goalCall([], { action: "create", title: "Reach 1,500 downloads a week", target: 1500, unit: "downloads a week", metric: "GitHub release downloads", due: "2027-01-01" }, as());
    assert.equal(r.isError, undefined, r.output);
    assert.equal(r.next!.length, 1);
    assert.equal(r.next![0]!.every, "daily");
    assert.ok(r.output.includes("checked every day at 09:00, due 2027-01-01"), r.output);
    // A done-or-not goal needs no number.
    assert.equal(goalCall([], { action: "create", title: "Ship the landing page", due: "2026-12-04" }, as()).isError, undefined);
  });
  it("keeps no more than three going, and no two the same", () => {
    const three = [1, 2, 3].map((i) => cleanGoal({ title: `Goal ${i}` }, `g${i}xx`)!);
    assert.ok(goalCall(three, { action: "create", title: "Another" }, as()).output.includes("3 goals"));
    assert.ok(goalCall([three[0]!], { action: "create", title: "goal 1" }, as()).isError);
  });
  it("records a reading on its own goal only, and the number moving clears its stuck", () => {
    const g = base({ readings: [{ at: NOW - DAY, value: 900 }], stuck: { at: NOW - DAY, value: 900 } });
    assert.ok(goalCall([g], { action: "record", value: 950 }, as(false)).isError);
    const r = goalCall([g], { action: "record", value: "1,182", note: "GitHub" }, as());
    assert.equal(r.next![0]!.readings.at(-1)!.value, 1182);
    assert.equal(r.next![0]!.stuck, undefined);
    assert.ok(r.output.includes("was 900"), r.output);
    assert.ok(goalCall([g], { action: "record" }, as()).isError);
    // A past day from the source's history fills in the chart, in order; a day to come isn't one.
    const back = goalCall([g], { action: "record", value: 700, at: "2026-11-01" }, as());
    assert.deepEqual(back.next![0]!.readings.map((r) => r.value), [700, 900]);
    assert.ok(goalCall([g], { action: "record", value: 1, at: "2027-03-01" }, as()).isError);
    assert.equal(goalCall([], { action: "create", title: "x", time: "8:30" }, as()).next![0]!.at, "08:30");
  });
  it("adds steps: ones needing a go-ahead wait, the rest it may start; a declined one isn't suggested again", () => {
    const g = base({ steps: [{ id: "s0", text: "Tweet every day", state: "declined", at: NOW }] });
    const r = goalCall([g], { action: "steps", steps: [{ text: "Add a Windows section to the README", why: "I'll open a PR", state: "doing" }, { text: "Post the notes on X", needs: "outside", state: "doing", button: "Post it" }, { text: "Tweet every day" }] }, as());
    const steps = r.next![0]!.steps;
    assert.deepEqual(steps.map((s) => [s.text, s.state]), [["Tweet every day", "declined"], ["Add a Windows section to the README", "doing"], ["Post the notes on X", "waiting"]]);
    assert.equal(steps[2]!.button, "Post it");
    assert.ok(r.output.includes("Left out, as done or declined already"), r.output);
    // One done already isn't brought back by being suggested again.
    const done = goalCall(r.next!, { action: "steps", steps: [{ text: "Post the notes on X", needs: "outside" }] }, as());
    assert.equal(done.next!.length, 1);
    // On a goal set to suggest only, nothing starts by itself.
    const quiet = goalCall([{ ...g, act: false }], { action: "steps", steps: [{ text: "Fix the link", state: "doing" }] }, as());
    assert.equal(quiet.next![0]!.steps.at(-1)!.state, "suggested");
    // Set not to suggest, it says so.
    assert.ok(goalCall([{ ...g, suggest: false }], { action: "steps", steps: [{ text: "x" }] }, as()).isError);
  });
  it("never moves a step that needs the person's go to doing before they said go", () => {
    const g = base({ steps: [{ id: "s1", text: "Post the notes on X", state: "waiting", needs: "outside", at: NOW }] });
    assert.ok(goalCall([g], { action: "step", step: "s1", state: "doing" }, as()).isError);
    const gone = { ...g, steps: [{ ...g.steps[0]!, state: "doing" as const, go: { at: NOW } }] };
    assert.equal(goalCall([gone], { action: "step", step: "s1", state: "done" }, as()).next![0]!.steps[0]!.state, "done");
  });
  it("says it is stuck once, and pause, resume, done and delete do what they say", () => {
    const g = base();
    const stuck = goalCall([g], { action: "stuck", note: "tried posts" }, as());
    assert.equal(stuck.next![0]!.stuck!.note, "tried posts");
    const again = goalCall(stuck.next!, { action: "stuck" }, as());
    assert.equal(again.next, undefined);
    assert.equal(goalCall([g], { action: "pause" }, as()).next![0]!.off, true);
    assert.equal(goalCall([{ ...g, off: true }], { action: "resume" }, as()).next![0]!.off, undefined);
    assert.equal(goalCall([g], { action: "done" }, as()).next![0]!.done, NOW);
    assert.equal(goalCall([g], { action: "delete", goal: "downloads" }, as()).next!.length, 0);
    assert.ok(goalCall([{ ...g, off: true }], { action: "record", value: 1 }, as()).isError);
  });
});

describe("the person's go on a step", () => {
  it("is their own message in a line, answering the go-ahead it needs once, but never words going out as them unseen", () => {
    const g = { title: "Reach 1,500 downloads a week" };
    const merge = stepGoText(g, { id: "s2", text: "Merge the README PR", needs: "ship" });
    assert.ok(isStepGo(merge));
    assert.equal(merge.split("\n\n")[0], "Go ahead: Merge the README PR.");
    assert.ok(merge.includes("answered yes for you, once"));
    const post = stepGoText(g, { id: "s3", text: "Post the notes on X", needs: "outside" });
    assert.ok(post.includes("show me the exact words with propose_send first"));
    assert.equal(goAnswers("outside"), false);
    assert.equal(goAnswers("ship"), true);
    assert.equal(isStepGo("Go ahead: anything I typed"), false);
  });
});
