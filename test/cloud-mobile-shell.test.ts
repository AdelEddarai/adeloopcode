// Phone web shell gate (src/client/mobile/shell-guard.ts, M4): a phone
// browser gets the mobile shell; the desktop app (Electron bridge present)
// and wide windows always get the full app.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isMobileWebShell, MOBILE_SHELL_MAX } from "../src/client/mobile/shell-guard.js";
import { answerBody } from "../src/client/mobile/attention-answer.js";
import { wantedSid } from "../src/client/mobile/deep-link.js";
import { latestEngine, pendingApproval } from "../src/client/mobile/session-asks.js";
import { loadQueue, saveQueue } from "../src/client/mobile/send-queue.js";
import { diffTotals, fileLabel, patchLines } from "../src/client/mobile/diffs.js";
import { agoShort, clock, dayLabel } from "../src/client/mobile/time.js";
import { filterSessions } from "../src/client/mobile/search.js";
import { splitFences } from "../src/client/mobile/code-text.js";
import type { SessionEvent } from "../src/types.js";

test("phone browser (narrow, no desktop bridge) gets the mobile shell", () => {
  assert.equal(isMobileWebShell({ innerWidth: 390 }), true);
  assert.equal(isMobileWebShell({ innerWidth: MOBILE_SHELL_MAX }), true);
});

test("wide windows and the desktop app always get the full app", () => {
  assert.equal(isMobileWebShell({ innerWidth: 1024 }), false);
  assert.equal(isMobileWebShell({ innerWidth: MOBILE_SHELL_MAX + 1 }), false);
  assert.equal(isMobileWebShell({ innerWidth: 390, fridayDesktop: {} }), false, "Electron bridge wins at any width");
  assert.equal(isMobileWebShell({ innerWidth: 1440, fridayDesktop: {} }), false);
});

test("a Needs You row answers through the session's answer route", () => {
  // A permission request: the body the route takes (lane only when one agent asked).
  assert.deepEqual(answerBody({ approval: "appr-1", lane: "main" }, true), {
    lane: "main",
    id: "appr-1",
    approve: true,
  });
  assert.deepEqual(answerBody({ approval: "appr-1" }, false), { id: "appr-1", approve: false });
  // Questions, decisions, mentions and stopped runs have no approval id: they open the session.
  assert.equal(answerBody({}, true), null);
  assert.equal(answerBody({ approval: "   " }, true), null);
});

test("a dashboard link opens its session on the phone", () => {
  assert.equal(wantedSid("?sid=s_abc123"), "s_abc123");
  assert.equal(wantedSid("?sid=%20s_abc123%20"), "s_abc123", "spaces trimmed");
  assert.equal(wantedSid("?other=1"), null);
  assert.equal(wantedSid(""), null);
  assert.equal(wantedSid("?sid="), null);
});

const ev = (seq: number, body: unknown, lane?: string): SessionEvent =>
  ({ seq, ts: seq, actor: { id: "x", name: "X", kind: "agent" }, body, ...(lane ? { lane } : {}) }) as unknown as SessionEvent;

test("the newest unanswered ask is the pending one (in-session approval card)", () => {
  assert.equal(pendingApproval([]), null);
  const ask = ev(3, { type: "engine.approval", id: "a1", scope: "commands", items: ["npm test", 42, "rm -rf build"], why: "deletes files", guard: "delete" }, "main");
  assert.deepEqual(pendingApproval([ask]), {
    id: "a1",
    lane: "main",
    scope: "commands",
    items: ["npm test", "rm -rf build"],
    why: "deletes files",
    guard: "delete",
  });

  const plain = ev(4, { type: "instruction", text: "keep going" });
  assert.equal(pendingApproval([ask, plain])?.id, "a1", "a plain instruction doesn't answer it");

  const answered = ev(5, { type: "instruction", text: "Yes", approval: { id: "a1", approve: true } });
  assert.equal(pendingApproval([ask, answered]), null, "answered by an instruction carrying the id");

  const next = ev(6, { type: "engine.approval", id: "a2", scope: "turn", items: [] });
  assert.equal(pendingApproval([ask, answered, next])?.id, "a2", "a newer ask replaces the answered one");
  assert.equal(pendingApproval([ask, answered, next])?.scope, "turn");

  assert.equal(pendingApproval([ev(1, { type: "run.ended" })]), null, "other events never ask");
});

test("offline queue: kept per session, in order, junk dropped", () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
  assert.deepEqual(loadQueue(storage, "s1"), []);

  saveQueue(storage, "s1", [
    { text: "first", at: 1 },
    { text: "second", at: 2 },
  ]);
  assert.deepEqual(loadQueue(storage, "s1"), [
    { text: "first", at: 1 },
    { text: "second", at: 2 },
  ]);
  assert.deepEqual(loadQueue(storage, "s2"), [], "queues are per session");

  saveQueue(storage, "s1", []);
  assert.deepEqual(loadQueue(storage, "s1"), [], "empty queue clears");

  map.set("acode.queue.s1", "{not json");
  assert.deepEqual(loadQueue(storage, "s1"), [], "corrupt storage reads as empty, never throws");
  map.set("acode.queue.s1", JSON.stringify([{ text: "ok", at: 7 }, { text: "" }, { nope: 1 }, "junk", null]));
  assert.deepEqual(loadQueue(storage, "s1"), [{ text: "ok", at: 7 }], "junk entries are dropped");
});

test("diff cards: totals add up, patches cap, renames read old → new", () => {
  const files = [
    { path: "src/a.ts", status: "modified", additions: 10, deletions: 3, patch: "" },
    { path: "src/b.ts", status: "added", additions: 5, deletions: 0, patch: "" },
    { path: "src/old.ts", status: "renamed", from: "src/older.ts", additions: -2, deletions: Number.NaN, patch: "" },
  ] as never[];
  assert.deepEqual(diffTotals(files), { files: 3, additions: 15, deletions: 3 }, "junk numbers count as zero");
  assert.equal(diffTotals(files, 4).files, 7, "by-name-only files still count in the header");

  assert.equal(fileLabel(files[0] as never), "src/a.ts");
  assert.equal(fileLabel(files[2] as never), "src/older.ts → src/old.ts");

  const small = patchLines("a\nb\nc", 60);
  assert.deepEqual(small.lines, ["a", "b", "c"]);
  assert.equal(small.cut, 0);
  const big = patchLines(Array.from({ length: 75 }, (_, i) => `line ${i}`).join("\n"), 60);
  assert.equal(big.lines.length, 60);
  assert.equal(big.cut, 15);
});

test("clock and short ages read like a person would say them", () => {
  const t = new Date(2026, 11, 11, 9, 5).getTime();
  assert.equal(clock(t), "09:05");
  assert.equal(clock(0), "");
  assert.equal(clock(Number.NaN), "");

  const now = new Date(2026, 11, 11, 12, 0).getTime();
  assert.equal(agoShort(now - 10_000, now), "now");
  assert.equal(agoShort(now - 5 * 60_000, now), "5m");
  assert.equal(agoShort(now - 3 * 3_600_000, now), "3h");
  assert.equal(agoShort(now - 2 * 86_400_000, now), "2d");
  assert.equal(agoShort(0, now), "");
});

test("day separators: Today, Yesterday, then a short date", () => {
  const now = new Date(2026, 11, 12, 15, 30).getTime();
  assert.equal(dayLabel(now - 5 * 60_000, now), "Today");
  assert.equal(dayLabel(new Date(2026, 11, 12, 0, 1).getTime(), now), "Today", "same calendar day, whatever the hour");
  assert.equal(dayLabel(now - 86_400_000, now), "Yesterday");
  assert.equal(dayLabel(new Date(2026, 11, 5, 9, 0).getTime(), now), "5 Dec");
  assert.equal(dayLabel(new Date(2026, 0, 3, 9, 0).getTime(), now), "3 Jan");
  assert.equal(dayLabel(0, now), "");
  assert.equal(dayLabel(now, 0), "");
  assert.equal(dayLabel(Number.NaN, now), "");
});

test("latestEngine reads the newest reserved tool, junk aside", () => {
  assert.equal(latestEngine([]), null);
  assert.equal(latestEngine([ev(1, { type: "engine.expected", tool: "codex" })]), "codex");
  assert.equal(
    latestEngine([ev(1, { type: "engine.expected", tool: "codex" }), ev(2, { type: "engine.expected", tool: "claude" })]),
    "claude",
    "the newest reservation wins",
  );
  assert.equal(latestEngine([ev(1, { type: "engine.expected", tool: "carrier-pigeon" })]), null, "unknown tools don't chip");
  assert.equal(latestEngine([ev(1, { type: "run.ended" })]), null);
});

test("session search matches title, project and tools, case-insensitively", () => {
  const rows = [
    { title: "Fix refunds", project: "shop-api", tools: ["codex"] },
    { title: "Write docs", tools: ["claude"] },
    { title: "Refund report", project: "billing", tools: ["opencode"] },
  ];
  assert.equal(filterSessions(rows, "").length, 3, "empty query keeps everything");
  assert.deepEqual(filterSessions(rows, "refund").map((r) => r.title), ["Fix refunds", "Refund report"]);
  assert.deepEqual(filterSessions(rows, "SHOP").map((r) => r.title), ["Fix refunds"], "project matches");
  assert.deepEqual(filterSessions(rows, "claude").map((r) => r.title), ["Write docs"], "tool matches");
  assert.deepEqual(filterSessions(rows, "nope"), []);
});

test("chat code fences split into words and code, language kept, unclosed runs to the end", () => {
  assert.deepEqual(splitFences(""), []);
  assert.deepEqual(splitFences("just words\ntwo lines"), [{ kind: "text", text: "just words\ntwo lines" }]);
  assert.deepEqual(splitFences("before\n```ts\nconst x = 1;\n```\nafter"), [
    { kind: "text", text: "before" },
    { kind: "code", lang: "ts", text: "const x = 1;" },
    { kind: "text", text: "after" },
  ]);
  assert.deepEqual(splitFences("```\nno lang, no close\nstill code"), [{ kind: "code", lang: "", text: "no lang, no close\nstill code" }]);
  assert.deepEqual(splitFences("a\n\n```\n\nin\n\n```\n\nb"), [
    { kind: "text", text: "a" },
    { kind: "code", lang: "", text: "\nin\n" },
    { kind: "text", text: "b" },
  ]);
});
