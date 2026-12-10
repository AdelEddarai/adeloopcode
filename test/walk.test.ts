import assert from "node:assert/strict";
import { test } from "node:test";
import { checkStateOf } from "../src/check-state.js";
import type { SessionEvent } from "../src/types.js";
import { decide, sendBackText, verdictFacts, type VerdictBody } from "../src/verdict.js";
import { normalizeWalk, parseWalk, secretField, settle, shouldRerun, stepTitle, typedText, walkFacts, walkLabel, walkSendBack, walkWhy, walkYaml, type WalkResult } from "../src/walk.js";
import { addedWords, planPrompt, planWalk, stepsFromE2e, templateWalk, walkFromE2e, PLAN_MARK } from "../src/walk-plan.js";
import { runWalk, shortUrl, whereInStack, whereOf, type WalkDriver } from "../src/walk-run.js";

const MOCK = `# .friday/walks/checkout-promo.yaml
name: Checkout with a promo code
driver: web            # web | ios | android
start: /checkout
as: test-shopper
widths: [desktop, phone]
steps:
  - open: /checkout
  - see: "Order summary"
  - type: { field: "Promo code", text: "SAVE10" }
  - press: "Apply"
  - see: "−$4.20"            # an expectation
  - press: Place order
  - see: 'Order placed'
  - no: console-errors
`;

test("parseWalk reads the spec's own example, comments and all", () => {
  const w = parseWalk(MOCK)!;
  assert.equal(w.name, "Checkout with a promo code");
  assert.equal(w.start, "/checkout");
  assert.equal(w.as, "test-shopper");
  assert.deepEqual(w.widths, ["desktop", "phone"]);
  assert.deepEqual(w.steps, [{ open: "/checkout" }, { see: "Order summary" }, { type: { field: "Promo code", text: "SAVE10" } }, { press: "Apply" }, { see: "−$4.20" }, { press: "Place order" }, { see: "Order placed" }, { no: "console-errors" }]);
});

test("parseWalk takes a fenced block, an indented map, and JSON", () => {
  const fenced = "Here is the walk:\n```yaml\nname: Sign in\nsteps:\n  - open: /login\n  - type:\n      field: Email\n      text: ada@example.com\n  - press: Sign in\n  - see: Welcome back\n```\nDone.";
  const w = parseWalk(fenced)!;
  assert.deepEqual(w.steps[1], { type: { field: "Email", text: "ada@example.com" } });
  assert.deepEqual(w.steps.at(-1), { see: "Welcome back" });
  const j = parseWalk(JSON.stringify({ name: "J", steps: [{ open: "/a" }, { click: "Go" }, { see: "Gone" }] }))!;
  assert.deepEqual(j.steps, [{ open: "/a" }, { press: "Go" }, { see: "Gone" }]);
});

test("normalizeWalk opens a page first, keeps only this computer's pages, and needs an expectation", () => {
  const w = normalizeWalk({ name: "x", start: "/cart", steps: [{ see: "Cart" }] })!;
  assert.deepEqual(w.steps[0], { open: "/cart" });
  assert.equal(normalizeWalk({ steps: [{ open: "https://evil.example.com/" }, { see: "x" }] })!.steps[0]!.hasOwnProperty("open"), true);
  assert.equal((normalizeWalk({ steps: [{ open: "https://evil.example.com/" }, { see: "x" }] })!.steps[0] as { open: string }).open, "/", "an outside address is dropped, the home page opened instead");
  assert.equal((normalizeWalk({ steps: [{ open: "http://localhost:3000/a?b=1" }, { see: "x" }] })!.steps[0] as { open: string }).open, "/a?b=1");
  assert.equal(normalizeWalk({ steps: [{ open: "/a" }, { press: "Go" }] }), null, "a walk that expects nothing proves nothing");
  assert.equal(normalizeWalk({ steps: Array.from({ length: 40 }, () => ({ see: "x" })) })!.steps.length, 16);
});

test("walkYaml writes what parseWalk reads back", () => {
  const w = parseWalk(MOCK)!;
  const back = parseWalk(walkYaml(w))!;
  assert.deepEqual(back, w);
  assert.match(walkYaml(w), /^name: Checkout with a promo code\n/);
  assert.match(walkYaml(w), /  - type: \{ field: "Promo code", text: "SAVE10" \}/);
  const odd = normalizeWalk({ name: "a: b # c", steps: [{ open: "/" }, { see: 'say "hi": now' }] })!;
  assert.deepEqual(parseWalk(walkYaml(odd)), odd);
});

test("step titles say what a person did, and never what was typed into a private field", () => {
  assert.equal(stepTitle({ open: "/checkout" }), "Opened /checkout");
  assert.equal(stepTitle({ type: { field: "Promo code", text: "SAVE10" } }), "Typed SAVE10 into Promo code");
  assert.equal(stepTitle({ press: "Apply" }), "Pressed Apply");
  assert.equal(stepTitle({ see: "−$4.20" }), "Saw “−$4.20”");
  assert.equal(stepTitle({ no: "console-errors" }), "No console errors");
  assert.equal(stepTitle({ type: { field: "Password", text: "hunter2" } }), "Typed the password into Password");
  assert.equal(stepTitle({ type: { field: "Code", text: "x" } }, { type: "password" }), "Typed the password into Code");
  assert.equal(stepTitle({ type: { field: "Email", text: "ada@example.com" } }), "Typed the email into Email");
  assert.equal(stepTitle({ type: { field: "Card", text: "4242 4242 4242 4242" } }, { autocomplete: "cc-number" }), "Typed the card number into Card");
  assert.equal(stepTitle({ type: { field: "Note", text: "sk-ant-api03-" + "a".repeat(40) } }), "Typed a secret into Note");
});

test("secretField reads type, autocomplete, name and label", () => {
  assert.equal(secretField({ type: "password" }), "password");
  assert.equal(secretField({ name: "api_key" }), "token");
  assert.equal(secretField({ label: "Client secret" }), "secret");
  assert.equal(secretField({ autocomplete: "cc-csc" }), "card number");
  assert.equal(secretField({ type: "email" }), "email");
  assert.equal(secretField({ label: "Promo code", name: "promo" }), null);
  assert.deepEqual(typedText("SAVE10", { label: "Promo code" }), { shown: "SAVE10", masked: false });
});

const step = (n: number, o: Partial<WalkResult["steps"][number]> = {}) => ({ n, title: `Step ${n}`, kind: "action" as const, state: "ok" as const, atMs: n * 1000, ...o });
const result = (o: Partial<WalkResult> = {}): WalkResult => ({ name: "Checkout with a promo code", width: "desktop", url: "localhost:3000/checkout", ok: true, steps: [step(1, { title: "Opened /checkout" })], console: [], network: [], durationMs: 9000, ms: 12000, attempts: 1, ...o });
const failing = (o: Partial<WalkResult> = {}) =>
  result({
    ok: false,
    steps: [step(1, { title: "Opened /checkout" }), step(4, { title: "Pressed Place order" }), step(5, { title: "Saw “Order placed”", kind: "expect", state: "failed", atMs: 24_000, expected: "Order placed", saw: "Something went wrong" }), step(6, { title: "No console errors", kind: "expect", state: "skipped" })],
    console: [{ text: "TypeError: Cannot read properties of undefined (reading 'total')", where: "Checkout.tsx:88", atMs: 23_800 }],
    network: [{ method: "POST", url: "/api/orders", status: 500, body: '{"error":"promo is not a number"}', atMs: 23_500 }],
    frame: "f1",
    ...o,
  });

test("a failed walk is said as its step and what never showed", () => {
  assert.equal(walkWhy(failing()), "Step 5: “Order placed” never showed");
  assert.equal(walkWhy(result({ ok: false, steps: [step(3, { state: "failed", expected: "Apply", title: "Pressed Apply" })] })), "Step 3: couldn't find “Apply”");
  assert.equal(walkWhy(result({ ok: null, why: "no dev server" })), "no dev server");
  assert.deepEqual(walkFacts([result()]), ["0 console errors", "0 failed requests"]);
  assert.deepEqual(walkFacts([failing({ flaky: true })]), ["1 console error", "1 failed request", "was flaky once"]);
});

test("the moment goes back with the step, the time, expected and saw, the console, the network and the frame", () => {
  const spec = parseWalk(MOCK)!;
  const t = walkSendBack({ walk: failing(), spec, tryNext: 2, maxTries: 3 });
  assert.match(t, /^\[Friday\] Friday walked “Checkout with a promo code” after your turn, at a laptop's width \(try 2 of 3\)\./);
  assert.match(t, /Step 5 of 8 failed at 0:24: pressed Place order, expected “Order placed”, saw “Something went wrong”\./);
  assert.match(t, /Console: TypeError: Cannot read properties of undefined \(reading 'total'\) at Checkout\.tsx:88/);
  assert.match(t, /Network: POST \/api\/orders → 500 \{"error":"promo is not a number"\}/);
  assert.match(t, /The frame at 0:24 is attached \(frame-0-24\.jpg\)\./);
  assert.match(t, /```yaml\nname: Checkout with a promo code/);
  // Through sendBackText: the walk's moment when nothing else failed, a line after the check's when a test failed too.
  assert.equal(sendBackText({ why: "", tryNext: 2, walk: { result: failing(), text: t } }), t);
  const both = sendBackText({ why: "1 test failed", tryNext: 2, check: { kind: "tests", command: "npm test", by: "friday", ok: false, ran: true, tail: "boom" }, walk: { result: failing(), text: t } });
  assert.match(both, /`npm test` failed/);
  assert.match(both, /The page's walk “Checkout with a promo code” failed too: Step 5: “Order placed” never showed\./);
});

test("a flake: a failed walk is walked again once; a pass the second time is Verified, was flaky", () => {
  assert.equal(shouldRerun(failing(), 120_000, 30_000), true);
  assert.equal(shouldRerun(result(), 120_000, 30_000), false, "a pass isn't walked again");
  assert.equal(shouldRerun(result({ ok: null }), 120_000, 30_000), false, "one that couldn't run isn't either");
  assert.equal(shouldRerun(failing(), 20_000, 30_000), false, "not without the time for it");
  const flaky = settle(failing(), result({ ms: 10_000 }));
  assert.equal(flaky.ok, true);
  assert.equal(flaky.flaky, true);
  assert.equal(flaky.attempts, 2);
  assert.equal(flaky.ms, 22_000);
  const twice = settle(failing(), failing({ ms: 5000 }));
  assert.equal(twice.ok, false);
  assert.equal(twice.attempts, 2);
  assert.equal(settle(failing(), result({ ok: null })).ok, false, "a re-run that couldn't run keeps the failure");
  assert.equal(settle(result(), failing()).ok, true, "a pass is never replaced");
});

const verdict = (o: Partial<VerdictBody>): VerdictBody => ({ type: "proof.verdict", run: 10, root: 10, try: 1, phase: "verified", claims: 0, stages: [], checks: [], files: [{ path: "app/page.tsx", add: 6, del: 2 }], notChecked: [], where: "This computer", started: 0, ...o });
const passing = { kind: "tests" as const, command: "npm test", by: "friday" as const, ok: true, ran: true, passed: 46, tail: "" };

test("decide: a failed walk fails the run, a passed walk verifies it, one that couldn't run proves nothing by itself", () => {
  assert.deepEqual(decide({ claims: [], agent: [], friday: [passing], tries: 1, walks: [failing()] }), { phase: "failed", why: "Step 5: “Order placed” never showed", send: true });
  assert.equal(decide({ claims: [], agent: [], friday: [passing], tries: 3, walks: [failing()] }).phase, "needs");
  assert.equal(decide({ claims: [], agent: [], friday: [], tries: 1, walks: [result()] }).phase, "verified");
  assert.deepEqual(decide({ claims: [], agent: [], friday: [], tries: 1, walks: [result({ ok: null, why: "no dev server" })] }), { phase: "unproven", why: "the page couldn't be walked: no dev server", send: false });
  assert.equal(decide({ claims: [], agent: [], friday: [passing], tries: 1, walks: [result({ ok: null, why: "no dev server" })] }).phase, "verified", "the tests still prove it");
});

test("the facts line leads with the walk", () => {
  assert.equal(verdictFacts(verdict({ checks: [passing], walks: [result()], walk: { label: "checkout" } })), "Walked checkout · 46 tests pass · 1 file");
  assert.equal(verdictFacts(verdict({ checks: [], walks: [result()], walk: { start: "/" } })), "Walked the home page · 1 file");
  assert.equal(verdictFacts(verdict({ checks: [passing], walks: [failing()] })), "46 tests pass · 1 file");
});

test("Fix it on Needs you carries a failed walk's moment", () => {
  const ev = (seq: number, body: unknown) => ({ seq, ts: seq, actor: { id: "friday", name: "Friday", kind: "system" }, body }) as unknown as SessionEvent;
  const st = checkStateOf([ev(10, { type: "run.ended", outcome: "done" }), ev(11, verdict({ phase: "needs", try: 3, why: "Step 5: “Order placed” never showed", checks: [passing], walks: [failing()] }))], "main", 10);
  assert.equal(st.phase, "failed");
  if (st.phase !== "failed") return;
  assert.equal(st.first, "Step 5: “Order placed” never showed");
  assert.match(st.tail, /Network: POST \/api\/orders → 500/);
});

test("walkLabel names the page", () => {
  assert.equal(walkLabel({ start: "/checkout" }), "checkout");
  assert.equal(walkLabel({ start: "/" }), "the home page");
  assert.equal(walkLabel({ start: "/settings/team-plan?x=1" }), "team plan");
  assert.equal(walkLabel({ start: "/promo.html" }), "promo");
});

// ── The planner ──────────────────────────────────────────────────────────────────────────────────────────────

const PATCH = [
  "@@ -1,3 +1,8 @@",
  ' <h2>Order summary</h2>',
  '+<label for="promo">Promo code</label>',
  '+<input id="promo" placeholder="Promo code">',
  '+<button type="button" id="apply">Apply code</button>',
  "+<p>Your discount shows here</p>",
].join("\n");
const files = [{ path: "public/checkout.html", patch: PATCH }];

test("the planner asks once, with the ask, the agent's words, the pages, the e2e test and the diff", async () => {
  const asked: { system: string; prompt: string }[] = [];
  const reply = "```yaml\nname: Apply a promo code\nstart: /checkout.html\nsteps:\n  - open: /checkout.html\n  - type: { field: Promo code, text: SAVE10 }\n  - press: Apply code\n  - see: \"−$4.20\"\n  - no: console-errors\n```";
  const p = await planWalk({ ask: "Add a promo code field", said: "Added it under the summary.", files, pages: ["/checkout.html"], e2e: [{ file: "e2e/checkout.spec.ts", text: "await page.goto('/checkout.html')" }] }, async (q) => (asked.push(q), reply));
  assert.equal(asked.length, 1, "one model call");
  assert.ok(asked[0]!.system.includes(PLAN_MARK));
  assert.match(asked[0]!.prompt, /Add a promo code field[\s\S]*Added it under the summary[\s\S]*\/checkout\.html[\s\S]*e2e\/checkout\.spec\.ts[\s\S]*Promo code/);
  assert.equal(p.calls, 1);
  assert.equal(p.source, "e2e");
  assert.deepEqual(p.spec.steps[2], { press: "Apply code" });
});

test("planner fallbacks: a model that fails or babbles gives the e2e test's walk, else the diff's, else a smoke walk", async () => {
  const e2e = [{ file: "e2e/checkout.spec.ts", text: ["test('promo', async ({ page }) => {", "  await page.goto('/checkout.html');", "  await page.getByLabel('Promo code').fill('SAVE10');", "  await page.getByRole('button', { name: 'Apply code' }).click();", "  await expect(page.getByText('−$4.20')).toBeVisible();", "});"].join("\n") }];
  const thrown = await planWalk({ ask: "", said: "", files, pages: ["/checkout.html"], e2e }, async () => {
    throw new Error("no model");
  });
  assert.equal(thrown.source, "e2e");
  assert.deepEqual(thrown.spec.steps, [{ open: "/checkout.html" }, { type: { field: "Promo code", text: "SAVE10" } }, { press: "Apply code" }, { see: "−$4.20" }, { no: "console-errors" }]);
  const babble = await planWalk({ ask: "", said: "", files, pages: ["/checkout.html"] }, async () => "Sure! I'd check the page.");
  assert.equal(babble.source, "diff");
  assert.deepEqual(babble.spec.steps, [{ open: "/checkout.html" }, { see: "Promo code" }, { see: "Apply code" }, { press: "Apply code" }, { see: "Your discount shows here" }, { no: "console-errors" }]);
  const none = await planWalk({ ask: "", said: "", files: [{ path: "src/a.css", patch: "+a{color:red}" }], pages: ["/"] }, null);
  assert.equal(none.source, "template");
  assert.equal(none.calls, 0);
  assert.deepEqual(none.spec.steps, [{ open: "/" }, { no: "console-errors" }]);
  assert.equal(none.spec.name, "Open the home page");
});

test("stepsFromE2e reads Playwright and Cypress flows", () => {
  assert.deepEqual(stepsFromE2e(["cy.visit('/login')", "cy.get('#x').type('y') // skipped", "cy.contains('Sign in').click()", "cy.contains('Welcome')"].join("\n")), [{ open: "/login" }, { press: "Sign in" }, { see: "Welcome" }]);
  assert.deepEqual(stepsFromE2e("await page.getByPlaceholder(\"Search\").fill(\"lamp\");\nawait expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();"), [{ type: { field: "Search", text: "lamp" } }, { see: "Results" }]);
  assert.equal(walkFromE2e([{ file: "a.spec.ts", text: "await page.goto('/x')" }], "/x"), null, "nothing to see, no walk");
});

test("the template reads the words the change added; the prompt is cut to size", () => {
  assert.deepEqual(addedWords(files).map((w) => w.text), ["Promo code", "Apply code", "Your discount shows here"]);
  assert.equal(templateWalk({ files, pages: ["/checkout.html"] }).spec.name, "What changed on checkout");
  const big = planPrompt({ ask: "a", said: "b", files: Array.from({ length: 50 }, (_, i) => ({ path: `f${i}.tsx`, patch: "+x".repeat(600) })), pages: ["/"] }, 4000);
  assert.ok(big.length < 6000);
});

// ── The driver ───────────────────────────────────────────────────────────────────────────────────────────────

/** A page as a list of lines; scripts answered by what they ask for. */
function fakePage(o: { lines: string[]; buttons: Record<string, string[]>; fields: string[]; errors?: string[] }) {
  let now = 0;
  let shown = [...o.lines];
  let clicked: string | null = null;
  let typed = "";
  let lastFind: string | null = null;
  const consoleLines: { text: string; t: number }[] = [];
  const d: WalkDriver = {
    goto: async () => null,
    run: async <T,>(js: string): Promise<T> => {
      if (js === "document.readyState") return "complete" as T;
      if (js.includes("window.__fw.find(") || js.includes("k.find(")) {
        const want = JSON.parse(/k\.find\(("(?:[^"\\]|\\.)*")/.exec(js)![1]!) as string;
        const field = js.includes('"field"');
        const there = field ? o.fields.includes(want) : want in o.buttons;
        lastFind = there ? want : null;
        return (there ? { x: 100, y: 200, w: 80, h: 30, info: { type: field && /pass/i.test(want) ? "password" : "text", label: want } } : null) as T;
      }
      if (js.includes(".seen(")) {
        const want = JSON.parse(/seen\(("(?:[^"\\]|\\.)*")/.exec(js)![1]!) as string;
        return (shown.some((l) => l.includes(want)) ? { x: 10, y: 10, w: 100, h: 20 } : null) as T;
      }
      if (js.includes("const alert")) return (shown.at(-1) ?? "") as T;
      return true as T;
    },
    click: async () => {
      clicked = lastFind;
      if (clicked && o.buttons[clicked]) shown = [...shown, ...o.buttons[clicked]!];
      if (clicked === "Place order" && o.errors) for (const e of o.errors) consoleLines.push({ text: e, t: now });
    },
    insertText: async (t) => void (typed = t),
    key: async () => {},
    sleep: async (ms) => void (now += ms),
    now: () => now,
    logs: () => ({ console: consoleLines, network: [] }),
  };
  return { d, typed: () => typed };
}

test("runWalk walks the steps, times them, captions them, and stops at the first failure", async () => {
  const spec = parseWalk(MOCK)!;
  const good = fakePage({ lines: ["Order summary"], buttons: { Apply: ["Promo SAVE10 −$4.20"], "Place order": ["Order placed"] }, fields: ["Promo code"] });
  const ok = await runWalk(good.d, spec, { base: "http://localhost:3000", width: 1280, height: 800, deadline: 1e12, begin: () => 0 });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.steps.map((s) => s.state), Array(8).fill("ok"));
  assert.deepEqual(ok.steps.map((s) => s.title), ["Opened /checkout", "Saw “Order summary”", "Typed SAVE10 into Promo code", "Pressed Apply", "Saw “−$4.20”", "Pressed Place order", "Saw “Order placed”", "No console errors"]);
  assert.equal(good.typed(), "SAVE10");
  assert.ok(ok.steps.every((s, i) => i === 0 || s.atMs >= ok.steps[i - 1]!.atMs), "steps in time order");
  assert.ok(ok.beats.some((b) => b.kind === "caption" && b.text === "4/8  Pressed Apply"));
  assert.ok(ok.beats.some((b) => b.kind === "click"));

  const bad = fakePage({ lines: ["Order summary"], buttons: { Apply: ["Promo SAVE10 −$4.20"], "Place order": ["Something went wrong"] }, fields: ["Promo code"], errors: ["TypeError: x is undefined"] });
  const no = await runWalk(bad.d, spec, { base: "http://localhost:3000", width: 1280, height: 800, deadline: 1e12, begin: () => 0 });
  assert.equal(no.ok, false);
  const f = no.steps.find((s) => s.state === "failed")!;
  assert.equal(f.n, 7);
  assert.equal(f.expected, "Order placed");
  assert.equal(f.saw, "Something went wrong");
  assert.deepEqual(f.box, { x: 100, y: 200, w: 80, h: 30 }, "the ring goes where it pressed last");
  assert.equal(no.steps[7]!.state, "skipped");
  assert.ok(no.failAt !== undefined);
  assert.ok(no.beats.some((b) => b.kind === "caption" && b.bad && /Expected “Order placed”, saw “Something went wrong”/.test(b.text)));
  assert.equal(no.console[0]!.text, "TypeError: x is undefined");

  const gone = fakePage({ lines: [], buttons: {}, fields: [] });
  const missing = await runWalk(gone.d, normalizeWalk({ steps: [{ open: "/" }, { press: "Nope" }, { see: "x" }] })!, { base: "http://localhost:3000", width: 1280, height: 800, deadline: 1e12, begin: () => 0 });
  assert.equal(walkWhy({ ...result(), ok: false, steps: missing.steps }), "Step 2: couldn't find “Nope”");

  const slow = fakePage({ lines: ["Order summary"], buttons: {}, fields: [] });
  const late = await runWalk(slow.d, spec, { base: "http://localhost:3000", width: 1280, height: 800, deadline: 0, begin: () => 0 });
  assert.equal(late.ok, null);
  assert.equal(late.why, "it ran out of time");
});

test("runWalk masks typed secrets in captions", async () => {
  const p = fakePage({ lines: ["Welcome"], buttons: { "Sign in": [] }, fields: ["Password"] });
  const r = await runWalk(p.d, normalizeWalk({ steps: [{ open: "/login" }, { type: { field: "Password", text: "hunter2" } }, { see: "Welcome" }] })!, { base: "http://localhost:3000", width: 1280, height: 800, deadline: 1e12, begin: () => 0 });
  assert.equal(r.steps[1]!.title, "Typed the password into Password");
  assert.ok(!r.beats.some((b) => b.kind === "caption" && b.text.includes("hunter2")));
});

test("trace addresses and places are short and hide query values", () => {
  assert.equal(shortUrl("http://localhost:3000/api/orders?token=abc&x=1", "http://localhost:3000"), "/api/orders?token=…&x=…");
  assert.equal(shortUrl("https://api.example.com/v1/a", "http://localhost:3000"), "https://api.example.com/v1/a");
  assert.equal(whereOf("http://localhost:3000/src/Checkout.tsx?t=123", 88), "Checkout.tsx:88");
  assert.equal(whereInStack("TypeError: x\n    at total (http://localhost:3000/src/Checkout.tsx:88:12)"), "Checkout.tsx:88");
});
