// The crew's timeline (crew-timeline.ts; spec 24 wave 4, Arun 2026-12-08: "You always know"): each mate's now, next and overnight.
import assert from "node:assert/strict";
import test from "node:test";
import { doneLine, overnightSince, overnightWords, timelineRow, type TimelineMate } from "../src/crew-timeline.js";

test("overnight starts at 6 pm the evening before, in the person's day", () => {
  // 09:30 on Dec 8 in UTC-8: since 18:00 on Dec 7 there, 02:00 UTC on Dec 8.
  const now = Date.parse("2026-12-08T17:30:00Z");
  assert.equal(new Date(overnightSince(now, -480)).toISOString(), "2026-12-08T02:00:00.000Z");
  assert.equal(new Date(overnightSince(Date.parse("2026-12-08T09:00:00Z"), 0)).toISOString(), "2026-12-07T18:00:00.000Z");
});

test("a run's last words as one line: its first sentence, no markdown, never NO_UPDATE", () => {
  assert.equal(doneLine("## Done\n- **Filed** invoice-2026-11.pdf in Work. Then more."), "Filed invoice-2026-11.pdf in Work.");
  assert.equal(doneLine("NO_UPDATE"), "");
});

test("a mate's row: held work leads Next, then its queue, routines and goals by time, then what wakes it; overnight counts", () => {
  const now = Date.parse("2026-12-08T10:00:00Z");
  const m: TimelineMate = {
    id: "t1",
    name: "Ivy",
    lane: "l1",
    status: "working",
    line: "Reading the invoices",
    queued: 2,
    checkins: [
      { id: "r1", name: "Stand-up", text: "Say what's on", every: "daily", at: "16:00", days: [], tz: "UTC" },
      { id: "r2", text: "Off one", every: "daily", at: "11:00", days: [], tz: "UTC", off: true },
      { id: "w1", text: "triage", every: "daily", at: "09:00", days: [], tz: "UTC", on: { kind: "github", repo: "acme/site", event: "comment" } },
    ],
  };
  const since = overnightSince(now, 0);
  const row = timelineRow(m, {
    runs: [
      { sid: "s", startedAt: since + 1000, endedAt: since + 2000, outcome: "done", said: "Filed the invoice." },
      { sid: "s", startedAt: since + 3000, endedAt: since + 4000, outcome: "error", said: "" },
      { sid: "s", startedAt: since - 9000, endedAt: since - 5000, outcome: "done", said: "Yesterday's." },
    ],
    drafted: 1,
    blocked: 1,
    held: [{ mate: "t1", title: "Weekly digest", until: now + 3_600_000, line: "Held until 11:00, your Claude limit resets then" }, { mate: "t2", title: "x", until: 0, line: "" }],
    since,
    now,
  });
  assert.deepEqual(row.next.map((n) => n.kind), ["held", "queued", "routine", "wake"]);
  assert.equal(row.next[0]!.line, "Held until 11:00, your Claude limit resets then");
  assert.equal(row.next[1]!.title, "2 messages waiting");
  assert.equal(row.next[2]!.title, "Stand-up");
  assert.equal(new Date(row.next[2]!.at!).toISOString(), "2026-12-08T16:00:00.000Z");
  assert.equal(row.next[3]!.title, "A comment on an issue or PR");
  assert.deepEqual(row.overnight.done.map((d) => d.text), ["Filed the invoice."]);
  assert.equal(overnightWords(row.overnight), "1 done · 1 drafted · 1 needs you · 1 failed");
  assert.equal(overnightWords({ done: [], drafted: 0, blocked: 0, failed: 0 }), "Quiet");
});
