# Deploying the ACode Cloud brain (runbook)

The brain is one Node process (`src/cloud/main.ts`) + Redis. It must **never**
be reachable directly — all public traffic enters through the auth proxy
(`cloud/proxy/`), which verifies the sign-in and signs identity headers.
Desktop/local mode is unaffected by any of this.

> Free path, no domain, no card (Netlify + Render + Cloudflare Workers +
> Supabase + Upstash): `deploy/free-no-cards.md`. This file is the VM route.

## 1. VM (one small always-on machine is enough to start)

- Any Ubuntu 24.04 VM (Oracle Cloud Always Free ARM works): user `acode`,
  Node.js 22+, git. Clone this repo to `/opt/adeloopcode`, `npm install`
  there (owner-run install step — the agent never installs).
- Copy `brain.env.example` to `/etc/acode-brain.env`, fill secrets
  (`openssl rand -base64 48`), `chmod 600`.
- Install the unit: `sudo cp acode-brain.service /etc/systemd/system/`,
  `sudo systemctl daemon-reload && sudo systemctl enable --now acode-brain`,
  `journalctl -u acode-brain -f`.

## 2. Redis

Upstash (free tier) `rediss://` URL into `REDIS_URL`. For production scale,
keep one brain deployment per region with its own prefix
(`ACODE_REDIS_PREFIX`), never share a prefix across deployments.

## 3. Auth proxy (public entry)

Deploy `cloud/proxy/` as a Cloudflare Worker on the app's public hostname
(a `*.workers.dev` subdomain is enough — no custom domain needed), with
`DASHBOARD_URL`, `BRAIN_URL=http://<vm>:8080` (or a private tunnel to it), and
`ACODE_CLOUD_SECRET` set as a Worker secret — **the same value** as the
brain's env. Firewall the VM so port 8080 is reachable only from the
proxy/tunnel. Phones pair once with a code from the dashboard, so no cookie
has to cross domains. Details: `cloud/proxy/README.md`.

## 4. Session archive (later, needs installs)

`npm i pg` in the root app (owner-run), apply `src/cloud/archive-schema.sql`
in Supabase, set `DATABASE_URL` + `ACODE_ARCHIVE=1` in the env file.
Until then sessions live in Redis with a TTL only.

## Security checklist (M5)

- **Brain port never public.** Only the auth proxy signs identity headers
  (`x-acode-*`, HMAC + 60s freshness); the proxy strips any client-supplied
  `x-acode-*` headers first. Firewall 8080 to the proxy/tunnel only.
- **Secrets never sync.** API keys, OAuth/subscription tokens, MCP env
  values and `gh` credentials stay on the user's machine. Synced metadata
  is: sessions/board/crew/automations, machine + tool/plugin *status*,
  preferences. Session events are redacted by the store (`hideSecretsIn`)
  before the archive ever sees them.
- **Token revocation** is instant at the DB (dashboard revoke / revoke-all /
  delete-machine also revokes its token) and effective at the machine's
  next connect; a live socket stays up until it next checks in or
  disconnects (`CloudLinks.forget` drops it immediately in-process).
- **Phone sessions** are stateless tickets (`acode_web` cookie, 30 days).
  Sign one out with `/unpair` on that phone; rotate `ACODE_CLOUD_SECRET` to
  sign out every phone at once. Dashboard "sign out" does not reach them.
- **Logs** print machine/user names and flags only — never tokens, headers,
  or env values. Rotate `ACODE_CLOUD_SECRET` + `ACODE_BRAIN_SECRET` together
  (invalidates all signed headers immediately; machine tokens unaffected).

## 5. Machine tokens (dev bridge → DB later)

Set `ACODE_TOKENS_FILE` to a JSON file of
`{tokenHash,userId,userName,machineId,machineName?}` entries
(`src/cloud/token-verifier.ts`). The dashboard stores the same SHA-256
hashes in Supabase (`cloud/src/lib/schema.ts`); swapping the file verifier
for a DB lookup is a one-function change in `src/cloud/main.ts`.
