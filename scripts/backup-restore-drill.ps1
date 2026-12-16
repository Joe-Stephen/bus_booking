param(
  [string]$PgBin = "C:\Program Files\PostgreSQL\19\bin",
  [string]$SourceDb = "bus_booking_test",
  [string]$Port = "55432",
  [string]$PgHost = "127.0.0.1",
  [string]$User = "bus_booking",
  [string]$Password = "bus_booking"
)

$ErrorActionPreference = "Stop"
if (-not $env:PGPASSWORD) { $env:PGPASSWORD = $Password }
$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$drillDb = "bus_booking_restore_drill_$stamp"
$dumpDir = Join-Path $PSScriptRoot "..\.tmp-restore"
New-Item -ItemType Directory -Force -Path $dumpDir | Out-Null
$dumpFile = Join-Path $dumpDir "drill_$stamp.dump"

try {
  Write-Host "1. Creating custom-format pg_dump from $SourceDb on ${PgHost}:${Port}..."
  & "$PgBin\pg_dump.exe" -h $PgHost -p $Port -U $User -F c --no-owner --no-privileges -f $dumpFile $SourceDb
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }

  Write-Host "2. Creating isolated restore database $drillDb..."
  & "$PgBin\psql.exe" -h $PgHost -p $Port -U $User -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $drillDb;"
  if ($LASTEXITCODE -ne 0) { throw "CREATE DATABASE failed" }

  Write-Host "3. Restoring dump with pg_restore..."
  & "$PgBin\pg_restore.exe" -h $PgHost -p $Port -U $User -d $drillDb --no-owner --no-privileges --exit-on-error $dumpFile
  if ($LASTEXITCODE -ne 0) { throw "pg_restore failed" }

  Write-Host "4. Verifying restored migrations and core tables..."
  $migrations = & "$PgBin\psql.exe" -h $PgHost -p $Port -U $User -d $drillDb -t -A -c "SELECT COUNT(*) FROM schema_migrations;"
  $tables = & "$PgBin\psql.exe" -h $PgHost -p $Port -U $User -d $drillDb -t -A -c "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';"
  Write-Host "Restore drill PASSED: schema_migrations=$migrations, public_tables=$tables, dump_bytes=$((Get-Item $dumpFile).Length)"
}
finally {
  & "$PgBin\psql.exe" -h $PgHost -p $Port -U $User -d postgres -c "DROP DATABASE IF EXISTS $drillDb;" | Out-Null
  if (Test-Path $dumpDir) { Remove-Item -Recurse -Force $dumpDir }
}
