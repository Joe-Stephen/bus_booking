# Backup & Restore Runbook

## Daily Automated Backup

Linux/VPS cron (runs `pg_dump --format=custom` compressed with `gzip`, retaining 14 days by default):

```bash
# Daily at 02:30 IST
30 2 * * * DATABASE_URL="postgres://bus_booking:***@127.0.0.1:5432/bus_booking" BACKUP_DIR="/var/backups/bus_booking" /opt/bus_booking/scripts/backup-db.sh >> /var/log/bus_booking_backup.log 2>&1
```

For off-host durability, sync `/var/backups/bus_booking/*.dump.gz` to encrypted object storage (S3 / GCS / R2) right after `backup-db.sh`.

## Non-Destructive Restore Drill

- Linux/macOS: `DATABASE_URL=... ADMIN_DATABASE_URL=... ./scripts/restore-drill.sh [optional.dump.gz]`
- Windows/local verification: `powershell -ExecutionPolicy Bypass -File .\scripts\backup-restore-drill.ps1`

### Observed Restore Drill Evidence (2026-12-16)

Executed `.\scripts\backup-restore-drill.ps1` against PostgreSQL 19 (`127.0.0.1:55432`, `bus_booking_test`):

- `pg_dump -F c` produced `91,959` bytes (`dump_bytes=91959`).
- Restored into fresh isolated database `bus_booking_restore_drill_20261216_171020`.
- `pg_restore --exit-on-error` succeeded cleanly with `schema_migrations=11` and `public_tables=28`.
- Temporary restore database was dropped after verification.
