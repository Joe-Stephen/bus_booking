#!/usr/bin/env bash
set -euo pipefail

# Non-destructive restore drill against an isolated temporary Postgres database.
# Usage: DATABASE_URL=... ADMIN_DATABASE_URL=... ./scripts/restore-drill.sh [optional_dump_gz]

DUMP_FILE="${1:-}"
TMP_DIR="$(mktemp -d)"
DRILL_DB="bus_booking_restore_drill_$(date +%s)"
trap 'psql "$ADMIN_DATABASE_URL" -c "DROP DATABASE IF EXISTS ${DRILL_DB};" >/dev/null 2>&1 || true; rm -rf "$TMP_DIR"' EXIT

if [[ -z "$DUMP_FILE" ]]; then
  DUMP_PATH="${TMP_DIR}/drill.dump"
  pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$DUMP_PATH"
else
  DUMP_PATH="${TMP_DIR}/drill.dump"
  gzip -dc "$DUMP_FILE" > "$DUMP_PATH"
fi

psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE ${DRILL_DB};"
TARGET_URL="${ADMIN_DATABASE_URL%/*}/${DRILL_DB}"

pg_restore --no-owner --no-privileges --exit-on-error --dbname="$TARGET_URL" "$DUMP_PATH"

MIGRATION_COUNT="$(psql "$TARGET_URL" -tAc "SELECT COUNT(*) FROM schema_migrations;")"
echo "Restore drill succeeded: restored ${MIGRATION_COUNT} migrations into ${DRILL_DB}."

