# ACode Cloud — Dashboard (M1 skeleton)

Next.js (App Router) + Better Auth + Drizzle/Postgres (Supabase). This is the account
dashboard for ACode: sign in from any browser, later connect the desktop app for sync
(step M3 in the root `../plan.md`). Rate limits, payments, hosted models, and cloud
sandboxes are deliberately **later** phases.

## Stack

- **Framework:** Next.js 16 (App Router, TypeScript, Tailwind CSS 4)
- **Auth:** Better Auth 1.7 — email+password always on; GitHub/Google when env vars are set
- **Database:** Supabase Postgres via `pg` + Drizzle ORM adapter
  (`src/lib/db.ts`, `src/lib/auth.ts`). Without `DATABASE_URL`, auth falls back to an
  in-memory adapter so the skeleton runs with zero setup (data lost on restart).

## Pages

| Route | What |
|---|---|
| `/` | Landing with sign-in / dashboard links |
| `/sign-in` | Sign in or create account (email, GitHub, Google) |
| `/dashboard` | Server-guarded (redirects to `/sign-in` when logged out): user, plan/allowance placeholders, **Connect a computer** (create/revoke machine tokens) |
| `/api/auth/*` | Better Auth handler (`src/app/api/auth/[...all]/route.ts`) |
| `/api/machines/token` | `POST` (signed-in only): issue a machine token — plain token returned once, SHA-256 hash stored in `api_tokens` |

App tables live beside the auth tables in `src/lib/schema.ts`: `profiles` (plan),
`api_tokens` (hashed machine tokens), `machines` (linked computers + tool inventory JSON).

## Setup (when you're ready — nothing here is needed for typecheck/lint)

1. Create a free Supabase project; copy the **pooler** connection string.
2. `cp .env.example .env.local` and fill in values (secret: `openssl rand -base64 32`).
3. **Install step (when ready — tell the agent, don't rush it):**
   `npm i -D drizzle-kit @types/pg` inside `cloud/`. Everything else (next, react,
   better-auth, drizzle-orm, pg) is already installed. After `@types/pg` lands,
   delete the stub `src/lib/pg.d.ts`.
4. Auth schema is already hand-written in `src/lib/schema.ts` (matching the installed
   `@better-auth/core` definitions — no CLI package needed) and wired into
   `drizzleAdapter(db, { provider: "pg", schema })`. Remaining: create the tables in
   Supabase with `npx drizzle-kit generate && npx drizzle-kit migrate` (needs step 3,
   plus a `drizzle.config.ts` pointing at `src/lib/schema.ts` / `./drizzle`).
5. Run it: `npm run dev` (http://localhost:3000) — or deploy to Vercel free tier.

## Status

Done so far: auth pages, hand-written schema (auth + profiles/tokens/machines),
machine-token create/list/revoke UI + endpoint, and the **database migration applied**
(`node scripts/migrate.mjs` — hand-written SQL in `drizzle/0000_acode.sql` + the brain's
archive tables, no drizzle-kit needed) with a live DB smoke test passing
(`scripts/auth-db-smoke.mts`: real sign-up/sign-in + archive round-trip, self-cleaning).
Still pending: the desktop-side connect flow (M3, desktop untouched by design), billing/quotas —
see the M1–M5 roadmap in the root `plan.md`. Unit smoke tests (no installs needed):
`..\node_modules\.bin\tsx.cmd --test smoke.test.mts` from this folder.
