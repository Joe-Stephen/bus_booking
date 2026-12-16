-- Phase 9: Operator payouts and immutable ledger-to-payout links

CREATE TABLE payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  gross_paise BIGINT NOT NULL DEFAULT 0,
  refunds_paise BIGINT NOT NULL DEFAULT 0,
  commission_paise BIGINT NOT NULL DEFAULT 0,
  gateway_fee_paise BIGINT NOT NULL DEFAULT 0,
  carry_forward_in_paise BIGINT NOT NULL DEFAULT 0,
  net_paise BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'paid', 'failed')),
  bank_reference TEXT,
  failure_reason TEXT,
  carried_forward_to_payout_id UUID REFERENCES payouts(id),
  approved_by_user_id UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  paid_by_user_id UUID REFERENCES users(id),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start),
  UNIQUE (operator_id, period_start, period_end)
);

CREATE INDEX idx_payouts_operator_created ON payouts (operator_id, created_at DESC);
CREATE INDEX idx_payouts_status_created ON payouts (status, created_at DESC);

CREATE TABLE payout_ledger_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payout_id UUID NOT NULL REFERENCES payouts(id),
  ledger_entry_id UUID NOT NULL UNIQUE REFERENCES ledger_entries(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_payout_ledger_links_payout ON payout_ledger_links (payout_id);

