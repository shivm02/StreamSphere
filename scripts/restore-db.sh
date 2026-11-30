#!/usr/bin/env bash
set -euo pipefail
DUMP_FILE="${1:?Usage: restore-db.sh <path-to-dump>}"
cat "$DUMP_FILE" | docker exec -i ss-postgres pg_restore -U streamsphere -d streamsphere --clean --if-exists
echo "Database restored from $DUMP_FILE"
