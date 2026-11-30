#!/usr/bin/env bash
set -euo pipefail
STAMP=$(date +%Y%m%d_%H%M%S)
OUT_DIR="${1:-./backups}"
mkdir -p "$OUT_DIR"
docker exec ss-postgres pg_dump -U streamsphere -Fc streamsphere > "${OUT_DIR}/streamsphere_${STAMP}.dump"
echo "Backup saved to ${OUT_DIR}/streamsphere_${STAMP}.dump"
