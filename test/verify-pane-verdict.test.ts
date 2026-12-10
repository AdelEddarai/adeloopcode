import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EvidenceCard } from "../src/client/EvidenceCard.js";
import { panelVerdict, rowCounts } from "../src/client/VerifyPane.js";
import type { VerdictBody, VerifyCheck } from "../src/verdict.js";

// The Check panel's head and the chat's check card say one word for one run (2026-12-05: the card said "Needs you" while the panel
// said "Failed"). Each phase, and the shapes inside it that change the card's word, drawn as the card draws it and read back.

const check = (o: Partial<VerifyCheck>): VerifyCheck => ({ kind: "tests", command: "npm test", by: "friday", ok: true, ran: true, tail: "", ...o });
const verdict = (o: Partial<VerdictBody>): VerdictBody => ({ type: "proof.verdict", run: 10, root: 10, try: 1, phase: "verified", claims: 0, stages: [], checks: [], files: [{ path: "src/cart.ts", add: 6, del: 2 }], notChecked: [], where: "This computer", started: 0, ...o });
const failing = check({ ok: false, passed: 24, failed: 2, failing: ["rounds to cents", "keeps its seed"] });
const review = { tool: "amp", name: "Amp", verdict: "issues", summary: "", issues: [{ severity: "high", text: "Off by one" }], extra: [], looked: [], notJudged: [] } as unknown as VerdictBody["review"];

const cases: [string, VerdictBody][] = [
  ["checking, nothing under way", verdict({ phase: "checking" })],
  ["checking, the tests running", verdict({ phase: "checking", stages: [{ key: "tests", state: "running", at: 1 }] })],
  ["checking, a second try", verdict({ phase: "checking", try: 2, stages: [{ key: "review", state: "running", at: 1 }] })],
  ["verified", verdict({ phase: "verified", checks: [check({ passed: 3 })] })],
  ["verified on a later try", verdict({ phase: "verified", try: 2, checks: [check({ passed: 3 })] })],
  ["not proven", verdict({ phase: "unproven", claim: { kind: "tests", words: "All tests pass.", backed: false } } as Partial<VerdictBody>)],
  ["failed on the tests", verdict({ phase: "failed", checks: [failing] })],
  ["failed on the review", verdict({ phase: "failed", review })],
  ["failed, nothing named", verdict({ phase: "failed", why: "It stopped" })],
  ["needs you, with counts", verdict({ phase: "needs", try: 3, checks: [failing] })],
  ["needs you, without", verdict({ phase: "needs", try: 3, why: "out of tries" })],
];

const cardWord = (v: VerdictBody): string => {
  const html = renderToStaticMarkup(createElement(EvidenceCard, { v, events: [], lane: "main", sid: "s1", agent: "Claude Code" }));
  const m = /class="evc-word">([^<]*)</.exec(html);
  assert.ok(m, "the card draws its word");
  return m[1]!.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
};

for (const [name, v] of cases)
  test(`the Check panel and the card agree: ${name}`, () => {
    assert.equal(panelVerdict(v).word, cardWord(v));
  });

test("every phase is covered", () => {
  assert.deepEqual([...new Set(cases.map(([, v]) => v.phase))].sort(), ["checking", "failed", "needs", "unproven", "verified"]);
});

test("a check's row reads as the mock: '24 pass, 2 fail'", () => {
  assert.equal(rowCounts(failing), "24 pass, 2 fail");
  assert.equal(rowCounts(check({ passed: 3 })), "3 pass");
  assert.equal(rowCounts(check({ kind: "build" })), "passes");
  assert.equal(rowCounts(check({ kind: "lint", ok: false })), "fails");
  assert.equal(rowCounts(check({ ran: false })), "couldn't run");
});
