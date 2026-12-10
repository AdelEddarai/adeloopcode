// The computer woke: what sleep leaves stale is told once per wake, from the desktop app's word or a clock that jumped, and the watch
// runs only while something listens (client/wake.ts; Arun, 2026-11-30: "build the ... wake recovery").
import assert from "node:assert/strict";
import { mock, test } from "node:test";

test("a wake is told once, from the desktop app or a clock that jumped, and the watch stops with its last listener", async () => {
  mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
  const held: { resume: (() => void) | null } = { resume: null };
  let offs = 0;
  const g = globalThis as unknown as { window: unknown; document: unknown };
  g.window = { setInterval, fridayDesktop: { onResume: (fn: () => void) => ((held.resume = fn), () => void offs++) } };
  g.document = { visibilityState: "visible" };
  try {
    const { onWoke } = await import("../src/client/wake.js");
    let n = 0;
    const off = onWoke(() => n++);
    assert.ok(held.resume, "listens to the desktop app");
    held.resume!();
    held.resume!();
    assert.equal(n, 1, "the desktop app said it twice (a wake and an unlock): once");
    // Later, a sleep only the clock saw: the next tick comes half an hour late.
    mock.timers.tick(10_000);
    mock.timers.setTime(Date.now() + 30 * 60_000);
    mock.timers.tick(5_000);
    assert.equal(n, 2, "a clock that jumped is a wake too");
    off();
    assert.equal(offs, 1, "the last listener gone, the desktop app is let go");
  } finally {
    mock.timers.reset();
    delete (g as { window?: unknown }).window;
    delete (g as { document?: unknown }).document;
  }
});
