# ACode auth proxy (Cloudflare Worker)

Sits on the app's public hostname in front of the ACode Cloud brain:

- strips client-supplied `x-acode-*` headers (anti-spoofing),
- works out who is asking: a first-party session ticket (`acode_web` cookie,
  `src/ticket.ts`) minted after the phone paired, else the dashboard's Better
  Auth session (only useful when one domain is shared),
- signs identity headers (`src/sign.ts`, WebCrypto — byte-identical to the
  brain's `src/cloud/proxy-auth.ts`), and forwards.

No custom domain is required: the free `*.workers.dev` address works, and the
pairing code exists precisely because the dashboard's cookie cannot travel to
a different free host. Full free-path walkthrough: `deploy/free-no-cards.md`.

## Deploy (needs Wrangler, an install step)

Copy `wrangler.toml.example` to `wrangler.toml`, then:

```
npx wrangler deploy
npx wrangler secret put ACODE_CLOUD_SECRET   # same value as the brain's
```

## The two ways in

1. **`acode_web` ticket (primary).** Dashboard → “Connect a phone” mints a
   single-use, hashed code (`pairing_codes` table). The phone opens
   `/pair`, types it, and the Worker trades it at
   `${DASHBOARD_URL}/api/pair/<code>` for the account, minting
   `acode_web` — `HttpOnly`, `SameSite=Lax`, 30 days (`ACODE_TICKET_DAYS`).
   Later requests are verified locally: no dashboard round trip per request.
   `/unpair` clears it. Rotating `ACODE_CLOUD_SECRET` signs out every phone.
2. **Dashboard cookie (fallback).** If `acode_web` is missing, the Worker asks
   `${DASHBOARD_URL}/api/auth/get-session` with the browser's cookies — this
   only works when the dashboard and the app share a domain (or on localhost
   with `ACODE_COOKIE_DOMAIN` unset).

Signed out: `/api/*` gets `401`, pages get redirected to `/pair` (the pairing
form, served by the Worker — no bundle, no CDN).

## WebSockets

Workers forward `Upgrade` requests through `fetch` in current runtimes; if a
future runtime blocks it, put the same signing check in a small reverse proxy
(Caddy/nginx `auth_request`) on the VM instead — the header contract stays
identical.
