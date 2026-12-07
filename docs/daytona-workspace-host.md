# Daytona workspace host

The agent's machine is a **virtual machine in Daytona's cloud**, not your
computer. The Worker (edge) places a chat's machine on a signed workspace host
running inside a Daytona sandbox and talks to it over the existing "workspace
host v1" protocol. Nothing about the app changes: Daytona is where the host
runs, the same way an EC2 instance can host it.

This is the card-free path for a self-hosted deployment: Daytona gives new
accounts free compute without a credit card, sandboxes are real Linux VMs with
root, and each sandbox exposes a public HTTPS URL per port. The host's
Docker-free backend (`infra/workspace-host/workspaces-local.mjs`) runs each
workspace as an ordinary directory under a private mount namespace, so no
Docker and no image pulls are needed.

## What works, and what does not

| Capability | On a Daytona host | Why |
| --- | --- | --- |
| Chat turns, model loop | ✅ | the host speaks the signed protocol |
| Exec, file read/write, git checkout/checkpoint | ✅ | plain directories on the VM |
| Project environment builds, templates | ✅ | setup runs in the VM; a template is a directory copy |
| Snapshots and forks | ✅ | directory copies |
| Terminal (PTY) | ❌ | needs Docker's process plumbing |
| Port previews, desktop | ❌ | need Docker's network plumbing |
| Per-workspace isolation | ⚠️ | workspaces share the host user's `$HOME` and `/tmp`; use one VM for one person |

The VM is a personal single-user machine, not a multi-tenant isolation
boundary. Do not point several unrelated people at the same Daytona host.

## Variables

Daytona's own variables (read by `scripts/daytona-host.ts`; they are **not**
Worker secrets):

| Variable | Default | Meaning |
| --- | --- | --- |
| `DAYTONA_API_KEY` | — | Daytona API key (Settings → API Keys). Also read from `.secrets/daytona-api-key.txt`. |
| `DAYTONA_API_URL` | `https://app.daytona.io/api` | API base, for a self-hosted Daytona. |
| `DAYTONA_PROXY_URL` | `https://proxy.app.daytona.io/toolbox` | Toolbox proxy base. |
| `DAYTONA_SNAPSHOT` | `daytona-vm-medium` | VM snapshot: `daytona-vm-small` (1 vCPU/1 GiB/3 GiB), `daytona-vm-medium` (2/4/8), `daytona-vm-large` (4/8/10). |
| `WORKSPACE_HOST_PUBLIC_KEY` | — | The host's public key, printed by `scripts/workspace-host-keys.ts`. |

The Worker's variables (put these in `.env.cloudflare`; for local development
put them in `.env`):

| Variable | Example | Meaning |
| --- | --- | --- |
| `YTIMESY_DAYTONA_HOST_URL` | `https://8443-<id>.proxy.daytona.work` | The public URL `pnpm daytona:host` prints. The app adds it to the fixed host list. |
| `YTIMESY_EC2_WORKSPACES` | `1` | Turns placement on. The name is historical: the host protocol is shared with EC2. |
| `YTIMESY_EC2_WORKSPACE_USERS` | `*` | Who may be placed there (`*` = everyone). |
| `YTIMESY_EC2_FIRST` | `1` | Start new chats there instead of waiting for Freestyle to fill. |
| `YTIMESY_EC2_BUILDS` | `1` | Run project environment builds there too. |
| `YTIMESY_EC2_WORKSPACE_HOSTS` | same URL | Optional alias; the app merges it with `YTIMESY_DAYTONA_HOST_URL`. |
| `YTIMESY_WORKSPACE_HOST_SIGNING_KEY` | base64 PKCS#8 | The edge's private signing key (secret). |

`pnpm daytona:host --write-env` fills the first six lines automatically. The
signing key is separate and secret.

## Setup

### 1. Create the Daytona key

1. Open <https://app.daytona.io> and sign up (Google/GitHub; no card).
2. Go to <https://app.daytona.io/dashboard/keys> → **Create API Key**.
3. Give it sandbox read/write permission and save it to

   ```
   .secrets/daytona-api-key.txt
   ```

   one line, no quotes. The file is gitignored. Alternatively export
   `DAYTONA_API_KEY`.

### 2. Derive the signing pair

```bash
node --env-file=.env.cloudflare --import tsx scripts/workspace-host-keys.ts
```

Add the `YTIMESY_WORKSPACE_HOST_SIGNING_KEY=...` line to `.env.cloudflare`.
Keep the `WORKSPACE_HOST_PUBLIC_KEY=...` line for the next step.

### 3. Create the VM and start the host

```bash
pnpm daytona:host --public-key <WORKSPACE_HOST_PUBLIC_KEY> --write-env
```

The script:

- finds or creates the sandbox named `adeloopcode-host` from
  `daytona-vm-medium` (or `DAYTONA_SNAPSHOT`);
- installs Node 22 and ripgrep under `/root/.ytimesy`;
- copies the host sources and the runner-box helpers;
- installs `ws`, writes `agent.env`, and starts `server.mjs` detached with
  `WORKSPACE_HOST_BACKEND=local`, `WORKSPACE_HOST_LISTEN=0.0.0.0`, `PORT=8443`;
- waits for the unsigned `GET /health` to answer **403** (the signed protocol
  is active);
- reads the public preview URL and writes `YTIMESY_DAYTONA_HOST_URL` plus the
  four switches into `.env.cloudflare`.

Auto-stop is disabled (`autoStopInterval: 0`) and auto-delete is disabled
(`autoDeleteInterval: -1`) so the edge can reach the VM hours later. `--force`
rebuilds the sandbox. `--url-only` skips the install (when the sandbox already
has the host). `--snapshot` overrides the VM size.

### 4. Repack the secrets and redeploy

```bash
node --env-file=.env.cloudflare --import tsx scripts/deploy-adeloopcode.ts
node --import tsx scripts/infra.ts deploy cloudflare --stage development --prebuilt --secrets-file .secrets/adeloopcode-secrets.json
```

### 5. First chat

1. Import a **small** repository (the VM has an 8 GiB disk by default).
2. Send a message. The first turn may build the project's environment inside
   the VM (`pnpm install` and friends). Watch progress in the app; the host log
   is `/root/.ytimesy/host.log` in the sandbox.

## Local development

The app can run on your machine while every chat machine still lives in
Daytona, and turns keep executing on the deployed edge (the local server has no
Workers bindings). One command writes the `.env`:

```bash
pnpm env:local     # .env from .env.cloudflare, APP_URL=http://localhost:3000
pnpm dev           # http://localhost:3000
```

Keep the same host lines (they are copied from `.env.cloudflare` unchanged):

```dotenv
YTIMESY_DAYTONA_HOST_URL=https://8443-<id>.proxy.daytona.work
YTIMESY_EC2_WORKSPACES=1
YTIMESY_EC2_WORKSPACE_USERS=*
YTIMESY_EC2_FIRST=1
YTIMESY_EC2_BUILDS=1
YTIMESY_EC2_WORKSPACE_HOSTS=https://8443-<id>.proxy.daytona.work
YTIMESY_WORKSPACE_HOST_SIGNING_KEY=<base64 PKCS#8>
```

`pnpm dev` loads `.env` and then `.env.local` (hand-written overrides, e.g. a
GitHub OAuth app for localhost). The database is the same Supabase project as
the live site, so data is shared. Full setup, including sign-in, is in
[DEPLOY_CLOUDFLARE.md, "Work on it locally"](../DEPLOY_CLOUDFLARE.md#11-work-on-it-locally).

Do not run the app or a build from this documentation; the user runs it.

## Lifecycle and cost

- New Daytona accounts include **$200 of compute**, no card.
- `daytona-vm-medium` (2 vCPU / 4 GiB / 8 GiB) costs roughly **$0.17/hour**, so
  the credit covers about **50 days** of continuous running. `daytona-vm-large`
  (4/8/10) is about double. Use `daytona-vm-small` for a trial.
- The sandbox keeps running until you delete it. To stop billing, delete it
  with `--force` (next run recreates it) or stop it in the dashboard.
- The preview URL is stable for the sandbox's life. A deleted and recreated
  sandbox gets a new URL, so re-run `pnpm daytona:host --write-env` and
  redeploy the Worker.

## Security

- The host refuses every unsigned request with **403**. The edge signs
  `(method, target, expiry, sha256(body), nonce)` with Ed25519; the host holds
  only the public key.
- `public: true` only means the Daytona proxy lets a request reach port 8443
  without a preview token. The host's own signature check is the real gate.
- `Host` is not signed, so the preview proxy is transparent.
- Git tokens and file bytes travel inside signed request bodies over the
  Daytona HTTPS preview URL. The host is bound to `0.0.0.0` because the proxy
  needs to reach it; Daytona's network is the boundary.
- Never commit `.secrets/daytona-api-key.txt` or the signing key.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `Daytona host provisioning failed: ...` | The API key is valid and has sandbox permission; `DAYTONA_API_KEY` or `.secrets/daytona-api-key.txt`. |
| Node install step fails | The sandbox may block outbound traffic. Try `daytona-vm-medium`, or install Node another way and re-run with `--url-only`. |
| Host answers something other than 403 | `tail -50 /root/.ytimesy/host.log` in the sandbox; the public key in `agent.env` must match the edge's private key. |
| `The environment machine could not be started` | `YTIMESY_DAYTONA_HOST_URL` (or `YTIMESY_EC2_WORKSPACE_HOSTS`) is set in the deployed Worker, and the sandbox is still running. |
| First turn is slow | The environment build runs `pnpm install` inside the VM; watch the app's setup steps. |
| Disk full | The default VM has 8 GiB; use `daytona-vm-large` or a smaller repository. |
| Terminal/desktop/preview buttons fail | Expected: those need the Docker backend. |

## Why not a local host?

An earlier version ran the host in WSL behind a Cloudflare quick tunnel. It was
removed: the tunnel URL changes on every restart, QUIC is flaky on some
networks, and it makes the agent depend on the user's laptop being awake. The
Daytona host keeps the machine in the cloud, which is the point.
