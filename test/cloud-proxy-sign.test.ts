// ACode auth proxy (cloud/proxy, M2): the Worker's WebCrypto signing must
// byte-match the brain's Node verifier (src/cloud/proxy-auth.ts), spoofed
// x-acode-* headers from the client must never survive, and signed-out
// requests never reach the brain.
import assert from "node:assert/strict";
import type http from "node:http";
import { test } from "node:test";
import { proxyIdentity, signProxyHeaders as signNode } from "../src/cloud/proxy-auth.js";
import { signProxyHeaders as signWorker } from "../cloud/proxy/src/sign.js";
import * as workerModule from "../cloud/proxy/src/index.js";

type WorkerHandler = {
  fetch(req: Request, env: Record<string, string>): Promise<Response>;
};
// tsx may hand back the default export directly or wrapped (possibly twice)
// as { default: … } — unwrap until `fetch` shows up.
const worker = ((): WorkerHandler => {
  let cur: unknown = workerModule;
  for (let i = 0; i < 4 && cur && typeof (cur as WorkerHandler).fetch !== "function"; i++) {
    cur = (cur as { default?: unknown }).default;
  }
  return cur as WorkerHandler;
})();

const SECRET = "test-cloud-secret";
const USER = { id: "user-1", name: "Sara Adel", email: "sara@example.com", provider: "github" as const };

test("worker signing byte-matches the brain verifier (same secret, user, ts)", async () => {
  const now = 1_700_000_000_000;
  const fromWorker = await signWorker(SECRET, USER, now);
  const fromNode = signNode(SECRET, USER, now);
  assert.deepEqual(fromWorker, fromNode);
});

test("proxy forwards signed identity, strips spoofed headers, reaches the brain", async () => {
  const originalFetch = globalThis.fetch;
  let brainIdentity: Awaited<ReturnType<ReturnType<typeof proxyIdentity>>> = null;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/auth/get-session")) {
      return Response.json({ user: { id: "user-1", name: "Sara Adel", email: "sara@example.com" }, session: {} });
    }
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    brainIdentity = await proxyIdentity(SECRET)({ headers } as unknown as http.IncomingMessage);
    return new Response("brain-ok", { status: 200 });
  }) as typeof fetch;

  try {
    const res = await worker.fetch(
      new Request("https://app.acode.example/sessions", {
        headers: {
          cookie: "better-auth.session_token=abc",
          "x-acode-user-id": "attacker",
          "x-acode-sig": "00",
        },
      }),
      { DASHBOARD_URL: "https://acode.example", BRAIN_URL: "https://brain.internal:8080", ACODE_CLOUD_SECRET: SECRET },
    );
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "brain-ok");
    assert.equal(brainIdentity?.id, "user-1", "brain sees the signed-in user, not the spoofed header");
    assert.equal(brainIdentity?.email, "sara@example.com");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("signed-out requests never reach the brain (401 for APIs)", async () => {
  const originalFetch = globalThis.fetch;
  let brainHit = false;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/auth/get-session")) return Response.json(null);
    brainHit = true;
    return new Response("brain-ok");
  }) as typeof fetch;

  try {
    const res = await worker.fetch(
      new Request("https://app.acode.example/api/sessions", { headers: { cookie: "" } }),
      { DASHBOARD_URL: "https://acode.example", BRAIN_URL: "https://brain.internal:8080", ACODE_CLOUD_SECRET: SECRET },
    );
    assert.equal(res.status, 401);
    assert.equal(brainHit, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
