# ACode auth proxy (Cloudflare Worker)

Sits on the brain's public hostname in front of the ACode Cloud brain:
strips client-supplied `x-acode-*` headers, checks the Better Auth session
against the dashboard, signs identity headers (`src/sign.ts`, WebCrypto —
byte-identical to the brain's `src/cloud/proxy-auth.ts`), and forwards.

## Deploy (later — needs Wrangler, an install step)

```toml
# wrangler.toml (create from values below; do not commit real secrets)
name = "acode-proxy"
main = "src/index.ts"
compatibility_date = "2025-01-01"
[vars]
DASHBOARD_URL = "https://acode.example"
BRAIN_URL = "http://127.0.0.1:8080"   # brain on the same VM/network, never public
# ACODE_CLOUD_SECRET: set with `wrangler secret put ACODE_CLOUD_SECRET`
# (same value as the brain's ACODE_CLOUD_SECRET env)
```

Route the Worker on the brain hostname only (e.g. `app.acode.example/*`) —
never on the dashboard hostname (login pages must stay reachable signed-out
through the dashboard itself; the proxy redirects browsers to
`DASHBOARD_URL/sign-in` when there is no session).

WebSocket note: Workers forward `Upgrade` requests through `fetch` in
current runtimes; if a future runtime blocks it, fall back to putting the
same signing check in a small reverse proxy (Caddy/nginx auth_request) on
the VM instead — the header contract stays identical.
