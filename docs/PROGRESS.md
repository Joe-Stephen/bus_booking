# PROGRESS

## Current

- Phase: 3 - Booking and payment
- Branch: phase-3-booking-payment
- Last updated: 2026-12-16
- Next action: Implement Phase 3 schema, Razorpay integration, webhooks, ledger, jobs, and UI

## Phase status

| Phase | Name                     | Status (TODO / IN_PROGRESS / DONE / BLOCKED) | Tag          | Gate evidence (commands + results)                                                                                                                                                                                                                        |
| ----- | ------------------------ | -------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | Setup and tooling        | DONE                                         | phase-0-done | `pnpm lint` PASS; `pnpm typecheck` PASS; `pnpm build` PASS; `pnpm test` PASS (shared 2/2, api 7/7, web 1/1); `pnpm db:migrate`/`rollback`/`reset` PASS; `pnpm test:integration` PASS (api 2/2 on Postgres 19); `curl http://127.0.0.1:3000/health` 200 OK |
| 1     | Foundation               | DONE                                         | phase-1-done | `pnpm lint` PASS; `pnpm typecheck` PASS; `pnpm build` PASS; `pnpm test` PASS (shared 3/3, api 16/16, web 1/1); `pnpm test:integration` PASS (5/5 on Postgres 19); curl walkthrough + DB hash check PASS                                                   |
| 2     | Operator setup           | DONE                                         | phase-2-done | `pnpm lint` PASS; `pnpm typecheck` PASS; `pnpm build` PASS; `pnpm test` PASS (shared 4/4, api 18/18, web 2/2); `pnpm test:integration` PASS (8/8 on Postgres 19); `seed:demo` idempotent (60 trips, 6 stop-fares); `GET /trips` verified                  |
| 3     | Booking and payment      | IN_PROGRESS                                  |              | CP1 approved; implementing schema, Razorpay orders/webhooks, ledger, and tests                                                                                                                                                                            |
| 3     | Booking and payment      | IN_PROGRESS                                  |              | CP1 approved; implementing schema, Razorpay orders/webhooks, ledger, and tests                                                                                                                                                                            |
| 4     | Cancellation and refunds | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 5     | Appless QR booking       | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 6     | Notifications            | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 7     | Recurring booking        | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 8     | Live tracking            | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 9     | Payouts                  | TODO                                         |              |                                                                                                                                                                                                                                                           |
| 10    | Hardening and release    | TODO                                         |              |                                                                                                                                                                                                                                                           |

## Human checkpoints

| ID  | Status (PENDING / APPROVED) | Notes                                                                  |
| --- | --------------------------- | ---------------------------------------------------------------------- |
| CP0 | APPROVED                    | User approved CP0 decisions on 2026-12-16; logged in docs/decisions.md |
| CP1 | APPROVED                    | Approved by user on 2026-12-16                                         |
| CP2 | PENDING                     | Live Razorpay test-mode Checkout + webhook tunnel walkthrough by human |

## UNVERIFIED items (need human or environment)

- `docker compose up -d` against port 5432 — run `docker compose up -d` on a clean host where port 5432 is free (on this machine Windows PostgreSQL 19 occupies 5432, so real Postgres verification ran against an isolated local Postgres 19 cluster on port 55432) — blocks gate? N
- Interactive browser walkthrough of `/operator` dashboard UI — run `pnpm dev` and click through `/operator` on a mobile viewport (API endpoints, `vite build`, and SSR render were verified) — blocks gate? N
- Live Razorpay **test-mode** payment walkthrough (CP2) — set `RAZORPAY_KEY_ID` (`rzp_test_...`), `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` in `.env`, run `pnpm --filter @bus-booking/api seed:demo && pnpm dev`, expose port 3000 via a webhook tunnel (`ngrok http 3000` or `cloudflared tunnel --url http://localhost:3000`) pointed to `/payments/webhook/razorpay` in Razorpay Test Dashboard, complete a test checkout in `/trips/:id`, and confirm `bookings`, `payments`, `ledger_entries`, and `webhook_events` rows — blocks gate? Y (CP2)

## TODO(human)

- GST / TDS treatment on `platform_commission` (10% default) and `gateway_fee` (`platform` default) — `docs/plans/phase-3.md` / `apps/api/src/modules/payments/service.ts` — CA/legal decision required before Phase 9 payout launch

## Known issues / tech debt

- None yet

## Session log

- 2026-12-16 — Completed CP0 kickoff with user, created docs/decisions.md and docs/PROGRESS.md, updated docs/architecture.md with CP0 overrides.
- 2026-12-16 — Completed Phase 0 monorepo setup (Fastify API, Vite/React PWA shell, shared package, SQL migration runner, CI workflow, unit & integration tests against Postgres 19), verified `/health`, merged to `main` and tagged `phase-0-done`.
- 2026-12-16 — Completed Phase 1 foundation (`0002_foundation_core`, OTP + staff auth with refresh rotation & reuse detection, RBAC matrix, super-admin operator creation, audit log, PII masking, Twilio + dev console SMS adapters, seed script), verified curl walkthrough & DB hashes, merged to `main` and tagged `phase-1-done`.
- 2026-12-16 — Completed Phase 2 operator setup (`0003_operator_setup`, stops/routes/integrated stop-to-stop fares with configurable ₹100 min fare, buses, drivers & assignments, refund policies, schedules, edit-rule protection, 30-day IST trip generation, public `/trips`, demo seed, mobile-friendly `/operator` dashboard), merged to `main` and tagged `phase-2-done`.
- 2026-12-16 — Implemented Phase 3 booking/payment (`0004_booking_payment`, atomic holds, Razorpay client & raw-body signed webhook, append-only ledger trigger, hold-expiry & reconciliation jobs, Socket.io `seats:update`, customer booking/checkout UI); 20/20 concurrency runs passed; paused at CP2 for human Razorpay test-mode walkthrough.
