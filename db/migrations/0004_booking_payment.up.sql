-- Phase 3: Booking, holds, Razorpay payments, webhook deduplication, append-only ledger

CREATE TABLE booking_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('single', 'recurring')),
  total_paise BIGINT NOT NULL CHECK (total_paise > 0),
  status TEXT NOT NULL CHECK (
    status IN ('held', 'pending_payment', 'confirmed', 'expired', 'failed', 'cancelled')
  ),
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_booking_groups_user_idempotency
  ON booking_groups (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES booking_groups(id),
  operator_id UUID NOT NULL REFERENCES operators(id),
  trip_id UUID NOT NULL REFERENCES trips(id),
  boarding_stop_id UUID NOT NULL REFERENCES stops(id),
  alighting_stop_id UUID NOT NULL REFERENCES stops(id),
  passenger_name TEXT NOT NULL,
  passenger_phone TEXT NOT NULL,
  seats_count INTEGER NOT NULL CHECK (seats_count > 0 AND seats_count <= 20),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  status TEXT NOT NULL CHECK (
    status IN (
      'held',
      'pending_payment',
      'confirmed',
      'completed',
      'cancelled',
      'no_show',
      'expired',
      'failed'
    )
  ),
  hold_expires_at TIMESTAMPTZ NOT NULL,
  refund_policy_snapshot JSONB NOT NULL,
  ticket_code TEXT NOT NULL UNIQUE,
  ticket_token TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (boarding_stop_id <> alighting_stop_id)
);

CREATE INDEX idx_bookings_trip_status ON bookings (trip_id, status);
CREATE INDEX idx_bookings_group_id ON bookings (group_id);
CREATE INDEX idx_bookings_operator_created ON bookings (operator_id, created_at DESC);
CREATE INDEX idx_bookings_hold_expires
  ON bookings (hold_expires_at)
  WHERE status IN ('held', 'pending_payment');

CREATE TABLE payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES booking_groups(id),
  provider TEXT NOT NULL DEFAULT 'razorpay',
  razorpay_order_id TEXT NOT NULL UNIQUE,
  razorpay_payment_id TEXT UNIQUE,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  gateway_fee_paise BIGINT CHECK (gateway_fee_paise IS NULL OR gateway_fee_paise >= 0),
  gateway_tax_paise BIGINT CHECK (gateway_tax_paise IS NULL OR gateway_tax_paise >= 0),
  status TEXT NOT NULL CHECK (
    status IN ('created', 'captured', 'failed', 'refunded_partial', 'refunded_full')
  ),
  method TEXT,
  raw JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_payments_group_id ON payments (group_id);
CREATE INDEX idx_payments_status_created ON payments (status, created_at);

CREATE TABLE webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ,
  status TEXT NOT NULL CHECK (status IN ('received', 'processed', 'ignored', 'failed')),
  error_message TEXT,
  UNIQUE (provider, event_id)
);

CREATE TABLE ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id),
  booking_id UUID REFERENCES bookings(id),
  payment_id UUID REFERENCES payments(id),
  refund_id UUID,
  payout_id UUID,
  entry_type TEXT NOT NULL CHECK (
    entry_type IN (
      'booking_revenue',
      'gateway_fee',
      'platform_commission',
      'refund',
      'refund_fee_adjustment',
      'payout'
    )
  ),
  amount_paise BIGINT NOT NULL,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_ledger_entries_operator_created ON ledger_entries (operator_id, created_at DESC);
CREATE INDEX idx_ledger_entries_booking_id ON ledger_entries (booking_id);

CREATE OR REPLACE FUNCTION prevent_ledger_entries_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only: % is forbidden', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_ledger_entries_append_only
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW
  EXECUTE FUNCTION prevent_ledger_entries_mutation();

