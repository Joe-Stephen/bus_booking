-- Rollback Phase 5: QR tokens and ticket token hash

DROP INDEX IF EXISTS idx_bookings_active_holds_ip;
DROP INDEX IF EXISTS uq_bookings_ticket_token_hash;
ALTER TABLE bookings
  DROP COLUMN IF EXISTS created_ip,
  DROP COLUMN IF EXISTS ticket_token_hash;

DROP TABLE IF EXISTS qr_tokens;

