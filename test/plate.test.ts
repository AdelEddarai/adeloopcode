import assert from "node:assert/strict";
import { test } from "node:test";
import { plateRows } from "../src/plate.js";
import type { PullRequest } from "../src/runner/workspace.js";
import type { InboxIssue } from "../src/issues.js";
import type { FoundItem } from "../src/found-work.js";

const now = Date.parse("2026-12-09T12:00:00Z");
const pr = (o: Partial<PullRequest>): PullRequest => ({ repo: "acme/pay", number: 1, title: "t", url: `https://github.com/acme/pay/pull/${o.number ?? 1}`, author: "me", avatar: "", branch: "b", draft: false, updatedAt: "2026-12-08T12:00:00Z", review: "none", checks: "passing", mergeable: true, additions: 10, deletions: 2, comments: 0, ...o });
const issue: InboxIssue = { source: "github", key: "gh:acme/pay#7", ref: "acme/pay#7", title: "Refunds round wrong", body: "", url: "https://github.com/acme/pay/issues/7", updatedAt: "2026-12-07T12:00:00Z", labels: [], repo: "acme/pay", number: 7, comments: 2 };
const broken: FoundItem = { id: "broken:acme/pay:ci", kind: "broken", repo: "acme/pay", folder: "/w/pay", title: "CI is failing on main", why: "Its last 3 runs on main failed", size: "S", minutes: 20, ask: "fix main", url: "https://github.com/acme/pay/actions/runs/1" };

test("the plate: broken main, red CI, comments, reviews, assigned, in that order", () => {
  const rows = plateRows(
    {
      mine: [pr({ number: 2, title: "Add refunds", checks: "failing", failing: [{ name: "test", url: "", state: "failing" }] }), pr({ number: 3, title: "Cents", review: "changes_requested" }), pr({ number: 4, title: "Fine" })],
      review: [pr({ number: 9, title: "Their change", author: "bo", requestedAt: "2026-12-07T12:00:00Z", branch: "bo/x" }), pr({ number: 10, draft: true, author: "cy" })],
      assigned: [issue],
      found: [broken, { ...broken, id: "todo:x", kind: "todo" }],
    },
    now,
  );
  assert.deepEqual(rows.map((r) => r.kind), ["main", "ci", "comments", "review", "assigned"]);
  const [main, ci, comments, review, assigned] = rows;
  assert.equal(ci!.sub, "#2 · test failing");
  assert.equal(ci!.action, "Fix");
  assert.deepEqual(ci!.branch, { on: "b" });
  assert.equal(comments!.sub, "#3 · changes requested");
  assert.match(comments!.ask, /draft a short reply to each comment.*Don't post anything yourself/s);
  assert.equal(review!.mode, "plan", "a review only reads");
  assert.match(review!.ask, /Don't change any code and don't post anything/);
  assert.equal(review!.sub, "#9 · from bo · 12 lines · asked 2 days ago");
  assert.deepEqual(assigned!.branch, { new: "fix/7-refunds-round-wrong" });
  assert.equal(assigned!.sub, "#7 · 2 comments · updated 2 days ago");
  assert.equal(main!.title, "CI is failing on main");
});

test("put away stays away until it changes; each thing once", () => {
  const p = pr({ number: 2, checks: "failing", head: "abc" });
  const first = plateRows({ mine: [p] }, now);
  assert.equal(plateRows({ mine: [p], away: [first[0]!.id] }, now).length, 0);
  assert.equal(plateRows({ mine: [{ ...p, head: "def" }], away: [first[0]!.id] }, now).length, 1, "a new push is a new failure");
  // Your own PR asked of you for review isn't a review row too.
  assert.equal(plateRows({ mine: [p], review: [p] }, now).length, 1);
  // Nothing to do: nothing at all.
  assert.deepEqual(plateRows({ mine: [pr({})], review: [], assigned: [] }, now), []);
});
