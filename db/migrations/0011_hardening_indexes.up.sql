CREATE INDEX idx_ledger_entries_payment_id
  ON ledger_entries (payment_id)
  WHERE payment_id IS NOT NULL;

CREATE INDEX idx_ledger_entries_refund_id
  ON ledger_entries (refund_id)
  WHERE refund_id IS NOT NULL;

CREATE INDEX idx_booking_groups_user_created
  ON booking_groups (user_id, created_at DESC);

CREATE INDEX idx_trips_scheduled_departs
  ON trips (departs_at, service_date)
  WHERE status = 'scheduled';

