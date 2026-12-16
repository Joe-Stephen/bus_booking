ALTER TABLE booking_groups
  DROP CONSTRAINT IF EXISTS booking_groups_status_check;

ALTER TABLE booking_groups
  ADD CONSTRAINT booking_groups_status_check CHECK (
    status IN ('held', 'pending_payment', 'confirmed', 'expired', 'failed', 'cancelled')
  );

