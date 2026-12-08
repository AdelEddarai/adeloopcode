# Adeloopcode Desktop

Local-first ADE for Windows: the same web app and harness, running on your
machine with your folder as the agent's workspace. No account, no cloud
required. Full plan: [docs/desktop.md](../docs/desktop.md).

## Run it

```powershell
pnpm build:desktop     # from the repo root; builds .output/
cd desktop
pnpm boot              # Phase 0 check: boots everything, 16 assertions
pnpm turn-check        # Phase 1 check: a real local turn, scripted model
pnpm start             # the Electron app (File → Open Folder… to begin)
```

`pnpm boot` and `pnpm turn-check` need no cloud credentials. PGlite and tsx
resolve from the repo's `node_modules`; Electron is installed in this
package (`pnpm install` here). Re-running keeps
`%USERPROFILE%\.adeloopcode-desktop` (database, auth secret) across launches;
set `ADELOOPCODE_BOOT_DATA_DIR` to reuse a specific data directory instead.
The Electron app keeps its data in `%APPDATA%\Adeloopcode`.

Smoke mode (manual verification, no CI): `ADELOOPCODE_SMOKE_SECONDS=20 pnpm start`
loads the app and quits by itself after the interval.

## Build the installer

From the repo root, in order:

```powershell
pnpm build:desktop                       # .output (server bundle)
cd desktop
pnpm electron:build                      # dist-electron/ (shell)
cd ..
node desktop/scripts/stage.mjs           # stage-electron/ (prod deps + app)
cd desktop
pnpm exec electron-builder --config electron-builder.yml
```

Outputs in `desktop/release/`: `Adeloopcode-<version>-setup.exe` (NSIS
installer) and `Adeloopcode-<version>-portable.exe`. Unsigned: Windows
SmartScreen will warn ("unknown publisher") — expected until a signing
certificate exists. First run migrates the auth secret into the OS keychain
(DPAPI via Electron `safeStorage`); the data directory is
`%APPDATA%\Adeloopcode`.

## Models

Settings → Agents → API keys works offline against the local database:

- **OpenRouter** and the makers' own keys, as before (listed models).
- **Custom endpoint**: any OpenAI-compatible base URL + key. On the desktop,
  loopback servers (`http://127.0.0.1:11434/v1` for Ollama, `:1234` for LM
  Studio) are accepted in local mode only.
- **Model IDs field**: type model names (one per line) instead of discovering
  them. Typed names are offered beyond the curated list — including unlisted
  OpenRouter models, routed unpinned on your key — under the Custom section.

## Layout

| Path | What |
|---|---|
| `server-entry.ts` | Built server entry: web origin + in-process job runner with local machines |
| `common/local-database.ts` | Embedded Postgres (PGlite), migrations, the local user |
| `common/local-project.ts` | A folder → project + workspace rows |
| `server/local-server.ts` | Environment/DB preparation; in-process bundle boot |
| `electron/main.ts` | Shell: owns the database, spawns the server child, window, folder picker |
| `electron/preload.ts` | `window.adeloopcode.pickFolder()` bridge |
| `scripts/build.mjs` | `YTIMESY_TARGET=desktop` build + output layout |
| `scripts/boot.ts` | The boot check above |
| `scripts/turn-check.ts` | The turn check above |
| `scripts/fake-model.mjs` | Scripted OpenAI-compatible model for the turn check |

The machine backend itself lives in
`src/server/adapters/local-workspace/` (exec, path confinement, machines),
reached by server functions through the shared machine layer.
