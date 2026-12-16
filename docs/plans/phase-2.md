# Phase 2 Plan — Operator Setup, Schedules, Stop-to-Stop Fares, Trip Generation

## Goal

Allow operators to manage stops, routes (with ordered stops, offsets, and integrated stop-to-stop fare matrices enforcing configurable minimum fare, default ₹100 / 10000 paise), buses, drivers, driver assignments, refund policies, and recurring schedules, and generate bookable trips over a rolling 30-day window in `Asia/Kolkata` with public trip search and a mobile-friendly operator dashboard.

## Database Migration (`0003_operator_setup`)

- `refund_policies`: `id`, `operator_id` FK, `name`, `rules` JSONB (`[{ min_hours_before, refund_percent }]`), `is_default` boolean, `created_at`, `updated_at`
- `ALTER TABLE operators ADD COLUMN refund_policy_id UUID REFERENCES refund_policies(id)`
- `stops`: `id`, `operator_id` (nullable FK for shared stops), `name`, `lat`, `lng`, `created_at`, `updated_at`
- `routes`: `id`, `operator_id` FK, `name`, `min_fare_paise` (nullable BIGINT `>= 0`; defaults to operator's `min_fare_paise`), `status` (`active` | `inactive`), `created_at`, `updated_at`
- `route_stops`: `route_id` FK, `stop_id` FK, `seq` INTEGER (`>= 1`), `offset_minutes_from_start` INTEGER (`>= 0`), PK `(route_id, seq)`, `UNIQUE (route_id, stop_id)`
- `route_stop_fares`: `id`, `operator_id` FK, `route_id` FK, `from_stop_id` FK, `to_stop_id` FK, `fare_paise` BIGINT (`>= 0`), `UNIQUE (route_id, from_stop_id, to_stop_id)`, `CHECK (from_stop_id <> to_stop_id)`
- `buses`: `id`, `operator_id` FK, `reg_no`, `name`, `seats_total` INTEGER (`> 0`), `qr_token` TEXT UNIQUE, `status` (`active` | `inactive`), `UNIQUE (operator_id, reg_no)`
- `driver_assignments`: `id`, `operator_id` FK, `driver_user_id` FK (`users`), `bus_id` FK (`buses`), `active_from` TIMESTAMPTZ, `active_to` TIMESTAMPTZ
- `schedules`: `id`, `operator_id` FK, `route_id` FK, `bus_id` FK, `departure_time` TEXT (`HH:MM` IST), `days_of_week` SMALLINT[] (0..6), `base_fare_paise` BIGINT (`>= 0`), `active_from` DATE, `active_to` DATE, `status` (`active` | `paused` | `archived`)
- `trips`: `id`, `operator_id` FK, `schedule_id` FK, `route_id` FK, `bus_id` FK, `driver_user_id` (nullable FK), `service_date` DATE, `departs_at` TIMESTAMPTZ, `seats_total` INTEGER (`> 0`), `seats_available` INTEGER, `fare_paise` BIGINT (`>= 0`), `status` (`scheduled` | `in_progress` | `completed` | `cancelled`), `UNIQUE (schedule_id, service_date)`, `CHECK (seats_available >= 0 AND seats_available <= seats_total)` + indexes from `architecture.md`

## Endpoints

- Operator-scoped (`operator_admin` only for mutations, `operator_admin`/`driver` where applicable for reads; `operator_id` strictly from authenticated user):
  - `GET/POST /operator/stops`, `PATCH /operator/stops/:id`
  - `GET/POST /operator/routes`, `GET/PATCH /operator/routes/:id` (integrated stops + offsets + stop-to-stop fares; enforces `fare_paise >= effectiveMinFarePaise`)
  - `GET/POST /operator/buses`, `PATCH /operator/buses/:id` (editing `seats_total` only updates future unbooked trips)
  - `GET/POST /operator/drivers`, `PATCH /operator/drivers/:id`
  - `GET/POST /operator/driver-assignments`
  - `GET/POST /operator/refund-policy`, `PATCH /operator/refund-policy/:id` (validates descending `min_hours_before`, 0..100 integer percentages, must cover down to `0` hours)
  - `GET/POST /operator/schedules`, `PATCH /operator/schedules/:id` (editing schedule updates only future trips where `seats_available = seats_total` and does not overwrite trips with bookings)
  - `GET /operator/trips`, `POST /operator/trips/generate` (manual trigger for rolling 30-day trip generation)
- Public:
  - `GET /trips?from=&to=&date=` — paginated search by stop name/ID & IST date (`YYYY-MM-DD`), returning stop-to-stop `farePaise`, `seatsAvailable`, `departsAt`, stops, operator name (no private data)
  - `GET /trips/:id` — public trip detail with ordered stops and stop-to-stop fare options

## Risks & Mitigations

- **IST vs UTC midnight bugs:** Convert `(service_date, HH:MM)` explicitly in `Asia/Kolkata` (`+05:30`) to UTC `timestamptz`; test `00:15` and `23:45` IST boundaries.
- **Silent changes to booked trips:** Updates to schedules/buses filter strictly to `departs_at > now() AND status = 'scheduled' AND seats_available = seats_total` (augmented with `bookings` check in Phase 3).
- **Minimum fare bypass:** Enforce `fare_paise >= COALESCE(route.min_fare_paise, operator.min_fare_paise)` on route/fare creation, schedule creation, and trip fare computation.
- **Cross-tenant foreign keys:** Verify referenced `route_id`, `bus_id`, `driver_user_id`, `stop_id` all belong to the authenticated `operator_id` (or `stop.operator_id IS NULL`).

## Tests Planned

1. Unit: `Asia/Kolkata` date/time conversion across midnight, refund policy rule validation (unsorted, missing 0-hour tier, out-of-range percents), minimum fare enforcement (`10000` paise default & custom override).
2. Integration (real Postgres):
   - Trip generation idempotency (running twice produces identical row count), day-of-week filtering, IST midnight boundaries, rolling 30-day window.
   - Edit rule with a fixture booking (`seats_available < seats_total`): schedule/bus edits update future unbooked trips and leave booked trips untouched.
   - Tenant isolation across every `/operator/*` endpoint (Operator A cannot read/modify/reference Operator B's stops, routes, buses, drivers, schedules, or policies).
   - Public `GET /trips` and `GET /trips/:id`: returns accurate stop-to-stop fare and stops without leaking driver/operator private fields.
   - Demo seed script idempotency check.
