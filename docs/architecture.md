# architecture.md — Bus Booking Platform

Companion to `rules.md`. This is the source of truth for the system design. Keep it updated when the design changes.

## 1. Overview

A multi-tenant platform: one deployment serves many **local private bus operators**. Customers book seats (web/PWA, appless via QR), pay with Razorpay, and track buses live. Drivers share GPS through a driver login. The platform collects all payments in one Razorpay account and pays operators out periodically (weekly by default, configurable per operator).

```
 Customer PWA ─┐                         ┌─> Razorpay (orders, webhooks, refunds)
 (QR / web)    │                         │
 Driver PWA  ──┼──> API + WebSocket  ────┼─> PostgreSQL  (source of truth)
 Operator/Admin│     (Node + TS)         ├─> FCM / Web Push
 dashboard   ──┘         │               ├─> SMS provider (OTP, confirmations only)
                         │               └─> Routing/ETA (OSRM or OpenRouteService)
                    Background jobs
        (hold expiry, notifications, payouts, trip generation)
```

Maps: MapLibre GL JS in the browser + hosted OSM-based tiles (free tier). No Google Maps.

## 2. Roles

| Role             | Capabilities                                                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------------- |
| `super_admin`    | Manage operators, commission, platform settings, payouts approval, support actions                    |
| `operator_admin` | Manage own buses, routes, schedules, fares, refund policy, drivers; view own bookings, trips, payouts |
| `driver`         | Log in, see assigned trip, start/end trip, publish GPS for the assigned trip                          |
| `customer`       | Registered or guest (phone OTP): search, book, pay, cancel, view tickets, track bus                   |

## 3. Domain model (PostgreSQL)

Conventions: UUID primary keys, `created_at`/`updated_at` `timestamptz`, money as `*_paise BIGINT`, `operator_id` on all operator-owned tables.

**Core entities**

- `operators` (id, name, slug, status, commission_bps [default 1000 = 10%], payout_frequency [`weekly`|`biweekly`|`monthly`], payout_day, payout_account_ref (encrypted), refund_policy_id, gateway_fee_bearer [`operator`|`customer`|`platform`, default `platform`], min_fare_paise [default 10000 = ₹100])
- `users` (id, phone, name, email, role, operator_id NULL for customers/super_admin, status)
- `stops` (id, operator_id NULL for shared stops, name, lat, lng)
- `routes` (id, operator_id, name, min_fare_paise NULL, status)
- `route_stops` (route_id, stop_id, seq, offset_minutes_from_start)
- `route_stop_fares` (id, operator_id, route_id, from_stop_id, to_stop_id, fare_paise) — stop-to-stop fare matrix, enforced `>= min_fare_paise` (default ₹100 = 10000 paise)
- `buses` (id, operator_id, reg_no, name, seats_total, qr_token, status)
- `driver_assignments` (id, driver_user_id, bus_id, active_from, active_to)
- `schedules` (id, operator_id, route_id, bus_id, departure_time, days_of_week, fare_paise, active_from, active_to, status) — recurring templates
- `trips` (id, operator_id, schedule_id, route_id, bus_id, driver_user_id, service_date, departs_at, seats_total, seats_available, fare_paise, status [`scheduled`|`in_progress`|`completed`|`cancelled`])
  - Generated from schedules for upcoming dates (rolling window, e.g. 30 days) by a background job.
  - `CHECK (seats_available BETWEEN 0 AND seats_total)`

**Booking and payments**

- `booking_groups` (id, user_id, kind [`single`|`recurring`], total_paise, status, created_at) — one payment covers one group
- `bookings` (id, group_id, operator_id, trip_id, boarding_stop_id, alighting_stop_id, passenger_name, passenger_phone, seats_count, amount_paise, status, hold_expires_at, refund_policy_snapshot JSONB, ticket_code, ticket_token)
  - status: `held` → `pending_payment` → `confirmed` → (`completed` | `cancelled` | `no_show`) ; or `expired` / `failed`
- `payments` (id, group_id, razorpay_order_id, razorpay_payment_id UNIQUE NULL, amount_paise, status [`created`|`captured`|`failed`|`refunded_partial`|`refunded_full`], method, raw JSONB)
- `refunds` (id, booking_id UNIQUE, payment_id, razorpay_refund_id UNIQUE NULL, amount_paise, percent_applied, reason, status [`pending`|`processed`|`failed`], attempts, last_error, idempotency_key, created_at, updated_at)
- `refund_policies` (id, operator_id, name, rules JSONB) — e.g. `[{"min_hours_before": 24, "refund_percent": 90}, {"min_hours_before": 6, "refund_percent": 50}, {"min_hours_before": 0, "refund_percent": 0}]`
- `webhook_events` (id, provider, event_id UNIQUE, payload JSONB, received_at, processed_at, status)

**Ledger and payouts**

- `ledger_entries` (id, operator_id, booking_id NULL, payment_id NULL, refund_id NULL, payout_id NULL, entry_type, amount_paise SIGNED, meta JSONB, created_at) — **append-only**
  - entry_type examples: `booking_revenue`, `gateway_fee`, `platform_commission`, `refund`, `refund_fee_adjustment`, `payout`
- `payouts` (id, operator_id, period_start, period_end, gross_paise, refunds_paise, commission_paise, gateway_fees_paise, net_paise, status [`draft`|`approved`|`paid`|`failed`], paid_reference, approved_by, paid_at)

**Realtime, notifications, misc**

- `location_samples` (id, trip_id, lat, lng, speed, heading, recorded_at) — sampled ~30 s, retention policy (e.g. 30 days)
- `device_tokens` (id, user_id, token, platform, last_seen_at)
- `notifications` (id, user_id, type, channel, payload, status, sent_at)
- `otp_requests` (id, phone, code_hash, purpose, request_ip, expires_at, attempts, max_attempts, status, created_at)
- `refresh_tokens` (id, user_id, family_id, token_hash UNIQUE, expires_at, revoked_at, replaced_by_id, created_at) — rotated on refresh with family revocation on reuse
- `audit_log` (id, actor_user_id, action, entity, entity_id, meta, created_at) — admin and money-related actions

Key indexes: `trips (operator_id, service_date, route_id)`, `trips (departs_at)`, `bookings (trip_id, status)`, `bookings (hold_expires_at) WHERE status IN ('held','pending_payment')`, `payments (razorpay_order_id)`, `ledger_entries (operator_id, created_at)`.

## 4. Key flows

### 4.1 Search and view a trip

`GET /trips?from=&to=&date=` returns trips with `seats_available`, `fare_paise`, `departs_at`. Clients subscribe to `trip:{id}` for live seat counts.

### 4.2 Booking and payment (single date)

1. Client sends `{tripId, boardingStopId, alightingStopId, seatsCount, passenger details}` (no amounts).
2. Server (one DB transaction): atomically decrement `seats_available`, compute `amount_paise` from the route/schedule stop-to-stop fare (enforcing configurable minimum fare, default ₹100 = `10000` paise per seat), create `booking_group` + `booking` with status `held`, `hold_expires_at = now + HOLD_MINUTES` (default 5 min), snapshot the operator's refund policy onto the booking.
3. Server creates a Razorpay **order** for the server-computed total, stores `payments` row (`created`), sets booking `pending_payment`. Returns order details to the client.
4. Client opens Razorpay Checkout (UPI intent preferred on mobile).
5. **Webhook `payment.captured` / `order.paid`** (raw-body `X-Razorpay-Signature` verified, deduplicated by `X-Razorpay-Event-Id` in `webhook_events`): in one transaction mark payment `captured`, bookings `confirmed`, write append-only ledger entries (`booking_revenue`, `platform_commission`, `gateway_fee`), enqueue notification. (`POST /bookings/:id/sync-payment` performs an equivalent server-side fetch from Razorpay without trusting client state.)
6. On `payment.failed` or hold expiry (`expire-holds`): release seats in the same transaction as marking the booking `failed`/`expired` and broadcast `seats:update`.
7. Edge case: payment captured after the hold expired. If seats are still available, re-reserve atomically via savepoint and confirm; otherwise mark `captured` and **auto-refund in full** (`refunded_full`) via Razorpay Refunds API.

```
  held ──[order failed]──> failed (+ seats returned)
   │
   ▼ [Razorpay order created]
  pending_payment ──[payment.captured / order.paid / reconcile]──> confirmed + ledger
   │        │
   │        └──[payment.failed]──> failed (+ seats returned)
   └──[hold_expires_at <= now]──> expired (+ seats returned)
                                      └──[late capture]──> re-reserve ? confirmed : auto-refund full
```

### 4.3 Recurring booking

- User picks a bus/schedule and a set of dates (e.g. 7 consecutive days).
- Server checks availability for **all dates**. If some are unavailable, return the available subset and let the user choose; never partially book silently.
- Creates one `booking_group` (kind `recurring`) with one `booking` per date, holds all seats atomically (all-or-nothing in one transaction), and creates **one** Razorpay order for the group total.
- Each booking is cancelled and refunded **independently**, using its own policy snapshot and trip departure time.

### 4.4 Cancellation and refund

1. Authorized user requests cancel on a booking.
2. Server loads the booking's `refund_policy_snapshot`, computes `hours_before = departs_at - now`, picks the matching rule, computes `refund_paise` (integer math, defined rounding).
3. Transaction: booking → `cancelled`, seats returned, `refunds` row `pending`, ledger entries (refund; reversal of commission proportionally).
4. Call Razorpay Refunds API outside DB lock (with `retry-failed-refunds` job on transient failures); update status from API response and `refund.processed` / `refund.failed` webhooks.
5. Notify the user. Refunds already included in a paid-out payout are netted against the next payout.

- Gateway fee bearer: configurable per operator via `gateway_fee_bearer` (default: `platform`). On refunds, non-refundable gateway fee handling follows `gateway_fee_bearer`.

### 4.5 Appless / QR booking

- Each bus (or route/stop) has a QR with a signed `qr_token` → `https://<domain>/q/{qr_token}`.
- Mobile web page: select boarding/destination if applicable, date and time (upcoming trips for that bus/route), passenger name and phone → **OTP verification** → payment → ticket page.
- Ticket is a link `/t/{ticket_token}` (unguessable token) plus SMS/WhatsApp/email where configured. Guests can view, cancel and track using this link.
- Guest identity = verified phone number; accounts are created implicitly.

### 4.6 Live tracking

- Driver logs in, sees today's assigned trip, taps **Start trip** (status `in_progress`). The driver PWA uses Geolocation with a screen wake lock and shows a clear warning if the screen locks or permission is lost.
- Driver client emits `driver:location` over the authenticated socket. Server validates assignment and plausibility (accuracy, speed, timestamp), updates latest position, and broadcasts `trip:location` to the room `trip:{id}`.
- Server tells the driver client the desired interval (5 s with viewers, 30 s without) via `driver:config`.
- ETA job: every 30 to 60 seconds per active trip, call OSRM/OpenRouteService for remaining stops, cache, broadcast `trip:eta`.
- Passenger page: MapLibre map, bus marker, route line, stops, ETA, last-updated time, "location unavailable" state if no update for > 60 s.
- Trail persisted as sampled `location_samples`.

### 4.7 Notifications

Triggers: booking confirmed, payment failed, hold about to expire (optional), trip reminder (e.g. 2 h before), trip delayed/cancelled by operator, bus approaching boarding stop, refund processed.
Channels: FCM/Web Push (default, free), email (optional), SMS only for OTP and confirmation (paid, DLT-registered templates). Operator-initiated trip cancellation triggers **automatic 100% refunds** for all its bookings on that trip.

### 4.8 Operator payouts

- Per-operator `payout_frequency` and `payout_day` (default weekly).
- A scheduled daily job (`build-payout-drafts` after `autoCompleteElapsedTrips`) creates a `draft` payout covering **trips completed** (and cancelled trips) whose ledger entries have not yet been linked in `payout_ledger_links`: `grossPaise - refundsPaise - commissionPaise - gatewayFeePaise - carryForwardInPaise = netPaise` (pure pre-tax integer-paise calculation via `computePayoutSummary`).
- Negative-net drafts (`netPaise < 0`) cannot be approved/paid out and automatically carry forward (`carried_forward_to_payout_id`) into subsequent payout cycles; `payout_ledger_links (ledger_entry_id UNIQUE)` guarantees zero double payouts while preserving the immutable `ledger_entries` append-only trigger.
- Super admin reviews and **approves** (`/admin`), makes bank transfer via semi-manual NEFT/IMPS initially, then marks `paid` with a bank reference (inserting an append-only `payout` debit row in `ledger_entries` + audit log).
- Includes JSON statement (`GET /operator/payouts/:id` / `GET /admin/payouts/:id`) and downloadable CSV statement (`statement.csv`) with explicit `TODO(human)` tax/GST notes.

## 5. API surface (REST, JSON)

Auth: `POST /auth/otp/request`, `POST /auth/otp/verify`, `POST /auth/login` (staff/driver), `POST /auth/refresh` (cookie/body rotation + reuse detection), `POST /auth/logout`, `GET /auth/me`

Public / customer:

- `GET /health` (liveness), `GET /ready` (readiness + uptime)
- `GET /trips` (`?from=&to=&date=&page=&limit=`), `GET /trips/:id` (returns ordered stops and stop-to-stop fare pairs)
- `POST /bookings` (single), `POST /bookings/recurring/preview`, `POST /bookings/recurring`, `GET /booking-groups/:id`, `POST /booking-groups/:id/sync-payment`
- `POST /bookings/:id/cancel` (whole-booking cancel; owner, `ticket_token` holder, or operator_admin), `GET /bookings/:id/refund-preview`, `GET /bookings/:id`, `POST /bookings/:id/sync-payment`, `GET /me/bookings`
- `GET /q/:qrToken` (resolve QR), `GET /t/:ticketToken` (ticket view), `GET /tracking/trips/:id` (`?ticketToken=` or authenticated ticket holder)
- `POST /devices` (register push token / Web Push subscription), `GET /notifications/vapid-public-key`, `GET /me/notification-preferences`, `PUT /me/notification-preferences`, `GET /me/notifications`

Payments:

- `POST /payments/webhook/razorpay` (raw body, signature verified, no auth)

Driver:

- `GET /driver/trips/today`, `POST /driver/trips/:id/start`, `POST /driver/trips/:id/end`, `POST /driver/location`

Operator:

- `GET /operator/me`, CRUD: `/operator/buses`, `/operator/routes` (integrated stops + `route_stop_fares`), `/operator/stops`, `/operator/schedules`, `/operator/drivers`, `/operator/driver-assignments`, `/operator/refund-policy`
- `GET /operator/bookings`, `GET /operator/trips`, `POST /operator/trips/generate`, `POST /operator/trips/:id/cancel`, `GET /operator/qr-tokens`, `POST /operator/buses/:id/qr/rotate`, `POST /operator/routes/:id/qr/rotate`, `GET /operator/tickets/verify`, `GET /operator/tracking/active`, `GET /operator/payouts`, `GET /operator/payouts/:id`, `GET /operator/payouts/:id/statement.csv`

Super admin:

- `/admin/operators`, `GET /admin/payouts`, `POST /admin/payouts/generate`, `GET /admin/payouts/:id`, `GET /admin/payouts/:id/statement.csv`, `POST /admin/payouts/:id/approve`, `POST /admin/payouts/:id/mark-paid`, `POST /admin/payouts/:id/mark-failed`, `GET /admin/reconciliation`, `GET /admin/metrics`, `GET /admin/integrity`, `/admin/settings`, `/admin/audit-log`

All list endpoints are paginated. All mutating endpoints accept an `Idempotency-Key` header where retries are plausible (booking creation, cancel).

## 6. Realtime events (Socket.io)

| Event             | Direction       | Room / auth                             | Payload                                               |
| ----------------- | --------------- | --------------------------------------- | ----------------------------------------------------- |
| `seats:update`    | server → client | `trip:{id}` (public read)               | `{tripId, seatsAvailable}`                            |
| `trip:location`   | server → client | `tracking:{id}` (ticket holder / token) | `{tripId, lat, lng, heading, speed, ts}`              |
| `trip:eta`        | server → client | `tracking:{id}`                         | `{tripId, nextStopId, etaSeconds, computedAt, stale}` |
| `trip:status`     | server → client | `tracking:{id}` & `trip:{id}`           | `{tripId, status}`                                    |
| `driver:join`     | client → server | assigned driver only                    | `{tripId}`                                            |
| `driver:location` | client → server | assigned driver of `in_progress` trip   | `{tripId, lat, lng, speed, heading, accuracy, ts}`    |
| `driver:config`   | server → client | `driver:{id}`                           | `{tripId, intervalMs}` (`5000` w/ viewers vs `30000`) |

Scale-out: use the Socket.io Redis adapter only when running multiple instances.

**Mobile PWA background-GPS limitation:** Mobile browsers throttle or suspend Web Geolocation API callbacks when the screen locks or the browser moves to the background (even with best-effort `WakeLock`). For continuous reliable telemetry when drivers switch apps or lock phones, a lightweight native Android/iOS driver wrapper app is recommended post-v1.

**Load benchmark (`apps/api/src/scripts/tracking-load-bench.ts`):** 50 active buses pushing 7 updates across a 30 s window (350 driver updates) to 500 concurrent Socket.io viewers (10 viewers/bus): `3,500` broadcasts delivered (`p50 = 180 ms`, `p95 = 258 ms`), `100` sampled DB rows persisted (`2` per bus @ 30 s cadence), `703 ms` user CPU, `239 MB` RSS.

## 7. Frontend structure

Single React PWA codebase with role-based areas:

- **Customer** (`/`, `/q/:token`, `/t/:token`, `/terms`, `/privacy`, `/refund-policy`): search, booking, payment, ticket, live tracking, legal draft notices. Mobile-first, minimal steps, works on slow networks (`MapView` lazy-loads `maplibre-gl` in its own dynamic chunk).
- **Driver** (`/driver`): large-button UI, start/end trip, GPS status indicator.
- **Operator** (`/operator`): dashboard for fleet, schedules, bookings, payouts.
- **Admin** (`/admin`): operators, payouts approval.

Shared: `MapView` wrapper around MapLibre (attribution always visible), API client with typed contracts shared from the backend (shared types package).

## 8. Suggested repository layout

```
/apps
  /api            # Node + TS backend (routes → services → repositories)
  /web            # React PWA (customer, driver, operator, admin areas)
/packages
  /shared         # shared types, zod schemas, constants (refund rule types, enums)
/db
  /migrations     # versioned SQL migrations
/docs
  architecture.md
  rules.md
/.env.example
```

Backend layout inside `/apps/api/src`: `modules/{auth,trips,bookings,payments,refunds,tracking,notifications,payouts,operators,admin}`, each with `routes`, `service`, `repository`, `schemas`, `tests`; plus `jobs/`, `realtime/`, `config/`, `lib/`.

## 9. Background jobs

| Job                       | Frequency                               | Purpose                                                                                       |
| ------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------- |
| `expire-holds`            | every minute                            | Release expired holds and return seats                                                        |
| `generate-trips`          | daily                                   | Create trips from schedules for the rolling window                                            |
| `trip-reminders`          | every few minutes                       | Send pre-departure notifications                                                              |
| `compute-etas`            | every 30 to 60 s while trips are active | ETA computation and broadcast                                                                 |
| `reconcile-and-integrity` | hourly                                  | Reconcile pending payments with Razorpay & run DB data integrity audit (alerts on mismatches) |
| `build-payout-drafts`     | daily / per operator schedule           | Auto-complete elapsed trips & create draft payouts                                            |
| `purge-location-samples`  | daily                                   | Apply retention policy                                                                        |

Use a simple Postgres-backed queue before introducing Redis-based queues.

## 10. Configuration (environment variables)

`DATABASE_URL`, `DATABASE_POOL_MAX` (default 10), `JWT_SECRET`, `BOOKING_RATE_LIMIT_MAX` (default 120), `CANCEL_RATE_LIMIT_MAX` (default 60), `ERROR_TRACKING_WEBHOOK_URL`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `FCM_CREDENTIALS`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `EMAIL_PROVIDER` (`console`|`webhook`), `EMAIL_WEBHOOK_URL`, `TRIP_REMINDER_HOURS_BEFORE` (default 2), `SMS_PROVIDER` (`console`|`twilio`), `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `MAP_TILE_STYLE_URL` (default OpenFreeMap), `ROUTING_BASE_URL` (default OpenRouteService), `ROUTING_API_KEY`, `LOCATION_RETENTION_DAYS` (default 30), `APP_BASE_URL`, `HOLD_MINUTES` (default 5), `MAX_ACTIVE_HOLDS_PER_USER` (default 3), `MAX_ACTIVE_HOLDS_PER_IP` (default 5), `PLATFORM_DEFAULT_COMMISSION_BPS` (default 1000 = 10%), `DEFAULT_GATEWAY_FEE_BEARER` (default `platform`), `DEFAULT_MIN_FARE_PAISE` (default 10000 = ₹100), `TZ=Asia/Kolkata`.
Never commit real values. Keep `.env.example` and `.env.staging.example` current.

## 11. Non-functional targets

- Booking endpoint correct under concurrency (no overselling) before any performance tuning
- Customer pages usable on low-end Android phones and 3G/4G networks (`index` JS bundle `~118 KB` gzip; MapLibre lazy-split)
- Webhook handler responds fast (< 2 s): persist the event, process, return 200; heavy work goes to jobs
- Security hardening: explicit CORS (`APP_BASE_URL`), `HttpOnly`/`SameSite=Lax` + `Origin` CSRF validation, strict headers (`nosniff`, `DENY`, `HSTS` in prod), `bodyLimit=256KB`, fail-closed 100% route-by-role matrix
- Observability: structured logs with request IDs, `GET /ready`, `GET /admin/metrics`, `GET /admin/integrity`, optional `ERROR_TRACKING_WEBHOOK_URL` alerts ([observability.md](./runbooks/observability.md))
- Backups & deployment: daily `pg_dump` backups with tested `pg_restore` drill ([backup-restore.md](./runbooks/backup-restore.md)), production Dockerfiles + runbooks ([deployment.md](./runbooks/deployment.md), [pilot-checklist.md](./runbooks/pilot-checklist.md))
- Measured performance benchmarks & `EXPLAIN ANALYZE` plans documented in [performance.md](./performance.md)

## 12. Build order (phases)

1. **Foundation:** repo, config, migrations, auth (OTP + staff login), roles, audit log
2. **Operator setup:** stops, routes, buses, schedules, trip generation, refund policy
3. **Booking + payment:** atomic seat reservation, holds, Razorpay order + webhook, ticket, ledger entries
4. **Refunds:** cancellation, policy calculation, Razorpay refunds, operator-cancelled trips
5. **Appless QR flow:** QR tokens, guest checkout, ticket links
6. **Notifications:** FCM/web push, reminders, SMS for OTP
7. **Recurring booking:** multi-date holds, single payment, per-date cancellation
8. **Tracking:** driver PWA, socket pipeline, MapLibre passenger view, ETA
9. **Payouts:** draft generation, approval flow, statements
10. **Hardening:** load/concurrency tests, security review, monitoring, backups

Each phase ends with passing tests and an updated `architecture.md`.

## 13. Decisions & Remaining Open Items

Resolved at CP0 (see `decisions.md`):

- **Fare model:** Stop-to-stop fare difference from v1 (integrated route/stop/fare management) with configurable minimum fare (default ₹100 = `10000` paise); seat count remains a whole-trip counter (`trips.seats_available`).
- **Gateway fee bearer:** Configurable per operator (`platform` default).
- **Hold duration:** 5 minutes (`HOLD_MINUTES=5`).
- **Platform commission:** Configurable per operator, default 10% (`1000` bps) of trip revenue.
- **SMS/OTP provider:** Twilio foundation + dev console adapter.
- **Tiles & Routing:** OpenFreeMap (tiles) + OpenRouteService free tier behind adapter.
- **Wallet:** **deferred**; do not design for it beyond keeping the ledger append-only and general.

- **Commission on cancellations (CP3):** Payouts are released only after all procedures of a trip complete; proportional commission reversal on cancellations matches retained trip income.

Remaining `TODO(human)` / deferred decisions:

- Tax/GST/TDS treatment of platform fees, ticket sales, and Section 194O withholding (human + CA to decide before live payouts)
- Payout execution method (semi-manual NEFT/IMPS bank transfer first, automated RazorpayX API post-v1)
- Terms of Service, Privacy Policy, and Cancellation/Refund legal copy (`/terms`, `/privacy`, `/refund-policy`) — legal review required before public launch
