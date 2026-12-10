import assert from "node:assert/strict";
import test from "node:test";
import { appKind, failCount, helperFor, lastRun, neverRead, projectFor, readCard, seenFrom, splitSeen, withSeen } from "../src/beside.js";
import type { SessionEvent } from "../src/types.js";

/** Friday beside you (spec 23): what the box reads of the app in front, and who takes the task. */

const TERM = `~/code/edge main ❯ npm test

> edge@2.4.0 test
> node --test

✔ cart › adds items (1.2ms)
✖ cart › the total rounds to cents (2.1ms)
  AssertionError: 10.99 !== 11
✖ checkout › the receipt shows the total (1.8ms)
ℹ tests 24
ℹ pass 21
ℹ fail 3
~/code/edge main ❯ `;

test("app kinds come from the bundle id first, then the name", () => {
  assert.equal(appKind("Terminal", "com.apple.Terminal"), "terminal");
  assert.equal(appKind("Cursor", "com.todesktop.230313mzl4w4u92"), "editor");
  assert.equal(appKind("Google Chrome"), "browser");
  assert.equal(appKind("Mail", "com.apple.mail"), "mail");
  assert.equal(appKind("WindowsTerminal"), "terminal");
  assert.equal(appKind("Windows Terminal"), "terminal");
  assert.equal(appKind("Friday 2"), "friday");
});

test("the never list: password managers and Messages always, plus the person's own", () => {
  assert.ok(neverRead("1Password 7"));
  assert.ok(neverRead("Messages"));
  assert.ok(neverRead("Notion", ["notion"]));
  assert.ok(!neverRead("Mail"));
});

test("a terminal's last run: the command, its output, how many failed", () => {
  const r = lastRun(TERM)!;
  assert.equal(r.command, "npm test");
  assert.equal(r.failed, 3);
  assert.ok(r.failedRun);
  assert.ok(r.output.some((l) => l.includes("AssertionError")));
  // Colours and a waiting prompt with nothing typed don't confuse it.
  assert.equal(lastRun("\x1b[32muser@mac edge % \x1b[0mls\nREADME.md\nuser@mac edge % ")!.command, "ls");
  assert.equal(lastRun(""), null);
});

test("fail counts from the common runners", () => {
  assert.equal(failCount("Tests: 2 failed, 10 passed"), 2);
  assert.equal(failCount("  4 failing"), 4);
  assert.equal(failCount("FAILED (failures=1)"), 1);
  assert.equal(failCount("Found 7 errors in 3 files."), 7);
  assert.equal(failCount("all good, 0 failed"), undefined);
});

test("what the box shows of a terminal, and the note sent with the task", () => {
  const s = seenFrom({ app: "Terminal", bundle: "com.apple.Terminal", terminal: TERM, folder: "/Users/a/code/edge" })!;
  assert.deepEqual(s.parts, ["edge", "npm test", "3 failed"]);
  assert.equal(s.bad, "3 failed");
  assert.match(s.note, /npm test/);
  assert.match(withSeen("fix these", s), /^fix these\n\n<what-i-was-on about="[^"]+">\n[\s\S]*AssertionError[\s\S]*<\/what-i-was-on>$/);
  assert.equal(withSeen("fix these", null), "fix these");
  assert.deepEqual(splitSeen(withSeen("fix these\nplease", s)), { text: "fix these\nplease", about: "Terminal · edge · npm test · 3 failed" });
  assert.equal(splitSeen("just words"), null);
});

test("a bank's page says nothing; Friday's own window isn't something you were on", () => {
  const bank = seenFrom({ app: "Google Chrome", url: "https://www.chase.com/account", title: "Accounts" })!;
  assert.deepEqual(bank.parts, []);
  assert.equal(bank.note, "");
  assert.equal(seenFrom({ app: "Friday" }), null);
});

test("an email: subject, attachments, and the body in the note", () => {
  const s = seenFrom({ app: "Mail", bundle: "com.apple.mail", mail: { subject: "Invoice #2231 for November", from: "Acme <accounts@acme.example>", body: "Total $1,240.00", attachments: 1 } })!;
  assert.deepEqual(s.parts, ["Invoice #2231 for November", "1 attachment"]);
  assert.match(s.note, /\$1,240\.00/);
});

test("who takes it: the words first, then the app", () => {
  const mail = seenFrom({ app: "Mail", bundle: "com.apple.mail", mail: { subject: "x", from: "y", body: "z" } });
  const term = seenFrom({ app: "Terminal", bundle: "com.apple.Terminal", terminal: TERM });
  const page = seenFrom({ app: "Safari", bundle: "com.apple.Safari", url: "https://news.example.com/a", title: "News" });
  const local = seenFrom({ app: "Safari", bundle: "com.apple.Safari", url: "http://localhost:5173/cart", title: "Cart" });
  assert.equal(helperFor("add this to expenses and say thanks", mail), "mate");
  assert.equal(helperFor("fix these", term), "code");
  assert.equal(helperFor("what's this about?", page), "mate");
  assert.equal(helperFor("why is it blank?", local), "code");
  assert.equal(helperFor("fix the bug in cart.ts", mail), "code");
  assert.equal(helperFor("hello", null), "unsure");
});

test("the project a folder is in: the deepest that holds it", () => {
  const ps = [{ path: "/Users/a/code" }, { path: "/Users/a/code/edge" }, { path: "C:\\work\\api" }];
  assert.equal(projectFor("/Users/a/code/edge/src", ps)?.path, "/Users/a/code/edge");
  assert.equal(projectFor("/Users/a/code/other", ps)?.path, "/Users/a/code");
  assert.equal(projectFor("C:\\Work\\api\\src", ps)?.path, "C:\\work\\api");
  assert.equal(projectFor("/tmp", ps), undefined);
  assert.equal(projectFor(undefined, ps), undefined);
});

const actor = { id: "m", name: "Ivy", kind: "agent" as const };
const ev = (seq: number, body: SessionEvent["body"]): SessionEvent => ({ seq, ts: seq, actor, body }) as SessionEvent;

test("the card: working with its step, then done with its answer; older turns ignored", () => {
  const events = [
    ev(3, { type: "agent.message", text: "An old answer", toolCalls: [] }),
    ev(4, { type: "run.ended", outcome: "done" }),
    ev(6, { type: "agent.message", text: "", toolCalls: [{ id: "c1", name: "Read", arguments: JSON.stringify({ file_path: "/tmp/invoice-2231.pdf" }) }] }),
  ];
  const working = readCard(events, 5);
  assert.equal(working.state, "working");
  assert.equal(working.step, "Reading invoice-2231.pdf");
  assert.equal(working.answer, "");
  const done = readCard([...events, ev(8, { type: "agent.message", text: "Added $1,240.00 to Expenses and replied.", toolCalls: [] }), ev(9, { type: "run.ended", outcome: "done" })], 5);
  assert.equal(done.state, "done");
  assert.equal(done.answer, "Added $1,240.00 to Expenses and replied.");
  const stopped = readCard([...events, ev(9, { type: "run.ended", outcome: "error", error: "Signed out" })], 5);
  assert.equal(stopped.state, "stopped");
  assert.equal(stopped.error, "Signed out");
});

test("a failed run noticed in a terminal: its title and its one line (beside-notice.ts)", async () => {
  const { failLine, noticedTitle } = await import("../src/local/beside-notice.js");
  const tests = lastRun("~/shop main ❯ npm test\n\n✔ cart › adds items\n✖ cart › the total rounds to cents\n  AssertionError: 10.99 !== 11\nℹ fail 3\n~/shop main ❯ ")!;
  assert.equal(noticedTitle(tests, "shop"), "3 tests failed in shop");
  assert.equal(failLine(tests), "cart › the total rounds to cents");
  const one = { command: "npx vitest run", output: [], failed: 1, failedRun: true };
  assert.equal(noticedTitle(one, "shop"), "1 test failed in shop");
  const build = { command: "npm run build", output: ["src/a.ts(3,1): error TS2304: Cannot find name 'x'."], failedRun: true };
  assert.equal(noticedTitle(build, "shop"), "npm run build failed in shop");
  assert.match(failLine(build), /error TS2304/);
  const tsc = { command: "npx tsc --noEmit -p . --pretty false --incremental", output: [], failed: 2, failedRun: true };
  assert.equal(noticedTitle(tsc, "shop"), "2 errors in shop");
  assert.equal(noticedTitle({ command: "make deploy-staging-with-a-very-long-name", output: [], failedRun: true }, "shop"), "make deploy-staging-with-a-very… failed in shop");
});

test("adapting: the kind of a failed command, the five-then-ask and three-then-never rule, quiet hours, pause", async () => {
  const { failKind, answered, inQuiet, hushed, pauseUntil } = await import("../src/beside.js");
  assert.deepEqual(["npm test", "npx vitest run", "go test ./...", "npx tsc --noEmit", "npm run typecheck", "npm run lint", "cargo clippy", "npm run build", "make", "xcodebuild -scheme App", "node scripts/seed.js"].map(failKind), ["tests", "tests", "tests", "types", "types", "lint", "lint", "build", "build", "build", "other"]);
  let c: ReturnType<typeof answered>["count"] | undefined;
  const asks: boolean[] = [];
  for (let i = 0; i < 6; i++) {
    const r = answered(c, "accept");
    c = r.count;
    asks.push(r.ask);
  }
  assert.deepEqual(asks, [false, false, false, false, true, false], "asks once, at the fifth");
  let d = answered(undefined, "accept").count;
  d = answered(d, "dismiss").count;
  d = answered(d, "dismiss").count;
  assert.equal(answered(d, "accept").never, false);
  const r3 = answered(answered(answered(d, "dismiss").count, "dismiss").count, "dismiss");
  assert.ok(r3.never, "three dismissals in a row");
  assert.equal(answered({ accepts: 4, dismisses: 0 }, "dismiss").count.accepts, 0, "a dismissal starts the five again");
  const at = (h: number, m = 0) => new Date(2026, 11, 8, h, m);
  assert.deepEqual([at(23, 30), at(3), at(7), at(12)].map((t) => inQuiet({ from: "23:00", to: "07:00" }, t)), [true, true, false, false]);
  assert.deepEqual([at(12), at(14)].map((t) => inQuiet({ from: "12:00", to: "13:00" }, t)), [true, false]);
  assert.equal(inQuiet({ from: "09:00", to: "09:00" }, at(9)), false);
  assert.ok(hushed({ pausedUntil: at(13).getTime() }, at(12)));
  assert.ok(!hushed({ pausedUntil: at(11).getTime() }, at(12)));
  assert.equal(new Date(pauseUntil("tomorrow", at(22))).getHours(), 8);
  assert.equal(new Date(pauseUntil("tomorrow", at(22))).getDate(), 9);
});
