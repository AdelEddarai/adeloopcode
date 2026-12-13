/**
 * ACode Cloud brain (M2): the hosted composition of ACode's server.
 *
 * Run it (after `npm install` at the repo root), with the env below set:
 *   npx tsx src/cloud/main.ts
 *
 * Env:
 *   REDIS_URL            real Redis (Upstash rediss://…) — live session store
 *   ACODE_CLOUD_SECRET   shared secret with the auth proxy (proxy-auth.ts)
 *   ACODE_BRAIN_SECRET   signs session invites/links (createApp `secret`)
 *   PORT                 listen port (default 8080; the auth proxy fronts it)
 *   APP_URL              public origin, for OAuth/MCP callbacks
 *   PREVIEW_ORIGIN       origin previews are served from (kept off the app origin)
 *   ACODE_REDIS_PREFIX   Redis key prefix per deployment (default "acode:")
 *   ACODE_DATA_DIR       attachments folder (default: server's own uploads/)
 *   ACODE_TOKENS_FILE    dev bridge: JSON file of machine-token hashes
 *                        (token-verifier.ts). Unset: no machine can link
 *                        (unless ACODE_TOKENS_DB=1). Production uses the DB.
 *   ACODE_TOKENS_DB=1    verify machine tokens against Postgres `api_tokens`
 *                        (db-token-verifier.ts; needs `pg` + DATABASE_URL)
 *   ACODE_ARCHIVE=1      archive sessions to Postgres (archive.ts; needs
 *                        `pg` + DATABASE_URL + archive-schema.sql tables)
 *   ACODE_MODEL_API_KEY  hosted model for signed-in users (model-gateway.ts;
 *                        OpenAI-compatible; default base Gemini free tier).
 *                        Unset: ACode's own lane says models aren't in this
 *                        deployment. ACODE_MODEL_BASE_URL / ACODE_MODEL_NAME
 *                        override the endpoint/model.
 *   VAPID_*              web push keys (push.ts); unset: push off.
 *
 * Machine links and the archive sit behind the env flags above. Local
 * desktop mode is completely unaffected.
 */
import type http from "node:http";
import { createApp } from "../app.js";
import { NO_MODELS } from "../local/no-models.js";
import { PostgresSessionArchive, type ArchiveDb } from "./archive.js";
import { PushService, type WebPushLike } from "./push.js";
import { modelGatewayFromEnv, usageUserId } from "./model-gateway.js";
import { CloudLinks } from "./links.js";
import { dbTokenVerifier } from "./db-token-verifier.js";
import { proxyIdentity } from "./proxy-auth.js";
import { fileTokenVerifier } from "./token-verifier.js";
import { adoptLegacyEnv } from "../home-dir.js";

// Env written by an older install (FRIDAY_* &c.) still counts, under its new names.
adoptLegacyEnv();

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`ACode Cloud: ${name} is required (see src/cloud/main.ts)`);
  return v;
}

interface PgPool {
  query(sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
}

export async function startCloud() {
  const identitySecret = need("ACODE_CLOUD_SECRET");
  const tokensFile = process.env.ACODE_TOKENS_FILE?.trim();
  const wantTokensDb = process.env.ACODE_TOKENS_DB?.trim() === "1";
  const wantArchive = process.env.ACODE_ARCHIVE?.trim() === "1";

  // One shared Postgres pool, built only when a flag needs it. Without the
  // `pg` package the brain still runs (Redis-only, file-verified links).
  let pool: PgPool | null = null;
  let poolEnd: (() => Promise<void>) | null = null;
  if (wantTokensDb || wantArchive) {
    const pg = (await import("pg" as string).catch(() => null)) as {
      Pool: new (cfg: { connectionString?: string }) => PgPool;
    } | null;
    if (!pg) throw new Error("ACode Cloud: ACODE_TOKENS_DB/ACODE_ARCHIVE=1 needs the 'pg' package in the root app (npm i pg — see plan.md)");
    pool = new pg.Pool({ connectionString: need("DATABASE_URL") });
    poolEnd = () => pool!.end();
  }
  const archiveDb: ArchiveDb | null = pool;
  const archive = wantArchive && pool ? new PostgresSessionArchive(archiveDb!) : null;

  // The hosted model lane (cloud/model-gateway.ts): on with a provider key, else NO_MODELS' honest message.
  // Usage is ledgered per account (caller u:<id>) when the DB pool is on — the Models page charts it.
  const hostedModel = modelGatewayFromEnv(
    process.env,
    pool
      ? async (rec) => {
          const userId = usageUserId(rec.caller);
          if (!userId) return;
          await archiveDb!
            .query("insert into model_usage (user_id, model, upstream, prompt_tokens, completion_tokens, total_tokens) values ($1, $2, $3, $4, $5, $6)", [
              userId,
              rec.model,
              rec.upstream,
              rec.prompt,
              rec.completion,
              rec.total,
            ])
            .catch(() => {});
        }
      : undefined,
  );

  const links = new CloudLinks({
    verify: wantTokensDb && pool
      ? dbTokenVerifier(archiveDb!)
      : tokensFile
        ? fileTokenVerifier(tokensFile)
        : async () => null,
    log: (line) => console.log(line),
    models: () => hostedModel?.models?.() ?? [],
  });
  if (pool) {
    // Persist what a machine says about itself (platform + tool inventory —
    // status only, never secrets) so the dashboard's Machines list is real.
    const dbq = archiveDb!;
    links.onHello = (machineId, hello) => {
      void dbq
        .query("update machines set platform = $1, last_seen_at = now(), updated_at = now() where id = $2", [
          hello.platform || null,
          machineId,
        ])
        .catch(() => {});
    };
    links.onTools = (machineId, tools) => {
      void dbq
        .query("update machines set tools = $1, last_seen_at = now(), updated_at = now() where id = $2", [
          JSON.stringify(tools),
          machineId,
        ])
        .catch(() => {});
    };
    // Heartbeat freshness: hello/tools alone left an idle-but-linked machine
    // looking offline in the dashboard. Every sign of life (throttled to one
    // write a minute per machine) touches last_seen_at.
    const lastTouch = new Map<string, number>();
    links.onActivity = (machineId) => {
      const now = Date.now();
      if (now - (lastTouch.get(machineId) ?? 0) < 60_000) return;
      lastTouch.set(machineId, now);
      void dbq.query("update machines set last_seen_at = now(), updated_at = now() where id = $1", [machineId]).catch(() => {});
    };
    // GitHub sync: on link, hand this machine the owner's website GitHub token (repo-scoped at
    // sign-in), stored exactly like a desktop connect — so website sign-in means no second GitHub
    // setup on the desktop. Only ever to the owner's own linked machine; email-only accounts skip.
    links.onLinked = (machineId) => {
      void (async () => {
        const { rows } = await dbq
          .query(
            "select access_token from \"account\" where user_id = (select user_id from machines where id = $1) and provider_id = 'github' and access_token is not null order by created_at desc limit 1",
            [machineId],
          )
          .catch(() => ({ rows: [] as Record<string, unknown>[] }));
        const token = rows[0]?.access_token;
        if (typeof token === "string" && token) await links.call(machineId, "github.sync", { token }, 30_000).catch(() => {});
      })();
    };
  }

  // Web push (cloud/push.ts): on only with VAPID keys + the DB pool (subscriptions live in Postgres).
  let push: PushService | null = null;
  const vapidPublic = process.env.VAPID_PUBLIC_KEY?.trim();
  const vapidPrivate = process.env.VAPID_PRIVATE_KEY?.trim();
  if (vapidPublic && vapidPrivate && pool) {
    const mod = (await import("web-push" as string).catch(() => null)) as { default?: unknown } | null;
    const wp = ((mod as { default?: unknown })?.default ?? mod) as WebPushLike | null;
    if (wp && typeof wp.setVapidDetails === "function" && typeof wp.sendNotification === "function") {
      push = new PushService(archiveDb!, wp, process.env.VAPID_SUBJECT?.trim() || "mailto:acode@example.com", vapidPublic, vapidPrivate);
    } else {
      console.log("[acode-cloud] VAPID keys set but 'web-push' isn't installed (npm i web-push) — push off");
    }
  }

  // (hostedModel is built above, beside the links it feeds.)

  const app = await createApp({
    port: Number(process.env.PORT || 8080),
    redisUrl: need("REDIS_URL"),
    prefix: process.env.ACODE_REDIS_PREFIX?.trim() || "acode:",
    secret: need("ACODE_BRAIN_SECRET"),
    identity: async (req: http.IncomingMessage) => {
      const viaProxy = await proxyIdentity(identitySecret)(req);
      if (viaProxy) return viaProxy;
      // A linked desktop proxying a ready-model completion (local/cloud-link.ts): its machine token
      // is the credential; the DB verifier resolves it to the owning account exactly like a link.
      const tok = req.headers["x-acode-machine-token"];
      if (typeof tok === "string" && tok && pool) {
        const v = await dbTokenVerifier(archiveDb!)(tok).catch(() => null);
        if (v) return { id: v.userId, provider: "email" as const, providerId: v.userId, email: "", name: v.userName, createdAt: 0, lastSeenAt: Date.now() };
      }
      return null;
    },
    links,
    archive,
    ...(push ? { push } : {}),
    ...(pool ? { brainDb: archiveDb! } : {}),
    llm: hostedModel ?? NO_MODELS,
    driverGraceMs: 15_000,
    decisionLog: true,
    ...(process.env.APP_URL ? { appUrl: process.env.APP_URL } : {}),
    ...(process.env.PREVIEW_ORIGIN ? { previewOrigin: process.env.PREVIEW_ORIGIN } : {}),
    ...(process.env.ACODE_DATA_DIR ? { dataDir: process.env.ACODE_DATA_DIR } : {}),
  });
  return { app, links, poolEnd, push: !!push, model: !!hostedModel };
}

const { app, links, poolEnd, push, model } = await startCloud();
console.log(
  `[acode-cloud] brain listening (proxy-auth identity, machine links ${
    process.env.ACODE_TOKENS_DB?.trim() === "1" ? "on (DB tokens)" : process.env.ACODE_TOKENS_FILE ? "on (token file)" : "off"
  }, archive ${process.env.ACODE_ARCHIVE?.trim() === "1" ? "on" : "off"}, push ${push ? "on" : "off"}, model ${model ? "on" : "off"})`,
);
let stopping = false;
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    if (stopping) process.exit(1);
    stopping = true;
    links.closeAll();
    await app.close().catch(() => {});
    await poolEnd?.().catch(() => {});
    process.exit(0);
  });
}
