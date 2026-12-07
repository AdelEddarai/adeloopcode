/**
 * Cloudflare web-Worker build entry.
 *
 * `pnpm build` alone builds the platform-neutral target, where
 * `cloudflare:sockets` does not exist (it is a Workers runtime module).
 * This entry sets YTIMESY_TARGET=cloudflare before Vite loads
 * vite.config.ts, so a plain CI build command works:
 *
 *   pnpm build:cloudflare
 *
 * scripts/infra.ts sets the same variable itself; this script exists for
 * build services that only run a package script.
 */
process.env.YTIMESY_TARGET ??= "cloudflare";

const { build } = await import("vite");
await build();