// ACode web push (src/cloud/push.ts, M4): subscriptions are stored per
// account, notifications go to every paired device of the owner, and dead
// endpoints (404/410) are forgotten on the spot.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PushService, isPushSubscription, type PushSubscription, type WebPushLike } from "../src/cloud/push.js";
import type { ArchiveDb } from "../src/cloud/archive.js";

interface Row {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

class FakeDb implements ArchiveDb {
  rows: Row[] = [];
  async query(sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    const q = sql.replace(/\s+/g, " ");
    if (q.startsWith("insert into push_subscriptions")) {
      const [userId, endpoint, p256dh, auth] = params as [string, string, string, string];
      const ex = this.rows.find((r) => r.userId === userId && r.endpoint === endpoint);
      if (ex) {
        ex.p256dh = p256dh;
        ex.auth = auth;
      } else this.rows.push({ userId, endpoint, p256dh, auth });
      return { rows: [] };
    }
    if (q.startsWith("delete from push_subscriptions")) {
      const [userId, endpoint] = params as [string, string];
      this.rows = this.rows.filter((r) => !(r.userId === userId && r.endpoint === endpoint));
      return { rows: [] };
    }
    if (q.startsWith("select endpoint")) {
      const [userId] = params as [string];
      return { rows: this.rows.filter((r) => r.userId === userId).map((r) => ({ endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth })) };
    }
    throw new Error(`unexpected SQL in fake: ${q.slice(0, 60)}`);
  }
}

class FakeWebPush implements WebPushLike {
  details: [string, string, string] | null = null;
  sent: { endpoint: string; payload: string }[] = [];
  dead = new Set<string>();
  setVapidDetails(subject: string, publicKey: string, privateKey: string): void {
    this.details = [subject, publicKey, privateKey];
  }
  async sendNotification(sub: PushSubscription, payload: string): Promise<unknown> {
    if (this.dead.has(sub.endpoint)) {
      const e = new Error("gone") as Error & { statusCode?: number };
      e.statusCode = 410;
      throw e;
    }
    this.sent.push({ endpoint: sub.endpoint, payload });
    return {};
  }
}

const sub = (endpoint: string): PushSubscription => ({ endpoint, keys: { p256dh: `k-${endpoint}`, auth: "a" } });

test("subscription shape guard: https endpoint and both keys, nothing else", () => {
  assert.equal(isPushSubscription(sub("https://push.example/x")), true);
  assert.equal(isPushSubscription({ endpoint: "http://push.example/x", keys: { p256dh: "k", auth: "a" } }), false, "plain http refused");
  assert.equal(isPushSubscription({ endpoint: "https://push.example/x", keys: { p256dh: "", auth: "a" } }), false);
  assert.equal(isPushSubscription({ endpoint: "https://push.example/x" }), false);
  assert.equal(isPushSubscription(null), false);
  assert.equal(isPushSubscription("junk"), false);
});

test("subscribe stores per account (re-subscribe updates keys), unsubscribe removes", async () => {
  const db = new FakeDb();
  const svc = new PushService(db, new FakeWebPush(), "mailto:a@b.c", "PUB", "PRIV");
  assert.equal(svc.publicKey, "PUB");

  await svc.subscribe("u1", sub("https://push.example/1"));
  await svc.subscribe("u1", { endpoint: "https://push.example/1", keys: { p256dh: "rotated", auth: "a2" } });
  assert.equal(db.rows.length, 1, "same endpoint updates in place");
  assert.equal(db.rows[0]?.p256dh, "rotated");

  await svc.subscribe("u2", sub("https://push.example/1"));
  assert.equal(db.rows.length, 2, "the same endpoint under another account is its own row");

  await svc.unsubscribe("u1", "https://push.example/1");
  assert.deepEqual(db.rows.map((r) => r.userId), ["u2"]);
});

test("notify reaches the owner's devices only, and forgets dead endpoints", async () => {
  const db = new FakeDb();
  const wp = new FakeWebPush();
  const svc = new PushService(db, wp, "mailto:a@b.c", "PUB", "PRIV");
  assert.deepEqual(wp.details, ["mailto:a@b.c", "PUB", "PRIV"], "VAPID details set at construction");

  await svc.subscribe("u1", sub("https://push.example/phone"));
  await svc.subscribe("u1", sub("https://push.example/dead"));
  await svc.subscribe("u2", sub("https://push.example/other"));
  wp.dead.add("https://push.example/dead");

  await svc.notify("u1", { title: "Fix it", body: "Wants your OK", url: "/?sid=s1" });
  assert.deepEqual(wp.sent.map((s) => s.endpoint), ["https://push.example/phone"], "only the owner's live devices");
  assert.deepEqual(JSON.parse(wp.sent[0]!.payload), { title: "Fix it", body: "Wants your OK", url: "/?sid=s1" });
  assert.deepEqual(db.rows.map((r) => r.endpoint).sort(), ["https://push.example/other", "https://push.example/phone"], "410 endpoint deleted, others kept");

  await svc.notify("nobody", { title: "T", body: "B", url: "/" });
  assert.equal(wp.sent.length, 1, "an account with no subscriptions sends nothing");
});
