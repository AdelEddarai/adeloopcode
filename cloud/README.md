# ACode Cloud — Dashboard (M1 skeleton)

Next.js (App Router) + Better Auth + Drizzle/Postgres (Supabase). This is the account
dashboard for ACode: sign in from any browser, later connect the desktop app for sync
(step M3 in the root `../plan.md`). Rate limits, payments, hosted models, and cloud
sandboxes are deliberately **later** phases.

> Deploying for free with no domain and no credit card (Netlify + Render +
> Cloudflare Workers + Supabase + Upstash): `../deploy/free-no-cards.md`.
> Phones sign in with a single-use pairing code (`/pair` on the app origin),
> because the dashboard's cookie cannot cross to a different free host.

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
| `/forgot-password` | Ask for a reset link (no mailer on the free path yet: dev logs the link) |
| `/reset-password` | Set a new password from that link |
| `/dashboard` | Server-guarded (redirects to `/sign-in` when logged out): user, plan/allowance placeholders, recent sessions (from the archive), **Connect a computer** (create/revoke machine tokens, delete machines), **Connect a phone** (pairing code) |
| `/api/auth/*` | Better Auth handler (`src/app/api/auth/[...all]/route.ts`) |
| `/api/machines/token` | `POST` (signed-in only): issue a machine token — plain token returned once, SHA-256 hash stored in `api_tokens` |
| `/api/pair/[code]` | `GET`, called by the auth proxy (not a browser): claims a single-use pairing code and answers with the account it belongs to |

App tables live beside the auth tables in `src/lib/schema.ts`: `profiles` (plan),
`api_tokens` (hashed machine tokens), `machines` (linked computers + tool inventory JSON),
`pairing_codes` (hashed single-use phone codes, 10 minutes). The dashboard reads the
archive's `acode_session_index` / `acode_session_events` (`src/lib/archive-tables.ts`).

## Setup (when you're ready — nothing here is needed for typecheck/lint)

1. Create a free Supabase project; copy the **pooler** connection string.
2. `cp .env.example .env.local` and fill in values (secret: `openssl rand -base64 32`).
3. Create the tables — hand-written SQL, no `drizzle-kit` needed: `node scripts/migrate.mjs`
   (applies `drizzle/0000_acode.sql`, `drizzle/0001_pairing.sql`, `src/cloud/archive-schema.sql`).
   `drizzle-kit` in `cloud/` is only for generating future schema diffs.
4. Auth schema is hand-written in `src/lib/schema.ts` (matching the installed
   `@better-auth/core` definitions) and wired into
   `drizzleAdapter(db, { provider: "pg", schema })`.
5. Run it: `npm run dev` (http://localhost:3000) — or deploy free, see
   `../deploy/free-no-cards.md`.

## Status

Done so far: auth pages, hand-written schema (auth + profiles/tokens/machines),
machine-token create/list/revoke UI + endpoint, and the **database migration applied**
(`node scripts/migrate.mjs` — hand-written SQL in `drizzle/0000_acode.sql` + the brain's
archive tables, no drizzle-kit needed) with a live DB smoke test passing
(`scripts/auth-db-smoke.mts`: real sign-up/sign-in + archive round-trip, self-cleaning).
Still pending: the desktop-side connect flow (M3, desktop untouched by design), billing/quotas —
see the M1–M5 roadmap in the root `plan.md`. Unit smoke tests (no installs needed):
`..\node_modules\.bin\tsx.cmd --test smoke.test.mts` from this folder.
