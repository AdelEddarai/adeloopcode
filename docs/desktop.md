# Adeloopcode Desktop — platform architecture and v1 build plan

Status: **plan, nothing implemented**. Written 2026-12-07. This document decides
what the desktop app is, how it reuses the platform, and what "done" means for
the first version. It adds **no CI**: builds, signing and releases run on the
developer's Windows machine.

It complements [architecture](architecture.md) (the cloud system as it is today)
and [Web app as a plain Node server](web-node-origin.md) (the Node target this
plan builds on). Where they disagree, this document wins for the desktop.

Decisions that need your sign-off are marked **⚑**.

---

## 1. The goal: reshape how software gets built

### 1.1 The shift

Writing code is no longer the bottleneck. Directing, reviewing and **trusting**
work is. A developer now spends the day deciding what should exist, reading
diffs, checking that a change actually runs, and publishing it.

Today's tools split that job badly:

- **Terminal agents** (Claude Code, Codex CLI, OpenCode) are powerful and
  invisible. You see text scroll; you cannot see the machine, the browser, the
  diff, or the proof.
- **Editor agents** (Cursor and friends) see one file tree at a time, run one
  agent at a time, and keep nothing when the app closes.
- **Cloud agents** are portable but opaque: your code leaves the machine, and
  the work happens somewhere you cannot inspect or interrupt.

### 1.2 What Adeloopcode makes true

Adeloopcode is the place where agent work **happens, is watched, is proven, and
is shipped** — on your machine when you want privacy, in the cloud when you
close the lid.

Three promises, in priority order:

1. **Private by default.** The desktop app can run a full session with no
   account, no cloud, no telemetry. Nothing leaves the laptop until you press a
   button.
2. **Continuity.** One button moves a local session to a cloud machine. Close
   the laptop mid-thought; the work keeps going and the browser shows the same
   chat, the same diff, the same PR. (Mobile web later — it is the same app.)
3. **Proof, not vibes.** Every change comes with a diff, the commands that ran,
   tests, a browser check, and a draft pull request. The product's claim is
   verifiable work, not a chat transcript.

### 1.3 The product thesis

> The developer's job becomes: say what should exist, review what was done,
> and ship it. The machine that does the work should be visible, movable, and
> theirs.

If that is true, the winning product is not the best autocomplete and not the
cheapest sandbox. It is the **workspace of record**: the one place a developer
trusts to keep, review and publish agent work — locally, in the cloud, or both.

### 1.4 Principles (non-negotiable)

These extend the rules already held by the cloud product:

- **The lead never edits.** New chats plan and coordinate; a code change needs a
  read-write builder.
- **Every writer owns its workspace**, so parallel agents cannot collide.
- **Work survives the client.** Previously that meant closing the tab; now it
  also means closing the laptop.
- **Nothing silently falls back to paid inference.** You choose the model
  source.
- **Bookkeeping never blocks the user.** Usage records, analytics and logs must
  not fail the action they describe.
- **The app never deletes your files.** A local workspace is your folder; the
  app may branch, commit and copy, never delete.
- **Show the machine.** If the agent can run a command, you can see the
  terminal, the files and the diff.

### 1.5 How we will know it worked

v1 is successful when a developer can, on a fresh Windows laptop:

1. install the app, open a repository folder, connect a model, and run a turn —
   with no account and no cloud;
2. watch the agent edit files, run tests and preview the app locally;
3. close the app, reopen it, and find the session intact;
4. press one button, close the laptop, open the web app on another machine, and
   continue the same session on a cloud VM until the draft PR exists.

Quantitative targets for v1: install under 400 MB, idle under 400 MB RAM on a
4 GB machine, first local turn under 90 s for a small repo, zero data loss on
forced quit.

---

## 2. The platform today

### 2.1 The shape

```mermaid
flowchart LR
  subgraph Clients
    UI["Web UI<br/>TanStack Start + React"]
    D["Desktop shell<br/>(this plan)"]
  end

  subgraph Edge["Cloudflare"]
    Web["Web Worker<br/>routes, auth, admission"]
    Exec["Edge executor Worker"]
    DO["ModelConversation DO<br/>BackgroundJobRunner DO<br/>ProjectEnvironment DO"]
    Cron(["Cron, every minute"])
  end

  PG[("Postgres<br/>Supabase")]
  Host["Workspace host<br/>signed HTTP/WS protocol"]
  VM["Cloud machines<br/>Daytona / EC2"]
  GH["GitHub App<br/>branches, PRs"]
  Models["Model sources<br/>subscriptions or API keys"]

  UI --> Web
  Web --> PG
  Web --> Exec
  Cron --> Exec
  Exec --> DO
  DO --> Models
  DO --> Host
  Host --> VM
  VM --> GH
  D -. reuses everything above .-> Web
```

### 2.2 Layers and code map

| Layer | Where | What it owns |
|---|---|---|
| UI | `src/features/*`, `src/routes` | Chat, timeline, Diff, Files, Terminal, Desktop, PRs, settings. Routes validate and authorize; features render. |
| Domain | `src/domain` | State machines and pure policy. No React, HTTP or provider SDKs. |
| Services | `src/server/services` | Turn lifecycle, publications, recovery, workspace decisions. |
| Adapters | `src/server/adapters` | Models, GitHub, database, workspace host, providers. |
| Harness | `src/server/jobs/api-turn.ts` | The model loop, tools, step receipts, compaction. |
| Node runtime | `src/server-node.ts`, `src/server/node/*` | The whole app as a plain Node server (HTTP, tasks, cron, DO shim, sockets). |
| Workspace host | `infra/workspace-host/*` | The signed protocol a machine exposes: exec, files, git, PTY, ports, checkpoints. |
| Schema | `supabase/migrations` | 160 migrations; the source of truth for both cloud and local databases. |

Dependency direction stays: UI → authenticated server entry → service →
capability → adapter.

### 2.3 Three execution planes

| Plane | Runs | Where it lives in v1 desktop |
|---|---|---|
| **Web** | Routes, server functions, auth, SSR | Local Node process (already exists: `pnpm build:node` → `.output/server/index.mjs`) |
| **Harness** | Turn loop, tools, job queue, streaming | Local, in the same Node process (`src/server/jobs/worker.ts` can already run standalone) |
| **Machine** | Commands, files, git, terminal, previews | **New**: the user's PC, behind the existing `WorkspaceMachines` interface |

The cloud version keeps all three as they are. The desktop is a fourth
combination of the same parts, not a fork.

### 2.4 What already works outside Cloudflare — and is the reason this is feasible

| Capability | Evidence | Reuse in desktop |
|---|---|---|
| Whole app as a Node server | `docs/web-node-origin.md`, `YTIMESY_TARGET=node`, `pnpm build:node`, `pnpm start:node` | Directly |
| Run migrations and the app on an embedded Postgres | `tests/support/node-origin.ts` (used by `tests/node-origin.test.ts`) boots PGlite behind a socket server with every migration, then runs the built server | Directly |
| Run turns without a Worker | `src/server/jobs/worker.ts` — `runWorkspaceWorker(machines?)`, runs on its own | Directly, with local machines |
| Inject a machine implementation | `runApiTurn(machines, turn)`; `src/server/jobs/local-turn.ts` shows the pattern | Directly |
| Machine interface with optional providers | `src/server/services/workspace-machines.ts` — many methods are optional | Implement the core only |
| A no-Docker machine backend | `infra/workspace-host/workspaces-local.mjs` | Reference, **not** runnable on Windows (see §5) |
| Local sessions and import | `src/routes/api/local-import/*` | Reused by sync |

### 2.5 The seam

Everything the agent does goes through `WorkspaceMachines`:

```
exec · readTextFile · writeTextFile · readFile · ensureRunning · isRunning
provisionSession · destroy · snapshotEnvironment · destroySnapshot
exposeHttp · publishHttpRoute · listHttpRoutes · destroyOrphans
(optional) pause · forkWorkspace · applyNetworkPolicy · runCapability
```

Cloud providers (Freestyle, Daytona, EC2 hosts) implement it over the signed
host protocol. The desktop implements **the same interface in-process**, against
the local filesystem and shell.

**Decision ⚑:** the local backend is in-process, not a local HTTP workspace host.
Reasons: no signing keys on the user's disk, no loopback attack surface, no host
lifecycle to supervise, and previews are local anyway. The cloud protocol stays
untouched for cloud machines.

---

## 3. Desktop v1: what the user gets

### 3.1 The promise

An installer for Windows 10/11 x64 that opens to **the same UI**, with the same
chat, timeline, Diff, Files, Terminal, PR flow and settings — running entirely on
the laptop, with one signed-in escape hatch to the cloud.

### 3.2 Three modes, one window

| Mode | Machine | Harness | Database | Account |
|---|---|---|---|---|
| **Local** (default, private) | This PC | Local process | Local (PGlite) | Not required |
| **Cloud** | Cloud VM | Cloud edge | Cloud Postgres | Required |
| **Sync** (the button) | Local → Cloud | Local, then cloud | Local, then cloud | Required |

The mode is per session, shown as a chip in the composer: `This PC` / `Cloud`.

### 3.3 Scope

| In v1 | Later | Never (by design) |
|---|---|---|
| Windows 10/11 x64 installer | macOS, Linux | Bundled Linux VM on the PC |
| Local sessions, no account | Mobile web (same app) | Telemetry on by default |
| Same UI/UX as web | Screen preview of the local desktop | Remote control of the user's screen |
| Local exec, files, git, terminal, previews | Auto-update | Force-push |
| API-key and Codex-subscription models | Account-level usage sync | Silent paid fallback |
| One-way sync to cloud + continue there | Two-way sync / pull to a second PC | Deleting user files |
| Draft PR on publish | Team features, billing | Self-hosted server |

### 3.4 What stays identical

The chat, the step timeline, tool rendering, Diff, Files, memory, settings,
model picker, PR views, keyboard shortcuts and the harness prompts are the same
code. There is no second UI and no desktop-only component library.

### 3.5 What is necessarily different

| Surface | Cloud | Desktop v1 |
|---|---|---|
| Desktop tab | Live X display via noVNC (`desktop-stage.tsx`) | Hidden, with an explanation; read-only screen preview in v1.1 |
| Terminal | PTY inside the VM | PTY on the PC (ConPTY) |
| Previews | Edge-routed hostname | `http://127.0.0.1:<port>` |
| Machine chip | Provider name | `This PC` |
| Work survival | Machine keeps running | App restart keeps the session; the laptop being off pauses the agent |
| Isolation | Container/VM | None (documented, §7) |
| Data | Shared Postgres | Local PGlite, uploaded only on sync |

---

## 4. Architecture of the desktop app

### 4.1 Process model

```
┌──────────────────────────── Electron ────────────────────────────┐
│                                                                  │
│  main process (Node)                                             │
│   · single-instance lock, tray, menus, deep links, notifications  │
│   · resolves the data directory, runs local migrations           │
│   · starts the built server bundle on loopback (see note below)    │
│   · opens the window, applies CSP, refuses new windows           │
│   · owns the local machine backend (workspace registry)          │
│                                                                  │
│  app server (the built desktop bundle, desktop/server-entry.ts)   │
│   · TanStack Start SSR + routes + server functions               │
│   · harness + job runner (src/server/jobs/worker.ts)             │
│   · PGlite (embedded Postgres) over 127.0.0.1:<random>           │
│   · SSE / WebSocket for progress and terminal                    │
│                                                                  │
│  renderer: BrowserWindow → http://127.0.0.1:<port>               │
│   · the real web UI, contextIsolation, no nodeIntegration        │
│   · preload exposes a small typed bridge (dialogs, sync, update) │
│                                                                  │
└──────────────────────────────────────────────────────────────────┘
```

Why a server process rather than a static bundle: the app is server-rendered
(TanStack Start), uses server functions, cookies and streaming, and the Node
target already produces exactly this (`docs/web-node-origin.md`). The window
loads a real origin, so nothing about routing, auth or SSR changes.

**As built (Phase 0):** the host process statically imports nothing from the
app; `desktop/server/local-server.ts` dynamically imports the built bundle
(`.output/server/app/server-entry.js`) in-process, so the folder registry it
writes to is the same module instance the harness reads from. Running from
source instead fails: TanStack's `#tanstack-router-entry` virtual import only
resolves at build time (SSR returned 500 from tsx; the built bundle serves
200). When the Electron shell lands it will spawn the `.output` launcher as a
utility process instead; the environment, data directory and ports are
unchanged, and folder registration then crosses via the shell (Phase 4).

### 4.2 Directory layout

```
desktop/
  package.json            deps: pglite; devDeps: electron, esbuild
  server-entry.ts         built server entry: web origin + local job runner
  common/
    local-database.ts     PGlite boot, migrations, local user
    local-project.ts      a folder → project + workspace rows
  server/
    local-server.ts       env/DB preparation, in-process bundle boot
  electron/
    main.ts               shell: DB owner, server child, window, folder pick
    preload.ts            window.adeloopcode.pickFolder bridge
  scripts/
    build.mjs             YTIMESY_TARGET=desktop build + output layout
    boot.ts               Phase 0 boot check (16 assertions, no cloud)
    turn-check.ts         Phase 1 turn check (fake model, real harness)
    fake-model.mjs        scripted OpenAI-compatible model for the check
```

The machine backend itself lives with the other adapters —
`src/server/adapters/local-workspace/` (exec, paths, machines) — because the
server functions reach it through the shared `WorkspaceMachineService` layer
(`freestyle/live.ts` branches to it in local mode; the dynamic import keeps
the child-process code out of the cloud bundle's hot path).

Keep `desktop/` a **standalone package** (its own `package.json` and lockfile),
installed only when working on the desktop. Electron must not enter the web
build or the Cloudflare deploy dependency graph.

### 4.3 Startup

1. Acquire the single-instance lock; focus the existing window if held.
2. Resolve `%APPDATA%\Adeloopcode` (data, logs, cache, backups).
3. Migrate the local database (the same SQL migrations; fail closed on error).
4. Start PGlite with a socket listener on `127.0.0.1` on a random port.
5. Start the Node origin on `127.0.0.1:<random>` with:
   - `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:<pglite-port>/postgres`
     plus the explicit local-database allowance described in §4.8;
   - `APP_URL=http://127.0.0.1:<port>`;
   - a per-launch random auth token written to the window's cookie jar;
   - local machine backend injected (no host URL, no signing key).
6. Poll `/healthz` until 200, with a visible "starting" screen and logs on
   failure (never a blank window).
7. Open the window, restore the last session.
8. In the background: check the folder's `git` health and the toolchain.

### 4.4 Shutdown

On `before-quit`: stop accepting work, give the active turn a short grace window
to reach a safe step boundary, flush logs, stop PGlite cleanly, stop the server,
release the lock. On a crash or forced quit, the next launch must recover from
the last committed step — the turn loop already writes step receipts, so the
app must never do its own half-commit.

### 4.5 Where state lives

| Path | Contents | Backup |
|---|---|---|
| `%APPDATA%\Adeloopcode\data\` | PGlite database, settings | Copy before migrations |
| `%APPDATA%\Adeloopcode\logs\` | Server and harness logs, rotated | No |
| `%APPDATA%\Adeloopcode\cache\` | Model metadata, preview icons | No |
| `%LOCALAPPDATA%\Adeloopcode\` | Electron cache, GPU cache | No |
| `%USERPROFILE%\.adeloopcode\secrets\` | Nothing in v1 (keys are in the OS keychain) | No |

The user's repository is never copied for a normal session; it is opened in
place. Only sync, forks and checkpoints copy or branch.

### 4.6 The local machine backend

`local-machines.ts` implements the core interface:

| Method | Local behaviour |
|---|---|
| `provisionSession` | Registers the chosen folder as the workspace; refuses paths outside it |
| `ensureRunning` / `isRunning` | No-op / always true |
| `destroy` | **Refuses**; the app never deletes a user folder |
| `exec` | Runs the command with the user's shell, in the workspace, with a timeout and output limits |
| `readTextFile` / `writeTextFile` / `readFile` | Path-canonicalized inside the workspace; size limits |
| `snapshotEnvironment` | A git checkpoint ref (`refs/adeloopcode/checkpoints/<id>`), not a disk image |
| `destroySnapshot` | Deletes the ref only |
| `exposeHttp` | Returns `http://127.0.0.1:<port>` after a liveness probe |
| `publishHttpRoute` / `listHttpRoutes` | Local URLs only; no edge routes |
| `destroyOrphans` | No-op |
| `forkWorkspace` | Omitted in v1 (writers are serialized) |
| `pause`, `applyNetworkPolicy`, `runCapability` | Omitted in v1 |

### 4.7 Running the harness locally

- The turn loop is `src/server/jobs/api-turn.ts`; it is already called as
  `runApiTurn(machines, turn)`.
- The standalone runner is `src/server/jobs/worker.ts` (`runWorkspaceWorker`),
  which claims turns, sweeps leases, drains gracefully and shares the same
  database as the UI.
- In the desktop, the server process starts that runner with **local machines**
  instead of the cloud factory.
- The child/subagent machinery stays: children still get their own task rows,
  prompts and receipts. In v1 they **run sequentially** in the same workspace
  (§5.5); the UI still shows them as separate tasks.
- Cancellation uses the existing turn-control path; Stop must kill the process
  tree (§5.1).

### 4.8 Storage

Use **PGlite** (embedded Postgres, in-process) behind a loopback socket, exactly
as the node-origin test does. `@electric-sql/pglite` and
`@electric-sql/pglite-socket` are already dev dependencies; they move to the
desktop package's dependencies.

Why not SQLite: the schema, migrations, queries and the harness's lease/receipt
semantics are Postgres. A second dialect is a second product.

One guard has to change: `src/server/config.ts` requires `sslmode=verify-full`
on `DATABASE_URL`. The node-origin test sidesteps that with
`YTIMESY_DATABASE_VIA_HYPERDRIVE=1`, which is a lie about the connection path.
The desktop gets a real, named allowance instead (for example
`ADELOOPCODE_LOCAL_DATABASE=1`), so the reason is visible in the code and a test
covers it. Do not reuse the Hyperdrive flag for this.

Risks: single-writer semantics, no pooler, extension gaps. Mitigated by keeping
one process own the database (the fixture allows 8 socket connections; the app's
pool stays at `DATABASE_POOL_MAX`, 2 by default), and by running the existing
migration suite on PGlite before each release.

### 4.9 Identity

- **Local mode does not require an account.** First run seeds one local user
  row; the loopback server trusts only the window's per-launch session cookie.
- **Cloud mode signs in with GitHub using the device flow** (`client_id` only,
  no embedded secret), so no callback server and no secret in the binary. The
  device token is stored with `safeStorage` (DPAPI).
- Linking is a mapping, not a merge: syncing a local session creates a cloud
  project and session owned by the signed-in account.

### 4.10 Streaming and realtime

The cloud uses a Durable Object room and the realtime Worker. Locally there is
one process, so progress is an in-process event bus exposed over the existing
SSE/WebSocket routes. The UI keeps the same message shapes; the transport is the
only difference. Reconnect after a window reload is a normal resubscribe.

---

## 5. Windows specifics — where the real work is

The current Windows path runs the workspace host **inside WSL**
(`infra/workspace-host/start-local.ps1`), and the no-Docker backend depends on
`unshare -rm`, `bash -lc`, `timeout` and a `/workspace` bind mount. None of that
exists on a native Windows install. This section is the v1 backlog.

### 5.1 Command execution

- Run through `powershell.exe` (preferred) or `cmd.exe`, selected per project
  setting; never assume `bash`.
- The harness's tool instructions and the model's habits assume POSIX. Ship a
  **shell profile** that teaches the model the local platform: PowerShell
  syntax, `;` not `&&`, UTF-8 output, backslash paths, no `unshare`, no
  `/workspace`. This is product surface, not a detail.
- Kill the whole tree: Windows `ChildProcess.kill()` leaves grandchildren. Use a
  Job Object per command (or `taskkill /T /F` as a fallback) and prove it with a
  test that spawns a grandchild.
- Encoding: force UTF-8 (`$OutputEncoding`, `chcp 65001`, `git config
  core.autocrlf` awareness); decode with replacement rather than throwing.
- Timeouts and output caps mirror the cloud limits; a timed-out command reports
  `timedOut` exactly as `CommandOutput` expects.
- Environment: pass the user's environment, plus the project's variables; never
  print secret values into the transcript (redaction already exists for VMs).

### 5.2 Paths

- Map the workspace to the real path. The harness and tools use repository-
  relative paths, and `/workspace` is only a cloud convention; the local backend
  translates.
- Canonicalize before every read/write and reject escapes: `..`, symlinks and
  **NTFS junctions**, 8.3 short names, UNC paths, drive-relative paths.
- Long paths (> 260 chars): enable long-path support in the manifest and test a
  deep `node_modules` tree.
- Case-insensitive comparisons; trailing dots/spaces are invalid on Windows.
- Reserved names (`CON`, `NUL`, `AUX`, `COM1`…) are refused with a clear error.
- OneDrive/Dropbox folders: warn that sync clients can lock files and reorder
  writes; offer to continue anyway.

### 5.3 Terminal

- `node-pty` with ConPTY; the UI already renders xterm.
- The native module must be rebuilt for the Electron ABI (electron-rebuild, or a
  prebuilt matching the pinned Electron major). This is the main packaging risk.
- Resize, detach, multiple terminals and the existing keyboard shortcuts work
  as on the web.

### 5.4 Previews

- `exposeHttp` returns `http://127.0.0.1:<port>`; the preview surface renders it
  in an iframe.
- Only ports the user's session started (or the user names) are allowed; do not
  proxy arbitrary ports.
- HMR websockets work because the origin is local; no edge routing, no auth
  cookies.
- The existing preview chrome, reload and "open in browser" affordances stay.

### 5.5 Checkpoints and parallel writers

- Checkpoints are git refs plus the existing capture format (commits, staged,
  unstaged, untracked non-ignored files). No disk images.
- **v1: one writable workspace per chat; child writers run sequentially.**
  Parallel writers require per-writer isolation, and Windows has no cheap
  copy-on-write.
- **v1.1:** give each writer a `git worktree` of the same repository, with a
  port range and its own PTY. That is the cheapest correct isolation on
  Windows; it needs a shared dependency folder rather than duplicated
  `node_modules`.

### 5.6 Prerequisites and failure UX

Detect, explain and link — never fail with a stack trace:

| Missing | What the user sees |
|---|---|
| Git | "Adeloopcode needs Git for Windows" + download link; local sessions disabled for git repos |
| Node/pnpm for the project | The project's environment check explains the missing tool and the command it tried |
| No model connection | The composer offers "Connect a model" instead of failing the send |
| Folder not a repository | Offer `git init` (with consent) or continue without git |
| Antivirus scanning `node_modules` | A first-run note and a setting to exclude the workspace |

---

## 6. Sync: one button, close the laptop

### 6.1 What the button means

"Continue in cloud" answers: *what exactly leaves my machine, and what will the
cloud machine have when it wakes up?* The answer must be visible **before**
uploading.

### 6.2 Flow

1. Preflight: git repo? uncommitted changes? secrets? size?
2. Preview dialog: project, branch name, file count, bytes, what will **not** be
   sent (`.env`, ignored files, `node_modules`, keys).
3. Create a cloud staging session (signed in).
4. Commit the working tree to a private branch `adeloopcode/<session>` (never
   force, never touch the user's branch or index).
5. Upload the Git bundle and the transcript, with an idempotency key.
6. Cloud creates the project + session, stores the transcript, provisions a VM
   from the project environment, and restores the branch.
7. The dialog shows progress: `committing → uploading → building machine →
   ready`.
8. Open the cloud chat (browser or the app's cloud mode). The local session is
   marked "continued in cloud" and stays readable.

### 6.3 What travels, what never does

| Travels | Never travels |
|---|---|
| Commits and the branch (as a bundle) | `.env` and any file matching secret rules |
| File manifest and diff | `.gitignore`d files, `node_modules`, build caches |
| Transcript, todos, tool receipts | API keys, OAuth tokens, SSH keys |
| Model source choice (not the key) | Telemetry or logs |
| Checkpoint refs (optional) | Anything outside the workspace folder |

### 6.4 Contract

- `POST /api/desktop/sync/prepare` → `{ uploadId, branch, maxBytes }`
- `PUT /api/desktop/sync/:uploadId/archive` → bundle + transcript, resumable
- `POST /api/desktop/sync/:uploadId/commit` → creates project/session, starts the
  machine
- `GET /api/desktop/sync/:uploadId` → state for reconnect after an app restart
- Header `x-adeloopcode-desktop: 1`; server accepts older clients for a long
  window and refuses below a minimum version with instructions.
- Idempotency: `(deviceId, localSessionId, revision)`; repeating a commit is safe.
- States: `prepared → uploading → uploaded → committing → ready | failed`.
- Failure keeps everything local; nothing is deleted or partially published.

### 6.5 Conflicts and versioning

- v1 is **one-way**: local → cloud. Cloud → local (pull a cloud session back to
  the laptop) is v2; do not half-build it.
- The local branch is new, so a cloud edit and a local edit never edit the same
  branch. Merging is a normal pull-request merge, done by the user.
- The local database may contain sessions that were synced; store
  `cloudSessionId` and never re-upload an unchanged revision.

### 6.6 Privacy

Nothing leaves the machine before the confirmation dialog. v1 ships with
telemetry **off**. The privacy line in the dialog names the exact destination
("your Adeloopcode account, project X, branch Y").

---

## 7. Security and privacy

### 7.1 Threat model

| Threat | Consequence |
|---|---|
| A malicious repository (postinstall script, tool config) | Arbitrary code as the user |
| Prompt injection from repo content | Agent runs a destructive or exfiltrating command |
| Malicious local process hitting the loopback server | Full access to the user's sessions and files |
| Agent writing outside the workspace | Data loss in the user's home |
| Secret leakage into transcripts or sync | Credential compromise |
| Compromised update channel | Remote code execution |

### 7.2 Controls

- **No OS sandbox in v1.** This is the accepted cost of "your machine"; it is
  documented in the installer and the first-run screen, and the product says so
  plainly.
- Workspace confinement: canonical paths, junction/symlink refusal, no drive
  roots, no `%USERPROFILE%` unless chosen as the workspace.
- No elevation: the app never requests admin; commands run as the user.
- Destructive-command confirmation for patterns the harness marks as
  irreversible (`format`, `rd /s`, `git push --force`, `rm -rf`, registry
  writes), with a deny-list and an audit entry.
- Renderer hardening: `contextIsolation: true`, `nodeIntegration: false`,
  `sandbox: true`, a strict CSP, no remote content except the local origin,
  permission handlers denying camera/mic/geolocation by default, external links
  opened in the browser.
- Local server: loopback only, random port per launch, a random per-launch
  token, `Origin`/`Host` checks, no CORS, no auth bypass for other local
  processes.
- Secrets: API keys in the OS keychain (`safeStorage`/DPAPI), never in the
  database or the transcript; redaction before upload.
- Sync: explicit confirmation, secret scan, size caps, destination shown.
- Updates (later): signed metadata, HTTPS only, downgrade refusal.

### 7.3 Accepted risks in v1

- No container or VM isolation; a hostile repository can do anything the user
  can. The mitigation is informed consent plus the fact that the user chose the
  folder.
- No network egress policy; a compromised agent can reach the internet.
- Unsigned builds show a SmartScreen warning until a certificate exists.

---

## 8. UX details that make it an ADE

| Moment | Behaviour |
|---|---|
| First run | Pick a folder → scan → connect a model (or skip) → "Start a chat". No account wall. |
| Composer | Machine chip `This PC` with a tooltip: "Runs on your computer. Nothing leaves it until you sync." |
| Session list | Badges `Local` / `Cloud` / `Synced`; a synced local session links to its cloud twin. |
| Sync button | Disabled with a reason (no git, nothing to send, offline), never a dead click. |
| Offline | Local work continues; model calls fail with "No internet"; the sync button explains. |
| Closing the app mid-turn | Warning with "Stop the turn" / "Keep running in background" (tray) options. |
| Laptop closed | Nothing local can run; the UI shows "Paused — the computer is asleep" when reopened. |
| Desktop tab (local) | Explains there is no separate display; v1.1 adds a read-only screen view. |
| Errors | Plain sentence + the exact command + a "Copy details" button; logs one click away. |
| Updates | v1: manual download. v1.1: in-app update with a changelog. |
| Deep links | `adeloopcode://session/<id>` opens the app; used by the cloud "open locally" link later. |
| Keyboard | Same shortcuts as web; plus Ctrl+Shift+L for logs, Ctrl+K for the command palette. |

---

## 9. Packaging and releases — no CI

Builds and releases are run by the developer on Windows. **Do not add a GitHub
workflow for the desktop**; the existing web deploy pipeline is unrelated and
stays as it is.

```
pnpm install                    # root: web + server
pnpm build:desktop              # .output (desktop server bundle + public)

cd desktop
pnpm install                    # electron, esbuild, electron-builder, pglite
pnpm boot                       # Phase 0 check: boots everything, 18 assertions
pnpm turn-check                 # Phase 1 check: a real local turn + local commit
pnpm turn-resilience-check      # Stop cancels; kill + restart resumes
pnpm electron:build             # compile the shell to dist-electron/
node scripts/stage.mjs          # assemble stage-electron/ (prod deps + bundle)
pnpm exec electron-builder --config electron-builder.yml
                                # NSIS installer + portable exe in release/
pnpm start                      # run the shell from source (dev)
```

The desktop build is a fourth `YTIMESY_TARGET` (`desktop`) in `vite.config.ts`,
using the same output layout as the Node origin. TanStack resolves
`server.entry` relative to `src/`, so the entry is `"../desktop/server-entry.ts"`;
an unresolvable entry silently falls back to the default server — check the
bundle for `server-entry.js`, not `server.js`, after building.

Packaging notes (learned the hard way):

- The stage is its own pnpm root (`pnpm-workspace.yaml` inside it), or the
  builder walks up and packs the repo's whole `node_modules`.
- `npmRebuild: false` (and `nodeGypRebuild: false`): node-pty's shipped
  prebuild loads under this Electron's Node; compiling from source needs a
  Windows SDK.
- The server child resolves production deps from the staged `node_modules`;
  the shell (main process) needs only PGlite, also staged.

- Version: semver in `desktop/package.json`; `CHANGELOG.md` written by hand.
- Artifacts: `desktop/release/Adeloopcode-<version>-setup.exe` and a portable
  `.exe`.
- Signing: unsigned for personal testing with a documented SmartScreen note;
  before public distribution, a code-signing certificate (OV, or Microsoft
  Trusted Signing after verifying eligibility).
- Auto-update: **not in v1**. v1.1 serves a version manifest from the existing
  web Worker and hosts the installer in object storage; still no CI, the
  developer uploads the build.
- Size: Chromium plus a pruned `node_modules` for the Node origin. Target
  < 400 MB installed; measure every release.
- Data safety on upgrade: copy the database before migrations; on failure, keep
  the old copy and refuse to start rather than migrate destructively.

---

## 10. Build plan

One developer; estimates assume focused work and include tests run locally.
Phases can overlap where the risk is low.

### Phase 0 — Server and local machines (done 2026-12-07, Electron shell next)

Goal: the real UI running from the local server, with no cloud credentials.

- `desktop/` package: server entry, local database, local machines, launcher.
- Build the desktop bundle (`pnpm build:desktop`), import it in-process,
  health-check; the Electron window is the remaining piece of this phase.
- Point the server at the PGlite socket and run migrations; seed one local
  user behind `ADELOOPCODE_LOCAL_MODE=1` + loopback.

**Done when:** the app opens the real UI, serves a page, and Settings loads —
with no cloud credentials at all.

**Evidence (2026-12-07):** `cd desktop && pnpm boot` passes 16 assertions —
`/healthz` 200, `/api/auth/get-session` returns the local user, `/` renders
(34 KB SSR), PowerShell and git exec in a fixture repo, file round-trip,
workspace confinement, destroy refusal, checkpoint refs — and a second boot
on the same data directory passes unchanged (migrations, secret and user are
restart-stable). The Electron shell (`cd desktop && pnpm start`) spawns the
server child, loads the real UI in a hardened window, and picks folders via
File → Open Folder (writes `workspaces.json`, respawns, creates the local
project row). Phase 0 done.

### Phase 1 — Local sessions and turns (core done 2026-12-07)

Goal: a chat that runs fully offline against the local machine.

- Seed the local user; no-account flow. ✔
- Local machine backend: exec, read/write, ensureRunning, destroy refusal. ✔
- Start the job runner with local machines; stream progress; cancel.
  (Runner + streaming in ✔; Stop/cancel path unverified locally.)
- Model connections: API keys in the keychain; Codex device login.
  (API-key connections ✔ incl. typed model IDs, any OpenAI-compatible base
  URL, loopback model servers in local mode, and unlisted OpenRouter models
  the user typed; keychain storage and Codex device login still open.)
- Turn survives an app restart (step receipts, no duplicate turn). (Open.)

**Done when:** "create a file, run a test, fix it" completes with the network
off except the model endpoint, and reopening the app shows the same session.

**Evidence (2026-12-07):** `cd desktop && pnpm turn-check` runs a real send
through the real harness against a folder as the machine with a scripted
loopback model: project from folder → typed + discovered connections →
tool-support probe over HTTP loopback → turn queued, machine bound, checkout
note and secrets written, model answered, turn completed, transcript
recorded. Known local seams added along the way: metadata guard skipped,
secrets env file held in memory, cwd note virtualized to `/workspace`,
GitHub branch/send gates bypassed in local mode. Remaining: a real-model
"create a file, run a test" run (needs the user's key), Stop/cancel,
restart-survival, keychain.

### Phase 2 — Windows-complete machine (core done 2026-12-07)

Goal: the surfaces that make it an ADE, on native Windows.

- PowerShell profile and shell teaching; job-object process trees; encoding.
  (Shell teaching in ✔ via a local-mode prompt note; timeouts kill the
  process tree via `taskkill /T`; UTF-8 forced both ways. Job Objects —
  needs a native helper — still open.)
- Terminal: node-pty + ConPTY + Electron ABI rebuild.
  (✔ ConPTY via node-pty's prebuild, verified under both system Node and
  Electron-as-Node; the terminal socket routes to it in local mode.)
- Previews: port discovery, iframe surface, allowlist.
  (✔ loopback URL from `exposeHttp`, verified serving in the boot check.)
- Git: status, diff, branch, checkpoint refs; no repo → offer `git init`.
  (✔ turn-end commits land locally with the user's identity — no publish;
  `git init` offer still open.)
- Path safety, long paths, junctions, OneDrive warnings.
  (✔ confinement incl. junctions/reserved names; long-path/OneDrive UX open.)
- Prerequisite detection and recovery screens. (Open, beyond git resolution.)

**Done when:** the v1 checklist in §1.5 items 1–3 pass on a clean Windows 11
machine and on Windows 10.

**Evidence (2026-12-07):** boot check covers PTY + preview; turn check covers
the local turn-end commit (`git log` shows the agent commit, turn ref
recorded); resilience check covers Stop→cancelled and SIGKILL→restart→
completed; the Electron shell loads the real UI and picks folders in-window
(add-project form shows "Open a folder on this computer" when the shell
bridge is present); the auth secret migrates to the OS keychain
(`safeStorage`, DPAPI) on first packaged boot; NSIS + portable installers
build from `stage-electron/` (unsigned). Remaining: Job Objects, `git init`
offer, long-path/OneDrive UX, prerequisite screens, code signing,
auto-update, and one flake to watch — a resumed turn can very occasionally
read its session as missing right after a hard kill (PGlite socket
visibility; resending recovers).

### Phase 3 — Sync (1–2 weeks)

Goal: press the button, close the laptop, continue in the cloud.

- Cloud sign-in (device flow), device token in the keychain.
- Preflight, preview dialog, bundle + transcript upload, idempotency.
- Server side: staging, project/session creation, VM provisioning, branch
  restore, state endpoint.
- Local session marked synced; cloud chat opens in the browser.

**Done when:** a local session with uncommitted changes becomes a running cloud
session and the draft PR exists, and repeating the button is safe.

### Phase 4 — Polish and release (1–2 weeks)

Goal: the installer a stranger can use.

- First-run, errors, logs, crash recovery, empty states.
- Installer, icons, version, changelog, unsigned-build note.
- A local test matrix: no Node, no Git, non-ASCII paths, deep paths, OneDrive,
  forced quit, offline, invalid key, long command, Stop with a grandchild.
- Size and memory pass.

**Done when:** the §1.5 checklist passes end to end on two machines, one of them
without a development toolchain.

### Phase 5 — After v1

macOS and Linux first (the POSIX backend is closer to `workspaces-local.mjs`),
then worktree parallelism, screen preview, two-way sync, auto-update, mobile web
layouts.

---

## 11. Risks and open decisions

| Risk | Impact | Mitigation | Decide |
|---|---|---|---|
| Windows exec semantics diverge from POSIX tools | The harness's instructions mislead the model | A platform profile injected into the harness; test real repos | ⚑ Approve a Windows-specific prompt section |
| `node-pty` ABI vs pinned Electron | Terminal breaks after an Electron bump | Rebuild in the desktop package; pin both | — |
| PGlite parity | A query works on Supabase, fails locally | Run the migration suite + a turn on PGlite before each release | — |
| Node origin needs `node_modules` | Large installer | Prune to production deps; measure; bundle later | — |
| No isolation | A hostile repo can harm the machine | Informed consent, workspace confinement, destructive-command guard | ⚑ Accept for v1 |
| Preview surface needs a local URL mode | Previews are a key ADE feature | Add a local origin path; iframe + allowlist | — |
| Sync conflicts | Users lose work | One-way v1, new branch only, never force | ⚑ Approve one-way |
| Harness drift between web and desktop | Two behaviours to support | One code path; desktop is a configuration, not a fork | — |
| Serialized writers feel slower | Product promise of parallel agents | UI still shows children; worktrees in v1.1 | ⚑ Approve v1 serialization |

Open questions for the product owner:

1. Should local mode ever require an account (e.g. for usage limits), or stay
   permanently account-free?
2. Which model source ships first in the onboarding — API key, Codex
   subscription, or both?
3. Is "read-only screen preview" enough, or is desktop control required for v1?
4. Does the desktop app get its own update feed in v1, or manual installs only?

---

## 12. Where it fits in the ADE category

The category is **agentic development environments**: a place where coding
agents do work and humans review it. Four archetypes exist today:

| Archetype | Examples | Strength | Gap Adeloopcode attacks |
|---|---|---|---|
| Terminal agents | Claude Code, Codex CLI, OpenCode | Speed, low cost, composable | Invisible work; no diff/machine/browser; not portable mid-task |
| Editor agents | Cursor, Windsurf, Copilot | Tight edit loop | One workspace, one agent, no cloud continuation |
| Desktop ADEs | **t3code**, **freebuff** and similar | Sessions, diffs, previews, parallel agents | Local-only or cloud-only; privacy vs continuity is a choice |
| Cloud agent platforms | Hosted background agents | Portability | Code leaves; opaque machines; weak review |

Adeloopcode's position: **local-first ADE with cloud continuation and
evidence-first review.** The differentiators are structural, not cosmetic:

1. **Same session, two places.** No export, no re-prompt, no "start over in the
   cloud".
2. **Privacy is a mode, not a promise.** The local mode is real: no account, no
   upload, local database.
3. **Proof ships with the change.** Tests, browser evidence, diff, PR — in both
   modes.
4. **Model-neutral.** Your subscription or your keys, never a silent paid
   fallback.
5. **Parallel agents by design**, not as an afterthought (with the v1 caveat in
   §11).

The category is crowded with chat wrappers. Very little of it holds all five.

---

## 13. Decision log

| Date | Decision | Why |
|---|---|---|
| 2026-12-07 | Desktop is an Electron app in **this repository**, under `desktop/` | One UI, one harness, one version; the shell is not a product |
| 2026-12-07 | Windows 10/11 x64 first | The owner's machine, and the largest unserved ADE audience |
| 2026-12-07 | Reuse the Node origin (`build:node`) instead of a new server | It already boots the whole app, the harness and the schema |
| 2026-12-07 | PGlite for local storage | The migration suite and the node-origin test already prove it |
| 2026-12-07 | In-process local machine backend | No signing key or host process on the user's disk |
| 2026-12-07 | No CI; local builds and releases | The owner tests and ships manually; CI would only add failure modes |
| 2026-12-07 | One-way sync in v1 | Two-way sync is a conflict engine; ship the safe half first |
| 2026-12-07 | Serialized writers in v1 | No cheap copy-on-write on Windows; worktrees are v1.1 |

---

## 14. Naming

New surface area is **Adeloopcode**: the window title, installer, app id,
directories, docs and menus. Existing runtime identifiers (the `YTIMESY_*`
environment variables, the root package name) keep their current spelling in
v1 because the live deployment, its secret file and the workspace host read
them. A rename is a separate mechanical change with its own deploy; it must not
be mixed into the desktop work.
