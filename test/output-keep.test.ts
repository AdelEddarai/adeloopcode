import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FULL_MAX, headTail, keepFull, LOG_MAX, pruneOutputs, redact } from "../src/runner/output-keep.js";

// A step's output kept end to end (ADE redesign, frame 9): the log keeps the head and the tail, the whole is a file, bounded.

test("head and tail: the end of a long run (its summary and failures) stays, the middle is marked, and it fits in the log", () => {
  const lines = Array.from({ length: 50_000 }, (_, i) => `line ${i}`);
  lines.push("Tests  3 failed | 186 passed (189)");
  const out = headTail(lines.join("\n"));
  assert.ok(out.length <= LOG_MAX, `${out.length}`);
  assert.ok(out.startsWith("line 0\n"));
  assert.ok(out.endsWith("Tests  3 failed | 186 passed (189)"));
  assert.match(out, /…\[[\d,]+ lines, [\d,]+ chars not shown here: the whole output is kept\]/);
  assert.equal(headTail("short"), "short");
});

test("the whole output as a file: only when too long for the log, masked, capped at 5 MB, named by the call", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "outkeep-"));
  assert.equal(keepFull("small", "c1", dir), null);
  // Fake keys, built in pieces so no scanner takes the source itself for one.
  const big = `token ${"sk-" + "ant-api03-abcdefghijklmnopqrstuv"}\nGITHUB_TOKEN=${"gh" + "p_abcdefghijklmnopqrstuvwxyz0123"}\n${"x".repeat(30_000)}\nend`;
  const kept = keepFull(big, "c2", dir)!;
  assert.ok(kept);
  assert.match(path.basename(kept.file), /^out-[0-9a-f]{20}\.log$/);
  assert.equal(kept.lines, 4);
  const text = readFileSync(kept.file, "utf8");
  assert.ok(!text.includes("abcdefghijklmnopqrstuv"));
  assert.match(text, /GITHUB_TOKEN=…\[masked\]/);
  assert.ok(text.endsWith("end"));
  const huge = "y".repeat(FULL_MAX + 1_000_000);
  const k2 = keepFull(huge, "c3", dir)!;
  assert.ok(statSync(k2.file).size <= FULL_MAX);
  assert.equal(k2.bytes, huge.length);
  assert.equal(redact("nothing secret"), "nothing secret");
});

test("pruned: older than two weeks, then the oldest until the folder is under its cap", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "outprune-"));
  const now = Date.now();
  const old = path.join(dir, "out-aaaaaaaaaaaaaaaaaaaa.log");
  const fresh = path.join(dir, "out-bbbbbbbbbbbbbbbbbbbb.log");
  writeFileSync(old, "old");
  writeFileSync(fresh, "fresh");
  writeFileSync(path.join(dir, "other.txt"), "kept");
  utimesSync(old, new Date(now - 20 * 86_400_000), new Date(now - 20 * 86_400_000));
  pruneOutputs(dir, now, true);
  assert.deepEqual(readdirSync(dir).sort(), ["other.txt", "out-bbbbbbbbbbbbbbbbbbbb.log"]);
});
