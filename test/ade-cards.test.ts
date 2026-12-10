import assert from "node:assert/strict";
import { test } from "node:test";
import {
  asksIn,
  batchEdits,
  batchDiff,
  cardText,
  chartOf,
  devServerOf,
  fencesMade,
  fieldOf,
  fixText,
  foldReads,
  foldRuns,
  framesIn,
  isLong,
  layoutGraph,
  logSummary,
  marksOf,
  orAsk,
  parseGraph,
  pickedIn,
  planInText,
  planOf,
  previewIn,
  readOnlyQuery,
  rerunPolicy,
  searchLog,
  sendBackText,
  shapeOf,
  storyEdits,
  storyWords,
  tableIn,
  testCardOf,
  topicOf,
  versioned,
  type AdeCall,
} from "../src/ade.js";

// The ADE redesign's cards, from what the agents already do (Friday Work HQ/product/designs/ade-session; Arun, 2026-12-06).

const todo = (at: number, statuses: string[], titles = ["Read how plans are priced", "Price per item in the plan API", "Build the seats control", "Sort the invoices table", "Tests for seat pricing", "Open a pull request"]): AdeCall => ({
  id: `p${at}`,
  name: "todo",
  args: { todos: titles.map((content, i) => ({ content, activeForm: content, status: statuses[i] ?? "pending" })) },
  at,
});

test("plan card: TodoWrite steps with times from the updates, the running step's sub-steps, and the pull request asking first", () => {
  const calls: AdeCall[] = [
    todo(1_000, ["in_progress"]),
    { id: "r1", name: "read", args: { file_path: "src/checkout/plan.ts" }, at: 2_000, output: "…" },
    todo(13_000, ["completed", "in_progress"]),
    todo(61_000, ["completed", "completed", "in_progress"]),
    { id: "e1", name: "edit", args: { file_path: "src/checkout/SeatStepper.tsx", old_string: "", new_string: Array.from({ length: 64 }, (_, i) => `l${i}`).join("\n") }, at: 62_000, output: "ok" },
    { id: "s1", name: "shell", args: { command: "npx tsc --noEmit" }, at: 70_000, running: true },
  ];
  const plan = planOf(calls, true, 127_000)!;
  assert.equal(plan.total, 6);
  assert.equal(plan.done, 2);
  assert.deepEqual(plan.steps.map((s) => s.status), ["done", "done", "running", "pending", "pending", "gate"]);
  assert.equal(plan.steps[0]!.ms, 12_000);
  assert.equal(plan.steps[1]!.ms, 48_000);
  assert.equal(plan.steps[2]!.ms, 66_000);
  assert.deepEqual(plan.steps[2]!.subs, [{ title: "Wrote SeatStepper.tsx", fact: "+64" }, { title: "Typechecking", running: true }]);
  // Finished: nothing is running any more.
  assert.equal(planOf(calls, false)!.steps[2]!.status, "pending");
  // Codex's update_plan, as it says it.
  const codex = planOf([{ id: "u", name: "update_plan", args: { plan: [{ step: "Find the bug", status: "completed" }, { step: "Fix it", status: "in_progress" }] }, at: 5 }], true)!;
  assert.equal(codex.from, "update_plan");
  assert.deepEqual(codex.steps.map((s) => [s.title, s.status]), [["Find the bug", "done"], ["Fix it", "running"]]);
  assert.equal(planOf([{ id: "x", name: "read", args: {} }], true), null);
});

test("plan card: a plan written as text when the tool has no plan tool", () => {
  const p = planInText("Here's what I'll do.\n\nPlan:\n1. Read the pricing code\n2. Add seats to the API\n3. Open a pull request\n\nStarting now.")!;
  assert.deepEqual(p.steps.map((s) => s.status), ["pending", "pending", "gate"]);
  assert.equal(planInText("1. one thing"), null);
});

test("grouped tool calls: consecutive reads fold into one line titled from the thought before them", () => {
  type S = { id: string; k: "read" | "search" | null; f: string; t?: string };
  const steps: S[] = [
    { id: "1", k: "read", f: "src/checkout/plan.ts", t: "Let me look at how plans are priced before changing anything." },
    { id: "2", k: "read", f: "src/checkout/tax.ts" },
    { id: "3", k: "search", f: "" },
    { id: "4", k: "read", f: "src/checkout/types.ts" },
    { id: "5", k: "read", f: "src/checkout/a.ts" },
    { id: "6", k: "read", f: "src/checkout/b.ts" },
    { id: "7", k: null, f: "" },
    { id: "8", k: "read", f: "README.md" },
  ];
  const out = foldReads(steps, (s) => s.k, (s) => s.f, (s) => s.t ?? "");
  assert.equal(out.length, 3);
  assert.equal(out[0]!.kind, "reads");
  assert.equal(out[0]!.title, "Looked at how plans are priced");
  assert.deepEqual(out[0]!.files, ["plan.ts", "tax.ts"]);
  assert.equal(out[0]!.more, 3);
  assert.equal(out[1]!.kind, "one");
  assert.equal(out[2]!.kind, "one");
  assert.equal(topicOf("I'll check where the seat price is set."), "where the seat price is set");
  assert.equal(topicOf("Reading files."), "");
  // No thought: the folder they're all in.
  assert.equal(foldReads([{ k: "read", f: "src/a/x.ts" }, { k: "read", f: "src/a/y.ts" }], (s) => s.k as "read", (s) => s.f)[0]!.title, "Looked at src/a");
});

test("story diffs: edits become hunks, related files batch, the agent's own words title them", () => {
  const calls: AdeCall[] = [
    { id: "a", name: "edit", args: { file_path: "src/checkout/plan.ts", old_string: "export function priceFor(plan, seats) {\n  return plan.price;\n}", new_string: "export function priceFor(plan, seats) {\n  const paid = Math.max(0, seats - FREE_SEATS);\n  return plan.base + paid * plan.seatPrice;\n}" } },
    { id: "b", name: "edit", args: { file_path: "src/checkout/plan.ts", old_string: "x", new_string: "y" } },
    { id: "c", name: "write", args: { file_path: "src/checkout/SeatStepper.tsx", content: "a\nb\nc" } },
    { id: "d", name: "edit", args: { file_path: "docs/notes.txt", old_string: "1", new_string: "2" }, failed: true },
    { id: "e", name: "apply_patch", args: { input: "*** Begin Patch\n*** Update File: server/routes.ts\n@@ -10,2 +10,3 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = 4;\n*** End Patch" } },
  ];
  const edits = storyEdits(calls);
  assert.deepEqual(edits.map((e) => e.path), ["src/checkout/plan.ts", "src/checkout/plan.ts", "src/checkout/SeatStepper.tsx", "server/routes.ts"]);
  assert.deepEqual(edits[0]!.hunks[0]!.lines.map((l) => l.t), ["-", "+", "+"]);
  assert.equal(edits[2]!.created, true);
  assert.deepEqual(edits[3]!.hunks[0]!.lines.map((l) => [l.t, l.n]), [[" ", 10], ["-", 11], ["+", 11], ["+", 12]]);
  const batches = batchEdits(edits);
  assert.equal(batches.length, 2);
  assert.deepEqual(batches[0]!.files, ["src/checkout/plan.ts", "src/checkout/SeatStepper.tsx"]);
  assert.equal(batches[0]!.added, 2 + 1 + 3);
  const words = storyWords(batches[0]!, ["Now plan.ts charges each seat past the free three at the plan's seat price."]);
  assert.equal(words.from, "agent");
  assert.match(words.why, /each seat past the free three/);
  assert.equal(words.title, "Changed plan.ts and SeatStepper.tsx");
  assert.equal(storyWords(batches[1]!, ["I'll update routes.ts next."]).from, "plain");
  assert.match(batchDiff(batches[0]!), /Hunk 1 \(src\/checkout\/plan\.ts\):\n-  return plan\.price;/);
});

const VITEST = `
 RUN  v2.1.0 /Users/me/acme

 ❯ test/plan.test.ts (3 tests | 1 failed) 38ms
   × prorates a seat added mid-cycle 12ms

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  test/plan.test.ts > checkout > prorates a seat added mid-cycle
AssertionError: expected 1200 to be 600 // Object.is equality
 ❯ prorate src/checkout/plan.ts:92:10
 ❯ onSeatChange src/checkout/plan.ts:54:3
 ❯ test/plan.test.ts:88:12
    at runTest (/Users/me/acme/node_modules/@vitest/runner/dist/index.js:781:11)
    at runSuite (/Users/me/acme/node_modules/@vitest/runner/dist/index.js:909:15)
    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯

 Test Files  1 failed (1)
      Tests  1 failed | 212 passed | 4 skipped (217)
   Duration  38.2s
`;

test("test card: counts, expected and got, the project's frames as links and the libraries' folded, and Fix it's words", () => {
  const card = testCardOf("npx vitest run checkout", VITEST, 38_000)!;
  assert.equal(card.passed, 212);
  assert.equal(card.failed, 1);
  assert.equal(card.skipped, 4);
  assert.equal(card.ms, 38_000);
  const f = card.fails[0]!;
  assert.equal(f.name, "checkout › prorates a seat added mid-cycle");
  assert.equal(f.expected, "600");
  assert.equal(f.got, "1200");
  assert.deepEqual(f.frames.map((x) => `${x.fn} ${x.file}:${x.line}`), ["prorate src/checkout/plan.ts:92", "onSeatChange src/checkout/plan.ts:54", "(anonymous) test/plan.test.ts:88"]);
  assert.equal(f.lib, 3);
  assert.deepEqual(f.libWhere, ["vitest", "node"]);
  assert.match(fixText(card), /prorates a seat added mid-cycle at src\/checkout\/plan\.ts:92\. Expected 600, got 1200\./);
  // Run again, failing the same way: not flaky.
  assert.equal(testCardOf("npx vitest run checkout", VITEST, 1, VITEST)!.repeat, "same");
  // Not a test command, or nothing to draw.
  assert.equal(testCardOf("ls -la", VITEST), null);
  assert.equal(testCardOf("npm test", "hello"), null);
  assert.match(cardText({ kind: "test", card }), /^Tests: 212 passed · 1 failed · 4 skipped\n✗ checkout › prorates a seat added mid-cycle \(expected 600, got 1200\) at src\/checkout\/plan\.ts:92$/);
});

test("test card: playwright's list reporter and pytest's frames", () => {
  const pw = ["Running 189 tests using 4 workers", "  1) [chromium] › e2e/seats.spec.ts:42:18 › seats › adds a seat ─────", "    TimeoutError: waiting for locator('[data-test=seat-stepper]')", "      at /Users/me/acme/e2e/seats.spec.ts:42:18", "  3 failed", "  186 passed (6.7m)"].join("\n");
  const card = testCardOf("npx playwright test", pw)!;
  assert.equal(card.failed, 3);
  assert.equal(card.passed, 186);
  assert.equal(card.fails[0]!.name, "seats › adds a seat");
  assert.equal(card.fails[0]!.file, "e2e/seats.spec.ts");
  const py = framesIn('  File "/home/me/app/src/cart.py", line 12, in total\n  File "/usr/lib/python3.12/site-packages/pytest/x.py", line 3, in run');
  assert.deepEqual(py.own, [{ fn: "total", file: "src/cart.py", line: 12 }]);
  assert.equal(py.lib, 1);
  // Windows paths keep their drive and read as the project's.
  assert.deepEqual(framesIn("    at prorate (C:\\Users\\me\\acme\\src\\checkout\\plan.ts:92:10)").own, [{ fn: "prorate", file: "src/checkout/plan.ts", line: 92, col: 10 }]);
});

test("log card: long output summarized, errors grouped by shape, the excerpt around them, search and marks", () => {
  const lines: string[] = [];
  for (let i = 0; i < 52_000; i++) lines.push(`  ✓ seats › case ${i} (0.${i % 9}s)`);
  lines[31_205] = "  ✗ seats › adds a seat and updates the total (30.0s)";
  lines[31_206] = "    TimeoutError: waiting for locator('[data-test=seat-stepper] button')";
  lines[32_412] = "  ✗ seats › removes a seat (30.0s)";
  lines[32_413] = "    TimeoutError: waiting for locator('[data-test=seat-stepper]')";
  for (let i = 0; i < 38; i++) lines[1000 + i * 10] = `(node:${4000 + i}) [DEP0040] DeprecationWarning: The punycode module is deprecated.`;
  lines.push("41 warnings, 3 errors", "Tests  3 failed | 186 passed (189)");
  const out = lines.join("\r\n");
  assert.ok(isLong(out));
  assert.ok(!isLong("one\ntwo"));
  const card = logSummary(out);
  assert.equal(card.lines, 52_002);
  assert.equal(card.firstError, 31_206);
  const timeout = card.errors.find((e) => /TimeoutError/.test(e.text))!;
  assert.equal(timeout.count, 2);
  assert.equal(card.warnings[0]!.count, 38);
  assert.match(card.warnings[0]!.text, /DeprecationWarning/);
  assert.ok(card.excerpt.some((r) => "fold" in r));
  assert.ok(card.excerpt.some((r) => "n" in r && r.n === 31_206 && r.level === "error"));
  assert.equal(shapeOf("(node:4001) [DEP0040] x 'a' at /a/b/c.ts:3"), shapeOf("(node:99) [DEP0040] x 'zz' at /q/r.ts:12"));
  const all = out.split("\r\n");
  const found = searchLog(all, "seat-stepper");
  assert.equal(found.hits.length, 2);
  assert.equal(found.nearErrors, 2);
  const marks = marksOf(all, "");
  assert.ok(marks.length > 0 && marks.every((m) => m.at >= 0 && m.at < 1));
  assert.deepEqual(foldRuns(Array.from({ length: 20 }, (_, i) => ({ n: i + 1, s: `✓ case ${i}` })), 6).at(-1), { fold: 18 });
  // Only its head and tail here: the whole size from the runner's note.
  assert.equal(logSummary("a\nb", { file: "/x/out-1.log", bytes: 2_100_000, lines: 52_318 }).lines, 52_318);
});

test("dev servers and previews: a local address from a dev command's output, never from a test run", () => {
  assert.deepEqual(devServerOf("npm run dev", "  VITE v5  ready in 300 ms\n\n  ➜  Local:   http://localhost:5173/\n"), { url: "http://localhost:5173/", port: 5173 });
  assert.deepEqual(devServerOf("python3 -m http.server 8000", "Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ..."), { url: "http://localhost:8000/", port: 8000 });
  assert.equal(devServerOf("npm test", "http://localhost:3000"), null);
  assert.equal(previewIn("Done.\nPreview: http://localhost:5173/settings/checkout\n"), "http://localhost:5173/settings/checkout");
});

test("data cards: psql and sqlite tables, read-only checks, and when a pinned card runs again by itself", () => {
  const psql = " plan     | invoices | avg_ms \n----------+----------+--------\n starter  |      120 |   41.2\n team     |    1,840 |  612.9\n business |      310 |   88.0\n(3 rows)\n";
  const t = tableIn(psql)!;
  assert.deepEqual(t.columns, ["plan", "invoices", "avg_ms"]);
  assert.equal(t.rows.length, 3);
  assert.deepEqual(t.numeric, [false, true, true]);
  const c = chartOf(t)!;
  assert.deepEqual(c.labels, ["starter", "team", "business"]);
  assert.deepEqual(c.series[0]!.values, [120, 1840, 310]);
  const lite = tableIn("id|name|seats\n1|Acme|8\n2|Globex|12\n")!;
  assert.deepEqual(lite.rows[1], ["2", "Globex", "12"]);
  const col = tableIn("id  name    seats\n--  ------  -----\n1   Acme    8    \n2   Globex  12   \n")!;
  assert.deepEqual(col.rows[1], ["2", "Globex", "12"]);
  assert.ok(readOnlyQuery(`sqlite3 seed.db "SELECT plan, count(*) FROM invoices GROUP BY plan"`));
  assert.ok(readOnlyQuery(`psql -c "EXPLAIN SELECT * FROM seats"`));
  assert.ok(!readOnlyQuery(`sqlite3 seed.db "DELETE FROM invoices"`));
  assert.ok(!readOnlyQuery(`psql -c "SELECT 1" > out.txt`));
  assert.equal(rerunPolicy(`sqlite3 seed.db "SELECT 1"`, 400), "auto");
  assert.equal(rerunPolicy(`sqlite3 seed.db "SELECT 1"`, 12_000), "manual");
  assert.equal(rerunPolicy(`sqlite3 seed.db "UPDATE a SET b=1"`, 10), "manual");
});

test("questions as forms: numbered asks, either-or, the agent's pick, and which field each is", () => {
  const text = "Pricing is a product call.\n\n1. How seats are priced\n   a. **Same per item** — $12 each past the free ones\n   b. **Tiers** — cheaper past 50 seats\n   c. **By use** — active seats this month\n2. When a seat is added mid-month\n   a. Charge the rest now\n   b. On the next invoice\n\n(I'd pick a for the first.)";
  const asks = asksIn(text);
  assert.equal(asks.length, 2);
  assert.equal(fieldOf(asks[0]!), "cards");
  assert.equal(fieldOf(asks[1]!), "segmented");
  assert.equal(pickedIn(text, asks[0]!), 0);
  const or = orAsk("I can do it either way. Should seats be priced the same, or in tiers?")!;
  assert.deepEqual(or.options.map((o) => o.label), ["The same", "In tiers"]);
  assert.equal(orAsk("Done. Tests pass."), null);
  assert.equal(fieldOf({ question: "Attach the price sheet, if there is one", options: [] }), "file");
});

test("diagrams: the friday-graph fence in lines or JSON, laid out in layers", () => {
  const g = parseGraph('title: Checkout\nnode api "Seats API" src/routes/checkout.ts#putSeats\nnode plan src/checkout/plan.ts\nnode tax "Payments" outside\napi -> plan "prices"\nplan -> tax "charges"')!;
  assert.equal(g.title, "Checkout");
  assert.deepEqual(g.nodes.map((n) => [n.id, n.label, n.file ?? "", n.symbol ?? "", !!n.outside]), [["api", "Seats API", "src/routes/checkout.ts", "putSeats", false], ["plan", "plan.ts", "src/checkout/plan.ts", "", false], ["tax", "Payments", "", "", true]]);
  const l = layoutGraph(g);
  assert.deepEqual(l.nodes.map((n) => n.x), [0, 236, 472]);
  const j = parseGraph('{"nodes":[{"id":"a","file":"src/a.ts"},{"id":"b"}],"edges":[{"from":"a","to":"b"},{"from":"a","to":"zz"}]}')!;
  assert.equal(j.nodes[0]!.label, "a.ts");
  assert.equal(j.edges.length, 1);
  assert.deepEqual(parseGraph("from: src/checkout"), { from: "src/checkout", nodes: [], edges: [] });
  assert.equal(parseGraph("{nope"), null);
});

test("the shelf: fences become items, versions of one thing group, and an edit goes back as a diff", () => {
  const a = fencesMade("Here:\n```html\n<title>Checkout health</title><p>1</p>\n```\nand\n```mermaid\n%% Seats flow\ngraph TD; a-->b\n```", "main", 10);
  assert.deepEqual(a.map((x) => [x.kind, x.title]), [["page", "Checkout health"], ["diagram", "Seats flow"]]);
  const b = fencesMade("```html\n<title>Checkout health</title><p>2</p>\n```", "main", 20);
  const shelf = versioned([...a, ...b]);
  assert.equal(shelf.length, 2);
  assert.deepEqual(shelf.find((x) => x.kind === "page")!.versions, ["10:0", "20:0"]);
  const msg = sendBackText({ title: "Checkout health", lang: "html" }, "<p>1</p>\n<p>x</p>", "<p>1</p>\n<p>y</p>");
  assert.match(msg, /I edited "Checkout health"/);
  assert.match(msg, /2: - <p>x<\/p> {2}→ {2}\+ <p>y<\/p>/);
});

test("phase 3: a card as text for the phone and Slack, where they can't draw it", async () => {
  const { cardTextFor, turnCardsText } = await import("../src/ade.js");
  const { phoneLog } = await import("../src/phone-log.js");
  const call = { id: "t1", name: "shell", args: { command: "npx vitest run checkout" }, output: VITEST, failed: true, ms: 38_000 };
  assert.match(cardTextFor(call)!, /^Tests: 212 passed · 1 failed · 4 skipped/);
  assert.equal(cardTextFor({ id: "t2", name: "shell", args: { command: "ls" }, output: "a\nb" }), null);
  assert.equal(turnCardsText([call, { ...call, id: "t3" }]).length, 1, "the same command once, its newest run");
  const ev = (seq: number, body: object) => ({ seq, ts: seq * 1000, actor: { id: "a", name: "Claude Code", kind: "agent" as const }, body }) as never;
  const phone = phoneLog([ev(1, { type: "agent.message", text: "", toolCalls: [{ id: "t1", name: "shell", arguments: JSON.stringify(call.args) }] }), ev(2, { type: "tool.result", callId: "t1", name: "shell", output: VITEST, isError: true })]);
  const res = phone.find((e: { body: { type: string } }) => e.body.type === "tool.result") as unknown as { body: { output: string } };
  assert.match(res.body.output, /✗ checkout › prorates a seat added mid-cycle \(expected 600, got 1200\) at src\/checkout\/plan\.ts:92/);
});

test("a document's markup is never a log's errors: headings, table rows, list items", async () => {
  const { logSummary } = await import("../src/ade.js");
  const doc = ["### 7. Errors That Announce", "| [Forms](forms.md) | Labels, autocomplete, error messaging |", "- Show errors next to the field", ...Array.from({ length: 300 }, (_, i) => `line ${i}`)].join("\n");
  assert.equal(logSummary(doc).errors.length, 0);
  assert.ok(logSummary("Error: Cannot find module 'x'\n" + Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n")).errors.length > 0);
});
