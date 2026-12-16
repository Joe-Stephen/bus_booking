# Phase 10 Plan — Hardening and Release Readiness

1. **Security hardening (`rules.md` §7):**
   - Configure explicit CORS restricted to `env.APP_BASE_URL` origin, CSRF `Origin` checks on cookie-authenticated `/auth/refresh` & `/auth/logout`, HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, production `HSTS`), and `bodyLimit`.
   - Rate-limit `POST /bookings`, `POST /bookings/recurring`, and `POST /bookings/:id/cancel` cleanly alongside OTP/login.
   - Generate & test a live route-by-role matrix covering every registered Fastify route across `anonymous`, `customer`, `driver`, `operator_admin`, and `super_admin` plus tenant-filter static audit and `pnpm audit`.
2. **Data integrity audit & alerts:**
   - Build reusable integrity verifier (`apps/api/src/modules/integrity/service.ts` + CLI script `apps/api/src/scripts/integrity-audit.ts` + `GET /admin/integrity` + hourly job hook in `booking-jobs.ts`) checking: orphan bookings, `seats_available` vs active booking seats, captured payments missing `booking_revenue` ledger rows, processed refunds missing `refund` ledger rows, and ledger imbalances / double payout links.
   - Integration test against deliberately corrupted Postgres fixtures.
3. **Performance & indexes:**
   - Configurable `DATABASE_POOL_MAX` (default `10`), `EXPLAIN ANALYZE` on trip search, booking hold, and payout ledger queries + `0011_hardening_indexes.up.sql` if needed, and load benchmark (`search`, `booking`, `websocket` p50/p95).
4. **Observability:**
   - `GET /ready`, `GET /admin/metrics` (HTTP counts, 5xx errors, webhook/refund/job failure counters, integrity issues, live tracking viewers), optional `ERROR_TRACKING_WEBHOOK_URL` alert hook, and documented alert thresholds in `docs/runbooks/observability.md`.
5. **Backups & restore drill:**
   - Documented `pg_dump` / `pg_restore` backup & restore scripts tested against an isolated restore database on Postgres 19.
6. **Production deployment packaging:**
   - Multi-stage `Dockerfile.api`, `Dockerfile.web` (Nginx), `.dockerignore`, `docker-compose.prod.yml` (migrate-on-deploy, zero secrets in image), `.env.staging.example`, `docs/runbooks/deployment.md`, and `docs/runbooks/pilot-checklist.md`.
7. **PWA UX, accessibility & legal placeholders:**
   - Accessible contrast, 44px touch targets, focus-visible rings, live alert announcements, Malayalam text-expansion safety (`flex-wrap`, `overflow-wrap: anywhere`), lazy-loading `maplibre-gl` in `MapView.tsx` to keep 3G checkout bundles compact, and `/terms`, `/privacy`, `/refund-policy` with explicit `TODO(human)` legal placeholders.
8. **End-to-end fresh-DB smoke test & release gate:**
   - Full journey integration smoke test (fresh migrated DB -> setup -> search -> hold -> capture -> cancel -> refund -> complete trip -> payout draft -> approve -> mark paid -> integrity check 0 issues), full CI suite, docs updated, merge `--no-ff`, tag `phase-10-done`, stop at CP4.
