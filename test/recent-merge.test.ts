// Where a remembered thread is filed as reports of it come in (src/client/recent-merge.ts; Arun, 2026-12-06: a thread an agent opened
// from edai300 CVE in edge moved to a "sidecar" card when opened and back when edai300 CVE was opened).
import assert from "node:assert/strict";
import { test } from "node:test";
import { homeFirst } from "../src/client/recent-merge.js";
import type { RecentSession, RepoUse } from "../src/client/storage.js";

const edge: RepoUse = { name: "edge", path: "/w/edge", live: true, worktree: true };
const row = (x: Partial<RecentSession>): RecentSession => ({ sid: "kid", title: "Forest sidecar", invite: "i", role: "owner", openedAt: 1, ...x });
const names = (r: RepoUse[] | undefined) => (r ?? []).map((u) => u.name);

test("an ordinary thread takes what it reports, and a report of none keeps what it had", () => {
  const old = row({ repos: [edge] });
  assert.deepEqual(names(homeFirst(old, row({ repos: [{ name: "web", live: true, path: "/w/web" }] }))), ["web"]);
  assert.deepEqual(names(homeFirst(old, row({}))), ["edge"]);
  assert.deepEqual(names(homeFirst(undefined, row({ repos: [edge] }))), ["edge"]);
  assert.equal(homeFirst(undefined, row({})), undefined);
});

test("filed by its opener before it's opened: the opener's project", () => {
  assert.deepEqual(names(homeFirst(undefined, row({ openedFrom: "cve", repos: [edge] }))), ["edge"]);
  // Listed already from the server with nothing of its own: the opener's project.
  assert.deepEqual(names(homeFirst(row({}), row({ openedFrom: "cve", repos: [edge] }))), ["edge"]);
});

test("opened, it reports a copy of the same repo: kept first, with where it really edits", () => {
  const filed = row({ openedFrom: "cve", repos: [edge] });
  const mine: RepoUse = { name: "edge", path: "/w/edge", live: true, worktree: true, cwd: "/wt/sidecar", branch: "friday/sidecar" };
  const r = homeFirst(filed, row({ repos: [mine] }))!;
  assert.deepEqual(names(r), ["edge"]);
  assert.equal(r[0]!.cwd, "/wt/sidecar", "its own report, which says where it edits");
});

test("opened, it reports another folder: the opener's project stays first, its own after", () => {
  const filed = row({ openedFrom: "cve", repos: [edge] });
  const r = homeFirst(filed, row({ repos: [{ name: "sidecar", path: "/w/sidecar", live: true }] }))!;
  assert.deepEqual(names(r), ["edge", "sidecar"]);
  // Reported again and again, as the session view does: never moves, never doubles.
  let now = row({ openedFrom: "cve", repos: r });
  for (let k = 0; k < 5; k++) now = row({ openedFrom: "cve", repos: homeFirst(now, row({ repos: [{ name: "sidecar", path: "/w/sidecar", live: k % 2 === 0 }] })) });
  assert.deepEqual(names(now.repos), ["edge", "sidecar"]);
  // A report of none (a fork, no agent attached) keeps both.
  assert.deepEqual(names(homeFirst(now, row({}))), ["edge", "sidecar"]);
});

test("filed by its opener after it was opened: its own folders kept, the opener's project put first", () => {
  const opened = row({ repos: [{ name: "sidecar", path: "/w/sidecar", live: true }] });
  assert.deepEqual(names(homeFirst(opened, row({ openedFrom: "cve", repos: [edge] }))), ["edge", "sidecar"]);
  // Its own copy of the same repo: the one that says where it edits.
  const own: RepoUse = { name: "edge", path: "/w/edge", live: true, worktree: true, cwd: "/wt/x" };
  const r = homeFirst(row({ repos: [own] }), row({ openedFrom: "cve", repos: [edge] }))!;
  assert.deepEqual(names(r), ["edge"]);
  assert.equal(r[0]!.cwd, "/wt/x");
});

test("the ping-pong that was: opener and thread taking turns never move it", () => {
  let cur: RecentSession | undefined;
  const merge = (e: RecentSession) => (cur = { ...(cur ?? {}), ...e, openedFrom: e.openedFrom ?? cur?.openedFrom, repos: homeFirst(cur, e) } as RecentSession);
  merge(row({ openedFrom: "cve", repos: [edge] })); // the opener's line files it
  for (let k = 0; k < 4; k++) {
    merge(row({ repos: [{ name: "sidecar", path: "/w/sidecar", live: true }] })); // it is opened and reports its folder
    assert.equal(cur!.repos![0]!.name, "edge", `opened, round ${k}`);
    merge(row({ openedFrom: "cve", repos: [edge] })); // the opener is opened and files it again
    assert.equal(cur!.repos![0]!.name, "edge", `opener opened, round ${k}`);
  }
  assert.deepEqual(names(cur!.repos), ["edge", "sidecar"]);
});

test("the opener's project is the same name in the same folder: a web elsewhere is another card", () => {
  const webA: RepoUse = { name: "web", path: "/a/web", live: true };
  const webB: RepoUse = { name: "web", path: "/b/web", live: true };
  const got = homeFirst(row({ repos: [webB] }), row({ openedFrom: "cve", repos: [webA] }));
  assert.deepEqual((got ?? []).map((u) => u.path), ["/a/web", "/b/web"]);
});
