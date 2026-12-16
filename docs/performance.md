# Performance & Capacity Benchmarks

Measured locally on PostgreSQL 19 (`127.0.0.1:55432`) and Node v24.9.0 using:

- [perf-bench.ts](file:///c:/Users/dell/Desktop/Projects/bus_booking/apps/api/src/scripts/perf-bench.ts) (search & atomic booking latency + `EXPLAIN ANALYZE`)
- [tracking-load-bench.ts](file:///c:/Users/dell/Desktop/Projects/bus_booking/apps/api/src/scripts/tracking-load-bench.ts) (Socket.io live tracking fan-out)

## Observed Latency Summary

| Workload                            | Concurrency / Scale                        | p50        | p95         | Notes                                                          |
| ----------------------------------- | ------------------------------------------ | ---------- | ----------- | -------------------------------------------------------------- |
| Public Trip Search (`GET /trips`)   | 100 queries (10 parallel batches x 10)     | `19.18 ms` | `191.15 ms` | Cold batch warmup included; `idx_trips_scheduled_departs` used |
| Atomic Seat Hold (`POST /bookings`) | 50 sequential holds with idempotency + TX  | `16.75 ms` | `39.17 ms`  | Single-statement `UPDATE ... WHERE seats_available >= $n`      |
| Realtime Location Fan-Out           | 50 buses x 7 updates -> 500 Socket viewers | `180 ms`   | `258 ms`    | 3,500 broadcasts, 100 DB samples @ 30 s cadence, 239 MB RSS    |

## `EXPLAIN (ANALYZE, BUFFERS)` Highlights

- **Upcoming scheduled trip lookup:**
  - `Index Scan using idx_trips_scheduled_departs on trips t` (`Execution Time: 4.704 ms`, shared hits = `5`) — partial index added in [0011_hardening_indexes.up.sql](file:///c:/Users/dell/Desktop/Projects/bus_booking/db/migrations/0011_hardening_indexes.up.sql).
- **Atomic seat decrement lookup:**
  - `Index Scan using trips_pkey on trips` (`Execution Time: 0.035 ms`, shared hits = `2`).
- **Unlinked payout ledger aggregation:**
  - `Nested Loop Anti Join` combining `idx_ledger_entries_operator_created` + `Index Only Scan using payout_ledger_links_ledger_entry_id_key` (`Execution Time: 2.609 ms`).

## Pool Sizing Guidance (`DATABASE_POOL_MAX`)

- Default `DATABASE_POOL_MAX=10` (with `idleTimeoutMillis=30000`, `connectionTimeoutMillis=5000`) handles single-instance v1 deployments safely inside PostgreSQL's default `max_connections=100`.
- For single-container production servers (2–4 vCPU), `DATABASE_POOL_MAX=15` to `20` leaves generous connection headroom for admin tools, cron integrity/backup scripts, and health checks.
