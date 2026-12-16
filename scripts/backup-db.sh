#!/usr/bin/env bash
set -euo pipefail

# Daily PostgreSQL custom-format backup script (safe to run via cron).
# Requires DATABASE_URL or PGHOST/PGPORT/PGUSER/PGDATABASE env vars.

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
OUT_FILE="${BACKUP_DIR}/bus_booking_${TIMESTAMP}.dump"

mkdir -p "$BACKUP_DIR"

pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$OUT_FILE"
gzip -f "$OUT_FILE"

find "$BACKUP_DIR" -name 'bus_booking_*.dump.gz' -type f -mtime +"$RETENTION_DAYS" -delete
echo "Backup complete: ${OUT_FILE}.gz"

