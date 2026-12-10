import assert from "node:assert/strict";
import test from "node:test";
import { openDecisionIn } from "../src/decisions.js";

/**
 * Open decisions read off the end of an agent's message (decisions.ts). The ones that matter most are the refusals: this runs on
 * every message an agent ends a turn on, and a dock that fills with "Let me know if you have questions" is worse than none.
 */

// Arun's kind (2026-12-02): a report that ends in a section headed "Decision for you", a recommendation, then the choice in prose.
const ARUN = `Moved the cart math into pricing.ts and rewrote the totals tests; all 41 pass.

## What changed
- pricing.ts holds the cart math now
- Checkout.tsx only renders

## Decision for you
I recommend shipping the new totals behind the flag today, since the old path still works for anyone without it. The choice is whether to ship it behind the flag now, or to wait for the payment step and ship both together.`;

test("a 'Decision for you' section with a recommendation and a whether-or is an open decision", () => {
  const d = openDecisionIn(ARUN)!;
  assert.ok(d, "found");
  assert.equal(d.title, "Whether to ship it behind the flag now, or to wait for the payment step and ship both together.");
  assert.match(d.recommend!, /^I recommend shipping the new totals behind the flag today/);
  assert.deepEqual(
    d.options.map((o) => o.label),
    ["Ship it behind the flag now", "Wait for the payment step and ship both together"],
  );
  assert.equal(d.options[0]!.send, "Go with: Ship it behind the flag now");
  assert.equal(d.recommended, "Ship it behind the flag now");
});

test("labels that hand a decision over", () => {
  for (const head of ["## Decision for you", "### Your call", "**Needs your decision**", "Question for you:", "## Before I continue", "**Needs your input:**", "## Open questions for you"]) {
    const d = openDecisionIn(`Finished the migration script.\n\n${head}\nShould the old table be dropped now, or kept for a week?`);
    assert.ok(d, head);
    assert.equal(d.title, "Should the old table be dropped now, or kept for a week?", head);
    assert.deepEqual(d.options.map((o) => o.label), ["The old table be dropped now", "Kept for a week"], head);
  }
});

test("a label with the decision on its own line after a colon", () => {
  const d = openDecisionIn("Tests pass.\n\n**Your call:** keep the v1 endpoint for old clients, or remove it in this PR?")!;
  assert.equal(d.title, "Keep the v1 endpoint for old clients, or remove it in this PR?");
  assert.equal(d.options.length, 2);
});

test("Option A / Option B under a decision heading, with the agent's pick", () => {
  const d = openDecisionIn(`I looked at both approaches.

## Decision needed
Which way should the cache go?
- **Option A** — Redis, shared across workers
- **Option B** — an in-process LRU, no new service

I'd go with Option B: it is enough for one box.`)!;
  assert.equal(d.title, "Which way should the cache go?");
  assert.deepEqual(d.options.map((o) => o.label), ["Redis, shared across workers", "An in-process LRU, no new service"]);
  assert.equal(d.recommended, "An in-process LRU, no new service");
  assert.match(d.recommend!, /go with Option B/);
});

test("Option lines with labels", () => {
  const d = openDecisionIn(`Two ways to do it.\n\nOption A: The embedded payment form\nOption B: Keep the hosted checkout page\n\nWhich do you prefer?`)!;
  assert.equal(d.title, "Which do you prefer?");
  assert.deepEqual(d.options.map((o) => o.label), ["The embedded payment form", "Keep the hosted checkout page"]);
});

test("a closing yes-or-no question about going on is offered as Yes and No", () => {
  const d = openDecisionIn("The schema change is ready but it rewrites 2M rows.\n\nShould I run the migration on staging now?")!;
  assert.equal(d.title, "Should I run the migration on staging now?");
  assert.deepEqual(d.options, [
    { label: "Yes", send: "Yes, go ahead." },
    { label: "No", send: "No, don't." },
  ]);
});

test("a closing either-or question", () => {
  const d = openDecisionIn("Both fixes work.\n\nDo you want the quick patch, or the proper refactor?")!;
  assert.deepEqual(d.options.map((o) => o.label), ["The quick patch", "The proper refactor"]);
});

test("a closing which-question over a numbered list", () => {
  const d = openDecisionIn("Which database should the job queue use?\n\n1. Postgres — already running\n2. SQLite — one file\n3. Redis")!;
  assert.equal(d.title, "Which database should the job queue use?");
  assert.deepEqual(d.options.map((o) => o.label), ["Postgres", "SQLite", "Redis"]);
});

test("a closing question with a recommendation before it", () => {
  const d = openDecisionIn("I recommend Postgres since we already run it.\n\nWould you prefer Postgres or SQLite for the job queue?")!;
  assert.deepEqual(d.options.map((o) => o.label), ["Postgres", "SQLite for the job queue"]);
  assert.equal(d.recommended, "Postgres");
});

test("a sign-off after the question doesn't hide it", () => {
  const d = openDecisionIn("Ready to merge.\n\nShould I merge it into main now?\n\nLet me know!");
  assert.equal(d?.title, "Should I merge it into main now?");
});

// ── not decisions ──

test("no question at all", () => {
  assert.equal(openDecisionIn("Moved the cart math into pricing.ts. All tests pass."), null);
  assert.equal(openDecisionIn(""), null);
});

test("the habits agents end on", () => {
  for (const t of [
    "Done. Let me know if you have questions.",
    "Done.\n\nAny questions?",
    "Done.\n\nDoes that make sense?",
    "Done.\n\nWant me to go deeper on any of these?",
    "Done.\n\nIs there anything else you'd like me to do?",
    "Done.\n\nShould I explain any of the changes in more detail?",
    "Done.\n\nDoes this look good to you?",
  ])
    assert.equal(openDecisionIn(t), null, t);
});

test("a question inside a code block, or a message ending in code", () => {
  assert.equal(openDecisionIn("Here's the prompt now:\n\n```\nShould I use Redis or Postgres?\n```"), null);
  assert.equal(openDecisionIn("Added the check:\n\n```ts\nif (ok) ask('Should I go on?');\n```\n"), null);
});

test("a quoted question", () => {
  assert.equal(openDecisionIn('Fixed it.\n\n> Should I use Redis or Postgres?'), null);
  assert.equal(openDecisionIn('The issue asked "should we drop IE11 or keep it?" and I kept it.'), null);
  assert.equal(openDecisionIn('Updated the FAQ entry: "Can I use my own model?"'), null);
});

test("a question the agent asked itself and answered", () => {
  assert.equal(openDecisionIn("Why did the test flake? The clock wasn't frozen. Froze it and it passes 50/50."), null);
  assert.equal(openDecisionIn("Should we cache this? Yes: the call costs 400ms and the data changes daily, so I added a 1h cache."), null);
});

test("a rhetorical or musing question not put to the person", () => {
  assert.equal(openDecisionIn("All green. What could go wrong?"), null);
  assert.equal(openDecisionIn("The importer is done. Who knew CSV had so many dialects?"), null);
});

test("a closing question that is not a choice", () => {
  // Asked of the person but with nothing to choose between, and not a go-ahead: conversation, answered in the box.
  assert.equal(openDecisionIn("I couldn't find the staging URL. Where does the staging server live?"), null);
});

test("a summary list is not a set of options", () => {
  assert.equal(openDecisionIn("Here's what I did:\n\n1. Moved the math\n2. Rewrote the tests\n3. Updated the docs"), null);
});

test("a decision heading that is a sentence about decisions is not a label", () => {
  assert.equal(openDecisionIn("Your call earlier to drop the v1 endpoint was right: nothing used it, and the tests pass without it."), null);
});

test("inline lettered choices are left to the question card (ask-parse.ts)", () => {
  assert.equal(openDecisionIn("Which next? A) the docs B) the tests"), null);
});

test("a question put to another agent by @name", () => {
  assert.equal(openDecisionIn("Finished the API.\n\n@Kit should I take the tests, or will you?"), null);
});

test("a list of questions under the heading is several decisions, not choices: no option buttons, the first is the title without its marker", () => {
  const d = openDecisionIn(["Done with the sweep.", "", "**Decision for you**", "- Whether to merge the icon deletions. They look accidental, since index.html and README.md still use those files.", "- The new order you want, if it differs from mine. I'd build each branch from the top."].join("\n"));
  assert.ok(d);
  assert.equal(d!.title.startsWith("Whether to merge the icon deletions"), true);
  assert.equal(d!.title.startsWith("-"), false);
  assert.equal(d!.options.length, 0);
});

test("short choices under the heading stay choices", () => {
  const d = openDecisionIn(["**Decision for you**", "Which store should the cache use?", "- Redis", "- SQLite"].join("\n"));
  assert.deepEqual(d!.options.map((o) => o.label), ["Redis", "SQLite"]);
});

// Everything asked, every word (Arun, 2026-12-05: "it is not covering everything that is being asked and text is being cutoff").
test("several questions under the heading: each one kept, in full, in order", () => {
  const d = openDecisionIn(
    [
      "The Thread tab is in and the specs pass.",
      "",
      "## Questions before I continue",
      "1. **Scope:** Should the Thread tab replace the side panel in hosted sessions too, or only local ones?",
      "2. **Width:** Do you want it to open at 380px like the mock, or remember the last width per thread?",
      "3. **Migration:** Existing threads have a saved layout. Should I reset them to the new default or keep them as they are?",
    ].join("\n"),
  )!;
  assert.ok(d);
  assert.equal(d.title, "Scope: Should the Thread tab replace the side panel in hosted sessions too, or only local ones?");
  assert.deepEqual(d.more, [
    "Width: Do you want it to open at 380px like the mock, or remember the last width per thread?",
    "Migration: Existing threads have a saved layout. Should I reset them to the new default or keep them as they are?",
  ]);
  assert.equal(d.options.length, 0, "one answer covers them all");
});

test("options keep what each one means, and long labels are whole", () => {
  const d = openDecisionIn(
    [
      "The migration failed on the users table.",
      "",
      "How do you want to handle the failing migration?",
      "- **Roll back and retry** — safest; reruns the last 3 migrations on a fresh copy of the database",
      "- **Patch forward** — adds a new migration that fixes the column type, with no data loss",
      "- **Skip it and mark it applied even though it never ran on this machine** — only if prod was fixed by hand",
    ].join("\n"),
  )!;
  assert.deepEqual(
    d.options.map((o) => [o.label, o.detail]),
    [
      ["Roll back and retry", "safest; reruns the last 3 migrations on a fresh copy of the database"],
      ["Patch forward", "adds a new migration that fixes the column type, with no data loss"],
      ["Skip it and mark it applied even though it never ran on this machine", "only if prod was fixed by hand"],
    ],
  );
});

test("Option A / B lines keep their explanation", () => {
  const d = openDecisionIn(["## Decision for you", "Which way should I bring main in?", "- **Option A: Rebase onto main** — cleaner history, but rewrites the 3 pushed commits", "- **Option B: Merge main in** — keeps history, adds a merge commit"].join("\n"))!;
  assert.deepEqual(d.options.map((o) => [o.label, o.detail]), [
    ["Rebase onto main", "cleaner history, but rewrites the 3 pushed commits"],
    ["Merge main in", "keeps history, adds a merge commit"],
  ]);
});

test("two questions at the end of a message: both kept", () => {
  const d = openDecisionIn("Everything builds and the 212 tests pass.\n\nTwo things before I push: should I squash the 6 commits into one? And do you want the PR opened as a draft?")!;
  assert.ok(d, "found");
  assert.equal(d.title, "Two things before I push: should I squash the 6 commits into one?");
  assert.deepEqual(d.more, ["And do you want the PR opened as a draft?"]);
  assert.equal(d.options.length, 0, "no Yes and No for two questions at once");
});

test("two questions in prose under a heading: both kept", () => {
  const d = openDecisionIn("## Your call\nShould I delete the old importer now? If not, do you want it behind a setting or left as it is?")!;
  assert.equal(d.title, "Should I delete the old importer now?");
  assert.deepEqual(d.more, ["If not, do you want it behind a setting or left as it is?"]);
});

test("a long question is never cut", () => {
  const q = `Should I ${"rework the importer so it streams rows instead of loading the whole file, which takes a day, ".repeat(5)}or leave it?`;
  const d = openDecisionIn(`Done.\n\n**Your call:** ${q}`)!;
  assert.equal(d.title.endsWith("…"), false);
  assert.ok(d.title.includes("or leave it?"));
});
