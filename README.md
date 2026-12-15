# ACode

One app for all your coding agents — Claude Code, Codex, Cursor and more — side by side or splitting a job, on your own computer.

ACode also has an optional cloud: link this computer once and your sessions stay reachable from your phone (approvals, chat, the board) even with this computer off, with ready-to-use hosted models in the picker. The local app needs no account and nothing hosted; the cloud is opt-in.

## Download & install

Grab the installer for your system from [GitHub Releases](https://github.com/AdelEddarai/adeloopcode/releases/latest):

- **Windows** — `ACode-Setup.exe` (one-click, per-user install, Start-menu shortcut)
- **macOS** — `ACode-arm64.dmg` / `ACode-x64.dmg`
- **Linux** — `ACode-x64.AppImage`

Builds are currently unsigned: Windows may show a SmartScreen prompt ("More info → Run anyway") and macOS may ask you to right-click → Open the first time. That's expected until signing certificates are wired up (see [docs/RELEASING.md](docs/RELEASING.md)).

## Updating

An installed copy updates itself, like any normal desktop app: it checks GitHub Releases on launch, every ten minutes, and when the app comes back to the foreground, downloads a newer version in the background, and offers a one-click restart into it (or installs it quietly the next time you quit). You can also look yourself any time: **Settings → About → Check for updates** shows your version and the state of the latest check. To opt out entirely, launch with `ACODE_NO_UPDATE_CHECK=1`.

Running from source (`npm run desktop` below) does not self-update — `git pull`, then run it again. Package-manager installs (winget/Homebrew/AUR manifests live in [packaging/](packaging/) and [Casks/](Casks/)) update through their manager instead.

## Run it (local app), from source

Requires Node.js 22 or newer.

```
npm install
npm start
```

Or run it straight from GitHub:

```
npx github:AdelEddarai/adeloopcode
```

The desktop app: `npm run desktop` (builds the client, then opens the window).

## Cloud (dashboard, brain, phone)

The cloud pieces live in `cloud/` (Next.js dashboard), `src/cloud/` (the brain) and `cloud/proxy/` (the free-host auth/pairing Worker for phones). See `cloud/README.md` and `cloud/proxy/README.md` for setup. In short: create the database tables with `node cloud/scripts/migrate.mjs`, set the env keys in `cloud/.env.local`, and deploy the three pieces on free tiers.

## Credits

ACode is a fork of [Friday Code](https://github.com/splashxmoon/friday-code) (MIT), renamed and extended with the cloud layer. The rename to ACode is complete in the app, docs and packaging; an existing local data folder (`~/.friday`, or `FRIDAY_HOME`) is still adopted and moved to `~/.acode` on first run, so installs made before the rename keep working.

## License

MIT — see [LICENSE](LICENSE).
