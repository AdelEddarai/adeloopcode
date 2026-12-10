// A thread moved to another folder (folder-move.ts; Arun, 2026-12-06: "Yes, ask first"): what the dialog says, for a clean
// thread, one with work in its folder, one in a copy of its own, and the ones refused (working now, several agents, none, there).
import assert from "node:assert/strict";
import { test } from "node:test";
import { planFolderMove, type FolderMoveFacts } from "../src/folder-move.js";

const base: FolderMoveFacts = { title: "Fix login", to: "/code/edge", toName: "edge", agents: 1, tool: "Claude Code", cwd: "/code/web", running: false, git: { branch: "main", changed: 0, unpushed: 0 } };

test("a clean thread just switches folders, and says its conversation starts fresh there", () => {
  const p = planFolderMove(base);
  assert.equal(p.kind, "clean");
  assert.equal(p.title, "Move “Fix login” to edge?");
  assert.match(p.body, /^It works in \/code\/edge from its next message\./);
  assert.match(p.body, /Claude Code starts a fresh conversation there, told what this thread has done so far/);
  assert.equal("action" in p && p.action, "Move");
  assert.equal("copy" in p && p.copy, false);
  // Not a git folder at all: nothing to keep, clean.
  assert.equal(planFolderMove({ ...base, git: null }).kind, "clean");
  // Paths in the home folder read as ~, and only at a folder boundary.
  assert.match(planFolderMove({ ...base, to: "/Users/a/Desktop/edge", home: "/Users/a" }).body, /^It works in ~\/Desktop\/edge from/);
  assert.match(planFolderMove({ ...base, to: "/Users/ab/edge", home: "/Users/a" }).body, /^It works in \/Users\/ab\/edge from/);
});

test("a thread with changes or commits not pushed says they stay where they are, on their branch", () => {
  const p = planFolderMove({ ...base, git: { branch: "friday/login", changed: 3, unpushed: 2 } });
  assert.equal(p.kind, "work");
  assert.match(p.body, /^Its 3 changed files and 2 commits not pushed stay on branch friday\/login in \/code\/web\. Nothing is moved or deleted\./);
  assert.match(p.body, /It works in \/code\/edge from its next message/);
  assert.match(planFolderMove({ ...base, git: { branch: "main", changed: 1, unpushed: 0 } }).body, /Its 1 changed file stays on branch main/);
});

test("a thread in a copy of its own keeps that copy and gets a new one there", () => {
  const p = planFolderMove({ ...base, cwd: "/code/web-1a2b3c4d", copyOf: "/code/web", git: { branch: "friday/claude", changed: 0, unpushed: 0 } });
  assert.equal(p.kind, "work");
  assert.equal("copy" in p && p.copy, true);
  assert.match(p.body, /^Its copy at \/code\/web-1a2b3c4d stays as it is on branch friday\/claude\./);
  assert.match(p.body, /It works in a copy of its own made from \/code\/edge from its next message/);
});

test("refused, with the reason: working now, several agents, no agent, already there", () => {
  const running = planFolderMove({ ...base, running: true });
  assert.equal(running.kind, "refused");
  assert.match(running.body, /Claude Code is working right now\. Move it once it finishes, or stop it first\./);
  assert.match(planFolderMove({ ...base, agents: 2 }).body, /2 coding agents/);
  assert.equal(planFolderMove({ ...base, agents: 0, cwd: undefined }).kind, "refused");
  assert.match(planFolderMove({ ...base, to: "/code/web/" }).body, /already works in/);
  assert.equal(planFolderMove({ ...base, cwd: "/code/web-1a2b3c4d", copyOf: "/code/edge" }).kind, "refused");
});

test("a branch never pushed counts its own commits as not pushed; the default branch with no upstream counts none", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { unpushedOf } = await import("../src/runner/git.js");
  const dir = mkdtempSync(path.join(tmpdir(), "folder-move-"));
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir }).toString();
  g("init", "-q", "-b", "main");
  g("commit", "-q", "--allow-empty", "-m", "init");
  assert.equal(await unpushedOf(dir, { branch: "main", upstream: null, ahead: 0 }), 0);
  g("checkout", "-q", "-b", "friday/notes");
  writeFileSync(path.join(dir, "a.txt"), "a");
  g("add", "a.txt");
  g("commit", "-qm", "notes");
  assert.equal(await unpushedOf(dir, { branch: "friday/notes", upstream: null, ahead: 0 }), 1);
  g("checkout", "-q", "main");
  g("merge", "-q", "--ff-only", "friday/notes");
  g("checkout", "-q", "friday/notes");
  assert.equal(await unpushedOf(dir, { branch: "friday/notes", upstream: null, ahead: 0 }), 0, "on main too, so kept there");
  assert.equal(await unpushedOf(dir, { branch: "friday/notes", upstream: "origin/friday/notes", ahead: 2 }), 2);
});
