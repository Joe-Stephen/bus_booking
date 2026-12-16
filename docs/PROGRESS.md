# PROGRESS

## Current

- Phase: 8 - Live tracking
- Branch: phase-7-recurring-booking -> merging to main (tag phase-7-done)
- Last updated: 2026-12-16
- Next action: Create branch phase-8-live-tracking, write /docs/plans/phase-8.md, and implement GPS tracking & OpenFreeMap MapView

## Phase status

| Phase | Name                     | Status (TODO / IN_PROGRESS / DONE / BLOCKED) | Tag          | Gate evidence (commands + results)                                                                                                                                                                                                                                                                                  |
| ----- | ------------------------ | -------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | Setup and tooling        | DONE                                         | phase-0-done | `pnpm lint` PASS; `pnpm typecheck` PASS; `pnpm build` PASS; `pnpm test` PASS (shared 2/2, api 7/7, web 1/1); `pnpm db:migrate`/`rollback`/`reset` PASS; `pnpm test:integration` PASS (api 2/2 on Postgres 19); `curl http://127.0.0.1:3000/health` 200 OK                                                           |
| 1     | Foundation               | DONE                                         | phase-1-done | `pnpm lint` PASS; `pnpm typecheck` PASS; `pnpm build` PASS; `pnpm test` PASS (shared 3/3, api 16/16, web 1/1); `pnpm test:integration` PASS (5/5 on Postgres 19); curl walkthrough + DB hash check PASS                                                                                                             |
| 2     | Operator setup           | DONE                                         | phase-2-done | `pnpm lint` PASS; `pnpm typecheck` PASS; `pnpm build` PASS; `pnpm test` PASS (shared 4/4, api 18/18, web 2/2); `pnpm test:integration` PASS (8/8 on Postgres 19); `seed:demo` idempotent (60 trips, 6 stop-fares); `GET /trips` verified                                                                            |
| 3     | Booking and payment      | DONE                                         | phase-3-done | `pnpm lint`/`typecheck`/`build` PASS; `pnpm test` PASS (27/27); `pnpm test:integration` PASS (14/14 including live Razorpay test-mode order); 20/20 consecutive concurrency runs PASS                                                                                                                               |
| 4     | Cancellation and refunds | DONE                                         | phase-4-done | `pnpm lint`/`typecheck`/`build` PASS; `pnpm test` PASS (28/28, exhaustive `calculateRefund` boundaries); `pnpm test:integration` PASS (17/17); 10/10 concurrent-cancel runs PASS                                                                                                                                    |
| 5     | Appless QR booking       | DONE                                         | phase-5-done | `pnpm lint`/`typecheck`/`build` PASS; `pnpm test` PASS (31/31: shared 5/5, api 19/19, web 7/7); `pnpm test:integration` PASS (20/20 on Postgres 19: signed QR rotation, guest OTP checkout, `/t/:ticketToken`, conductor verify, hoarding caps); `seed:demo` PASS                                                   |
| 6     | Notifications            | DONE                                         | phase-6-done | `pnpm lint`/`typecheck`/`build` PASS; `pnpm test` PASS (33/33: shared 5/5, api 21/21, web 7/7); `pnpm test:integration` PASS (22/22 on Postgres 19: duplicate-webhook dedupe, backoff -> `dead_letter`, invalid token cleanup, SMS OTP/confirmation guard, reminder job, failure isolation)                         |
| 7     | Recurring booking        | DONE                                         | phase-7-done | `pnpm lint`/`typecheck`/`build` PASS; `pnpm test` PASS (34/34: shared 5/5, api 21/21, web 8/8); `pnpm test:integration` PASS (25/25 on Postgres 19: preview, partial availability rollback, subset retry, expiry release, per-date tiered refunds + `partially_cancelled`); 10/10 overlapping concurrency runs PASS |
| 8     | Live tracking            | IN_PROGRESS                                  |              |                                                                                                                                                                                                                                                                                                                     |
| 9     | Payouts                  | TODO                                         |              |                                                                                                                                                                                                                                                                                                                     |
| 10    | Hardening and release    | TODO                                         |              |                                                                                                                                                                                                                                                                                                                     |

## Human checkpoints

| ID  | Status (PENDING / APPROVED) | Notes                                                                                                       |
| --- | --------------------------- | ----------------------------------------------------------------------------------------------------------- |
| CP0 | APPROVED                    | User approved CP0 decisions on 2026-12-16; logged in docs/decisions.md                                      |
| CP1 | APPROVED                    | Approved by user on 2026-12-16                                                                              |
| CP2 | APPROVED                    | Live Razorpay test-mode order verified (14/14 integration PASS); live webhook tunnel deferred until hosting |

## UNVERIFIED items (need human or environment)

- `docker compose up -d` against port 5432 — run `docker compose up -d` on a clean host where port 5432 is free (on this machine Windows PostgreSQL 19 occupies 5432, so real Postgres verification ran against an isolated local Postgres 19 cluster on port 55432) — blocks gate? N
- Interactive browser walkthrough of `/operator` dashboard UI — run `pnpm dev` and click through `/operator` on a mobile viewport (API endpoints, `vite build`, and SSR render were verified) — blocks gate? N
- Live Razorpay **test-mode** webhook tunnel walkthrough — once hosted, set `RAZORPAY_WEBHOOK_SECRET` in `.env`, configure Razorpay Test Webhooks (`payment.captured`, `order.paid`, `payment.failed`, `refund.processed`, `refund.failed`) to `/payments/webhook/razorpay`, and complete an end-to-end checkout & refund — blocks gate? N (deferred until hosting per user; live test-mode order creation verified)
- Mobile QR camera scan & 3G Lighthouse check on `/q/:qrToken` and `/t/:ticketToken` — scan printed SVG poster on a physical device once hosted — blocks gate? N (API endpoints, SVG QR generator unit tests, SSR render, and production bundle size `~109 KB` gzip verified)
- Live FCM / Web Push & iOS Home Screen PWA push delivery — set `FCM_CREDENTIALS` / `VAPID_*` keys and test browser/OS push delivery once HTTPS hosted — blocks gate? N (dev console/VAPID/FCM adapters, queue retries, invalid token removal, and SW push handler verified)

## TODO(human)

- GST / TDS treatment on `platform_commission` (10% default) and `gateway_fee` (`platform` default) — `docs/plans/phase-3.md` / `apps/api/src/modules/payments/service.ts` — CA/legal decision required before Phase 9 payout launch
- Whether platform commission should be reversed proportionally (current implementation) or retained on customer cancellations — `apps/api/src/modules/refunds/service.ts` — confirm with CA/business rules before Phase 9 payout launch

## Known issues / tech debt

- None yet

## Session log

- 2026-12-16 — Completed CP0 kickoff with user, created docs/decisions.md and docs/PROGRESS.md, updated docs/architecture.md with CP0 overrides.
- 2026-12-16 — Completed Phase 0 monorepo setup (Fastify API, Vite/React PWA shell, shared package, SQL migration runner, CI workflow, unit & integration tests against Postgres 19), verified `/health`, merged to `main` and tagged `phase-0-done`.
- 2026-12-16 — Completed Phase 1 foundation (`0002_foundation_core`, OTP + staff auth with refresh rotation & reuse detection, RBAC matrix, super-admin operator creation, audit log, PII masking, Twilio + dev console SMS adapters, seed script), verified curl walkthrough & DB hashes, merged to `main` and tagged `phase-1-done`.
- 2026-12-16 — Completed Phase 2 operator setup (`0003_operator_setup`, stops/routes/integrated stop-to-stop fares with configurable ₹100 min fare, buses, drivers & assignments, refund policies, schedules, edit-rule protection, 30-day IST trip generation, public `/trips`, demo seed, mobile-friendly `/operator` dashboard), merged to `main` and tagged `phase-2-done`.
- 2026-12-16 — Implemented Phase 3 booking/payment (`0004_booking_payment`, atomic holds, Razorpay client & raw-body signed webhook, append-only ledger trigger, hold-expiry & reconciliation jobs, Socket.io `seats:update`, customer booking/checkout UI); 20/20 concurrency runs passed; paused at CP2 for human Razorpay test-mode walkthrough.
- 2026-12-16 — Verified live Razorpay test-mode order creation (14/14 integration tests PASS) after user added test keys; webhook tunnel deferred until hosting; merged Phase 3 (`phase-3-done`) and started Phase 4 (`Cancellation and refunds`).
- 2026-12-16 — Completed Phase 4 cancellation/refunds (`0005_refunds`, `calculateRefund` exact boundary/floor math, booking cancel + preview, Razorpay Refunds API + retry job + `refund.processed`/`failed` webhooks, operator trip cancel 100% refunds, UI preview/cancel), 10/10 concurrent-cancel runs PASS, merged to `main` and tagged `phase-4-done`.
- 2026-12-16 — Completed Phase 5 appless QR booking (`0006_qr_booking`, HMAC-signed rotatable bus/route QR tokens, guest OTP `/q/:qrToken` checkout, opaque high-entropy `/t/:ticketToken` standalone passes, hoarding caps 3/user & 5/IP, pure-TS ISO 18004 SVG stickers & print posters, tenant-isolated conductor ticket verify), merged to `main` and tagged `phase-5-done`.
- 2026-12-16 — Completed Phase 6 notifications (`0007_notifications`, Postgres `notifications` queue + `notification_preferences`, FCM/Web Push/Email adapters + dev console adapters, strict SMS OTP/confirmation guard, duplicate-webhook dedupe, exponential backoff -> `dead_letter`, invalid device token removal, 2h trip reminder job, SW push & iOS PWA permission prompt), merged to `main` and tagged `phase-6-done`.
- 2026-12-16 — Completed Phase 7 recurring booking (`0008_recurring_booking`, `/bookings/recurring/preview`, deadlock-free `trip_id ASC` atomic all-or-nothing holds up to 31 dates, single Razorpay order, per-date cancellation at tier + `partially_cancelled` group derivation, `/booking-groups/:id` UI & date presets), 10/10 concurrency runs PASS, merged to `main` and tagged `phase-7-done`.
