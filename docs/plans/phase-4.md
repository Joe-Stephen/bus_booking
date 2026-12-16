# Phase 4 Plan — Cancellation and Refunds

## Goal

Support time-tiered customer/admin booking cancellation with snapshot-based integer-paise refunds, Razorpay Refunds API + webhook (`refund.processed` / `refund.failed`) handling, automatic refund retries, operator-initiated trip cancellations with 100% refunds, proportional commission reversal in the append-only ledger, refund preview UI, and operator trip-cancel UI.

## Migration (`0005_refunds`)

- `refunds`: `id UUID PK`, `booking_id UUID NOT NULL UNIQUE REFERENCES bookings(id)`, `payment_id UUID NOT NULL REFERENCES payments(id)`, `razorpay_refund_id TEXT UNIQUE`, `amount_paise BIGINT NOT NULL CHECK (amount_paise >= 0)`, `percent_applied SMALLINT NOT NULL CHECK (percent_applied BETWEEN 0 AND 100)`, `reason TEXT NOT NULL`, `status TEXT NOT NULL CHECK (status IN ('pending', 'processed', 'failed'))`, `attempts SMALLINT NOT NULL DEFAULT 0`, `last_error TEXT`, `idempotency_key TEXT`, `created_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ`
- `ALTER TABLE ledger_entries ADD CONSTRAINT fk_ledger_entries_refund FOREIGN KEY (refund_id) REFERENCES refunds(id)`

## Pure Math (`@bus-booking/shared`)

- `calculateRefund(snapshot, departsAt, now, amountPaise)`:
  - Uses exact millisecond comparison `diffMs = departsAt.getTime() - now.getTime()`.
  - Exact boundary (`diffMs >= minHoursBefore * 3_600_000`) qualifies for the higher refund tier (CP0 #4).
  - Floors refund amount to integer paisa: `Math.floor((amountPaise * percentApplied) / 100)` (CP0 #4).

## Endpoints

- `GET /bookings/:id/refund-preview` — authorized for booking owner, `ticket_token` holder, same-operator `operator_admin`, or `super_admin`.
- `POST /bookings/:id/cancel` — whole-booking cancellation of `confirmed` bookings before `departs_at`; idempotent via `Idempotency-Key` and `UNIQUE (booking_id)` on `refunds`; atomically marks `cancelled`, returns seats, creates `refunds` row, writes ledger entries (`refund` + proportional `platform_commission` reversal), and calls Razorpay Refunds API outside lock.
- `POST /operator/trips/:id/cancel` — `operator_admin` (own operator only); cancels trip, expires pending holds, cancels all `confirmed` bookings with 100% refunds, writes ledger entries, triggers notification hook, and dispatches Razorpay refunds (with retry job fallback).
- `POST /payments/webhook/razorpay` — extended to handle `refund.processed` and `refund.failed` idempotently.

## Background Job

- `retry-failed-refunds`: retries `refunds` with `amount_paise > 0`, `razorpay_refund_id IS NULL`, `status IN ('pending', 'failed')`, `attempts < 5`.

## Tests Planned

- Unit: exhaustive `calculateRefund` table tests (every tier, exact boundary ms, 1 ms before/after, 0%, 100%, odd paise rounding).
- Integration (real Postgres):
  - Concurrent / double cancel (run **10 consecutive times**) produces exactly 1 refund and returns seats once.
  - Cancel after departure rejected; unauthorized / cross-operator cancel rejected (`404`).
  - Policy snapshot preserved even after operator changes default policy.
  - Operator trip cancel refunds all confirmed bookings 100% once, handles partial Razorpay API failures via retry job, reconciles per-booking ledger to zero net revenue/commission.
  - `refund.processed` & `refund.failed` webhooks update `refunds` and `payments.status` idempotently.
