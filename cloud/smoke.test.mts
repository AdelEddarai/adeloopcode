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
import { auth } from "./src/lib/auth.ts";
import { generateToken, hashToken, TOKEN_PREFIX } from "./src/lib/tokens.ts";

test("schema exports the Better Auth + ACode tables", () => {
  for (const name of [
    "user",
    "session",
    "account",
    "verification",
    "profiles",
    "apiTokens",
    "machines",
  ] as const) {
    assert.ok(schema[name], `missing table export: ${name}`);
  }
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
