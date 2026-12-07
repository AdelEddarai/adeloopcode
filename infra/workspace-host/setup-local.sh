#!/usr/bin/env bash
# Sets up a Docker-free workspace host on this WSL Ubuntu machine and starts it
# behind a Cloudflare quick tunnel. Chat turns, file tools, git checkouts and
# checkpoints run in plain directories; the terminal, port previews and the
# desktop are not available on this host (they need Docker).
#
# Run it from Windows:
#   node --env-file=.env.cloudflare --import tsx scripts/workspace-host-keys.ts
#   wsl -d Ubuntu -- bash /mnt/c/MyProject/Adeloop/adeloopcode/infra/workspace-host/setup-local.sh <WORKSPACE_HOST_PUBLIC_KEY>
#
# It installs Node 22, ripgrep and cloudflared under ~/.ytimesy (no sudo),
# creates /workspace once (that one step asks for your WSL password), writes
# ~/.ytimesy/agent.env, and registers the Windows scheduled task that keeps the
# host and the tunnel running (start-local.ps1). Re-running it replaces the host
# files and restarts both; the quick-tunnel URL changes.
set -euo pipefail

PUBLIC_KEY="${1:-${WORKSPACE_HOST_PUBLIC_KEY:-}}"
if [ -z "$PUBLIC_KEY" ]; then
	echo "usage: setup-local.sh <WORKSPACE_HOST_PUBLIC_KEY> [repo path]" >&2
	exit 1
fi
REPO="${2:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
BASE="$HOME/.ytimesy"
HOST="$BASE/host"
BIN="$BASE/bin"
NODE_VERSION="v22.15.1"
NODE_DIR="$BASE/node-$NODE_VERSION-linux-x64"
PORT="${PORT:-8443}"

say() { printf '\n=== %s ===\n' "$*"; }

say "Disk"
# The WSL filesystem's own "size" is a virtual 1 TB; the file that backs it
# (ext4.vhdx) lives on C:, so C:'s free space is the real limit.
AVAIL_GB=$(df --output=avail -BG /mnt/c 2>/dev/null | tail -1 | tr -dc '0-9' || true)
echo "Free space on C: (where this machine's disk file lives): ${AVAIL_GB:-?}G"
if [ "${AVAIL_GB:-0}" -lt 2 ]; then
	echo "ERROR: less than 2 GB free on C:. Free space first; WSL cannot grow past it." >&2
	exit 1
fi
if [ "${AVAIL_GB:-0}" -lt 5 ]; then
	echo "WARNING: under 5 GB free. Node, cloudflared and one project's dependencies may fill it. Use a small repo for the first test."
fi

mkdir -p "$BASE" "$HOST" "$BIN" "$BASE/workspaces" "$BASE/templates" "$BASE/claude-runner-box"

say "Node 22 (no sudo)"
if [ ! -x "$NODE_DIR/bin/node" ]; then
	curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-x64.tar.xz" | tar -xJ -C "$BASE"
fi
ln -sf "$NODE_DIR/bin/node" "$BIN/node"
ln -sf "$NODE_DIR/bin/npm" "$BIN/npm"
ln -sf "$NODE_DIR/bin/npx" "$BIN/npx"
ln -sf "$NODE_DIR/bin/corepack" "$BIN/corepack"
export PATH="$BIN:$PATH"
# pnpm/yarn shims the workspace's own build commands may call.
"$BIN/corepack" enable --install-directory "$BIN" >/dev/null 2>&1 || true
node --version

say "ripgrep"
if [ ! -x "$BIN/rg" ]; then
	curl -fsSL "https://github.com/BurntSushi/ripgrep/releases/download/14.1.1/ripgrep-14.1.1-x86_64-unknown-linux-musl.tar.gz" | tar -xz -C "$BASE"
	cp "$BASE/ripgrep-14.1.1-x86_64-unknown-linux-musl/rg" "$BIN/rg"
	chmod +x "$BIN/rg"
fi
"$BIN/rg" --version | head -1

say "cloudflared"
if [ ! -x "$BIN/cloudflared" ]; then
	curl -fsSL -o "$BIN/cloudflared" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"
	chmod +x "$BIN/cloudflared"
fi
"$BIN/cloudflared" --version

say "The /workspace mount point (one sudo prompt)"
if [ ! -d /workspace ]; then
	sudo mkdir -p /workspace
	sudo chown "$USER":"$USER" /workspace
fi
ls -ld /workspace

say "Host files"
cp "$REPO/infra/workspace-host/server.mjs" "$HOST/"
cp "$REPO/infra/workspace-host/workspaces.mjs" "$HOST/"
cp "$REPO/infra/workspace-host/workspaces-local.mjs" "$HOST/"
cp "$REPO/infra/workspace-host/websocket.mjs" "$HOST/"
cp "$REPO/infra/workspace-host/scaler.mjs" "$HOST/"
cp "$REPO/infra/workspace-host/repo-cache.mjs" "$HOST/"
cp "$REPO/infra/workspace-host/density.mjs" "$HOST/"
cp "$REPO/infra/claude-runner-box/server.mjs" "$BASE/claude-runner-box/"
rm -rf "$HOST/node_modules/ws"
mkdir -p "$HOST/node_modules"
cp -rL "$REPO/node_modules/ws" "$HOST/node_modules/"
echo "copied $(ls "$HOST"/*.mjs | wc -l) host modules"

say "Configuration"
cat >"$BASE/agent.env" <<EOF
WORKSPACE_HOST_PUBLIC_KEY=$PUBLIC_KEY
WORKSPACE_HOST_BACKEND=local
WORKSPACE_HOST_ROOT=$BASE/workspaces
WORKSPACE_HOST_TEMPLATES_DIR=$BASE/templates
WORKSPACE_HOST_CAPACITY=${WORKSPACE_HOST_CAPACITY:-2}
WORKSPACE_HOST_REPO_CACHE=off
WORKSPACE_HOST_SCALING=off
WORKSPACE_HOST_LISTEN=127.0.0.1
PORT=$PORT
PATH=$BIN:/usr/local/bin:/usr/bin:/bin
EOF
chmod 600 "$BASE/agent.env"

say "Retiring the systemd user services"
# This WSL build cannot attach the user manager to its own cgroup ("Failed to
# attach … to compat systemd cgroup: Permission denied"), so user services die
# whenever a wsl.exe call ends and take the host with them. The supervisor runs
# under a Windows scheduled task instead; remove the old units if they exist.
systemctl --user disable --now ytimesy-tunnel.service ytimesy-host.service 2>/dev/null || true
rm -f "$HOME/.config/systemd/user/ytimesy-host.service" "$HOME/.config/systemd/user/ytimesy-tunnel.service"
systemctl --user daemon-reload 2>/dev/null || true
loginctl disable-linger "$USER" 2>/dev/null || true

cp "$REPO/infra/workspace-host/run-local.sh" "$BASE/run-local.sh"
chmod +x "$BASE/run-local.sh"

say "Starting the supervisor (Windows scheduled task)"
rm -f "$BASE/tunnel-url.txt"
PS1="$REPO/infra/workspace-host/start-local.ps1"
if command -v powershell.exe >/dev/null 2>&1; then
	powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(wslpath -w "$PS1")" 2>&1 | tr -d '\r' || true
else
	echo "Windows interop is off; run start-local.ps1 from PowerShell on Windows."
fi

say "Waiting for the tunnel"
URL=""
for _ in $(seq 1 120); do
	URL=$(cat "$BASE/tunnel-url.txt" 2>/dev/null || true)
	[ -n "$URL" ] && break
	sleep 1
done
if [ -z "$URL" ]; then
	echo "the tunnel did not print a URL; its logs:"
	tail -20 "$BASE/host.log" "$BASE/tunnel.log" 2>/dev/null || true
	exit 1
fi

if [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/health" 2>/dev/null || true)" != "403" ]; then
	echo "WARNING: the host does not answer on 127.0.0.1:$PORT (an unsigned request should get 403)."
	tail -20 "$BASE/host.log" 2>/dev/null || true
fi

say "Done"
echo "Public host URL: $URL"
echo
echo "Add these lines to .env.cloudflare, then repack the secrets and redeploy:"
echo
cat <<EOF
YTIMESY_EC2_WORKSPACES=1
YTIMESY_EC2_WORKSPACE_USERS=*
YTIMESY_EC2_FIRST=1
YTIMESY_EC2_BUILDS=1
YTIMESY_EC2_WORKSPACE_HOSTS=$URL
EOF
echo
echo "The URL changes whenever the tunnel restarts; re-run start-local.ps1 and update YTIMESY_EC2_WORKSPACE_HOSTS when it does."
echo "The supervisor is the Windows scheduled task ytimesy-workspace-host (at logon, restarts on failure)."
echo "Status: powershell -NoProfile -File $PS1"
echo "Stop:   powershell -NoProfile -File $PS1 -Stop"
echo "Logs:   $BASE/host.log  $BASE/tunnel.log  $BASE/run.log"
