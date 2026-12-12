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
import { ago, bucketDays, firstTitle, titleFromEventRaw } from "./src/lib/sessions-view.ts";
import { enabledSocialProviders, socialProvidersFromEnv } from "./src/lib/social.ts";
import { deviceLabel, tokenExpiryLabel } from "./src/lib/security-view.ts";
import { dailySeries, modelColor, usageTotals } from "./src/lib/usage-view.ts";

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

test("security labels: devices and token expiry read plainly", () => {
  assert.equal(
    deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36"),
    "Windows · Chrome",
  );
  assert.equal(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1"), "iPhone/iPad · Safari");
  assert.equal(deviceLabel(""), "Unknown device");
  assert.equal(deviceLabel(null), "Unknown device");

  const now = new Date("2026-12-11T00:00:00").getTime();
  assert.equal(tokenExpiryLabel(null, now), "never expires");
  assert.match(tokenExpiryLabel(new Date(now - 1000), now), /^expired /);
  assert.match(tokenExpiryLabel(new Date(now + 86_400_000), now), /^expires /);
});

test("activity buckets: today last, old/future/junk ignored", () => {
  const now = new Date(2026, 11, 11, 12, 0, 0).getTime();
  const at = (month: number, day: number, hour = 10) => new Date(2026, month, day, hour).getTime();
  const buckets = bucketDays([at(11, 11, 9), at(11, 11, 11), at(11, 10), at(10, 28), at(10, 20), now + 3_600_000, 0, Number.NaN], 14, now);
  assert.equal(buckets.length, 14);
  assert.deepEqual(
    buckets.map((b) => b.count),
    [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2],
  );
  assert.deepEqual(bucketDays([], 14, now).map((b) => b.count), Array(14).fill(0));
});

test("usage series stack per model per day; totals sum tokens", () => {
  const now = new Date(2026, 11, 11, 12, 0, 0).getTime();
  const at = (day: number, hour = 10) => new Date(2026, 11, day, hour).getTime();
  const rows = [
    { model: "ernie", at: at(11, 9), prompt: 10, completion: 5, total: 15 },
    { model: "ernie", at: at(11, 10), prompt: 1, completion: 2, total: 3 },
    { model: "gemini", at: at(11, 11), prompt: 100, completion: 50, total: 150 },
    { model: "mystery", at: at(11, 11), prompt: 9, completion: 9, total: 18 },
    { model: "ernie", at: now + 1000, prompt: 1, completion: 1, total: 2 },
  ];
  const s = dailySeries(rows, ["ernie", "gemini"], 14, now);
  assert.equal(s.length, 14);
  assert.deepEqual(s[12]!.counts, { ernie: 0, gemini: 0 }, "Dec 10: nothing");
  assert.deepEqual(s[13]!.counts, { ernie: 2, gemini: 1 }, "today; unknown models and future rows ignored");
  assert.equal(modelColor(0), modelColor(6), "palette wraps");
  assert.deepEqual(usageTotals(rows), [
    { model: "ernie", calls: 3, prompt: 12, completion: 8, total: 20 },
    { model: "gemini", calls: 1, prompt: 100, completion: 50, total: 150 },
    { model: "mystery", calls: 1, prompt: 9, completion: 9, total: 18 },
  ]);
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

test("social providers register only with BOTH keys (empty id used to 500)", () => {
  assert.deepEqual(socialProvidersFromEnv({}), {});
  assert.deepEqual(enabledSocialProviders({}), []);
  assert.deepEqual(socialProvidersFromEnv({ GITHUB_CLIENT_ID: "id-only" }), {}, "id without secret: off");
  assert.deepEqual(socialProvidersFromEnv({ GITHUB_CLIENT_SECRET: "secret-only" }), {}, "secret without id: off");
  assert.deepEqual(
    socialProvidersFromEnv({ GITHUB_CLIENT_ID: "  ", GITHUB_CLIENT_SECRET: "x" }),
    {},
    "whitespace id: off",
  );
  assert.deepEqual(
    socialProvidersFromEnv({ GITHUB_CLIENT_ID: "gh-id", GITHUB_CLIENT_SECRET: "gh-secret" }),
    { github: { clientId: "gh-id", clientSecret: "gh-secret", scope: ["repo"] } },
  );
  assert.deepEqual(
    enabledSocialProviders({
      GITHUB_CLIENT_ID: "gh-id",
      GITHUB_CLIENT_SECRET: "gh-secret",
      GOOGLE_CLIENT_ID: "g-id",
      GOOGLE_CLIENT_SECRET: "g-secret",
    }),
    ["github", "google"],
  );
  assert.deepEqual(
    enabledSocialProviders({ GOOGLE_CLIENT_ID: "g-id", GOOGLE_CLIENT_SECRET: "g-secret" }),
    ["google"],
  );
});
