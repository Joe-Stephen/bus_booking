# rules.md — Working Rules for the Coding Agent

Read this file and `architecture.md` before starting any task. If a request conflicts with these files, stop and ask the human instead of guessing.

## 1. Product in one paragraph

A seat-booking platform that we provide to **local private bus operators in India**. Customers book seats online (web/PWA, no app install required), pay via Razorpay, see live seat availability and live bus location, and can cancel for a time-based refund. Operators run buses; drivers share GPS from a driver login. The platform collects payments and pays operators out weekly (configurable).

## 2. Scope discipline (most important)

### In scope for v1
- Online payment via **Razorpay standard account** (no Razorpay Route)
- Realtime seat availability (**no seat selection**; every seat costs the same; a trip has a seat *count*)
- Live bus tracking from **driver logins** over WebSockets, shown on **MapLibre** maps
- Push notifications and alerts (FCM / web push)
- Refunds based on time-before-departure rules
- Scheduled / recurring booking (same bus and time across multiple dates, paid once)
- Appless booking: QR code → mobile web → guest checkout with phone OTP → pay → ticket link
- Operator admin, driver, customer roles; weekly (configurable) operator payouts with a ledger

### Explicitly OUT of scope (do not build, do not scaffold, do not "prepare for")
- Wallet / stored-value balances (planned for later; needs legal review)
- Seat selection or seat maps
- Razorpay Route / split settlements
- Google Maps or any paid map API
- Auto-debit / UPI AutoPay / subscriptions
- Native passenger apps
- Anything not listed under "In scope"

If you think something out of scope is needed, **ask first**. Never add features "while you're in there".

## 3. Tech stack (fixed unless the human approves a change)

- **Language:** TypeScript (strict mode) everywhere, Node.js LTS
- **Database:** PostgreSQL (source of truth for everything)
- **Realtime:** WebSockets via Socket.io
- **Payments:** Razorpay (Orders API + webhooks + Refunds API)
- **Maps:** MapLibre GL JS + hosted OpenStreetMap-based tiles (free tier); routing/ETA via OSRM or OpenRouteService
- **Push:** Firebase Cloud Messaging (FCM) / Web Push
- **Frontend:** React, mobile-first PWA
- **Redis:** optional in v1. Use it only for the Socket.io adapter and latest-location cache when running more than one server instance. Do not make it a hard dependency for correctness.

Suggested defaults (propose alternatives, do not silently swap): Fastify or Express for the API, Zod for validation, a typed query layer (Kysely, Drizzle or Prisma) with SQL migrations, Vitest for tests, Vite for the frontend.

**Do not add new dependencies without asking.** When asking, state: what it does, why a built-in or existing dependency isn't enough, its maintenance status and license.

## 4. Money rules (non-negotiable)

1. **Store all money as integer paise** (`amount_paise BIGINT`). Never floats, never rupees as decimals in the database or in calculations.
2. **The server computes every amount.** Never trust an amount, fare, seat count or refund value sent by a client.
3. **Never mark a booking confirmed from the browser redirect.** Only a verified Razorpay **webhook** (or a server-side fetch of the payment status) can confirm it.
4. **Verify Razorpay signatures** on webhooks and on checkout callbacks, using the raw request body.
5. **Idempotency everywhere:** webhook handlers must be safe to run twice. Use a unique constraint on `razorpay_payment_id`, and a `webhook_events` table keyed by event ID.
6. **Every money movement writes a ledger entry** in the same DB transaction as the state change. Ledger rows are append-only; corrections are new reversing entries, never updates or deletes.
7. **Refund amount is calculated server-side** from the refund-policy **snapshot stored on the booking**, at the moment of cancellation. Changing an operator's policy later must not change existing bookings.
8. Never store card numbers, CVV or UPI PINs. Razorpay handles card data; we store only Razorpay IDs and statuses.

## 5. Inventory rules

1. Seat availability is a counter on the trip: `trips.seats_available`.
2. Reserve seats with a single atomic statement, e.g. `UPDATE trips SET seats_available = seats_available - $n WHERE id = $id AND seats_available >= $n RETURNING ...`. If zero rows are updated, the booking fails cleanly. Never read-then-write.
3. Reserving creates a **hold** with `hold_expires_at` (default 10 minutes). A background job releases expired holds and returns the seats. Holds must also release on payment failure.
4. Cancelling or expiring a booking returns seats in the **same transaction** as the status change.
5. Add a DB `CHECK (seats_available >= 0 AND seats_available <= seats_total)`.

## 6. Data and multi-tenancy

- Every operator-owned table has `operator_id`. **Every query for operator data must filter by operator** based on the authenticated user, never on a client-supplied operator ID alone.
- Timestamps are `timestamptz`, stored in UTC. Business logic and display use **Asia/Kolkata**. Never compare local-time strings.
- Schema changes only via versioned migration files. Never edit an applied migration; add a new one.
- Use UUIDs (or ULIDs) for IDs exposed to clients. Do not expose sequential IDs.
- Soft-delete (status columns) for anything financial. Never hard-delete bookings, payments, refunds, ledger or payouts.

## 7. Security and privacy

- Authentication: phone OTP for customers (guest checkout allowed), password/OTP + JWT for operator staff, drivers and super admins. Short-lived access tokens; httpOnly cookies for web where possible.
- Role-based access control on every route (`super_admin`, `operator_admin`, `driver`, `customer/guest`). Deny by default.
- Rate-limit OTP sending/verification, login, booking creation and cancellation endpoints.
- Validate all input with schemas at the API boundary. Parameterized queries only.
- **Never commit secrets.** All keys (Razorpay key/secret, webhook secret, FCM, DB URL, map tile key) come from environment variables. Maintain `.env.example` with placeholders only.
- Do not log full phone numbers, tokens, payment payloads or personal data. Mask them (`+91******1234`).
- WebSocket connections must authenticate. Drivers can publish location **only** for the trip they are assigned to. Passengers can subscribe **only** to trips they have a valid ticket for (or via a signed ticket link).
- Encrypt operator bank/payout details at rest if stored; prefer storing only what the payout process needs.
- Anything involving GST, tax, RBI/PPI rules, or legal terms: **do not decide**. Leave a clearly marked `TODO(human)` and flag it in your summary.

## 8. Realtime and tracking rules

- Driver client sends location every **5 s** while someone is watching the trip and every **30 s** otherwise (server tells the client which interval to use). Payload: `{tripId, lat, lng, speed, heading, accuracy, ts}`.
- The server validates, keeps the **latest position in memory (or Redis)**, and broadcasts to the trip's room. It writes a **sampled** trail to Postgres (about one point per 30 s), not every update.
- Compute ETA **server-side** every 30 to 60 seconds per trip and share it with all viewers. Never compute ETA per passenger or per GPS point.
- The map layer lives behind a small wrapper component (`MapView`) so that the map provider can be swapped. Do not scatter MapLibre calls across the app.
- Always show attribution: "© OpenStreetMap contributors" plus the tile provider's required credit.
- Do not reload the map on every update; move the marker (`marker.setLngLat([lng, lat])`).

## 9. Code conventions

- TypeScript `strict: true`. No `any` without a comment explaining why. No `// @ts-ignore`.
- Layered structure: routes/controllers → services (business logic) → repositories (SQL). No SQL in route handlers; no business logic in repositories.
- Small functions, descriptive names, no dead code, no commented-out code.
- All errors go through a central error handler with typed error codes. Never return raw database errors to clients.
- Structured JSON logging with a request ID. Log state transitions of bookings and payments.
- Config is validated at startup (fail fast on missing env vars).
- Prefer explicit over clever. Prefer boring, well-known solutions.

## 10. Testing requirements

Tests are required (not optional) for:
- Seat reservation under concurrency (many parallel reservations on the last seats must never oversell)
- Hold expiry and seat release
- Razorpay webhook handling, including duplicate delivery and out-of-order events
- Refund calculation across every policy boundary (exactly at the cutoff hour, just before, just after)
- Recurring booking with partial availability
- Payout calculation (gross, refunds, commission, gateway fees, net)
- Authorization: an operator can never read or modify another operator's data

Use a real Postgres instance in integration tests (container), not mocks, for inventory and ledger logic. Mock Razorpay at the HTTP boundary.

## 11. Workflow rules

1. **Plan before coding** for any task bigger than a small fix: write a short plan (files to touch, migrations, risks) and wait for approval on anything touching payments, inventory, ledger or auth.
2. Work in small, reviewable steps. One feature or concern per change.
3. Before finishing a task: run lint, type-check and tests; fix failures; do not disable checks.
4. Update `architecture.md` in the same change if you alter the data model, flows, endpoints or events. Keep it accurate.
5. In your summary, always state: what changed, what you did not do, assumptions made, and any `TODO(human)` items.
6. If requirements are ambiguous, ask a specific question with your recommended default. Do not invent business rules (refund percentages, fees, commissions, payout timing); use the configurable settings described in `architecture.md`.
7. Do not rewrite or refactor unrelated code. Do not rename or move files unless asked.
8. Never fabricate API behavior. For Razorpay, FCM, MapLibre or tile providers, check the official documentation for the current API rather than relying on memory.

## 12. Definition of done

A feature is done when:
- It matches `architecture.md` and stays within scope
- Money, inventory and authorization rules above are respected
- Migrations are included and reversible where practical
- Required tests exist and pass; lint and type-check pass
- No secrets, no PII in logs, `.env.example` updated if config changed
- Docs (`architecture.md`) updated if behavior changed
- The summary lists assumptions and open items
