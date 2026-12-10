// More than one account of a coding tool (runner/accounts.ts), the flows the 2026-12-04 audit found broken: a name another account
// has, the same login signed in twice, who new sessions go on to once theirs is removed, and a sign-in that fails, is cancelled or
// runs out of time saying so (terminal.ts loginProgress). No Redis: the computer's own calls (local-api callHost), with a stand-in
// Claude Code whose sign-in each test steers. Never a real credential: the stand-in keeps "signed in" as a file in its folder.
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { accountDir, addAccount, afterRemoving, listAccounts, preferredAccount, removeAccount, renameAccount, sameLoginAs, setPreferredAccount } from "../src/runner/accounts.js";
import { cancelLogin, loginProgress, plainReason, startLogin } from "../src/runner/terminal.js";

let dir = "";
let home = "";
const saved: Record<string, string | undefined> = {};

// `auth login` does what the file `login-mode` beside it says: ok (signs in a moment later, naming who), fail, or hang.
const FAKE = `#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const args = process.argv.slice(2).join(" ");
const dir = process.env.CLAUDE_CONFIG_DIR || path.join(process.env.HOME, ".claude");
const mode = (() => { try { return readFileSync(path.join(path.dirname(process.argv[1]), "login-mode"), "utf8").trim(); } catch { return "ok"; } })();
if (args === "auth login") {
  process.stdout.write("Opening your browser…\\nIf the browser didn't open, visit: https://claude.test/login?state=x\\n");
  if (mode === "hang") setInterval(() => {}, 1 << 30);
  else setTimeout(() => {
    if (mode.startsWith("fail")) { process.stderr.write("OAuth error: The sign-in was declined (access_denied).\\n"); process.exit(1); }
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "signed-in"), mode.split(" ")[1] || "x@example.com");
    writeFileSync(path.join(dir, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: mode.split(" ")[1] || "x@example.com" } }));
    process.exit(0);
  }, 300);
} else if (args === "auth status --json") process.stdout.write(JSON.stringify({ loggedIn: !process.env.CLAUDE_CONFIG_DIR || existsSync(path.join(dir, "signed-in")) }));
else if (args === "auth logout") { try { writeFileSync(path.join(dir, "signed-in.gone"), ""); } catch {} }
`;
let fake = "";
const mode = (m: string) => writeFile(path.join(dir, "login-mode"), m);

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "friday-accounts-flows-"));
  home = path.join(dir, "home");
  await mkdir(home, { recursive: true });
  fake = path.join(dir, "fake-claude.mjs");
  await writeFile(fake, FAKE);
  await chmod(fake, 0o755);
  for (const k of ["HOME", "USERPROFILE", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "FRIDAY_STATE_DIR", "FRIDAY_CLAUDE_BIN"]) saved[k] = process.env[k];
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  delete process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CODEX_HOME;
  process.env.FRIDAY_STATE_DIR = path.join(dir, "state");
  process.env.FRIDAY_CLAUDE_BIN = fake;
});
after(async () => {
  for (const [k, v] of Object.entries(saved)) (v === undefined ? delete process.env[k] : (process.env[k] = v));
  await rm(dir, { recursive: true, force: true, maxRetries: 10 });
});
const reset = () => rm(process.env.FRIDAY_STATE_DIR!, { recursive: true, force: true });
const until = async (f: () => boolean | Promise<boolean>, ms = 8000) => {
  for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 50))) if (await f()) return;
  throw new Error("waited too long");
};

test("a name another account has, the tool's own Main included, is refused when adding and renaming, whatever its case", async () => {
  await reset();
  await addAccount("claude", "Work");
  await assert.rejects(addAccount("claude", " work "), /already have an account called work/);
  await assert.rejects(addAccount("claude", "MAIN"), /already have an account called MAIN/);
  await addAccount("claude", "Personal");
  await assert.rejects(renameAccount("claude", "personal", "Work"), /already have an account called Work/);
  await renameAccount("claude", "personal", "personal");
  await renameAccount("claude", "default", "Home");
  await addAccount("claude", "Main");
  assert.deepEqual((await listAccounts("claude")).map((a) => a.label), ["Home", "Work", "personal", "Main"], "Main is free once the tool's own is called Home");
  // Each tool's names are its own.
  await addAccount("codex", "Work");
});

test("removing the account new sessions use: they go on to the tool's own while it's signed in, else one that is", async () => {
  const all = [
    { id: "default", label: "Main" },
    { id: "work", label: "Work" },
    { id: "side", label: "Side" },
  ];
  assert.equal(afterRemoving(all, "work", { default: true, side: true }), "default");
  assert.equal(afterRemoving(all, "work", { default: false, side: true }), "side", "the tool's own is signed out: the next that isn't");
  assert.equal(afterRemoving(all, "work", { default: false, side: null }), "side", "can't tell is taken as signed in");
  assert.equal(afterRemoving(all, "work", { default: false, side: false }), "default", "none signed in: the tool's own all the same");

  await reset();
  await addAccount("claude", "Work");
  await addAccount("claude", "Side");
  await setPreferredAccount("claude", "work");
  await removeAccount("claude", "work", { then: "side" });
  assert.equal(await preferredAccount("claude"), "side");
  await removeAccount("claude", "side", { then: "side" });
  assert.equal(await preferredAccount("claude"), "default", "never a pick of the one removed");
});

test("two accounts signed in as one login are found by email, whatever its case; the signed-out and unknown aren't", () => {
  const rows = [
    { id: "default", email: "Ada@Work.example" },
    { id: "work", email: "ada@work.example" },
    { id: "side", email: null },
    { id: "p", email: "p@x.example" },
  ];
  assert.equal(sameLoginAs(rows, "work")?.id, "default");
  assert.equal(sameLoginAs(rows, "default")?.id, "work");
  assert.equal(sameLoginAs(rows, "side"), null);
  assert.equal(sameLoginAs(rows, "p"), null);
});

test("a CLI's last words as one plain line: no links, colour codes or progress lines, cut short", () => {
  assert.equal(plainReason("Opening browser…\nIf the browser didn't open, visit: https://x.test/a?b=c\n\u001b[31mOAuth error: denied\u001b[0m\n"), "OAuth error: denied");
  assert.equal(plainReason("Error logging in: see https://help.test/x for more\n"), "Error logging in: see for more");
  assert.equal(plainReason("a".repeat(400)).length, 198);
  assert.equal(plainReason("\n\n...\n"), "");
});

test("a sign-in says where it stands: waiting, then signed in or failed with the tool's reason, told fresh once; cancelled; out of time", async () => {
  const run = (key: string, expireMs?: number) => startLogin(key, [process.execPath, fake, "auth", "login"], { env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(dir, key.replace(/\W/g, "-")) }, waitMs: 3000, ...(expireMs ? { expireMs } : {}) });
  await mode("ok a@example.com");
  const ok = await run("t:ok");
  assert.match(ok.url ?? "", /^https:\/\/claude\.test\/login/);
  assert.equal(loginProgress("t:ok").state, "waiting");
  await until(() => loginProgress("t:ok").state !== "waiting");
  assert.equal(loginProgress("t:ok").state, "done");
  assert.equal(loginProgress("t:ok").fresh, undefined, "news once");

  await mode("fail");
  await run("t:fail");
  await until(() => loginProgress("t:fail").state !== "waiting");
  const failed = loginProgress("t:fail");
  assert.deepEqual([failed.state, failed.reason], ["failed", "OAuth error: The sign-in was declined (access_denied)."]);

  await mode("hang");
  await run("t:cancel");
  cancelLogin("t:cancel");
  assert.equal(loginProgress("t:cancel").state, "cancelled");
  await run("t:slow", 400);
  await until(() => loginProgress("t:slow").state !== "waiting");
  assert.equal(loginProgress("t:slow").state, "expired");
  // Started again, it waits afresh rather than reading as how the last one ended.
  await run("t:slow");
  assert.equal(loginProgress("t:slow").state, "waiting");
  cancelLogin("t:slow");
  assert.equal(loginProgress("t:none").state, "none");
});

test("through the computer: add and sign in, a failed sign-in kept on its account, the same login twice said, removed with a new pick", async () => {
  await reset();
  const { callHost } = await import("../src/runner/local-api.js");
  const { forgetLoginStatus } = await import("../src/runner/adapters.js");
  const ctx = { serverUrl: "http://127.0.0.1:1", user: { id: "u", name: "U" }, runners: new Map() };
  const listed = async () => {
    forgetLoginStatus();
    return ((await callHost("accounts", { tool: "claude" }, ctx)) as { accounts: { claude: { id: string; loggedIn: boolean | null; email?: string; sameAs?: string; preferred?: true }[] } }).accounts.claude;
  };
  const progress = async (account: string) => (await callHost("login.progress", { tool: "claude", account }, ctx)) as { state: string; reason?: string };

  await mode("ok ada@work.example");
  const work = (await callHost("accounts.add", { tool: "claude", label: "Work" }, ctx)) as { account: { id: string }; login: { url?: string } };
  assert.match(work.login.url ?? "", /claude\.test/);
  await until(async () => (await progress("work")).state === "done");
  assert.deepEqual((await listed()).map((a) => [a.id, a.loggedIn, a.email ?? null]), [["default", true, null], ["work", true, "ada@work.example"]]);
  await assert.rejects(callHost("accounts.add", { tool: "claude", label: "work" }, ctx), /already have an account called work/);

  await mode("fail");
  await callHost("accounts.add", { tool: "claude", label: "Personal" }, ctx);
  await until(async () => (await progress("personal")).state !== "waiting");
  assert.deepEqual(await progress("personal"), { state: "failed", reason: "OAuth error: The sign-in was declined (access_denied)." });
  assert.equal((await listed()).find((a) => a.id === "personal")?.loggedIn, false, "added, not signed in: its row says so with Try again");

  // The same login as Work, signed in again as another account: said on the later one.
  await mode("ok ADA@work.example");
  await callHost("login", { tool: "claude", account: "personal" }, ctx);
  await until(async () => (await progress("personal")).state === "done");
  const rows = await listed();
  assert.equal(rows.find((a) => a.id === "personal")?.sameAs, "Work");
  assert.equal(rows.find((a) => a.id === "work")?.sameAs, undefined, "the first of the two stays as it is");
  // Signed in from a terminal instead: checked as that account, not as the tool's own.
  assert.deepEqual(await callHost("login.verify", { tool: "claude", account: "work" }, ctx), { ok: true });

  // Cancelled midway: said, and the sign-in gone from the computer.
  await mode("hang");
  await callHost("login", { tool: "claude", account: "personal" }, ctx);
  assert.equal((await progress("personal")).state, "waiting");
  await callHost("login.cancel", { tool: "claude", account: "personal" }, ctx);
  assert.equal((await progress("personal")).state, "cancelled");

  // An agent in a turn on it holds it up; one on standby doesn't (Arun, 2026-12-07: a duplicate couldn't be removed for an agent
  // that wasn't doing anything).
  const moved: string[] = [];
  const agent = (inTurn: boolean) => ({ opts: { tool: "claude" }, accountId: "work", inTurn, leaveAccount: async (id: string, to: string) => (moved.push(`${id}>${to}`), !inTurn) });
  (ctx.runners as Map<string, unknown>).set("busy", agent(true));
  await assert.rejects(callHost("accounts.remove", { tool: "claude", id: "work" }, ctx), /in the middle of a turn on this account/);
  assert.deepEqual(moved, [], "nothing moved while one is in a turn");
  (ctx.runners as Map<string, unknown>).set("busy", agent(false));
  // The pick for new sessions removed: Personal is the same login (one account, one limit), so its agents and new sessions go there.
  await callHost("accounts.prefer", { tool: "claude", id: "work" }, ctx);
  const gone = (await callHost("accounts.remove", { tool: "claude", id: "work" }, ctx)) as { preferred?: string };
  assert.deepEqual(moved, ["work>personal"], "its agent on standby moved to the same login, conversation and all");
  assert.equal(gone.preferred, "personal");
  assert.equal(await preferredAccount("claude"), "personal");
  ctx.runners.clear();
  await assert.rejects(callHost("accounts.remove", { tool: "claude", id: "default" }, ctx), /tool's own sign-in/);
  // Kept on the computer: read afresh, as after a restart.
  assert.deepEqual((await listAccounts("claude")).map((a) => a.id), ["default", "personal"]);
  await assert.rejects(import("node:fs/promises").then((f) => f.stat(accountDir("claude", "work"))));
  // With no same login left: the tool's own is signed in, so new sessions go there.
  const last = (await callHost("accounts.remove", { tool: "claude", id: "personal" }, ctx)) as { preferred?: string };
  assert.equal(last.preferred, "default");
  assert.equal(await preferredAccount("claude"), "default");
});
