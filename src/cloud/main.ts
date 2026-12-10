/**
 * ACode Cloud brain (M2): the hosted composition of Friday's server.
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
 *                        (token-verifier.ts). Unset: no machine can link.
 *                        Production verifies tokens against Supabase instead.
 *   ACODE_ARCHIVE=1      archive sessions to Postgres (archive.ts; needs the
 *                        `pg` package in this app + DATABASE_URL + the tables
 *                        in archive-schema.sql). Unset: Redis TTL only.
 *
 * Until the next steps land, models are the honest MVP set: NO_MODELS base
 * (own-harness lanes on ACode models arrive with the gateway, later) —
 * machine links already work through the CloudLinks registry, and the
 * session archive sits behind ACODE_ARCHIVE=1. Local desktop is unaffected.
 */
import { createApp } from "../app.js";
import { NO_MODELS } from "../local/no-models.js";
import { PostgresSessionArchive } from "./archive.js";
import { CloudLinks } from "./links.js";
import { proxyIdentity } from "./proxy-auth.js";
import { fileTokenVerifier } from "./token-verifier.js";

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`ACode Cloud: ${name} is required (see src/cloud/main.ts)`);
  return v;
}

export async function startCloud() {
  const identitySecret = need("ACODE_CLOUD_SECRET");
  const tokensFile = process.env.ACODE_TOKENS_FILE?.trim();
  const links = new CloudLinks({
    verify: tokensFile ? fileTokenVerifier(tokensFile) : async () => null,
    log: (line) => console.log(line),
  });
  let archive: PostgresSessionArchive | null = null;
  let poolEnd: (() => Promise<void>) | null = null;
  if (process.env.ACODE_ARCHIVE?.trim() === "1") {
    const pg = (await import("pg" as string).catch(() => null)) as {
      Pool: new (cfg: { connectionString?: string }) => {
        query(sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
        end(): Promise<void>;
      };
    } | null;
    if (!pg) throw new Error("ACode Cloud: ACODE_ARCHIVE=1 needs the 'pg' package in the root app (npm i pg — see plan.md)");
    const pool = new pg.Pool({ connectionString: need("DATABASE_URL") });
    poolEnd = () => pool.end();
    archive = new PostgresSessionArchive({ query: (sql, params) => pool.query(sql, params) });
  }
  const app = await createApp({
    port: Number(process.env.PORT || 8080),
    redisUrl: need("REDIS_URL"),
    prefix: process.env.ACODE_REDIS_PREFIX?.trim() || "acode:",
    secret: need("ACODE_BRAIN_SECRET"),
    identity: proxyIdentity(identitySecret),
    links,
    archive,
    llm: NO_MODELS,
    driverGraceMs: 15_000,
    decisionLog: true,
    ...(process.env.APP_URL ? { appUrl: process.env.APP_URL } : {}),
    ...(process.env.PREVIEW_ORIGIN ? { previewOrigin: process.env.PREVIEW_ORIGIN } : {}),
    ...(process.env.ACODE_DATA_DIR ? { dataDir: process.env.ACODE_DATA_DIR } : {}),
  });
  return { app, links, poolEnd };
}

const { app, links, poolEnd } = await startCloud();
console.log(`[acode-cloud] brain listening (proxy-auth identity, machine links ${process.env.ACODE_TOKENS_FILE ? "on (token file)" : "off (no ACODE_TOKENS_FILE)"})`);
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
