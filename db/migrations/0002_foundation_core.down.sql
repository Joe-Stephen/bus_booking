-- Rollback Phase 1: Foundation core schema

DROP TABLE IF EXISTS audit_log;
DROP TABLE IF EXISTS device_tokens;
DROP TABLE IF EXISTS refresh_tokens;
DROP TABLE IF EXISTS otp_requests;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS operators;

