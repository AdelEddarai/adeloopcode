// Pushes for finished work, batched, and the morning brief's words (spec 24 wave 4; Arun, 2026-12-08: "I WANT TO MAKE CREW SO
// ADVANCED AND BASICALLY 24/7 READY AGENTS").
import assert from "node:assert/strict";
import test from "node:test";
import { briefWords, cleanSettings, DEFAULT_SETTINGS, type DailyBrief } from "../src/daily-brief.js";
import { DoneBatch, doneSummary, type DoneItem, type PushNote } from "../src/local/phone-push.js";

const item = (who: string, what: string, n: number): DoneItem => ({ who, what, sid: "s1", lane: `l${n}`, once: `s1:${n}` });

test("one finished piece says itself; several say how many and the newest two", () => {
  assert.deepEqual(doneSummary([item("Ivy", "Filed the invoice.", 1)]), { title: "Ivy finished", body: "Filed the invoice.", sid: "s1", kind: "done", lane: "l1" });
  const many = doneSummary([item("Ivy", "Filed the invoice.", 1), item("Sage", "Opened PR #12.", 2), item("Rex", "Fixed the test.", 3)]);
  assert.equal(many.title, "3 done");
  assert.equal(many.body, "Rex: Fixed the test. · Sage: Opened PR #12. · and 1 more");
  assert.equal(many.lane, "l3", "opened, it goes to the newest");
});

test("batched: the first waits a minute for its burst, then at most one push every N minutes saying them all", async () => {
  let now = 0;
  const sent: { once: string; note: PushNote }[] = [];
  const timers: { fn: () => void; at: number }[] = [];
  let every = 15;
  const batch = new DoneBatch({
    push: { on: true, done: async (once, note) => (sent.push({ once, note }), 1) },
    every: async () => every,
    now: () => now,
    schedule: (fn, ms) => (timers.push({ fn, at: now + ms }), 0 as unknown as ReturnType<typeof setTimeout>),
  });
  await batch.add(item("Ivy", "Filed the invoice.", 1));
  await batch.add(item("Sage", "Opened PR #12.", 2));
  await batch.add(item("Sage", "Opened PR #12.", 2));
  assert.equal(timers.length, 1, "one timer for the burst");
  assert.equal(timers[0]!.at, 60_000, "a minute to gather the burst");
  assert.equal(batch.pending, 2, "the same run's end counted once");
  now = 60_000;
  timers.shift()!.fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.note.title, "2 done");
  // The next finish waits out the rest of the 15 minutes since that push.
  now = 120_000;
  await batch.add(item("Rex", "Fixed the test.", 3));
  assert.equal(timers[0]!.at, 60_000 + 15 * 60_000);
  // "Each" sends at once; "Off" sends nothing.
  every = 1;
  await batch.add(item("Ivy", "Again.", 4));
  assert.equal(sent.at(-1)!.note.title, "Ivy finished");
  every = 0;
  const before = sent.length;
  await batch.add(item("Ivy", "Quiet.", 5));
  assert.equal(sent.length, before);
});

test("the brief's settings keep the done pushes' pace and the Slack DM; a pace not offered is refused", () => {
  assert.equal(cleanSettings({ doneEvery: 30, slack: true }).doneEvery, 30);
  assert.equal(cleanSettings({ doneEvery: 7 }).doneEvery, undefined);
  assert.equal(cleanSettings({ slack: "yes" }, { ...DEFAULT_SETTINGS, slack: true }).slack, true);
  assert.deepEqual(cleanSettings({}), DEFAULT_SETTINGS, "nothing new unless set");
});

test("the morning brief as a push: what got done first, what waits on you, what it cost", () => {
  const b = {
    id: "morning:1",
    kind: "morning",
    since: 0,
    until: 1,
    tz: "UTC",
    headline: "2 done",
    done: [{ who: "Ivy", text: "Filed the invoice", where: { sid: "s", title: "Crew", kind: "crew" } }, { who: "Sage", text: "Opened PR #12", where: { sid: "s", title: "Crew", kind: "crew" } }],
    risk: [],
    plan: [],
    decisions: { count: 1, top: [{ sid: "s", title: "Crew", kind: "approval", text: "Run npm publish", seq: 4, agent: "Rex", approval: "a1" }] },
    usage: [],
    cost: { tokens: 320_000, usd: 1.4 },
  } as DailyBrief;
  const w = briefWords(b);
  assert.equal(w.title, "Morning brief");
  assert.deepEqual(w.lines, ["2 done: Ivy filed the invoice; Sage opened PR #12", "1 waits on you: Rex: Run npm publish", "Cost: 320k tokens, $1.40 at list price"]);
});
