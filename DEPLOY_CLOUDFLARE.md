# adeloopcode — deploy to Cloudflare, sign up, connect models

Goal for this milestone: **open the app, sign up, connect a model API key.**
Agent runs are the next step: section 9 starts a free, Docker-free workspace
host on your own machine (Freestyle now asks for a card).

Everything below is free / no card (Cloudflare Free, Supabase Free; the
workspace host runs on your own WSL).

---

## 0. What you need

- Cloudflare account (free)
- Supabase project (free) — Postgres + optional Storage
- GitHub account (free) — OAuth App + GitHub App
- (Optional) Google OAuth, Freestyle, PostHog

---

## 1. Supabase (database)

1. Create a project at supabase.com (free plan, no card).
2. Copy the **Session pooler** connection string (port 5432) — this is `DATABASE_URL`.
3. Download the **CA certificate** (Project Settings → Database → SSL) — this is `SUPABASE_CA_CERT`.

## 2. Cloudflare (host)

1. Create an account at dash.cloudflare.com (free).
2. Workers & Pages → **Change** next to "Your subdomain" → set **`adeloopcode`**.
3. Create an **API token** (My Profile → API Tokens) with Workers + Durable Objects + Hyperdrive edit. It must see exactly **one** account.
4. Create a **Hyperdrive** config:
   - Workers & Pages → Hyperdrive → Create
   - Name: **`adeloopcode-postgres`** (the stack looks it up by this exact name)
   - Host: your Supabase pooler host, database `postgres`, user/password from the URL
5. In `wrangler.web.jsonc` and `wrangler.edge-executor.jsonc`, replace the two placeholders:
   - `"account_id": "000…"` → your Cloudflare account id
   - `"id": "000…01"` (Hyperdrive) → your Hyperdrive config id

## 3. GitHub (sign-in)

**OAuth App** (this is the actual sign-in):
- GitHub → Settings → Developer settings → OAuth Apps → New
- Homepage: `https://adeloopcode-web.<subdomain>.workers.dev`
- Callback: `https://adeloopcode-web.<subdomain>.workers.dev/api/auth/callback/github`
- Copy `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET`

**GitHub App** (repo access; only 3 values are required to boot):
- GitHub → Settings → Developer settings → GitHub Apps → New
- Homepage: your `APP_URL`; Webhook: uncheck Active for now
- Copy `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, and the **slug** (`GITHUB_APP_SLUG`, lowercase)

## 4. Fill the env

```sh
cp .env.cloudflare.example .env.cloudflare
```

Fill the **REQUIRED** block. Leave the **OPTIONAL** block blank for now.

## 5. Install + migrate (run once)

```sh
pnpm install --frozen-lockfile

pnpm --dir infra/alchemy install --ignore-workspace --frozen-lockfile

node --env-file=.env.cloudflare --import tsx scripts/db-migrate.ts --apply
```

Skip an install when its `node_modules` already exists. `db:migrate` creates the
schema in Supabase; the CA comes from `SUPABASE_CA_CERT` (no file needed).

> Windows: `scripts/infra.ts` runs the workspace CLIs under this Node instead of
> through `pnpm`, because `execFile("pnpm")` cannot launch a `.cmd`/`.ps1` shim
> (it failed with `spawnSync pnpm ENOENT`). It also gives the Alchemy child the
> TypeScript loader on Node older than 22.18, which otherwise refuses the `.ts`
> stack file (`Unknown file extension ".ts"`). Nothing to do on your side.

## 6. Pack the Worker secrets

```sh
node --env-file=.env.cloudflare --import tsx scripts/deploy-adeloopcode.ts
```

Writes `.secrets/adeloopcode-secrets.json` (gitignored).

## 7. Deploy

```sh
node --env-file=.env.cloudflare --import tsx scripts/infra.ts bootstrap-state cloudflare --stage development

node --env-file=.env.cloudflare --import tsx scripts/infra.ts plan cloudflare --stage development --build --secrets-file .secrets/adeloopcode-secrets.json

node --env-file=.env.cloudflare --import tsx scripts/infra.ts deploy cloudflare --stage development --secrets-file .secrets/adeloopcode-secrets.json
```

If `plan` refuses or a resource is unavailable, stop there — the message says which
resource (Hyperdrive / Artifacts / account id). Send it to me.

## 8. Use it

1. Open `APP_URL` → **Sign in with GitHub**.
2. Settings → **Model connections** → paste your provider API key (OpenAI / Anthropic / etc.) → Save.
3. The app is yours.

## What works now vs. later

| Feature | Now | Later |
|---|---|---|
| Sign up / sign in | ✅ | |
| Connect model API keys | ✅ | |
| Import GitHub repos | needs GitHub App private key added | |
| Agent runs / "say hi" turns | ✅ with the local workspace host (section 9), or Freestyle | add `FREESTYLE_API_KEY` + `YTIMESY_TOOLS_SNAPSHOT_ID` |
| Terminal, port previews, desktop | ❌ the local host has no Docker | a Docker host or Freestyle |
| Cross-chat memory (Artifacts) | ❌ paid Cloudflare plan | re-add the `ARTIFACTS` binding |

> The repo hardcodes a Freestyle snapshot owned by ytimesy. Create your own
> snapshot (Node, git, agent CLIs, package caches) and set
> `YTIMESY_TOOLS_SNAPSHOT_ID` when you want agents to run on Freestyle.

## 9. Run the agent on a free cloud VM (Daytona workspace host)

Freestyle now asks for a card before it will start a VM, and Docker does not
fit on a small disk. **Daytona** gives every new account free compute with no
card, and its sandboxes are real Linux VMs with root and a public HTTPS URL per
port. This repo runs the signed workspace host inside one of those VMs, so the
agent's machine is in the cloud: nothing runs on your computer.

`infra/workspace-host/workspaces-local.mjs` gives the host a Docker-free
backend: one ordinary directory per workspace, and each command runs in a
private mount namespace where `/workspace` is that directory. Chats, file
tools, git checkouts/checkpoints, snapshots and project environment builds
work. **Terminal, port previews and the desktop do not** (they need Docker's
process and network plumbing), and workspaces share the host user's `$HOME`
and `/tmp` — this is a personal single-user VM, not an isolation boundary.

Full runbook, variables and troubleshooting:
[docs/daytona-workspace-host.md](docs/daytona-workspace-host.md).

Short version:

1. Create a Daytona API key (https://app.daytona.io/dashboard/keys) and save it
   to `.secrets/daytona-api-key.txt` (one line; never commit it).
2. Derive the signing pair and add the private line to `.env.cloudflare`:

   ```bash
   node --env-file=.env.cloudflare --import tsx scripts/workspace-host-keys.ts
   ```

3. Create the VM, start the host and fill `.env.cloudflare`:

   ```bash
   pnpm daytona:host --public-key <WORKSPACE_HOST_PUBLIC_KEY> --write-env
   ```

4. Repack the secrets and redeploy:

   ```bash
   node --env-file=.env.cloudflare --import tsx scripts/deploy-adeloopcode.ts
   node --import tsx scripts/infra.ts deploy cloudflare --stage development --prebuilt --secrets-file .secrets/adeloopcode-secrets.json
   ```

5. Import a **small** repository and send a first message. The first turn may
   build the project's environment inside the VM (its own `pnpm install`).

With the GitHub workflow (section 10), the host block `--write-env` adds must
also reach the `ENV_CLOUDFLARE_B64` secret: after step 3, base64 the updated
`.env.cloudflare` again. The workflow stops before deploying when the sandbox
URL is not in the secret or no longer matches it, because the next push would
otherwise deploy an edge that cannot reach any host.

For local development, put the same lines in `.env` and run `pnpm dev`; the app
on your machine still creates every chat machine in the Daytona VM.


> Do **not** use Cloudflare's dashboard "Connect to Git" build for this app: it
> runs one Worker and cannot create Durable Objects / Hyperdrive / the second
> Worker. The `scripts/infra.ts` deploy above is the supported path.

## 10. Deploy from GitHub (push instead of uploading)

`.github/workflows/deploy.yml` runs the same two scripts a local deploy runs
(`scripts/deploy-adeloopcode.ts`, then `scripts/infra.ts deploy cloudflare
--stage development`) on every push to `master`. Pushing is therefore the
deploy, and nothing depends on this computer.

One-time setup, in the repository on GitHub → **Settings → Secrets and
variables → Actions → New repository secret**:

| Secret | Value |
|---|---|
| `ENV_CLOUDFLARE_B64` | Base64 of the whole `.env.cloudflare` file |
| `DAYTONA_API_KEY` | The Daytona key (optional; the host step is skipped without it) |

Base64 keeps a multi-line env file (the Supabase CA, the GitHub App private
key) as one value the GitHub form cannot mangle.

```powershell
# Windows: copy the base64 to the clipboard, then paste it into the secret
[Convert]::ToBase64String([IO.File]::ReadAllBytes('.env.cloudflare')) | Set-Clipboard
```

```sh
# macOS / Linux
base64 < .env.cloudflare | tr -d '\n' | pbcopy   # or xclip -selection clipboard
```

Then:

```sh
git add -A
git commit -m "..."      # never commit .env.cloudflare or .secrets/
git push origin master
```

The **Actions** tab shows the run. `workflow_dispatch` (Run workflow) rebuilds
without a push; tick *Refresh the Daytona workspace host* to re-upload the host
files and restart the sandbox even when none of them changed. A normal push
refreshes the host only when `infra/workspace-host/`, `infra/claude-runner-box/`,
`scripts/daytona-host.ts` or `src/server/adapters/daytona/` changed, so an
ordinary UI change does not interrupt running turns.

The workflow does **not** run database migrations, the AWS stacks or the
`production` stage; run those locally as in sections 5 and 7. A local deploy and
a CI deploy write the same Alchemy state, so do not run both at the same time.

> Keep real values only in `.env.cloudflare` (gitignored). `.env.example` and
> `.env.cloudflare.example` are placeholders and are pushed to GitHub — a real
> `DATABASE_URL`, `CLOUDFLARE_DEPLOY_TOKEN` or `BETTER_AUTH_SECRET` pasted there
> becomes public.

## 11. Work on it locally

```sh
pnpm env:local   # writes .env from .env.cloudflare
pnpm dev         # http://localhost:3000
```

`pnpm env:local` copies `.env.cloudflare` and appends a local block (in an env
file the later line wins): `APP_URL=http://localhost:3000`, `DATABASE_URL` with
`sslmode=verify-full`, `DATABASE_SSL_CA` from `SUPABASE_CA_CERT`,
`YTIMESY_DEV_EDGE_ORIGIN` pointing at your edge,
`YTIMESY_DEV_ALLOW_LOCAL_DATABASE=1`, and the realtime secret derived the way
the deploy derives it. Re-run it whenever `.env.cloudflare` changes.

What runs where: the web app (routes, components, server functions) is on your
machine; model turns, environment builds, git and realtime go to your deployed
edge, and chat machines to your Daytona host. A local session therefore needs
the deployment up, but nothing agent-side starts on this computer.

The database is the same Supabase project as the live site, so chats, settings
and sessions are shared. Use a second Supabase project if you want isolation
(update `DATABASE_URL`, run the migrations, then `pnpm env:local`).

Sign in: Better Auth sends the browser to
`http://localhost:3000/api/auth/callback/github`, which the live OAuth app does
not allow. Create a second, free OAuth app (GitHub → Settings → Developer
settings → OAuth Apps → New OAuth App) with exactly that Authorization callback
URL, then put its pair in `.env.local`:

```dotenv
GITHUB_OAUTH_CLIENT_ID=...
GITHUB_OAUTH_CLIENT_SECRET=...
```

`pnpm dev` loads `.env.local` after `.env`, so those win, and `pnpm env:local`
never overwrites them. Signing in with the same GitHub account shows the same
projects; "Connect GitHub" and repository import still use the GitHub App, whose
callback stays on the live host.

Pushing still deploys (section 10), so the loop is edit → `pnpm vitest run
tests/...` → `pnpm dev` for the UI → push. `pnpm lint` checks Biome; `pnpm
typecheck` runs a full `tsc` that needs more than a 4 GB machine has.