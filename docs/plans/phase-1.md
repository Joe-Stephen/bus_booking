# Phase 1 Plan — Foundation: Schema Core, Auth, Roles, Audit

## Goal

Implement the foundational database schema (`operators`, `users`, `otp_requests`, `refresh_tokens`, `device_tokens`, `audit_log`), centralized typed error handling, Zod validation, PII-masked structured logging, customer phone OTP auth, staff/driver password + refresh-rotation auth, deny-by-default RBAC, super-admin operator creation, and audit logging.

## Database Migrations (`0002_foundation_core`)

- `operators`: `id`, `name`, `slug` (unique), `status`, `commission_bps` (default 1000), `payout_frequency` (default `weekly`), `payout_day`, `payout_account_ref`, `gateway_fee_bearer` (default `platform`), `min_fare_paise` (default 10000), `created_at`, `updated_at`
- `users`: `id`, `phone` (unique), `name`, `email`, `password_hash`, `role`, `operator_id` (nullable FK with role-based CHECK), `status`, `created_at`, `updated_at`
- `otp_requests`: `id`, `phone`, `code_hash`, `purpose`, `request_ip`, `expires_at`, `attempts`, `max_attempts`, `status`, `created_at` + rate-limit indexes
- `refresh_tokens`: `id`, `user_id` FK, `family_id`, `token_hash` (unique), `expires_at`, `revoked_at`, `replaced_by_id`, `created_at`
- `device_tokens`: `id`, `user_id` FK, `token` (unique), `platform`, `last_seen_at`, `created_at`
- `audit_log`: `id`, `actor_user_id` FK, `action`, `entity`, `entity_id`, `meta` JSONB, `created_at`

## Endpoints

- `POST /auth/otp/request` — public, IP + phone cooldown + hourly rate limits, hashes OTP with HMAC-SHA256, dispatches via `SmsProvider` (`DevConsoleSmsProvider` in dev, `TwilioSmsProvider` foundation when configured)
- `POST /auth/otp/verify` — public, IP rate-limited, verifies OTP in constant time, enforces max attempts/expiry, upserts customer, issues short-lived HS256 JWT + `httpOnly` refresh token cookie
- `POST /auth/login` — public, rate-limited, staff/driver/super_admin login with `scrypt` password verification, issues access JWT + `httpOnly` refresh cookie
- `POST /auth/refresh` — rotates refresh token within `family_id`; detects and revokes entire family on reuse of a revoked token
- `POST /auth/logout` — revokes current refresh token and clears cookie
- `GET /auth/me` — authenticated (any role), returns current user profile
- `POST /admin/operators` — `super_admin` only; creates operator + initial `operator_admin` atomically + writes `audit_log`
- `GET /admin/operators` — `super_admin` only; paginated list
- `GET /admin/audit-log` — `super_admin` only; paginated audit log
- `GET /operator/me` — `operator_admin` or `driver` only; derives `operator_id` strictly from authenticated user

## Risks & Mitigations

- **Refresh token replay:** Store SHA-256 hash of refresh tokens with `family_id` and `revoked_at`; presenting a previously rotated/revoked token revokes the entire `family_id` in one transaction.
- **OTP brute force / SMS abuse:** Hash OTPs with HMAC-SHA256 + per-request salt, cap attempts (`max_attempts = 5`), enforce 60 s resend cooldown and hourly per-phone cap + per-IP rate limiting.
- **PII / secret leakage in logs:** Add `maskPhone`, `maskEmail`, `maskToken` helpers and Pino log redaction; `DevConsoleSmsProvider` logs masked phone and prints dev OTP only when `NODE_ENV === 'development'`.
- **Cross-tenant leakage:** `requireOperatorScope(user)` derives `operator_id` exclusively from the authenticated user record in DB, never from request parameters.

## Tests Planned

1. Unit: PII masking (`maskPhone`, `maskEmail`, `maskToken`), password `scrypt` hashing/verification, OTP HMAC hashing/verification, HS256 JWT sign/verify, Twilio/console SMS adapters.
2. Integration (real Postgres):
   - OTP flow: request, cooldown rejection, hourly rate limit, IP rate limit, wrong code increments attempts & locks, expired code rejected, successful verify creates customer & issues tokens, raw OTP never stored in DB.
   - Staff/driver login & refresh: valid login, bad password rejected, disabled user rejected, refresh rotation succeeds, reuse of rotated refresh token revokes family & rejects, logout revokes token, raw password never stored in DB.
   - Table-driven RBAC matrix: every role (`unauthenticated`, `customer`, `driver`, `operator_admin`, `super_admin`) tested against every protected route.
   - Cross-operator isolation: Operator A admin cannot see Operator B's data (`requireOperatorScope` ignores any client-supplied operator header/query).
   - Error handler leaks nothing (no stack trace or SQL error text).
