/**
 * Zero-install smoke test for the ACode Cloud skeleton.
 * Run from cloud/ with the root project's tsx (already installed there):
 *   ..\node_modules\.bin\tsx.cmd --test smoke.test.mts
 * Exercises: schema tables exist, auth initializes (memory fallback),
 * and an anonymous session lookup resolves to null.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as schema from "./src/lib/schema.ts";
import * as archive from "./src/lib/archive-tables.ts";
import { auth } from "./src/lib/auth.ts";
import { generateToken, hashToken, TOKEN_PREFIX } from "./src/lib/tokens.ts";
import { ago, firstTitle, titleFromEventRaw } from "./src/lib/sessions-view.ts";

test("schema exports the Better Auth + ACode tables", () => {
  for (const name of [
    "user",
    "session",
    "account",
    "verification",
    "profiles",
    "apiTokens",
    "machines",
    "pairingCodes",
  ] as const) {
    assert.ok(schema[name], `missing table export: ${name}`);
  }
});

test("the dashboard can read the archive's tables", () => {
  assert.ok(archive.acodeSessionIndex, "session index table");
  assert.ok(archive.acodeSessionEvents, "session events table");
});

test("session titles come from the first session.created event", () => {
  const created = JSON.stringify({ seq: 1, body: { type: "session.created", title: "Fix the build" } });
  const other = JSON.stringify({ seq: 2, body: { type: "message", text: "hi" } });
  assert.equal(titleFromEventRaw(created), "Fix the build");
  assert.equal(titleFromEventRaw(other), null, "only session.created names a session");
  assert.equal(titleFromEventRaw("{not json"), null, "junk never throws");
  assert.equal(titleFromEventRaw(JSON.stringify({ seq: 1, body: { type: "session.created", title: "   " } })), null);
  assert.equal(firstTitle([other, created]), "Fix the build");
  assert.equal(firstTitle([]), null);
});

test("ages read the way a person would say them", () => {
  const now = 1_700_000_000_000;
  assert.equal(ago(now - 5_000, now), "just now");
  assert.equal(ago(now - 5 * 60_000, now), "5m ago");
  assert.equal(ago(now - 3 * 3_600_000, now), "3h ago");
  assert.equal(ago(now - 2 * 86_400_000, now), "2d ago");
  assert.equal(ago(0, now), "unknown");
});

test("tokens: format, hashing, uniqueness", () => {
  const a = generateToken();
  const b = generateToken();
  assert.ok(a.startsWith(TOKEN_PREFIX), "token has acode_live_ prefix");
  assert.notEqual(a, b, "tokens are unique");
  assert.equal(hashToken(a), hashToken(a), "hash is deterministic");
  assert.notEqual(hashToken(a), hashToken(b), "different tokens hash differently");
  assert.match(hashToken(a), /^[0-9a-f]{64}$/, "hash is sha256 hex");
  assert.notEqual(hashToken(a), a, "hash never equals the plain token");
});

test("auth initializes with handler + getSession (memory fallback)", async () => {
  assert.equal(typeof auth.handler, "function");
  assert.equal(typeof auth.api.getSession, "function");
  const session = await auth.api.getSession({ headers: new Headers() });
  assert.equal(session, null);
});
