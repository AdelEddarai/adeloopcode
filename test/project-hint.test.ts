import assert from "node:assert/strict";
import { test } from "node:test";
import { DISMISS_LIMIT, folderToUse, hintFor, learnAnswer, learnStart, NO_LEARNED, signalsOf, type Hint } from "../src/project-hint.js";

const projects = [
  { name: "payments-api", path: "/Users/a/code/payments-api" },
  { name: "shop-web", path: "/Users/a/code/shop-web" },
  { name: "docs", path: "/Users/a/code/docs" },
];
const TRACE = `TypeError: Cannot read properties of undefined (reading 'cents')
    at roundTotal (/Users/a/code/payments-api/src/cart/total.ts:12:9)
    at charge (/Users/a/code/payments-api/src/charge.ts:40:3)
    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)`;

test("signals: links, traces, paths, trackers", () => {
  const s = signalsOf(`see https://github.com/acme/payments-api/pull/491 and https://linear.app/acme/issue/PAY-12/round and https://acme.atlassian.net/browse/OPS-7 and https://acme.sentry.io/issues/?project=payments-api\nsrc/cart/total.ts:12`);
  assert.deepEqual(s.repos, ["acme/payments-api"]);
  assert.deepEqual(s.trackers, ["linear:PAY", "jira:OPS", "sentry:payments-api"]);
  assert.deepEqual(s.rel, ["src/cart/total.ts"]);
  assert.equal(signalsOf(TRACE).trace, true);
});

test("a pasted stack trace suggests the project its frames are in, with why", () => {
  const h = hintFor({ text: TRACE, projects, current: "/Users/a/code/shop-web" }) as Hint;
  assert.equal(h.path, "/Users/a/code/payments-api");
  assert.equal(h.why, "from the stack trace");
});

test("never overrides the person's pick: the suggestion is only used when pressed", () => {
  const h = hintFor({ text: TRACE, projects, current: "/Users/a/code/shop-web" });
  assert.ok(h);
  assert.equal(folderToUse("/Users/a/code/shop-web", h, false), "/Users/a/code/shop-web");
  assert.equal(folderToUse(null, h, false), null, "no pick stays no pick");
  assert.equal(folderToUse("/Users/a/code/shop-web", h, true), "/Users/a/code/payments-api");
  // Already on it: nothing to suggest.
  assert.equal(hintFor({ text: TRACE, projects, current: "/Users/a/code/payments-api/" }), null);
});

test("stays quiet when unsure", () => {
  // Nothing in the text, nothing in front.
  assert.equal(hintFor({ text: "make the button blue", projects }), null);
  // A path two projects both have.
  assert.equal(hintFor({ text: "fix src/index.ts", projects, where: { files: { "src/index.ts": ["/Users/a/code/payments-api", "/Users/a/code/shop-web"] } } }), null);
  // Signals that disagree.
  assert.equal(hintFor({ text: `${TRACE}\nalso /Users/a/code/shop-web/app.tsx`, projects }), null);
  assert.equal(hintFor({ text: "trace https://github.com/acme/x/pull/1", projects, where: { repos: { "acme/x": "/Users/a/code/shop-web" } }, front: undefined, current: undefined })?.kind, "github");
  assert.equal(hintFor({ text: `https://github.com/acme/x/pull/1 ${TRACE}`, projects, where: { repos: { "acme/x": "/Users/a/code/shop-web" } } }), null);
  // An everyday word that happens to be a project's name.
  assert.equal(hintFor({ text: "update the docs for refunds", projects }), null);
  // A tracker link never seen before.
  assert.equal(hintFor({ text: "https://linear.app/acme/issue/PAY-12/x", projects }), null);
  // A file no project has, or a repo-link lookup not answered yet.
  assert.equal(hintFor({ text: "src/nope.ts is broken", projects, where: { files: { "src/nope.ts": [] } } }), null);
  assert.equal(hintFor({ text: "https://github.com/acme/x/issues/3", projects }), null);
});

test("a project named outright, a path one project has, a repo link, and the editor in front", () => {
  assert.equal((hintFor({ text: "the checkout in shop-web double charges", projects }) as Hint).why, "named in the task");
  assert.equal((hintFor({ text: "src/cart/total.ts rounds wrong", projects, where: { files: { "src/cart/total.ts": ["/Users/a/code/payments-api"] } } }) as Hint).why, "has total.ts");
  assert.equal((hintFor({ text: "https://github.com/acme/payments-api/pull/491", projects, where: { repos: { "acme/payments-api": "/Users/a/code/payments-api" } } }) as Hint).why, "from the PR link");
  assert.equal((hintFor({ text: "fix this", projects, front: "/Users/a/code/shop-web/src" }) as Hint).kind, "front");
  // The text outranks the editor.
  assert.equal((hintFor({ text: TRACE, projects, front: "/Users/a/code/shop-web" }) as Hint).path, "/Users/a/code/payments-api");
});

test("a repo that isn't here is offered to clone", () => {
  assert.deepEqual(hintFor({ text: "https://github.com/acme/ledger/issues/4", projects, where: { repos: { "acme/ledger": null } } }), { clone: "acme/ledger", kind: "github", why: "isn't on this computer" });
});

test("learns from corrections and from dismissals", () => {
  // Started a Linear PAY issue in payments-api: the next PAY link suggests it.
  let l = learnStart(NO_LEARNED, "https://linear.app/acme/issue/PAY-12/x", "/Users/a/code/payments-api");
  assert.equal((hintFor({ text: "https://linear.app/acme/issue/PAY-99/y", projects, learned: l }) as Hint).why, "your PAY issues go here");
  // Started the next one elsewhere: that is the correction, and it wins.
  l = learnStart(l, "https://linear.app/acme/issue/PAY-99/y", "/Users/a/code/shop-web");
  assert.equal((hintFor({ text: "https://linear.app/acme/issue/PAY-100/z", projects, learned: l }) as Hint).path, "/Users/a/code/shop-web");
  // Dismissed twice: that kind of suggestion stops.
  for (let i = 0; i < DISMISS_LIMIT; i++) l = learnAnswer(l, "trace", "dismissed");
  assert.equal(hintFor({ text: TRACE, projects, learned: l }), null);
  // Other kinds still speak.
  assert.ok(hintFor({ text: "the checkout in shop-web", projects, learned: l }));
  // Applying one starts its count over.
  assert.equal(learnAnswer(l, "trace", "applied").dismissed.trace, 0);
});

test("Windows paths", () => {
  const win = [{ name: "ledger", path: "C:\\code\\ledger" }];
  const h = hintFor({ text: "Error: boom\n    at f (C:\\code\\ledger\\src\\a.ts:1:1)\n    at g (C:\\code\\ledger\\src\\b.ts:2:2)\n    at h (C:\\code\\ledger\\src\\c.ts:3:3)", projects: win }) as Hint;
  assert.equal(h.path, "C:\\code\\ledger");
});
