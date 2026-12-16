# Phase 6 Plan — Notifications

## Scope & Goals

1. Postgres-backed notification queue (`notifications`) with `dedupe_key UNIQUE`, exponential backoff retries, and `dead_letter` state after `max_attempts`.
2. Device token registration (`POST /devices` + invalid token cleanup on `UNREGISTERED` / `410` push responses) and minimal user preferences (`GET/PUT /me/notification-preferences`).
3. Channel interfaces (`PushProvider`, `EmailProvider`, reuse `SmsProvider`):
   - Push: FCM HTTP v1 / Web Push VAPID adapter (activated via `FCM_CREDENTIALS` / `VAPID_*`) + dev console adapter.
   - Email: dev console adapter + optional HTTP webhook adapter (`EMAIL_PROVIDER=console|webhook`).
   - SMS: existing `SmsProvider` used strictly for OTP (`AuthService`) and `booking_confirmed` confirmations only.
4. Templates keyed by `template_key` + `locale` (`en` fallback ready for `ml` / `hi`).
5. Triggers: `booking_confirmed`, `payment_failed`, `refund_processed`, `trip_cancelled`, `trip_reminder` (configurable `TRIP_REMINDER_HOURS_BEFORE`, default `2`), plus hooks for `trip_started` / `trip_ended` (used in Phase 8).
6. PWA UX: service worker `push` handler, sensible post-confirmation push permission card, iOS Add-to-Home-Screen guidance, and user notification preferences UI.
