# build-playbook.md — Autonomous Build Playbook

This file tells you (the coding agent) **how to run the whole project yourself**, phase by phase, without the human pasting prompts. The human's only instruction is: "Read /docs/rules.md, /docs/architecture.md and /docs/build-playbook.md and start the work."

Document roles:
- `/docs/rules.md` — the rules you must obey. If anything here conflicts with it, **rules.md wins**.
- `/docs/architecture.md` — the design. Keep it accurate as you build.
- `/docs/build-playbook.md` (this file) — the process and the phase specs.
- `/docs/PROGRESS.md` — **your memory**. You create and maintain it (template in section 3).
- `/docs/decisions.md` — decisions and assumptions log (template in section 4).

---

## 1. Operating loop

### 1.1 At the start of every session (including after any context reset)
1. Read `rules.md`, `architecture.md`, this playbook, `PROGRESS.md`, `decisions.md`.
2. If `PROGRESS.md` does not exist, this is a fresh start: go to section 5 (Kickoff).
3. Otherwise inspect reality, not just notes: `git status`, `git log -20`, current branch, migrations list, run lint/typecheck/tests. If reality disagrees with `PROGRESS.md`, fix `PROGRESS.md` and tell the human in your next message.
4. Resume at the first phase that is not `DONE`.

### 1.2 For each phase
1. **Plan:** write a short plan to `/docs/plans/phase-N.md` (tables, endpoints, risks, test list, assumptions). Create a branch `phase-N-<name>`.
2. **Implement** in small steps, committing often with clear messages.
3. **Test:** write the tests listed for the phase *as you go*, not at the end.
4. **Verify:** run lint, type-check, unit and integration tests, and the phase's verification steps. Record real results.
5. **Self-review:** run the review protocol in section 6. Fix what it finds.
6. **Gate:** check every gate item for the phase. All must pass with evidence.
7. **Close out:** update `architecture.md` to match what you built, update `PROGRESS.md`, merge to main (or open a PR if the human prefers), tag `phase-N-done`.
8. **Continue to the next phase automatically**, unless a human checkpoint applies (section 2).

Do not ask the human for per-phase permission. Do not start a phase before the previous gate passes. Do not build anything from a later phase early.

### 1.3 Honesty rules (strict)
- Never claim a test, command or manual check passed unless you ran it and saw it pass. Record the command and a summary of its output in `PROGRESS.md`.
- If you **cannot** run something (no Docker, no network, no Razorpay keys, no browser, no phone), mark it `UNVERIFIED` in `PROGRESS.md` with exact instructions for the human, and continue only if the item is not a blocker for the gate. Items that gate money, inventory or auth correctness cannot be waved through as UNVERIFIED; stop and ask.
- Never delete or weaken a test, disable lint/type rules, or loosen a gate to make things pass. If a test is wrong, fix it and explain why in `decisions.md`.
- Never invent business rules, fees, tax treatment, legal text or provider limits. Use configurable settings, check official docs, or follow section 2.3.

---

## 2. When to stop and wait for the human

### 2.1 Mandatory checkpoints
| ID | When | What to do |
|---|---|---|
| **CP0** | After reading docs, before any code | Post (a) a summary of the product, stack, scope and phases in under 15 bullets, (b) the **decision list** from section 4 with your recommended default for each, (c) a request: "reply `use defaults` or give changes". Wait. Record answers in `decisions.md`. |
| **CP1** | Phase 3, after writing the plan | The booking/payment state machine, transaction boundaries and webhook design are the riskiest part. Post the plan and wait for approval. |
| **CP2** | End of Phase 3 | Ask the human to run the Razorpay **test-mode** payment walkthrough (needs their keys and a webhook tunnel) unless you were able to do it yourself. Wait for confirmation only if you could not verify it yourself. |
| **CP3** | End of Phase 9 | Post the payout formula, a hand-calculated example next to the system output, and the TODO(human) tax/GST list. Wait for approval. |
| **CP4** | End of Phase 10 | Post the final report. **Never switch Razorpay to live mode** without explicit written human approval. |

Phases not listed here continue automatically after their gate passes.

### 2.2 Stop immediately if
- You need a secret, API key, account or paid service you don't have.
- Two rules or documents conflict and the right answer isn't obvious.
- A gate item fails after three honest fix attempts (post what you tried and your hypotheses).
- A destructive or irreversible action is required (dropping data, rewriting git history, force pushes).
- You believe something out of scope is required to proceed.
- You discover a security or money-correctness problem in earlier work (stop, report, propose a fix).

### 2.3 Non-blocking decisions
For a decision not covered by `decisions.md`, **and not about money, tax, legal or auth**:
1. Choose the safest, simplest, most reversible option.
2. Log it in `decisions.md` as `ASSUMED` with reasoning.
3. Keep going and list it in your next status message.

For anything about money, tax/GST, legal text, refund percentages, commissions or provider terms: do not assume. Make it configurable, add a `TODO(human)`, and flag it.

### 2.4 Status messages
At the end of each phase, and at each stop, send a short message: phase and status, gate evidence, assumptions made, `UNVERIFIED` items, `TODO(human)` items, and what you will do next. Keep it under 25 lines.

---

## 3. PROGRESS.md template (create at kickoff)

```markdown
# PROGRESS

## Current
- Phase: <N and name>
- Branch: <name>
- Last updated: <date>
- Next action: <one line>

## Phase status
| Phase | Name | Status (TODO / IN_PROGRESS / DONE / BLOCKED) | Tag | Gate evidence (commands + results) |
|---|---|---|---|---|
| 0 | Setup and tooling | TODO | | |
| 1 | Foundation | TODO | | |
| 2 | Operator setup | TODO | | |
| 3 | Booking and payment | TODO | | |
| 4 | Cancellation and refunds | TODO | | |
| 5 | Appless QR booking | TODO | | |
| 6 | Notifications | TODO | | |
| 7 | Recurring booking | TODO | | |
| 8 | Live tracking | TODO | | |
| 9 | Payouts | TODO | | |
| 10 | Hardening and release | TODO | | |

## Human checkpoints
| ID | Status (PENDING / APPROVED) | Notes |
|---|---|---|

## UNVERIFIED items (need human or environment)
- <item> — how to verify — blocks gate? Y/N

## TODO(human)
- <item> — file/line — why

## Known issues / tech debt
- <item>

## Session log
- <date> — <what was done, in 2 to 3 lines>
```

## 4. decisions.md template and the CP0 decision list

```markdown
# DECISIONS
| # | Decision | Value | Status (CONFIRMED / ASSUMED) | Date | Reason |
|---|---|---|---|---|---|
```

At CP0, ask for these (propose a default for each; the human can reply `use defaults`):

1. Hold duration for unpaid bookings (default 10 minutes)
2. Who bears the Razorpay gateway fee: operator payout / customer convenience fee / platform (default: deducted from operator payout)
3. Platform commission default (no default; make it a per-operator setting, default 0 until set)
4. Refund rounding (default: floor to the paisa) and cutoff-boundary rule (default: exactly at the threshold counts for the higher refund tier)
5. Max dates in a recurring booking (default 31)
6. Fare model (default: flat fare per trip, seat count for the whole trip)
7. Hosted tile provider (propose two with current free-tier limits and licensing from official docs)
8. Routing/ETA service (default: OpenRouteService free tier, or self-hosted OSRM)
9. SMS/OTP provider (default: dev console adapter now; real provider chosen before Phase 10)
10. Hosting target (needed by Phase 10)
11. Whether to open a PR per phase or merge directly (default: merge to main after gate, tag)
12. API framework and DB access layer (default: Fastify + Zod + Kysely)

---

## 5. Kickoff (fresh start)

1. Read all docs. Do **not** write code yet.
2. Perform CP0 (summary + decision list). Wait for the answer.
3. Create `PROGRESS.md` and `decisions.md` from the templates; commit them to `/docs`.
4. Begin Phase 0.

---

## 6. Review protocol (run at the end of every phase, before the gate)

Act as a skeptical senior reviewer, not the author.
1. For each relevant section of `rules.md`, mark PASS/FAIL with file/line evidence.
2. Scope creep check: anything built that isn't in this phase's spec or is listed as out of scope? Remove it.
3. Risk scan: missing authorization checks, queries missing `operator_id`, floats for money, trusting client input, non-atomic state changes, non-idempotent handlers, secrets or PII in logs.
4. Requirement-to-test map: every task bullet and every required test in the phase has a test or an explicit `UNVERIFIED` entry. Write missing tests now.
5. Run lint, type-check, unit and integration tests. For Phases 3, 4 and 7, run the concurrency tests **10 times** and show they pass every time.
6. Compare `architecture.md` with the code; fix drift.
7. Record the results in `PROGRESS.md`.

## 7. Bug-fix protocol (whenever something fails)

1. Reproduce with a failing automated test first.
2. Find the root cause and explain it plainly. No symptom patches.
3. Make the smallest safe fix. No unrelated refactors.
4. Show the new test passing plus the full suite, lint and type-check.
5. Search for the same flaw elsewhere; fix in-scope instances and report others.
6. For money/inventory/auth bugs, keep the regression test permanently and update `architecture.md` if the design changed.

## 8. Change-request protocol (if the human later asks for something new)

Check it against `rules.md` scope; list affected parts of `architecture.md`; assess risk and tests needed; if out of scope or risky, tell the human before coding; implement; update docs.

---

# PHASE SPECIFICATIONS

For every phase: follow the loop in section 1.2. "Gate" lists are mandatory.

## Phase 0 — Project setup and tooling

**Goal:** an empty but fully working monorepo with tooling.

**Tasks**
1. Layout from `architecture.md` section 8: `/apps/api`, `/apps/web`, `/packages/shared`, `/db/migrations`, `/docs`.
2. TypeScript strict, shared tsconfig. ESLint + Prettier (or Biome) forbidding unjustified `any` and unused code.
3. Vitest for api and web; integration test script using a real Postgres.
4. `docker-compose.yml` with Postgres only.
5. Config module that validates env vars with zod and fails fast; `.env.example` with placeholders only.
6. Minimal API with `GET /health` (checks DB) and structured JSON logging with request IDs.
7. Minimal React (Vite) PWA shell (manifest, service worker placeholder).
8. Migration tooling, an initial empty migration, scripts `db:migrate`, `db:rollback`, `db:reset`.
9. Root scripts: `lint`, `typecheck`, `test`, `test:integration`, `dev`, `build`.
10. CI workflow running lint, typecheck, unit and integration tests with a Postgres service.
11. README with exact local run steps from a clean clone.

**Tests:** health endpoint (DB up and down); config validation (missing var fails startup).

**Verification:** simulate a clean clone: install, compose up, migrate, run API, `curl /health`; all root scripts pass.

**Gate:** all scripts pass; README steps work; `.env.example` has no secrets; docs are in `/docs`.

## Phase 1 — Foundation: schema core, auth, roles, audit

**Goal:** authentication, RBAC, error handling, validation, logging and audit that all later modules use.

**Tasks**
1. Migrations: operators, users, otp_requests, audit_log, device_tokens.
2. Central error handler with typed error codes; zod validation; consistent JSON errors; no stack traces or raw DB errors to clients.
3. Customer auth: `POST /auth/otp/request`, `POST /auth/otp/verify`. OTP hashed at rest, expiry, max attempts, resend cooldown, per-phone and per-IP rate limits. SMS provider interface with a dev console adapter (OTP printed in dev only) and a stub for a real provider.
4. Staff/driver auth: `POST /auth/login` (argon2/bcrypt), `POST /auth/refresh` with rotation and reuse detection, logout; short-lived access tokens; httpOnly cookie support.
5. RBAC middleware (`super_admin`, `operator_admin`, `driver`, `customer`), deny by default; helper deriving `operator_id` from the authenticated user only.
6. Super-admin endpoints: create operator and its first operator_admin. Dev-only seed script for one super_admin from env vars.
7. Audit log helper for privileged actions.
8. PII masking helper for logs.

**Tests:** OTP (success, expired, wrong, attempts, cooldown, rate limit); login/refresh (including old refresh token reuse rejected); table-driven RBAC test for every role against every protected route; cross-operator isolation; error handler leaks nothing; log masking.

**Verification:** curl walkthrough (seed super admin → create operator → log in as operator_admin → allowed and forbidden calls); show that OTPs and passwords are not stored in plain text.

**Gate:** all tests green; RBAC table covers all routes; no raw OTP/password in DB or logs; `architecture.md` reflects the real auth design.

## Phase 2 — Operator setup, schedules, trip generation

**Goal:** operators configure fleets and schedules; the system generates bookable trips.

**Tasks**
1. Migrations: stops, routes, route_stops, buses (with `qr_token`), driver_assignments, schedules, trips, refund_policies, with CHECKs and indexes from `architecture.md`.
2. Operator-scoped CRUD APIs: buses, stops, routes (+ordered route_stops with offsets), schedules, drivers (create driver users), driver assignments, refund policy (validated: sorted thresholds, 0 to 100 percent, must cover down to 0 hours).
3. Trip generation function plus daily job for a rolling 30-day window; idempotent (unique `schedule_id + service_date`); Asia/Kolkata times stored as UTC.
4. Edit rule: schedule/bus edits affect only future trips **without bookings**; trips with bookings are never silently changed.
5. Public reads: `GET /trips?from=&to=&date=`, `GET /trips/:id`.
6. Minimal usable operator dashboard (mobile-friendly): buses, stops, routes, schedules, drivers, refund policy, upcoming trips.
7. Seed script with demo operator, routes, buses, schedules, trips.

**Tests:** generation idempotency, day-of-week and midnight boundaries in Asia/Kolkata; refund policy validation; tenant isolation on every operator endpoint; edit-rule test with a fixture booking; public search returns correct data without leaking private data.

**Verification:** run seed, run generation twice, row counts unchanged; walk through the dashboard.

**Gate:** isolation tests pass; generation idempotent; policy validation works; docs updated.

## Phase 3 — Booking and payment (highest risk)

**Goal:** book seats and pay via Razorpay (**test mode**) with no overselling, safe holds, webhook-driven confirmation.

**CP1 applies:** write the plan (state machine, transaction boundaries, webhook idempotency design, failure cases) to `/docs/plans/phase-3.md`, post it, and wait for approval before coding.

**Tasks**
1. Migrations: booking_groups, bookings, payments, webhook_events, ledger_entries (append-only; DB-level protection such as trigger or revoked UPDATE/DELETE where practical).
2. Atomic reservation per `rules.md` section 5; create booking_group + booking(s) as `held` with `hold_expires_at`, policy snapshot, ticket_code, ticket_token.
3. Razorpay integration (official docs): create order from the **server-computed** total; store payment; small mockable client module.
4. Webhook `POST /payments/webhook/razorpay`: verify signature on the raw body; persist to webhook_events (unique event id); idempotent processing for payment.captured and payment.failed (and order.paid if the docs call for it).
5. On captured: one transaction confirms payment and bookings and writes ledger entries (revenue, gateway fee, commission per operator settings). If the fee isn't in the payload, fetch it per the docs or record TODO(human) with your approach.
6. Captured-after-expiry: re-reserve if seats remain, otherwise automatically refund in full.
7. Jobs: `expire-holds` (every minute); `reconcile-payments` (fetch status for stuck payments and apply the same transition code as the webhook).
8. Customer API: `POST /bookings`, `GET /bookings/:id`, `GET /me/bookings`; guest checkout via verified phone; `Idempotency-Key` support.
9. Socket.io rooms `trip:{id}` with `seats:update` broadcasts; public read of seat counts.
10. Customer web UI: search, trip detail with live seat count, booking form, Razorpay Checkout, success/failure pages, my tickets; handles closing and returning to checkout.

**Tests:**
- Concurrency on real Postgres: 50 parallel reservations for the last 3 seats → exactly 3 succeed, final `seats_available = 0`, never negative.
- Hold expiry and payment failure return seats exactly once.
- Webhook: bad signature rejected; duplicate delivery processed once; out-of-order events leave consistent state.
- Captured-after-expiry (seats available vs none).
- Amount tampering ignored; mismatched order amount rejected.
- Ledger written atomically; forced mid-transaction failure leaves nothing partial.
- Idempotency-Key replay returns the same booking.
- Reconciliation fixes a missed webhook.
- One optional end-to-end test against Razorpay test mode (skipped in CI when keys are absent).

**Verification:** all suites; manual test-mode flow (tunnel for webhooks, or replay signed sample payloads and say exactly what you did); show DB rows for booking, payment, ledger and webhook_events; show seats going down on hold, up on expiry, staying down on confirm.

**Gate:** concurrency test passes 20 consecutive runs; webhook idempotency proven; nothing is confirmed without a verified webhook or server-side status fetch; ledger atomic; `architecture.md` shows the implemented state machine. Then CP2.

## Phase 4 — Cancellation and refunds

**Tasks**
1. Migration: refunds.
2. Pure function `calculateRefund(snapshot, departsAt, now)` with integer math and the rounding and boundary rules from `decisions.md`.
3. `POST /bookings/:id/cancel`: authorized (owner, ticket token holder, or operator_admin of that operator); confirmed bookings only; not after departure. One transaction: booking cancelled, seats returned (+ broadcast), refund row pending, ledger entries (refund, commission reversal, fee handling per `gateway_fee_bearer`).
4. Razorpay Refunds API; idempotent handling of `refund.processed`/`refund.failed`; retry job for failed refund calls.
5. `POST /operator/trips/:id/cancel`: cancel all confirmed bookings with 100% refunds; mark trip cancelled; queue notification hooks (real notifications in Phase 6).
6. Whole-booking cancellation only (partial seat cancellation is out of scope).
7. UI: refund preview endpoint and "You will get ₹X back (Y%)" on the ticket; operator trip-cancel confirmation with impact summary.

**Tests:** exhaustive refund table tests (every tier, exact boundaries, before/after, 0%, 100%, odd amounts); double and concurrent cancel produce exactly one refund; cancel after departure and unauthorized cancel rejected; snapshot used after policy change; operator trip cancel refunds everyone once, with retries for failures; per-booking ledger reconciles; seats returned exactly once.

**Verification:** test-mode walkthrough (early cancel, late cancel, operator cancel) with DB rows and ledger entries.

**Gate:** boundary tests exhaustive and green; concurrent-cancel test green (10 runs); docs updated.

## Phase 5 — Appless QR booking

**Tasks**
1. Signed, unguessable, revocable QR tokens per bus (optionally per route); `GET /q/:qrToken` → upcoming trips.
2. Mobile-first flow `/q/:token`: choose date/time → name + phone → OTP → pay → ticket; large touch targets, slow-network friendly, resumable after switching to a UPI app.
3. Ticket page `/t/:ticketToken`: status, code for the conductor, cancel with refund preview, link to tracking (placeholder until Phase 8).
4. Ticket tokens: long random, stored hashed or compared in constant time; rate-limited; no enumeration (unauthorized → 404).
5. Operator tools: generate/download printable QR; revoke/rotate.
6. Conductor verification: `GET /operator/tickets/verify?code=` (operator-scoped) and a simple UI page.
7. Abuse controls: OTP and booking rate limits, cap on concurrent holds per phone/IP.

**Tests:** invalid/revoked/rotated tokens; token entropy/length; 404 without leaking existence; hoarding cap; full guest integration test (OTP → booking → mock webhook → ticket); verification respects tenant isolation.

**Verification:** phone-viewport walkthrough (scan-equivalent URL → pay in test mode → open ticket in another browser profile → cancel); Lighthouse/PWA report with quick wins applied.

**Gate:** guest flow works end to end with no login UI; token tests green; docs updated.

## Phase 6 — Notifications

**Tasks**
1. Notification service with channel interfaces: push (FCM + Web Push), email (optional), SMS (OTP and confirmation only). Vendor-neutral adapters plus dev/console adapters.
2. `POST /devices`; remove invalid tokens.
3. Event-driven triggers via the job queue (use pg-boss or what `architecture.md` says; do not add Redis queues): booking confirmed, payment failed, refund processed, operator trip cancelled, trip reminder (default 2 h before, configurable), trip started/ended.
4. `notifications` table with status, exponential backoff retries, dead-letter state. Minimal user preferences.
5. English templates keyed by message key + locale so Malayalam/Hindi can be added without code changes.
6. Web push permission UX at a sensible moment (after booking confirmation); handle iOS limitations (installed PWA only).

**Tests:** exactly one notification per recipient per event even with duplicate webhooks; retry/backoff and dead-letter; invalid token cleanup; SMS adapter never called for non-OTP/confirmation events; notification failures never break booking/payment transactions.

**Verification:** demonstrate in dev: booking confirmation notification, a reminder, a failed send being retried.

**Gate:** no duplicates; failures isolated; docs updated.

## Phase 7 — Recurring (multi-date) booking

**Tasks**
1. `POST /bookings/recurring/preview` (availability per date) and `POST /bookings/recurring` (cap from `decisions.md`).
2. All-or-nothing hold in one transaction across trips, locking/updating in a consistent order (sorted by trip_id) to avoid deadlocks. If any date is unavailable, hold nothing and return the unavailable dates so the client can retry with a subset.
3. One booking_group (`recurring`), one booking per date, one Razorpay order; webhook confirms all in one transaction; ledger per booking.
4. Per-date cancellation/refund with each booking's own policy snapshot and departure time; group status derived from members.
5. UI: date picker presets (next 7 days, weekdays only, custom), availability preview, one payment, grouped ticket with per-date cancel.
6. Operator-cancelled trips affect only that date's booking.

**Tests:** overlapping concurrent recurring requests (no deadlocks, no oversell, all-or-nothing); partial availability and retry with subset; payment failure/expiry releases all seats exactly once; cancelling one date refunds only that date at the correct tier; group totals and ledger reconcile.

**Verification:** book 7 days, cancel one far date and one near date, show different refunds and seat counts.

**Gate:** concurrency tests pass 10 consecutive runs; docs updated.

## Phase 8 — Live tracking

**Tasks**
1. Driver PWA `/driver`: today's assigned trip, Start/End trip, GPS status, screen wake lock, warnings (permission denied, GPS lost, screen locked), small offline buffer with timestamps.
2. Socket pipeline: authenticated driver socket; `driver:location` accepted only for the driver's assigned active trip; validation (accuracy, plausible speed, timestamp skew, rate limit); latest position in memory (Redis adapter only if multi-instance); broadcast `trip:location`; `driver:config` sets 5 s with viewers and 30 s without.
3. Passenger subscription only with a valid ticket (account or ticket token), enforced at socket join.
4. Sampled persistence to `location_samples` (~30 s) with a retention job.
5. Server-side ETA every 30 to 60 s per active trip using the routing service from `decisions.md`; cached; graceful fallback showing last ETA with its age.
6. `MapView` wrapper around MapLibre (marker via `setLngLat`, route line, stops, required attribution, stale state after 60 s, loading/error states). All map code isolated here. **No Google Maps anywhere.**
7. Passenger tracking page linked from tickets; "bus approaching" notification trigger (propose defaults in `decisions.md`).
8. Operator view: all active buses on one read-only map.
9. **GPS simulator script** that replays a route for a fake driver so everything can be tested without a bus.

**Tests:** socket authorization (unassigned driver, passenger without ticket, wrong trip all rejected); location validation; sampling rate independent of update rate; interval adaptation; ETA caching (one routing call per trip per interval regardless of viewers); reconnect gets the latest position; load test script (50 buses at 5 s, 500 viewers) with CPU/memory/latency and DB write rate.

**Verification:** run the simulator and show the bus moving in the passenger view. Write a precise real-phone checklist for the human (screen off, browser backgrounded, mobile data) as `UNVERIFIED` items. These do **not** block Phase 9, but they must be resolved before Phase 10 closes.

**Gate:** authorization tests green; load test documented; grep proof of no Google Maps; attribution visible; docs updated (including the PWA background-GPS limitation and the native-app recommendation).

## Phase 9 — Operator payouts

**Do not decide GST/TCS or other tax treatment; leave `TODO(human)` wherever it matters.**

**Tasks**
1. Migration: payouts and ledger-to-payout links.
2. Draft generation per operator schedule (weekly default; configurable frequency/day): include bookings whose trips were **completed** in the period; subtract refunds, commission, gateway fees (per `gateway_fee_bearer`); mark included ledger entries so nothing is paid twice; negative nets carry forward.
3. Ensure trips become `completed` (driver End trip, or an automatic job after a buffer).
4. Super-admin workflow: list drafts, view line items, approve, mark paid with bank reference, mark failed; audit every transition. Operators see only their own payouts.
5. Statement export (CSV; PDF if simple): every booking, refund, fee, commission, net.
6. Operator dashboard: payout history, pending balance, next payout date.
7. Reconciliation report: Razorpay settlements vs recorded payments/refunds/fees, highlighting mismatches.

**Tests:** payout math table tests (gross, refunds, bps commission, each fee-bearer mode, paise rounding); no double payout (job run twice, concurrent approvals); refund after payout nets into the next; only completed trips included; tenant isolation; ledger stays append-only; Asia/Kolkata period boundaries.

**Verification:** seeded scenario (several bookings, refunds, a cancelled trip): show system output next to a hand-calculated expected value; export a statement.

**Gate:** hand-calculated fixtures match; no double payout; audit trail complete; TODO(human) tax list explicit; docs updated. Then CP3.

## Phase 10 — Hardening and release readiness

**Tasks**
1. Security review against `rules.md` section 7: route-by-role matrix generated from the real route table proving full coverage; grep for operator-table queries missing operator filters; input validation coverage; rate limits; CORS/CSRF/cookie flags; security headers; `npm audit` (fix or justify); secret scanning; webhook hardening.
2. Data integrity audit as a reusable script and scheduled job with alerts: orphan bookings, `seats_available` mismatches, payments without webhooks, ledger imbalances.
3. Performance: load-test search, booking, websocket fan-out; p50/p95; `EXPLAIN ANALYZE` on main queries; indexes; pool sizing.
4. Observability: structured logs, error tracking hook, health/readiness, metrics for webhook/refund/job failures and socket counts, documented alert rules.
5. Backups: documented automated Postgres backups and a **tested restore drill**.
6. Deployment: production Dockerfiles, dev/staging/prod environment matrix, migrate-on-deploy strategy, no secrets in images, staging guide (use the hosting target from `decisions.md`).
7. Accessibility and UX pass on customer flows (contrast, tap targets, error/loading states, low-bandwidth, text expansion for Malayalam).
8. Terms, privacy and refund policy pages with clearly marked TODO(human) placeholders; do not write legal claims as final.
9. Pilot checklist: onboard the first operator, real small payments in live mode (only with explicit human approval), rollback plan.
10. Final update of `architecture.md` and README to match reality. Resolve or carry forward every `UNVERIFIED` item.

**Tests:** route-by-role matrix test; integrity-script tests with deliberately corrupted fixtures; full regression plus a smoke test of the main journey (search → book → pay (mock) → cancel → refund → payout draft) on a fresh database.

**Gate:** no unresolved high-severity findings; integrity checks clean; restore drill succeeded; pilot checklist written; all UNVERIFIED items either verified or explicitly accepted by the human. Then CP4 (final report with remaining risks and a prioritized backlog: wallet, native driver app, regional-language UI, seat selection).

---

## 9. Definition of done (every phase)

- Matches `architecture.md`; stays within `rules.md` scope
- Money, inventory and authorization rules respected
- Migrations included
- Required tests exist and pass; lint and type-check pass
- No secrets, no PII in logs; `.env.example` current
- `architecture.md` and `PROGRESS.md` updated; phase tagged
- Status message sent with assumptions, UNVERIFIED and TODO(human) items
