// ACode web session tickets + phone pairing (no-domain deploys): the Worker
// mints a first-party cookie after a short code exchange, so the phone is
// signed in on the app's own origin — no cross-site cookies, no custom domain.
// The Worker's WebCrypto ticket must byte-match the brain-side Node twin
// (src/cloud/pair-token.ts).
import assert from "node:assert/strict";
import type http from "node:http";
import { test } from "node:test";
import { signTicket, verifyTicket } from "../src/cloud/pair-token.js";
import { mintTicket, verifyTicket as verifyWorker } from "../cloud/proxy/src/ticket.js";
import { proxyIdentity } from "../src/cloud/proxy-auth.js";
import * as workerModule from "../cloud/proxy/src/index.js";

type WorkerHandler = { fetch(req: Request, env: Record<string, string>): Promise<Response> };
const worker = ((): WorkerHandler => {
  let cur: unknown = workerModule;
  for (let i = 0; i < 4 && cur && typeof (cur as WorkerHandler).fetch !== "function"; i++) {
    cur = (cur as { default?: unknown }).default;
  }
  return cur as WorkerHandler;
})();

const SECRET = "test-cloud-secret";
const ENV = {
  DASHBOARD_URL: "https://acode-dash.netlify.app",
  BRAIN_URL: "https://brain.internal:8080",
  ACODE_CLOUD_SECRET: SECRET,
};
const USER = { id: "user-1", name: "Sara Adel", email: "sara@example.com", provider: "github" as const };

test("a ticket round-trips and resolves to its account", () => {
  const now = 1_700_000_000_000;
  const token = signTicket(SECRET, USER, 60_000, now);
  const ticket = verifyTicket(SECRET, token, now + 1_000);
  assert.equal(ticket?.user.id, "user-1");
  assert.equal(ticket?.user.name, "Sara Adel");
  assert.equal(ticket?.user.email, "sara@example.com");
  assert.equal(ticket?.user.provider, "github");
  assert.equal(ticket?.expiresAt, now + 60_000);
});

test("expired, tampered, wrong-secret and junk tickets resolve to nobody", () => {
  const now = 1_700_000_000_000;
  const token = signTicket(SECRET, USER, 60_000, now);
  assert.equal(verifyTicket(SECRET, token, now + 60_001), null, "expired");

  const [head, payload, sig] = token.split(".");
  assert.equal(verifyTicket(SECRET, `${head}.${payload}.${"0".repeat(64)}`), null, "bad signature");
  assert.equal(verifyTicket(SECRET, `${head}.${payload}.${sig!.slice(0, -2)}aa`), null, "tampered sig");
  const forged = Buffer.from(
    JSON.stringify({ u: "someone-else", n: "Eve", e: "e@x.com", p: "email", x: now + 60_000 }),
    "utf8",
  ).toString("base64url");
  assert.equal(verifyTicket(SECRET, `${head}.${forged}.${sig}`), null, "tampered payload");
  assert.equal(verifyTicket("wrong-secret", token, now), null, "wrong secret");
  assert.equal(verifyTicket(SECRET, ""), null, "empty");
  assert.equal(verifyTicket(SECRET, "v2.a.b"), null, "wrong version");
  assert.equal(verifyTicket(SECRET, "not-a-ticket"), null, "junk");
});

test("unknown providers fall back to email; a missing name reads as You", () => {
  const now = 1_700_000_000_000;
  const ticket = verifyTicket(SECRET, signTicket(SECRET, { id: "u", name: "", email: "" , provider: "carrier-pigeon" as never }, 1_000, now), now);
  assert.equal(ticket?.user.provider, "email");
  assert.equal(ticket?.user.name, "You");
  assert.equal(ticket?.user.email, "");
});

test("the Worker mints byte-identical tickets to the brain-side signer", async () => {
  const now = 1_700_000_000_000;
  const fromWorker = await mintTicket(SECRET, USER, 86_400_000, now);
  const fromNode = signTicket(SECRET, USER, 86_400_000, now);
  assert.equal(fromWorker, fromNode);
  // Cross-verify: each side accepts the other's ticket.
  assert.equal(verifyTicket(SECRET, fromWorker, now + 1)?.user.id, "user-1");
  assert.equal((await verifyWorker(SECRET, fromNode, now + 1))?.user.id, "user-1");
});

test("pairing: a good code sets a first-party cookie, and later requests need no dashboard", async () => {
  const originalFetch = globalThis.fetch;
  let pairCalls = 0;
  let brainIdentity: Awaited<ReturnType<ReturnType<typeof proxyIdentity>>> = null;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/pair/")) {
      pairCalls++;
      assert.match(url, /\/api\/pair\/ABCD2345$/, "code is normalized and passed through");
      return Response.json({ user: { id: "user-1", name: "Sara Adel", email: "sara@example.com" } });
    }
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    brainIdentity = await proxyIdentity(SECRET)({ headers } as unknown as http.IncomingMessage);
    return new Response("brain-ok", { status: 200 });
  }) as typeof fetch;

  try {
    const paired = await worker.fetch(new Request("https://acode-app.onrender.com/pair?code=abcd-2345"), ENV);
    assert.equal(paired.status, 302);
    assert.equal(paired.headers.get("location"), "/");
    const setCookie = paired.headers.get("set-cookie") ?? "";
    assert.match(setCookie, /^acode_web=v1\./);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.match(setCookie, /Max-Age=2592000/, "30 days by default");
    assert.match(setCookie, /Secure/);
    assert.equal(pairCalls, 1);

    const ticket = decodeURIComponent(setCookie.split(";")[0]!.slice("acode_web=".length));
    const app = await worker.fetch(
      new Request("https://acode-app.onrender.com/api/sessions", { headers: { cookie: `acode_web=${encodeURIComponent(ticket)}` } }),
      ENV,
    );
    assert.equal(app.status, 200);
    assert.equal(await app.text(), "brain-ok");
    assert.equal(brainIdentity?.id, "user-1", "the brain sees the paired account");
    assert.equal(brainIdentity?.email, "sara@example.com");
    assert.equal(pairCalls, 1, "no dashboard round trip once paired");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("pairing: no code shows the form, a bad code is refused and sets nothing", async () => {
  const originalFetch = globalThis.fetch;
  let pairCalls = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/pair/")) {
      pairCalls++;
      return Response.json({ error: "Invalid or expired code" }, { status: 404 });
    }
    throw new Error("brain must not be reached");
  }) as typeof fetch;

  try {
    const form = await worker.fetch(new Request("https://acode-app.onrender.com/pair"), ENV);
    assert.equal(form.status, 200);
    const formHtml = await form.text();
    assert.match(formHtml, /name="code"/);
    assert.match(formHtml, /Connect this phone/, "the pairing page says what it does, with the brand above it");
    assert.match(formHtml, /href="https:\/\/acode-dash\.netlify\.app"/, "the way back to the dashboard is linked");
    assert.match(formHtml, /viewport-fit=cover/, "safe areas work on notched phones");
    assert.doesNotMatch(formHtml, /999px/, "no pill shapes: flat square corners like the phone shell");
    assert.equal(pairCalls, 0);

    const bad = await worker.fetch(new Request("https://acode-app.onrender.com/pair?code=ZZZZ9999"), ENV);
    assert.equal(bad.status, 400);
    assert.equal(bad.headers.get("set-cookie"), null);
    const badHtml = await bad.text();
    assert.match(badHtml, /Invalid or expired code/);
    assert.match(badHtml, /role="alert"/, "the refusal is announced, not just coloured");
    assert.match(badHtml, /value="ZZZZ9999"/, "the typed code stays put to fix, not a blank box");
    assert.equal(pairCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("pairing: an unreachable dashboard says so instead of blaming the code", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  try {
    const res = await worker.fetch(new Request("https://acode-app.onrender.com/pair?code=ABCD2345"), ENV);
    assert.equal(res.status, 400);
    assert.match(await res.text(), /Could not reach the dashboard/);
    assert.equal(res.headers.get("set-cookie"), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("machine /link passes through with no browser session; spoofed identity headers stripped", async () => {
  const originalFetch = globalThis.fetch;
  let brainHeaders: Record<string, string> | null = null;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/auth/get-session")) return Response.json(null);
    brainHeaders = Object.fromEntries(new Headers(init?.headers).entries());
    return new Response("brain-ok", { status: 200 });
  }) as typeof fetch;

  try {
    // No cookie at all, plus a spoofed identity: a machine dials with only
    // its token in the query (the brain verifies that itself).
    const res = await worker.fetch(
      new Request("https://acode-proxy.acodesync.workers.dev/link?token=machine-token", {
        headers: { "x-acode-user-id": "attacker", "x-acode-sig": "00" },
      }),
      ENV,
    );
    assert.equal(res.status, 200, "forwarded to the brain, not bounced to pairing");
    assert.equal(await res.text(), "brain-ok");
    assert.equal(brainHeaders?.["x-acode-user-id"], undefined, "spoofed identity stripped");
    assert.equal(brainHeaders?.["x-acode-sig"], undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("the service worker is served at /sw.js on the app origin, brain untouched", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("must not be called");
  }) as typeof fetch;
  try {
    const res = await worker.fetch(new Request("https://acode-proxy.acodesync.workers.dev/sw.js"), ENV);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /javascript/);
    const body = await res.text();
    assert.match(body, /showNotification/);
    assert.match(body, /notificationclick/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a desktop's machine-token model call passes through (brain resolves the owner)", async () => {
  const originalFetch = globalThis.fetch;
  let brainHeaders: Record<string, string> | null = null;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/auth/get-session")) return Response.json(null);
    brainHeaders = Object.fromEntries(new Headers(init?.headers).entries());
    return Response.json({ text: "ok" });
  }) as typeof fetch;

  try {
    const res = await worker.fetch(
      new Request("https://acode-proxy.acodesync.workers.dev/api/cloud/model-complete", {
        method: "POST",
        headers: { "content-type": "application/json", "x-acode-machine-token": "machine-secret", "x-acode-user-id": "attacker" },
        body: JSON.stringify({ model: "ernie" }),
      }),
      ENV,
    );
    assert.equal(res.status, 200, "forwarded without a browser session");
    assert.equal(brainHeaders?.["x-acode-machine-token"], "machine-secret", "token header preserved for the brain");
    assert.equal(brainHeaders?.["x-acode-user-id"], undefined, "spoofed identity still stripped");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("signed out: pages go to the pairing form, APIs get 401, /unpair clears the cookie", async () => {
  const originalFetch = globalThis.fetch;
  let brainHit = false;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/auth/get-session")) return Response.json(null);
    brainHit = true;
    return new Response("brain-ok");
  }) as typeof fetch;

  try {
    const page = await worker.fetch(new Request("https://acode-app.onrender.com/"), ENV);
    assert.equal(page.status, 302);
    assert.equal(page.headers.get("location"), "/pair");

    const api = await worker.fetch(new Request("https://acode-app.onrender.com/api/sessions"), ENV);
    assert.equal(api.status, 401);

    const out = await worker.fetch(
      new Request("https://acode-app.onrender.com/unpair", { headers: { cookie: "acode_web=whatever" } }),
      ENV,
    );
    assert.equal(out.status, 302);
    assert.match(out.headers.get("set-cookie") ?? "", /acode_web=;.*Max-Age=0/);
    assert.equal(brainHit, false, "signed-out requests never reach the brain");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
