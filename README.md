# ACode

One app for all your coding agents — Claude Code, Codex, Cursor and more — side by side or splitting a job, on your own computer.

ACode also has an optional cloud: link this computer once and your sessions stay reachable from your phone (approvals, chat, the board) even with this computer off, with ready-to-use hosted models in the picker. The local app needs no account and nothing hosted; the cloud is opt-in.

## Run it (local app)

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
