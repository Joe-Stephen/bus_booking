-- Rollback Phase 4: Refunds

ALTER TABLE ledger_entries DROP CONSTRAINT IF EXISTS fk_ledger_entries_refund;
DROP TABLE IF EXISTS refunds;

