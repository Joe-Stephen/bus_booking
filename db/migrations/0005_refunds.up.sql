-- Phase 4: Refunds table and ledger FK

CREATE TABLE refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL UNIQUE REFERENCES bookings(id),
  payment_id UUID NOT NULL REFERENCES payments(id),
  razorpay_refund_id TEXT UNIQUE,
  amount_paise BIGINT NOT NULL CHECK (amount_paise >= 0),
  percent_applied SMALLINT NOT NULL CHECK (percent_applied BETWEEN 0 AND 100),
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'processed', 'failed')),
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_refunds_payment_id ON refunds (payment_id);
CREATE INDEX idx_refunds_pending_retry
  ON refunds (status, attempts, created_at)
  WHERE status IN ('pending', 'failed') AND razorpay_refund_id IS NULL AND amount_paise > 0;

ALTER TABLE ledger_entries
  ADD CONSTRAINT fk_ledger_entries_refund
  FOREIGN KEY (refund_id) REFERENCES refunds(id);

