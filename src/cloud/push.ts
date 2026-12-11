import type { ArchiveDb } from "./archive.js";

/**
 * Web-push subscriptions (M4): where a paired phone's push endpoints are kept
 * (push_subscriptions table, drizzle/0002+0003 in cloud/) and how the brain
 * notifies the session owner when something starts waiting on them.
 * The `web-push` library is injected (lazy-imported in main.ts only when
 * VAPID keys are configured), so this file needs no package to test.
 */
export interface PushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
}

export interface WebPushLike {
  setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  sendNotification(subscription: PushSubscription, payload: string): Promise<unknown>;
}

/** Shape check for an untrusted subscribe body (https endpoint, both keys present). */
export function isPushSubscription(v: unknown): v is PushSubscription {
  if (!v || typeof v !== "object") return false;
  const s = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  return (
    typeof s.endpoint === "string" &&
    s.endpoint.startsWith("https://") &&
    !!s.keys &&
    typeof s.keys.p256dh === "string" &&
    s.keys.p256dh.length > 0 &&
    typeof s.keys.auth === "string" &&
    s.keys.auth.length > 0
  );
}

export class PushService {
  readonly publicKey: string;

  constructor(
    private db: ArchiveDb,
    private wp: WebPushLike,
    subject: string,
    publicKey: string,
    privateKey: string,
  ) {
    this.publicKey = publicKey;
    wp.setVapidDetails(subject, publicKey, privateKey);
  }

  async subscribe(userId: string, sub: PushSubscription): Promise<void> {
    await this.db.query(
      "insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, $2, $3, $4) on conflict (user_id, endpoint) do update set p256dh = $3, auth = $4",
      [userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth],
    );
  }

  async unsubscribe(userId: string, endpoint: string): Promise<void> {
    await this.db.query("delete from push_subscriptions where user_id = $1 and endpoint = $2", [userId, endpoint]);
  }

  /** Send to every device this user paired; dead endpoints (404/410) are forgotten. */
  async notify(userId: string, payload: PushPayload): Promise<void> {
    const { rows } = await this.db.query("select endpoint, p256dh, auth from push_subscriptions where user_id = $1", [userId]);
    for (const r of rows) {
      const sub: PushSubscription = { endpoint: String(r.endpoint), keys: { p256dh: String(r.p256dh), auth: String(r.auth) } };
      try {
        await this.wp.sendNotification(sub, JSON.stringify(payload));
      } catch (e) {
        const code = (e as { statusCode?: unknown })?.statusCode;
        if (code === 404 || code === 410) {
          await this.unsubscribe(userId, sub.endpoint).catch(() => {});
        }
      }
    }
  }
}
