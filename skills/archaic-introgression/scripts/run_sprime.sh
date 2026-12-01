#!/usr/bin/env bash
set -euo pipefail

if (($# < 6)); then
  printf 'Usage: bash %s JAR VCF OUTGROUP_FILE PLINK_MAP OUTPUT_PREFIX HEAP_GB [SPrime key=value ...]\n' "$0" >&2
  exit 2
fi

jar=$1
vcf=$2
outgroups=$3
map=$4
prefix=$5
heap_gb=$6
shift 6

[[ -f "$jar" ]] || { printf 'SPrime jar not found: %s\n' "$jar" >&2; exit 2; }
[[ -f "$vcf" ]] || { printf 'VCF not found: %s\n' "$vcf" >&2; exit 2; }
[[ -f "$outgroups" ]] || { printf 'Outgroup list not found: %s\n' "$outgroups" >&2; exit 2; }
[[ -f "$map" ]] || { printf 'Genetic map not found: %s\n' "$map" >&2; exit 2; }
[[ "$heap_gb" =~ ^[1-9][0-9]*$ ]] || { printf 'HEAP_GB must be a positive integer.\n' >&2; exit 2; }

exec java "-Xmx${heap_gb}g" -jar "$jar" "gt=$vcf" "outgroup=$outgroups" "map=$map" "out=$prefix" "$@"
