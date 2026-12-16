# Phase 5 Plan — Appless QR Booking

## Goal

Enable appless mobile web booking from a bus or route QR code (`/q/:qrToken`), unguessable ticket links (`/t/:ticketToken`), operator QR rotation & printable QR generation, conductor ticket verification (`GET /operator/tickets/verify?code=`), and abuse/hoarding controls.

## Migration (`0006_qr_booking`)

- `qr_tokens`:
  - `id UUID PK`
  - `operator_id UUID NOT NULL REFERENCES operators(id)`
  - `target_type TEXT NOT NULL CHECK (target_type IN ('bus', 'route'))`
  - `bus_id UUID REFERENCES buses(id)`
  - `route_id UUID REFERENCES routes(id)`
  - `token_hash TEXT NOT NULL UNIQUE`
  - `revoked_at TIMESTAMPTZ`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - `CHECK ((target_type = 'bus' AND bus_id IS NOT NULL AND route_id IS NULL) OR (target_type = 'route' AND route_id IS NOT NULL AND bus_id IS NULL))`
  - Partial unique index ensuring at most one active (unrevoked) QR token per bus and per route
- `bookings`: add `ticket_token_hash TEXT UNIQUE` (SHA-256 of `ticket_token`, backfilled for existing rows) and `created_ip TEXT` (for concurrent-hold hoarding cap per IP).

## Security & Token Design

- **Signed QR tokens:** `<payload_24bytes_base64url>.<hmac_sha256_16bytes_base64url>` signed with `JWT_SECRET`, stored hashed (`SHA-256`) in `qr_tokens.token_hash`. Verified via signature check first + DB non-revoked check. Invalid/revoked/rotated tokens return `404 NOT_FOUND` without leaking existence.
- **Ticket tokens:** 32-byte (`256`-bit) cryptographically random `base64url` token; looked up by `ticket_token_hash` and compared with `timingSafeEqual`; `404` on mismatch.
- **Abuse controls:**
  - Per-IP rate limits on `GET /q/:qrToken` and `GET /t/:ticketToken`.
  - Concurrent active holds cap (`status IN ('held', 'pending_payment') AND hold_expires_at > now()`): max 3 per phone/user and max 5 per IP (`429 RATE_LIMITED`).

## Endpoints

- `GET /q/:qrToken` — public (rate-limited); resolves active QR token to operator/bus/route info + upcoming scheduled trips with stop-to-stop fares.
- `GET /t/:ticketToken` — public (rate-limited); returns ticket status, `ticketCode`, stops, fare, hold/refund info, and tracking placeholder link.
- `GET /operator/qr-tokens` — `operator_admin`; lists active QR tokens for operator buses/routes.
- `POST /operator/buses/:id/qr/rotate` & `POST /operator/routes/:id/qr/rotate` — `operator_admin`; revokes prior active token and issues a fresh signed QR token + `audit_log`.
- `GET /operator/tickets/verify?code=` — `operator_admin` or `driver` (scoped by `operator_id`); verifies conductor ticket code without leaking other operators' tickets.

## Frontend UI (`/apps/web`)

- `/q/:token` — mobile-first appless flow: pick trip → boarding/alighting stops & seats → name + phone → inline OTP → Razorpay Checkout (resumable after UPI app switch via `sessionStorage` + `/t/:ticketToken` link).
- `/t/:token` — standalone ticket page with `ticketCode`, refund preview + cancel button, and Phase 8 tracking placeholder.
- `/operator` — QR management & printable QR SVG card + Conductor Ticket Verify section.

## Tests Planned

- Unit: signed QR token generation/verification/tampering rejection, pure TS QR SVG matrix output.
- Integration: invalid/revoked/rotated QR tokens return 404; `ticketToken` entropy/404 without leaking; hoarding cap (4th concurrent hold per user/6th per IP rejected 429); full guest flow (QR → OTP → booking → webhook → `/t/:ticketToken`); conductor verification respects tenant isolation.
