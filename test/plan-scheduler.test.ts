// The plan-aware scheduler (plan-scheduler.ts; spec 24 wave 5, Arun 2026-12-08): the crew's own work against its tool's window.
import assert from "node:assert/strict";
import test from "node:test";
import { dueHeld, heldKey, schedule, tightWindow, wakeUrgent, type CrewWork, type Held } from "../src/plan-scheduler.js";
import { cleanCheckIn } from "../src/teammate-checkins.js";

const now = Date.parse("2026-12-08T13:00:00Z");
const s = (ms: number) => Math.round((now + ms) / 1000);
const work: CrewWork = { mate: "t1", name: "Ivy", kind: "routine", id: "r1", title: "Weekly digest", urgent: false, tool: "claude" };

test("a tight window: 80% with its reset within six hours, or 95% within a day; a passed reset holds nothing", () => {
  assert.deepEqual(tightWindow([{ kind: "five_hour", label: "5-hour", usedPercent: 86, resetsAt: s(2 * 3_600_000) }], now), { pct: 86, until: now + 2 * 3_600_000, label: "5-hour" });
  assert.equal(tightWindow([{ kind: "five_hour", usedPercent: 70, resetsAt: s(3_600_000) }], now), null);
  assert.equal(tightWindow([{ kind: "seven_day", usedPercent: 85, resetsAt: s(3 * 86_400_000) }], now), null, "a week's window days off holds nothing");
  assert.ok(tightWindow([{ kind: "seven_day", usedPercent: 97, resetsAt: s(20 * 3_600_000) }], now));
  assert.equal(tightWindow([{ kind: "five_hour", usedPercent: 99, resetsAt: s(-60_000) }], now), null);
  assert.equal(tightWindow([{ kind: "five_hour", usedPercent: 99, resetsAt: null }], now), null);
});

test("non-urgent work waits for the reset and says so in a line; urgent work and room to spare run now", () => {
  const tight = [{ kind: "five_hour", label: "5-hour", usedPercent: 91, resetsAt: s(2 * 3_600_000) }];
  const d = schedule(work, tight, now, "UTC");
  assert.equal(d.run, false);
  if (d.run) return;
  assert.equal(d.until, now + 2 * 3_600_000 + 60_000);
  assert.equal(d.line, "Held until 3:00 PM, your Claude limit resets then");
  assert.deepEqual(schedule({ ...work, urgent: true }, tight, now), { run: true });
  assert.deepEqual(schedule(work, [{ kind: "five_hour", usedPercent: 40, resetsAt: s(3_600_000) }], now), { run: true });
  const held: Held[] = [{ ...work, until: now - 1, line: "", ask: "x", at: 0 }, { ...work, id: "r2", until: now + 1, line: "", ask: "y", at: 0 }];
  assert.deepEqual(dueHeld(held, now).map((h) => h.id), ["r1"]);
  assert.equal(heldKey(work), "t1:routine:r1");
});

test("what woke a mate is urgent when someone waits on it; a routine is when the person says so", () => {
  assert.equal(wakeUrgent({ kind: "github", repo: "a/b", event: "review" }), true);
  assert.equal(wakeUrgent({ kind: "github", repo: "a/b", event: "ci" }), true);
  assert.equal(wakeUrgent({ kind: "github", repo: "a/b", event: "issue" }), false);
  assert.equal(wakeUrgent({ kind: "slack", channel: "x" }), true);
  assert.equal(wakeUrgent({ kind: "app", server: "gmail", preset: "email" }), true);
  assert.equal(wakeUrgent({ kind: "page", url: "https://x.dev", hours: 6 }), false);
  assert.equal(cleanCheckIn({ text: "x", every: "daily", urgent: true }, "r1")!.urgent, true);
  assert.equal(cleanCheckIn({ text: "x", every: "daily", urgent: "yes" }, "r1")!.urgent, undefined);
});
