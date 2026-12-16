-- Phase 7: Support partially_cancelled status for recurring booking_groups

ALTER TABLE booking_groups
  DROP CONSTRAINT IF EXISTS booking_groups_status_check;

ALTER TABLE booking_groups
  ADD CONSTRAINT booking_groups_status_check CHECK (
    status IN (
      'held',
      'pending_payment',
      'confirmed',
      'partially_cancelled',
      'expired',
      'failed',
      'cancelled'
    )
  );

