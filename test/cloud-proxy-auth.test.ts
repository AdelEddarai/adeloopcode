// ACode Cloud identity (src/cloud/proxy-auth.ts, M2): the auth proxy's signed
// headers become the account every route scopes by; anything unsigned, tampered
// or stale resolves to nobody.
import assert from "node:assert/strict";
import type http from "node:http";
import { test } from "node:test";
import { proxyIdentity, signProxyHeaders } from "../src/cloud/proxy-auth.js";

const SECRET = "test-cloud-secret";
const identity = proxyIdentity(SECRET);
const req = (headers: Record<string, string>) => ({ headers }) as unknown as http.IncomingMessage;

test("a correctly signed proxy identity resolves to its account", async () => {
  const headers = signProxyHeaders(SECRET, { id: "user-1", name: "Sara Adel", email: "sara@example.com", provider: "github" });
  const me = await identity(req(headers));
  assert.equal(me?.id, "user-1");
  assert.equal(me?.name, "Sara Adel");
  assert.equal(me?.email, "sara@example.com");
  assert.equal(me?.provider, "github");
});

test("unsigned, tampered and stale identities resolve to nobody", async () => {
  assert.equal(await identity(req({})), null, "no headers");

  const good = signProxyHeaders(SECRET, { id: "user-1", name: "Sara", email: "sara@example.com" });
  assert.equal(await identity(req({ ...good, "x-acode-sig": "0".repeat(64) })), null, "bad signature");
  assert.equal(await identity(req({ ...good, "x-acode-user-id": "someone-else" })), null, "tampered user");

  const stale = signProxyHeaders(SECRET, { id: "user-1", name: "Sara", email: "sara@example.com" }, Date.now() - 10 * 60_000);
  assert.equal(await identity(req(stale)), null, "stale timestamp");

  const otherSecret = signProxyHeaders("wrong-secret", { id: "user-1", name: "Sara", email: "sara@example.com" });
  assert.equal(await identity(req(otherSecret)), null, "wrong secret");
});
