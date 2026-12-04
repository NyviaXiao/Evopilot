#!/usr/bin/env bash
set -euo pipefail
test "$(uname -s)" = Linux || { printf 'Run this on the real Linux host.\n' >&2; exit 1; }
test "$(id -u)" -ne 0 || { printf 'Use a dedicated unprivileged account, not root.\n' >&2; exit 1; }
cd "$(dirname "$0")/.."
umask 077
node -e 'if(Number(process.versions.node.split(".")[0])!==24)throw Error("Node.js 24 required")'
test -f .env
test "$(stat -c %u .env)" = "$(id -u)"
test "$(stat -c %a .env)" = 600 || { printf 'Set .env permissions to 600 before starting.\n' >&2; exit 1; }
node --env-file=.env -e 'if(!process.env.EVOPILOT_API_TOKEN)throw Error("Set EVOPILOT_API_TOKEN before starting")'
test -f dist/index.html
mkdir -p work/linux
# Keep the reservation on failure: the operator must inspect a stale PID before removing it.
if ! (set -o noclobber; : >work/linux/api.pid) 2>/dev/null; then
  printf 'PID file exists; inspect PID/cwd/cmdline as documented before restarting.\n' >&2
  exit 1
fi
nohup node --env-file=.env --experimental-transform-types server/main.ts </dev/null >>work/linux/api.log 2>&1 &
printf '%s\n' "$!" >work/linux/api.pid
printf 'Launched PID %s (loopback only). Inspect work/linux/api.log and verify /api/status before declaring success.\n' "$!"
