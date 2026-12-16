# Phase 3 Plan — Booking, Atomic Holds, Razorpay Payments & Ledger

> **Checkpoint CP1:** Per `build-playbook.md`, this plan must be approved by the human before writing any Phase 3 code.

## 1. Goal

Enable customers (including guest OTP checkout) to book seats on a trip with stop-to-stop server-computed fares, atomic seat holds (`HOLD_MINUTES=5`), Razorpay test-mode Orders + Checkout, raw-body signature-verified idempotent webhooks, append-only ledger entries, background hold expiry and payment reconciliation jobs, live `seats:update` broadcasts via Socket.io, and customer booking UI.

---

## 2. Database Migration (`0004_booking_payment`)

### Tables

1. `booking_groups`
   - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
   - `user_id UUID NOT NULL REFERENCES users(id)`
   - `kind TEXT NOT NULL CHECK (kind IN ('single', 'recurring'))`
   - `total_paise BIGINT NOT NULL CHECK (total_paise > 0)`
   - `status TEXT NOT NULL CHECK (status IN ('held', 'pending_payment', 'confirmed', 'expired', 'failed', 'cancelled'))`
   - `idempotency_key TEXT`
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - `UNIQUE (user_id, idempotency_key)` (partial or nullable unique index `WHERE idempotency_key IS NOT NULL`)

2. `bookings`
   - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
   - `group_id UUID NOT NULL REFERENCES booking_groups(id)`
   - `operator_id UUID NOT NULL REFERENCES operators(id)`
   - `trip_id UUID NOT NULL REFERENCES trips(id)`
   - `boarding_stop_id UUID NOT NULL REFERENCES stops(id)`
   - `alighting_stop_id UUID NOT NULL REFERENCES stops(id)`
   - `passenger_name TEXT NOT NULL`
   - `passenger_phone TEXT NOT NULL`
   - `seats_count INTEGER NOT NULL CHECK (seats_count > 0 AND seats_count <= 20)`
   - `amount_paise BIGINT NOT NULL CHECK (amount_paise > 0)`
   - `status TEXT NOT NULL CHECK (status IN ('held', 'pending_payment', 'confirmed', 'completed', 'cancelled', 'no_show', 'expired', 'failed'))`
   - `hold_expires_at TIMESTAMPTZ NOT NULL`
   - `refund_policy_snapshot JSONB NOT NULL` — snapshot of operator's active default `refund_policies.rules` at hold creation time (or `[{"minHoursBefore": 0, "refundPercent": 0}]` if operator has none)
   - `ticket_code TEXT NOT NULL UNIQUE` (short human-readable verification code for conductor, e.g. 8-char alphanumeric)
   - `ticket_token TEXT NOT NULL UNIQUE` (unguessable 32-byte base64url token for `/t/:ticketToken`)
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - Indexes: `(trip_id, status)`, `(group_id)`, `(operator_id, created_at DESC)`, partial index `(hold_expires_at) WHERE status IN ('held', 'pending_payment')`

3. `payments`
   - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
   - `group_id UUID NOT NULL REFERENCES booking_groups(id)`
   - `provider TEXT NOT NULL DEFAULT 'razorpay'`
   - `razorpay_order_id TEXT NOT NULL UNIQUE`
   - `razorpay_payment_id TEXT UNIQUE` (nullable until captured/failed)
   - `amount_paise BIGINT NOT NULL CHECK (amount_paise > 0)`
   - `gateway_fee_paise BIGINT` (nullable until capture)
   - `gateway_tax_paise BIGINT` (nullable until capture)
   - `status TEXT NOT NULL CHECK (status IN ('created', 'captured', 'failed', 'refunded_partial', 'refunded_full'))`
   - `method TEXT`
   - `raw JSONB NOT NULL DEFAULT '{}'::jsonb`
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`

4. `webhook_events`
   - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
   - `provider TEXT NOT NULL`
   - `event_id TEXT NOT NULL`
   - `event_type TEXT NOT NULL`
   - `payload JSONB NOT NULL`
   - `received_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - `processed_at TIMESTAMPTZ`
   - `status TEXT NOT NULL CHECK (status IN ('received', 'processed', 'ignored', 'failed'))`
   - `error_message TEXT`
   - `UNIQUE (provider, event_id)`

5. `ledger_entries` (append-only)
   - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
   - `operator_id UUID NOT NULL REFERENCES operators(id)`
   - `booking_id UUID REFERENCES bookings(id)`
   - `payment_id UUID REFERENCES payments(id)`
   - `refund_id UUID` (FK added in Phase 4 when `refunds` table is created)
   - `payout_id UUID` (FK added in Phase 9 when `payouts` table is created)
   - `entry_type TEXT NOT NULL CHECK (entry_type IN ('booking_revenue', 'gateway_fee', 'platform_commission', 'refund', 'refund_fee_adjustment', 'payout'))`
   - `amount_paise BIGINT NOT NULL` (signed integer paise)
   - `meta JSONB NOT NULL DEFAULT '{}'::jsonb`
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - Index: `(operator_id, created_at DESC)`, `(booking_id)`
   - **DB-level append-only guard:** `BEFORE UPDATE OR DELETE ON ledger_entries` trigger raising an exception (`ledger_entries is append-only`).

---

## 3. State Machine

### Booking Lifecycle

```
  [POST /bookings]
         │
         ▼
      (held)  ──[Razorpay order creation fails]──> (failed)  [seats returned]
         │
         │ [Razorpay order created]
         ▼
  (pending_payment)
     │        │         │
     │        │         └──[hold_expires_at < now()]──> (expired) [seats returned]
     │        │                                             │
     │        └──[webhook payment.failed]──> (failed)       │ [late webhook payment.captured]
     │                                       [seats ret.]   ▼
     │                                               [try re-reserve seats]
     │                                                ├──[available]──> (confirmed) + ledger
     │                                                └──[sold out]───> remain (expired) + auto-refund full
     │
     └──[webhook payment.captured / order.paid / reconcile]──> (confirmed) + ledger
```

### Payment Lifecycle

```
  (created) ──[payment.captured / order.paid]──> (captured)
      │                                              │
      └──[payment.failed]──> (failed)                └──[captured-after-expiry sold out]──> (refunded_full)
```

---

## 4. Transaction Boundaries & Concurrency Design

1. **Create Hold + Order (`POST /bookings`)**
   - Auth: customer (or any authenticated user; `Idempotency-Key` header supported).
   - Step 1 (if `Idempotency-Key` provided): check existing `booking_groups` for `(user_id, idempotency_key)` + its `booking` + `payment`. If found, return the existing response immediately (no duplicate hold/order).
   - Step 2 (**DB Transaction T1**):
     - Look up trip (`status = 'scheduled'`, `departs_at > now()`) + route stops (`boardingStopId` seq < `alightingStopId` seq) + `route_stop_fares` + operator (`min_fare_paise`, `refund_policy_id`, `commission_bps`, `gateway_fee_bearer`).
     - Compute `unitFarePaise = Math.max(pairFare ?? trip.fare_paise, effectiveMinFarePaise)` and `totalPaise = unitFarePaise * seatsCount`. Never read amounts from client!
     - Snapshot operator's default `refund_policies.rules` (or `[{ minHoursBefore: 0, refundPercent: 0 }]`).
     - **Atomic seat reservation:**
       `UPDATE trips SET seats_available = seats_available - $seatsCount, updated_at = now() WHERE id = $tripId AND status = 'scheduled' AND departs_at > now() AND seats_available >= $seatsCount RETURNING seats_available`
       If 0 rows updated → rollback & throw `409 SEATS_UNAVAILABLE`.
     - Insert `booking_groups` (`held`), `bookings` (`held`, `hold_expires_at = now + HOLD_MINUTES * 60s`).
   - Step 3 (**External HTTP outside DB lock**):
     - Call `RazorpayClient.createOrder({ amountPaise: totalPaise, currency: 'INR', receipt: bookingGroup.id, notes: { bookingGroupId, tripId } })`.
     - If Razorpay call throws: **DB Transaction T2-fail** releases seats (`seats_available = seats_available + seatsCount`) and marks group/booking `failed`, broadcasts `seats:update`, and returns `502 PAYMENT_PROVIDER_ERROR`.
   - Step 4 (**DB Transaction T2**):
     - Insert `payments` (`status: 'created'`, `razorpay_order_id`, `amount_paise: totalPaise`) and update `booking_groups` + `bookings` to `pending_payment`.
     - Broadcast `seats:update` `{ tripId, seatsAvailable }` on Socket.io room `trip:{tripId}`.
     - Return `{ bookingGroupId, booking, razorpayOrder: { id, amountPaise, currency, keyId } }`.

2. **Webhook Handler (`POST /payments/webhook/razorpay`)**
   - Configured with Fastify raw-body parser (`Buffer` preserved on this route only) so `X-Razorpay-Signature` is verified against exact raw bytes using HMAC-SHA256 + `crypto.timingSafeEqual`. Invalid/missing signature → `401 UNAUTHORIZED` immediately.
   - Read `X-Razorpay-Event-Id` header (fallback to deterministic event key if absent in local synthetic payloads, though required in standard Razorpay webhooks).
   - **DB Transaction T-wh:**
     - Insert into `webhook_events (provider='razorpay', event_id, event_type, payload, status='received') ON CONFLICT (provider, event_id) DO NOTHING RETURNING id`.
     - If 0 rows returned → duplicate webhook delivery → commit & return `200 { status: 'duplicate' }`.
     - Handle `payment.captured` and `order.paid` via shared `processCapturedPayment(...)`:
       - Lock `payments` row (`FOR UPDATE`) by `razorpay_order_id`.
       - Verify `paymentEntity.amount === Number(payment.amount_paise)`. On mismatch → mark webhook `failed`, log alert, do NOT confirm!
       - If `payment.status === 'captured'` (e.g. both `payment.captured` and `order.paid` arrived for same payment): mark webhook `processed` (no-op, no duplicate ledger rows!).
       - Lock `bookings` (`FOR UPDATE`) for `group_id`.
       - Extract `gatewayFeePaise = (entity.fee ?? 0)` (note Razorpay `fee` already includes GST or `fee` + `tax` — see Razorpay payload: `fee` is total fee including GST in Razorpay; we store `gateway_fee_paise = entity.fee` and `gateway_tax_paise = entity.tax`, and if `entity.fee == null` we call `razorpayClient.fetchPayment(entity.id)` before the lock or record `TODO(human)`).
       - **Case A (Normal):** booking is `held` or `pending_payment` and `hold_expires_at > now`:
         - Update `payments` (`captured`, `razorpay_payment_id`, `method`, `fee`, `tax`, `raw`).
         - Update `booking_groups` & `bookings` → `confirmed`.
         - Write append-only `ledger_entries` in the **same transaction**:
           - `booking_revenue`: `+amount_paise`
           - `platform_commission`: `-Math.floor(amount_paise * operator.commission_bps / 10000)`
           - `gateway_fee`: if `operator.gateway_fee_bearer === 'operator'`, `-gateway_fee_paise`; if `'platform'` (our CP0 default) or `'customer'`, `0` deducted from operator (store actual `gatewayFeePaise` and `bearer` in `meta`).
       - **Case B (Captured after hold expiry):** booking is `expired` (or `hold_expires_at <= now` while still `pending_payment`? Wait: if still `pending_payment` and seats were NOT returned yet, seats are STILL held for this booking, so just confirm! Only if `expire-holds` already ran and marked it `expired` + returned seats do we need re-reservation!):
         - Attempt atomic re-reserve: `UPDATE trips SET seats_available = seats_available - $n WHERE id = $tripId AND status = 'scheduled' AND departs_at > now() AND seats_available >= $n RETURNING seats_available`.
         - If re-reserve succeeds: mark `payments` `captured`, `bookings`/`booking_groups` `confirmed`, write ledger entries, broadcast `seats:update`.
         - If re-reserve fails (0 rows — sold out or departed): mark `payments` `captured` temporarily then trigger **auto-refund in full** (`refunded_full`) via Razorpay Refunds API outside DB lock (and record `auto_refund_required` / `payments.status = 'refunded_full'`; note `TODO(human)` if `refunds` table doesn't exist until Phase 4 — wait: we can store auto-refund reference in `payments.raw` & `audit_log` in Phase 3, and in Phase 4 link to `refunds`!).
     - Handle `payment.failed` via shared `processFailedPayment(...)`:
       - Lock `payments` (`FOR UPDATE`). If already `captured` or `refunded_full` (out-of-order late `payment.failed` after `payment.captured`!), **ignore** and keep `confirmed`!
       - If `created`, mark `payments` → `failed`; for any `held`/`pending_payment` bookings in `group_id`, mark `failed` and return seats (`seats_available = seats_available + seats_count`) in the same transaction; broadcast `seats:update`.
     - Mark `webhook_events.status = 'processed'`, `processed_at = now()`.

3. **Background Jobs**
   - `expire-holds` (every 60s): finds `bookings` where `status IN ('held', 'pending_payment') AND hold_expires_at <= now()`, locks rows `FOR UPDATE SKIP LOCKED`, marks `expired` + updates `booking_groups`, returns `seats_available` in the **same transaction**, broadcasts `seats:update`.
   - `reconcile-payments` (hourly): finds `payments` in `created` older than `HOLD_MINUTES + 2` min, calls `razorpayClient.fetchOrderPayments(razorpay_order_id)`, and applies the **exact same** `processCapturedPayment` / `processFailedPayment` transition functions!

4. **Customer API & Socket.io & Web UI**
   - `POST /bookings`, `GET /bookings/:id`, `GET /me/bookings` (authenticated customer or owner).
   - Note: `GET /payments/config` or order response returns public `razorpayKeyId` (never `keySecret`!).
   - Socket.io server attached to Fastify HTTP server: room `trip:{tripId}`, public join allowed for `seats:update` `{ tripId, seatsAvailable }`.
   - Customer web UI (`apps/web`):
     - Trip search results link to `/trips/:id` (live Socket.io `seats:update` count, boarding/alighting stop selectors showing dynamic stop-to-stop fare `>= ₹100`, seat count, passenger name/phone + inline OTP verification if not logged in, book & open Razorpay Checkout modal/resumable order, success/failure view + `/my-bookings` tickets list).

---

## 5. Tests Planned (Phase 3 Gate)

1. **Concurrency (real Postgres, run 10x / 20x consecutive per gate):** 50 parallel `POST /bookings` requests for the last 3 seats → exactly 3 succeed (1 seat each), 47 fail cleanly (`409 SEATS_UNAVAILABLE`), `trips.seats_available = 0`, never negative.
2. **Hold expiry & payment failure:** each returns seats exactly once (running `expire-holds` twice or `payment.failed` twice never double-increments seats).
3. **Webhook security & idempotency:** invalid signature rejected (`401`); duplicate `X-Razorpay-Event-Id` processed once (single ledger set); out-of-order `payment.failed` after `payment.captured` leaves booking `confirmed`; both `payment.captured` and `order.paid` leave consistent single confirmation.
4. **Captured-after-expiry:** seats still available → re-reserves & confirms; seats sold out → auto-refunds in full via Razorpay Refunds API mock.
5. **Amount tampering & mismatch:** client-supplied amount ignored; webhook with mismatched `amount` rejected and never confirms booking.
6. **Ledger atomicity & append-only:** forced mid-transaction failure leaves zero partial rows; SQL `UPDATE`/`DELETE` on `ledger_entries` rejected by DB trigger.
7. **Idempotency-Key replay:** repeated `POST /bookings` with same `Idempotency-Key` returns same booking/order without deducting extra seats.
8. **Reconciliation job:** fixes a missed webhook when `payments` is stuck in `created` and Razorpay reports `captured`.
9. **Optional live Razorpay test-mode test:** skipped automatically in CI/local when `RAZORPAY_KEY_ID` is placeholder/empty.

---

## 6. TODO(human) Flags

- **GST / TDS on platform commission & gateway fee:** Confirm with CA whether `platform_commission` (10% default) attracts 18% GST and whether Section 194-O / TCS applies to operator payouts (Phase 9).
- **Commission on auto-refunds / cancellations:** Confirm whether gateway fee on captured-after-expiry auto-refund is borne by platform (current CP0 default: `platform`).
