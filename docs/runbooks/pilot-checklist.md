# First-Operator Pilot Checklist & Rollback Plan

## 1. Pre-Pilot Infrastructure Verification (Human + Ops)

- [ ] Provision HTTPS domain & TLS certificate (Web Push + browser geolocation require HTTPS).
- [ ] Populate production `.env` secrets (DB password, 64-char `JWT_SECRET`, `TWILIO_*`, `FCM_CREDENTIALS` / `VAPID_*`, `ROUTING_API_KEY`, `ERROR_TRACKING_WEBHOOK_URL`).
- [ ] Start stack via `docker compose -f docker-compose.prod.yml up -d --build` and verify `GET /ready` returns `200 { status: "ready" }`.
- [ ] Seed initial super-admin with strong password via `pnpm --filter @bus-booking/api seed:admin`.
- [ ] Verify automated cron backup (`scripts/backup-db.sh`) & run `scripts/restore-drill.sh` once on staging.

## 2. First Operator Onboarding (Test Mode First)

- [ ] Super-admin creates operator in `/admin` (`commission_bps`, `gateway_fee_bearer`, `min_fare_paise`, `payout_frequency`, `payout_day`, bank account ref).
- [ ] Operator logs into `/operator`:
  - [ ] Create stops (with accurate GPS coordinates), route, stop-to-stop fares (>= ₹100 min fare), bus, driver login, driver assignment, and refund policy tiers.
  - [ ] Create active schedule and generate trips (`POST /operator/trips/generate`).
  - [ ] Print QR booking sticker/poster from **QR Codes & Verify** tab (`SVG` / print).
- [ ] Phone GPS & QR physical field check (carries forward remaining `UNVERIFIED` items):
  - [ ] Scan printed QR poster on Android/iOS camera; verify 3G load & guest OTP checkout.
  - [ ] Run driver phone logged into `/driver` along route segment; verify `WakeLock`, screen-off reconnect flush, mobile-data handoff, and MapLibre OpenFreeMap tiles + attribution on `/track/:tripId`.

## 3. Switching Razorpay to Live Mode (EXPLICIT APPROVAL REQUIRED)

**CRITICAL:** Keep `RAZORPAY_KEY_ID=rzp_test_*` until you give explicit written approval to go live.

- [ ] Replace `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` with live keys in `.env` (never in code).
- [ ] Configure Razorpay Live Webhooks pointing to `https://<domain>/api/payments/webhook/razorpay` subscribed to:
      `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`, `refund.failed`.
- [ ] Complete **1 real ₹100 pilot booking** on a test schedule -> confirm webhook `200` + ticket `/t/:ticketToken` -> perform 1 customer/operator cancel -> confirm Razorpay live refund + ledger zero check -> run `GET /admin/integrity` (`clean: true`) and `GET /admin/reconciliation` (`mismatchCount: 0`).

## 4. Rollback Plan

If an issue occurs during rollout:

1. **Pause new bookings / traffic:** Scale web/API down or flip load balancer to maintenance page; in Razorpay Dashboard, pause webhook retries or leave webhook endpoint up only if healthy.
2. **Application rollback:**
   ```bash
   git checkout <previous-known-good-tag>   # e.g. phase-9-done or previous release image tag
   docker compose -f docker-compose.prod.yml up -d --build
   ```
3. **Database migration rollback (ONLY if last migration has safe down script and zero dependent live writes):**
   ```bash
   docker compose -f docker-compose.prod.yml exec api node db/dist/migrate.js down
   ```
4. **Catastrophic data recovery:** Stop `api`, restore latest verified `.dump.gz` via `pg_restore` into fresh DB, inspect `GET /admin/integrity` and `GET /admin/reconciliation`, then restart `api`.
