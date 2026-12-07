#!/usr/bin/env bash
# Runs the local workspace host and its Cloudflare quick tunnel, restarting
# either one if it exits.
#
# It is started by start-local.ps1 through a Windows scheduled task whose action
# is `wsl.exe -d Ubuntu -- bash run-local.sh`. That wsl.exe process stays in the
# foreground, which keeps the distro and both child processes up. systemd user
# services are not used: WSL's user manager cannot attach to its own cgroup on
# this machine ("Failed to attach … to compat systemd cgroup: Permission
# denied"), so it dies whenever a wsl.exe call ends, taking the host with it.
#
# Written for one person's laptop, not a fleet: capacity 2, logs capped at 5 MB
# each because the disk that backs this distro is small.
set -uo pipefail

BASE="${YTIMESY_LOCAL_HOME:-$HOME/.ytimesy}"
HOST="$BASE/host"
BIN="$BASE/bin"
LOG_LIMIT=$((5 * 1024 * 1024))
export PATH="$BIN:/usr/local/bin:/usr/bin:/bin"

if [ -f "$BASE/agent.env" ]; then
	set -a
	# shellcheck disable=SC1090
	. "$BASE/agent.env"
	set +a
fi
PORT="${PORT:-8443}"

note() {
	rotate "$BASE/run.log"
	printf '{"at":"%s","message":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" >>"$BASE/run.log"
}

rotate() {
	local file=$1 size
	if [ -f "$file" ]; then
		size=$(stat -c %s "$file" 2>/dev/null || echo 0)
		if [ "$size" -gt "$LOG_LIMIT" ]; then mv -f "$file" "$file.1"; fi
	fi
}

host_pid=""
tunnel_pid=""

start_host() {
	rotate "$BASE/host.log"
	"$BIN/node" "$HOST/server.mjs" >>"$BASE/host.log" 2>&1 &
	host_pid=$!
}

start_tunnel() {
	rotate "$BASE/tunnel.log"
	# A new process means a new quick-tunnel hostname, so the old URL is dropped
	# now rather than left in place as if it still worked.
	rm -f "$BASE/tunnel-url.txt"
	# HTTP/2 (TCP) survives this network better than QUIC, whose datagrams time
	# out here ("no recent network activity") and force reconnects.
	"$BIN/cloudflared" tunnel --url "http://127.0.0.1:$PORT" \
		--no-autoupdate --protocol http2 >>"$BASE/tunnel.log" 2>&1 &
	tunnel_pid=$!
}

publish_url() {
	local url
	url=$(grep -oE 'https://[a-z0-9]+(-[a-z0-9]+)+\.trycloudflare\.com' "$BASE/tunnel.log" 2>/dev/null | tail -1 || true)
	[ -n "$url" ] || return 0
	if [ "$url" != "$(cat "$BASE/tunnel-url.txt" 2>/dev/null || true)" ]; then
		printf '%s\n' "$url" >"$BASE/tunnel-url.txt.tmp"
		mv -f "$BASE/tunnel-url.txt.tmp" "$BASE/tunnel-url.txt"
		note "tunnel url: $url"
	fi
}

cleanup() {
	trap - EXIT INT TERM
	[ -n "$tunnel_pid" ] && kill "$tunnel_pid" 2>/dev/null
	[ -n "$host_pid" ] && kill "$host_pid" 2>/dev/null
	wait 2>/dev/null
}
trap cleanup EXIT INT TERM

mkdir -p "$BASE"
# Replace anything left by an earlier run; a second host cannot bind the port.
pkill -f "$HOST/server.mjs" 2>/dev/null || true
pkill -f "cloudflared tunnel --url" 2>/dev/null || true
rm -f "$BASE/tunnel-url.txt"
sleep 1

note "starting: host on 127.0.0.1:$PORT, quick tunnel over http2"
start_host
for _ in $(seq 1 30); do
	code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/health" 2>/dev/null || true)
	[ "$code" = "403" ] && break
	sleep 1
done
if [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/health" 2>/dev/null || true)" != "403" ]; then
	note "host did not answer on 127.0.0.1:$PORT; see host.log"
fi
start_tunnel

while :; do
	sleep 5
	if ! kill -0 "$host_pid" 2>/dev/null; then
		note "host exited; restarting"
		sleep 2
		start_host
	fi
	if ! kill -0 "$tunnel_pid" 2>/dev/null; then
		note "tunnel exited; restarting (the public URL will change)"
		sleep 2
		start_tunnel
	fi
	publish_url
done
