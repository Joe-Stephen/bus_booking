-- Phase 5: Revocable signed QR tokens, ticket token hash lookup, and hoarding IP tracking

CREATE TABLE qr_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id),
  target_type TEXT NOT NULL CHECK (target_type IN ('bus', 'route')),
  bus_id UUID REFERENCES buses(id),
  route_id UUID REFERENCES routes(id),
  token_hash TEXT NOT NULL UNIQUE,
  token_value TEXT,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (target_type = 'bus' AND bus_id IS NOT NULL AND route_id IS NULL)
    OR (target_type = 'route' AND route_id IS NOT NULL AND bus_id IS NULL)
  )
);

CREATE UNIQUE INDEX uq_qr_tokens_active_bus
  ON qr_tokens (bus_id)
  WHERE bus_id IS NOT NULL AND revoked_at IS NULL;

CREATE UNIQUE INDEX uq_qr_tokens_active_route
  ON qr_tokens (route_id)
  WHERE route_id IS NOT NULL AND revoked_at IS NULL;

CREATE INDEX idx_qr_tokens_operator ON qr_tokens (operator_id, created_at DESC);

ALTER TABLE bookings
  ADD COLUMN ticket_token_hash TEXT,
  ADD COLUMN created_ip TEXT;

-- Backfill SHA-256 hex digest using pgcrypto? No, use built-in sha256(bytea) available in PostgreSQL 11+!
UPDATE bookings
  SET ticket_token_hash = encode(sha256(convert_to(ticket_token, 'UTF8')), 'hex')
  WHERE ticket_token_hash IS NULL;

ALTER TABLE bookings
  ALTER COLUMN ticket_token_hash SET NOT NULL;

CREATE UNIQUE INDEX uq_bookings_ticket_token_hash ON bookings (ticket_token_hash);
CREATE INDEX idx_bookings_active_holds_ip
  ON bookings (created_ip, hold_expires_at)
  WHERE created_ip IS NOT NULL AND status IN ('held', 'pending_payment');
