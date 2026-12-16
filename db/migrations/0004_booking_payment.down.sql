-- Rollback Phase 3: Booking and payment schema

DROP TRIGGER IF EXISTS trg_ledger_entries_append_only ON ledger_entries;
DROP FUNCTION IF EXISTS prevent_ledger_entries_mutation();
DROP TABLE IF EXISTS ledger_entries;
DROP TABLE IF EXISTS webhook_events;
DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS bookings;
DROP TABLE IF EXISTS booking_groups;

