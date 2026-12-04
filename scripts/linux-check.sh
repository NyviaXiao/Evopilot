#!/usr/bin/env bash
set -euo pipefail
# Read-only preflight; never installs software or prints environment secrets.
test "$(uname -s)" = Linux || { printf 'Run this on the real Linux host.\n' >&2; exit 1; }
test "$(id -u)" -ne 0 || { printf 'Use a dedicated unprivileged account, not root.\n' >&2; exit 1; }
printf 'System\n'
uname -srmo
id
printf '\nCPU / memory / disk\n'
getconf _NPROCESSORS_ONLN
free -h
df -h "$PWD"
printf '\nOptional tools (missing is reported, not installed)\n'
for tool in node npm conda mamba python python3 R parallel plink plink2 bcftools samtools docker curl git; do
  if command -v "$tool" >/dev/null 2>&1; then command -v "$tool"; else printf '%s: NOT FOUND\n' "$tool"; fi
done
printf '\nLoopback listeners\n'
if command -v ss >/dev/null 2>&1; then ss -ltn; else printf 'ss unavailable; inspect port 3000 with your administrator\n'; fi
printf '\nRequired runtime (failure here means not ready, no installation attempted)\n'
node --version
node -e 'if(Number(process.versions.node.split(".")[0])!==24)throw Error("Node.js 24 required")'
npm --version
