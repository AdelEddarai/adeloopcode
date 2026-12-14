# ACode on free hosts, no domain, no credit card

Everything below is on a free tier that does **not** ask for a card and needs
**no custom domain**. You end up with three addresses:

| piece | what it is | free host | address looks like |
| --- | --- | --- | --- |
| Dashboard | Next.js app (`cloud/`) — sign in, tokens, phones | Netlify | `https://acode-dash.netlify.app` |
| App (brain) | the Node server (`src/cloud/main.ts`) | Render | `https://acode-brain.onrender.com` |
| Auth proxy | Cloudflare Worker (`cloud/proxy/`) | Cloudflare Workers | `https://acode-proxy.<you>.workers.dev` |

Plus two free data services (no card): **Supabase** (Postgres, already
migrated) and **Upstash** (Redis).

The phone only ever opens the proxy address. The proxy checks who you are and
signs the request for the brain; the brain is never public.

> Why a pairing code instead of "log in on the phone": without one domain,
> the dashboard's cookie cannot be sent to the app address (different sites).
> So the dashboard shows a short code once, the phone types it at the app's
> own address, and the proxy keeps a **first-party** session cookie there.
> See `src/cloud/pair-token.ts` and the `/pair` route in `cloud/proxy/src/index.ts`.

---

## 1. Postgres (already done)

Supabase → SQL, or from `cloud/`:

```
node scripts/migrate.mjs
```

This applies `drizzle/0000_acode.sql`, `drizzle/0001_pairing.sql` (pairing
codes) and `src/cloud/archive-schema.sql`. Expect `10/10` tables.

## 2. Redis — Upstash (free, no card)

Create a Redis database, copy the `rediss://…` URL. That is `REDIS_URL`.

## 3. Brain — Render (free web service)

> **Late-2026 reality check:** Render now asks for a **$1 refundable card
> verification** even on the Free instance type, and the other free PaaS
> hosts tightened the same way (Koyeb: card + $29 hold; HF Docker Spaces:
> PRO $9/mo; Cloudflare Containers: Workers Paid $5/mo; Northflank Sandbox:
> payment method required; Deno Deploy: card for full quotas, service ends
> Apr 2027; Modal: payment method required). Deep-search verdict (Dec 2026):
> **no always-on cloud host is card-free anymore.** Two working routes:
>
> - **Northflank Sandbox** (if a payment method on file is acceptable):
>   always-on, never sleeps, $20/mo of free resources. A small brain fits:
>   0.2 vCPU/512 MB ≈ `$5/mo of resources, 0.5 vCPU/1 GB ≈ $18/mo — stay on
>   Sandbox and nothing is charged. The repo-root `Dockerfile` builds the
>   brain as-is; set the same 6 env vars below and health check `/`.
>   Steps: sign up → New service → GitHub repo (this repo, `master`) →
>   build from Dockerfile (auto-detected at the root) → plan
>   **nf-compute-50 (0.5 vCPU / 1 GB)** first (startup bundles the client in
>   memory; drop to 0.2/512 MB only if the memory graph shows headroom) →
>   open service port **8080** (the `*.code.run` domain) → add the 6 env
>   vars from §3 (`APP_URL` later) → health check path `/`. Sandbox says
>   "No unexpected charges": the card is verified, resources are capped at
>   the included $20, and billing starts only on a paid plan.
> - **Your own PC + Cloudflare quick tunnel** (no card at all):
>   `.\scripts\run-brain-local.ps1` + `cloudflared tunnel --url http://localhost:8080`.
>   Same code, same env — only `BRAIN_URL` changes. Set Windows lid-close/
>   sleep to "do nothing" while plugged in so the phone still reaches it
>   with the laptop closed.
>
> The Render steps below apply when a card verification is acceptable.

- New → Web Service → your repo. Root directory: repo root.
- Build command: `npm ci`
- Start command: `npm run cloud` (that is `tsx src/cloud/main.ts`)
- Health check path: `/`

Environment:

```
REDIS_URL=rediss://…                     # Upstash
ACODE_CLOUD_SECRET=<openssl rand -hex 32>
ACODE_BRAIN_SECRET=<openssl rand -hex 32>
APP_URL=https://acode-proxy.<you>.workers.dev   # public address = the Worker
DATABASE_URL=postgresql://…              # Supabase pooler
ACODE_TOKENS_DB=1                        # machine tokens from the DB
ACODE_ARCHIVE=1                          # sessions archived to Postgres
VAPID_PUBLIC_KEY=                        # web push (optional): generate with `npm i web-push` (repo root) then `npx web-push generate-vapid-keys`
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:you@example.com
ACODE_MODEL_API_KEY=                     # hosted model for signed-in users (free Gemini key: aistudio.google.com → API keys, no card)
ACODE_MODEL_BASE_URL=                    # optional override (default: Gemini OpenAI-compatible endpoint)
ACODE_MODEL_NAME=                        # optional override (default: gemini-2.5-flash)
OPENROUTER_API_KEY=                      # optional: adds ERNIE 5.5 Flash + Nemotron + DeepSeek V4 Flash + free-router (all :free, no card; openrouter.ai)
NUMES_API_KEY=                           # optional: adds DeepSeek V4.1 Flash + GLM 5.3 Flash + Kimi K3.1 Pro + Nemotron Ultra, free on Numes (numes.ai, verified email needed for free models)
DEEPSEEK_API_KEY=                        # optional: DeepSeek direct (cheap pay-per-use; platform.deepseek.com)
ERNIE_API_KEY=                           # optional: ERNIE Speed direct, permanently free (console.bce.baidu.com Qianfan)
ACODE_DATA_DIR=/var/data/acode           # optional; attach a disk if you want uploads kept
PREVIEW_ORIGIN=                          # leave unset: previews stay off
```

Install `pg` in the repo root once (needed by `ACODE_TOKENS_DB`/`ACODE_ARCHIVE`):

```
npm i pg
```

Free-tier reality: Render spins the service down after ~15 minutes idle. The
first request afterwards takes ~30–60 s and the phone shows the page loading;
opening it wakes the brain. Linked desktops reconnect by themselves when the
brain answers again.

Never make the brain's Render URL public in a tweet or a client — only the
Worker should reach it (the Worker also strips spoofed `x-acode-*` headers).

## Moving the brain off Railway

The brain is host-agnostic (the repo-root `Dockerfile`); Railway holds no
state — sessions live in Redis (Upstash), machine tokens and the archive in
Postgres (Supabase), and both secrets in env. To move hosts, deploy the same
Docker image anywhere with the **same env values** (§3 above), health check
`/`, then point the proxy at the new address:

1. `cloud/proxy/wrangler.toml`: set `BRAIN_URL` to the new brain address.
2. From `cloud/proxy/`: `npx wrangler deploy`.
3. Nothing else changes — desktops connect through the proxy (`/link`) and
   phones pair with the proxy; neither knows the brain's address, and
   `ACODE_CLOUD_SECRET` must stay the same value in both places.

Destinations that work today: **Render free** (§3; blueprint in the repo-root
`render.yaml`, sleeps when idle), **Northflank Sandbox** (always-on, card on
file, $20/mo included resources), a small **VM** (`deploy/acode-brain/`), or
**your own PC** — `scripts\run-brain-local.ps1` plus
`cloudflared tunnel --url http://localhost:8080`, no card at all; the quick
tunnel's address changes on each restart, so step 1 repeats with the new one
(and keep the PC awake while plugged in).

## 4. Auth proxy — Cloudflare Worker (free, no card)

From `cloud/proxy/`:

```
npx wrangler deploy            # first run asks you to log in to Cloudflare
npx wrangler secret put ACODE_CLOUD_SECRET
```

`wrangler.toml` — copy `wrangler.toml.example`:

```toml
name = "acode-proxy"
main = "src/index.ts"
compatibility_date = "2025-01-01"

[vars]
DASHBOARD_URL = "https://acode-dash.netlify.app"
BRAIN_URL     = "https://acode-brain.onrender.com"
ACODE_TICKET_DAYS = "30"
```

No route/zone needed: the `*.workers.dev` address is enough.

## 5. Dashboard — Netlify (free, no card)

New site from the repo. Base directory `cloud`, and let Netlify detect Next.js
(install the official Next.js runtime when it offers it).

Environment:

```
DATABASE_URL=postgresql://…              # Supabase pooler
BETTER_AUTH_SECRET=<openssl rand -base64 32>
BETTER_AUTH_URL=https://acode-dash.netlify.app
NEXT_PUBLIC_ACODE_WEB_URL=https://acode-proxy.<you>.workers.dev
# ACODE_COOKIE_DOMAIN: leave UNSET (it only helps with one shared domain)
# GITHUB_/GOOGLE_ client ids: optional, callbacks are https://<site>/api/auth/callback/<provider>
```

Password resets: there is no mailer on the free path yet, so
`/forgot-password` logs the link in the Netlify function log (production logs
only that a reset was requested — nothing usable). Keep the account password
somewhere safe, or add a free Resend key later (`sendResetPassword` in
`cloud/src/lib/auth.ts` is the one place to change).

## 6. Pair the phone

1. Sign in to the dashboard, press **Connect a phone** → an 8-character code.
2. On the phone, open the Worker address (`https://acode-proxy.<you>.workers.dev`).
3. Type the code → you land in the phone shell (Sessions · Needs You · Board).

The code works once, for 10 minutes. Signing the phone out later: open
`https://acode-proxy.<you>.workers.dev/unpair`. Changing `ACODE_CLOUD_SECRET`
signs out every phone at once (rotate it with the brain's copy).

## 7. Link your desktop

Dashboard → **Connect a computer** → copy the token (shown once) → paste it in
the desktop app's cloud settings (the connect screen is step M3 and is not
built yet; until then the token can be used by the CLI/bridge described in
`deploy/acode-brain/README.md`).

## Check it works

- `https://acode-brain.onrender.com/` — the brain answers directly (this is
  only for you to see it awake; phones use the Worker).
- `https://acode-proxy.<you>.workers.dev/` signed out — the pairing page.
- Dashboard → machines list — a linked computer's platform/tools appear after
  it connects.

## What the free path deliberately does not do

- No custom domain, so no shared cookies: password sign-in happens on the
  dashboard, the phone uses a pairing code.
- No mailer: password resets need a mailer (or the server log in dev).
- No always-on brain: Render sleeps when idle.
- No model gateway, quotas, payments or cloud sandboxes yet — those come with
  the paid tiers later.
