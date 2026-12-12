#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
test "$(hostname -s)" = uhschool-prod || { echo 'Wrong VM; stopped.' >&2; exit 1; }
node_bin="$(command -v node || true)"
node_ok(){ [ -n "${1:-}" ] && [ -x "$1" ] && "$1" -e 'process.exit(+process.versions.node.split(".")[0]<22?1:0)'; }
if ! node_ok "$node_bin"; then
  original="$HOME/edakkah-dj"
  pid="$(cat "$original/edakkah.pid" 2>/dev/null || true)"
  if [[ "$pid" =~ ^[0-9]+$ ]] && [ "$(readlink -f "/proc/$pid/cwd" || true)" = "$(realpath "$original")" ]; then
    node_bin="$(readlink -f "/proc/$pid/exe" || true)"
  fi
fi
node_ok "$node_bin" || { echo 'No Node 22+ runtime found; nothing started.' >&2; exit 1; }
"$node_bin" --test test/*.test.mjs
if ss -H -ltn 'sport = :8788' | grep -q .; then
  echo 'Port 8788 is occupied; no new process started.' >&2; exit 1
fi
work="$HOME/.local/state/edakkah-venue"
install -d -m 700 "$work"
if [ ! -e "$work/keys" ]; then
  key="$("$node_bin" -e 'console.log(require("node:crypto").randomBytes(24).toString("hex"))')"
  code="$("$node_bin" -e 'console.log(require("node:crypto").randomBytes(8).toString("hex"))')"
  printf 'EDAKKAH_LAPTOP_KEY=%s\nEDAKKAH_REMOTE_CODE=%s\n' "$key" "$code" > "$work/keys"
  unset key code
fi
set -a
. "$work/keys"
export EDAKKAH_VENUE_STATE="$work/venue.json"
set +a
nohup "$node_bin" "$PWD/server.mjs" --host 127.0.0.1 --port 8788 > "$work/stage.log" 2>&1 </dev/null &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
healthy=0
for attempt in {1..12}; do
  if curl -fsS --max-time 2 http://127.0.0.1:8788/ | grep -q 'id="venuePanel"' &&
     curl -fsS --max-time 2 -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:8788/api/venue/view | grep -q '"role":"guest"'; then
    healthy=1; break
  fi
  kill -0 "$pid" 2>/dev/null || break
  sleep 1
done
test "$healthy" = 1 || { echo 'Edakkah staging health check failed.' >&2; exit 1; }
printf '%s\n' "$pid" > "$work/stage.pid"
trap - EXIT
printf 'PASS: Edakkah staged at 127.0.0.1:8788 (PID %s). Existing services and DNS unchanged.\n' "$pid"
printf 'Ingress tools: nginx=%s cloudflared=%s\n' "$(command -v nginx >/dev/null && echo yes || echo no)" "$(command -v cloudflared >/dev/null && echo yes || echo no)"
