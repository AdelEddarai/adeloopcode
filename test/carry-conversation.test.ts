// The coding tool's own conversation carried with Continue on… (runner/carry-conversation.ts; spec 21 phase 2): found by the id the
// lane's runner remembers, written where Claude Code (or Codex) looks for it from the new folder with that folder named in it, never
// over a conversation of that name already there, and left behind (the move going on) when there is none or it isn't one to carry.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { claudeProject, laneConversation, packConversation, placeConversation } from "../src/runner/carry-conversation.js";

const ID = "3f2a9c1e-7b4d-4e8a-9c2f-1a2b3c4d5e6f";

test("Claude Code's conversation found by the lane's remembered id, and placed under the new folder's project", async () => {
  const a = mkdtempSync(path.join(tmpdir(), "friday-carry-a-"));
  const b = mkdtempSync(path.join(tmpdir(), "friday-carry-b-"));
  try {
    const oldCwd = "/Users/maya/code/shop";
    const state = path.join(a, "runner-sessions.json");
    writeFileSync(state, JSON.stringify({ [`http://100.64.0.1:4390|S1|main|claude|${oldCwd}`]: ID, [`http://x|S1|main|claude|${oldCwd}|from`]: "other-id-123456", "http://x|S2|main|claude|/elsewhere": "9f2a9c1e-7b4d-4e8a-9c2f-1a2b3c4d5e6f" }));
    assert.equal(await laneConversation({ session: "S1", lane: "main", tool: "claude", cwd: oldCwd }, state), ID);
    assert.equal(await laneConversation({ session: "S1", lane: "other", tool: "claude", cwd: oldCwd }, state), null);
    const proj = path.join(a, ".claude", "projects", claudeProject(oldCwd));
    mkdirSync(proj, { recursive: true });
    const lines = [{ type: "user", cwd: oldCwd, sessionId: ID, message: { content: "fix the cart" } }, { type: "assistant", cwd: oldCwd, message: { content: `edited ${oldCwd}/cart.js` } }];
    writeFileSync(path.join(proj, `${ID}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");

    const { carried } = await packConversation({ session: "S1", lane: "main", tool: "claude", cwd: oldCwd, home: a, state });
    assert.ok(carried, "carried");
    assert.equal(carried!.rel, `${ID}.jsonl`);

    const newCwd = path.join(b, "worktrees", "shop-1");
    mkdirSync(newCwd, { recursive: true });
    const placed = await placeConversation(carried!, newCwd, b);
    assert.deepEqual(placed, { id: ID, tool: "claude" });
    const real = realpathSync(newCwd);
    const f = path.join(b, ".claude", "projects", claudeProject(real), `${ID}.jsonl`);
    const got = readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(got[0].cwd, real, "the folder named in it is the new one");
    assert.equal(got[1].message.content, `edited ${oldCwd}/cart.js`, "only the folder itself, not text that mentions a path under it");

    // A conversation of that name already here is this computer's own: never written over.
    writeFileSync(f, "mine\n");
    await placeConversation(carried!, newCwd, b);
    assert.equal(readFileSync(f, "utf8"), "mine\n");
  } finally {
    rmSync(a, { recursive: true, force: true });
    rmSync(b, { recursive: true, force: true });
  }
});

test("Codex's rollout keeps its day's folders; a lane with none, or another tool, is left behind with why", async () => {
  const a = mkdtempSync(path.join(tmpdir(), "friday-carry-c-"));
  const b = mkdtempSync(path.join(tmpdir(), "friday-carry-d-"));
  try {
    const state = path.join(a, "runner-sessions.json");
    writeFileSync(state, JSON.stringify({ "http://h|S1|main|codex|/w/shop": ID }));
    const day = path.join(a, ".codex", "sessions", "2026", "12", "06");
    mkdirSync(day, { recursive: true });
    writeFileSync(path.join(day, `rollout-2026-12-06T10-00-00-${ID}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id: ID, cwd: "/w/shop" } }) + "\n");
    const { carried } = await packConversation({ session: "S1", lane: "main", tool: "codex", cwd: "/w/shop", home: a, state });
    assert.equal(carried?.rel, `2026/12/06/rollout-2026-12-06T10-00-00-${ID}.jsonl`);
    const dest = path.join(b, "shop");
    mkdirSync(dest);
    await placeConversation(carried!, dest, b);
    const f = path.join(b, ".codex", "sessions", "2026", "12", "06", `rollout-2026-12-06T10-00-00-${ID}.jsonl`);
    assert.equal(JSON.parse(readFileSync(f, "utf8")).payload.cwd, realpathSync(dest));

    assert.equal((await packConversation({ session: "S9", lane: "main", tool: "codex", cwd: "/w/shop", home: a, state })).carried, null);
    assert.match((await packConversation({ session: "S1", lane: "main", tool: "cursor", cwd: "/w/shop", home: a, state })).why ?? "", /only Claude Code/);
    // Nothing outside the CLI's own folder, whatever the name says.
    assert.equal(await placeConversation({ ...carried!, rel: `../../evil-${ID}.jsonl` }, dest, b).then(() => existsSync(path.join(b, `evil-${ID}.jsonl`))), false);
  } finally {
    rmSync(a, { recursive: true, force: true });
    rmSync(b, { recursive: true, force: true });
  }
});
