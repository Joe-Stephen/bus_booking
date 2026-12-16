-- Rollback Phase 2: Operator setup schema

DROP TABLE IF EXISTS trips;
DROP TABLE IF EXISTS schedules;
DROP TABLE IF EXISTS driver_assignments;
DROP TABLE IF EXISTS buses;
DROP TABLE IF EXISTS route_stop_fares;
DROP TABLE IF EXISTS route_stops;
DROP TABLE IF EXISTS routes;
DROP TABLE IF EXISTS stops;
ALTER TABLE operators DROP COLUMN IF EXISTS refund_policy_id;
DROP TABLE IF EXISTS refund_policies;

