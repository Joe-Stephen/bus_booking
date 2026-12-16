# DECISIONS
| # | Decision | Value | Status (CONFIRMED / ASSUMED) | Date | Reason |
|---|---|---|---|---|---|
| 1 | Hold duration for unpaid bookings | 5 minutes (`HOLD_MINUTES=5`) | CONFIRMED | 2026-12-16 | User override at CP0 |
| 2 | Razorpay gateway fee bearer | `platform` by default, configurable per operator (`operator` \| `customer` \| `platform`) | CONFIRMED | 2026-12-16 | User override at CP0 |
| 3 | Platform commission default | 10% (`1000` bps) of a single trip total income, configurable per operator | CONFIRMED | 2026-12-16 | User override at CP0 |
| 4 | Refund rounding & cutoff boundary | Floor to integer paisa (`Math.floor`); exact cutoff hour counts for higher refund tier (`hours_before >= min_hours_before`) | CONFIRMED | 2026-12-16 | User accepted CP0 default |
| 5 | Max dates in a recurring booking | 31 dates per recurring `booking_group` | CONFIRMED | 2026-12-16 | User accepted CP0 default |
| 6 | Fare model | Stop-to-stop fare difference from v1 (integrated route + stops + stop-to-stop fare setup), minimum charge ₹100 (`10000` paise, configurable) | CONFIRMED | 2026-12-16 | User override at CP0 |
| 6a | Stop-to-stop seat inventory & min charge unit | Whole-trip seat counter (`trips.seats_available` per `rules.md` §5); minimum charge ₹100 (`10000` paise) applied per seat / stop-pair (`max(pair_fare_paise, min_fare_paise)`) | ASSUMED | 2026-12-16 | Preserves `rules.md` §5 single-counter atomic seat invariant without segment inventory; reversible before Phase 2/3 if per-booking or segment inventory is desired |
| 7 | Hosted tile provider | OpenFreeMap (`tiles.openfreemap.org`) | CONFIRMED | 2026-12-16 | User confirmed at CP0 (commercial use allowed, no API key, OSM attribution required) |
| 8 | Routing / ETA service | OpenRouteService (ORS) hosted Standard free tier behind a routing adapter | CONFIRMED | 2026-12-16 | User accepted CP0 default (2,000 req/day, 40 req/min, swappable to self-hosted ORS/OSRM) |
| 9 | SMS / OTP provider | Twilio foundation + dev console logging adapter now; Twilio keys wired later via env vars | CONFIRMED | 2026-12-16 | User specified Twilio at CP0 |
| 10 | Hosting target | Dockerized Node API + React PWA + Postgres (VPS / Fly.io / Railway / Lightsail, finalized before Phase 10) | CONFIRMED | 2026-12-16 | User accepted CP0 default |
| 11 | Git workflow per phase | Merge to `main` after gate passes, tag `phase-N-done` | CONFIRMED | 2026-12-16 | User accepted CP0 default |
| 12 | API framework & DB access layer | Fastify + Zod + Kysely (with versioned SQL migrations in `/db/migrations`) | CONFIRMED | 2026-12-16 | User accepted CP0 default |
| 13 | "Bus approaching" notification trigger | Alert ticketed passengers once when bus is within 10 min ETA or 2 km of boarding/next stop | CONFIRMED | 2026-12-16 | User accepted CP0 default |
| 14 | Package manager for monorepo | `pnpm` workspaces (v11.21.0 installed locally; Node v24.9.0) | ASSUMED | 2026-12-16 | Native workspace support, strict dependency isolation, fast installs |
