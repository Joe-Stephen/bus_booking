# Phase 7 Plan — Recurring (Multi-Date) Booking

## Design

1. Schema & shared enum (`0008_recurring_booking`):
   - Extend `booking_groups.status` CHECK constraint and `@bus-booking/shared` `bookingGroupStatusSchema` to include `partially_cancelled`.
2. Availability preview (`POST /bookings/recurring/preview`):
   - Input: `{ baseTripId, boardingStopId, alightingStopId, seatsCount, dates }` (up to `MAX_RECURRING_DATES = 31` deduplicated `YYYY-MM-DD` dates in `Asia/Kolkata`).
   - Resolves matching trips for `baseTrip.schedule_id` and stop-pair fares (`>= min_fare_paise`) per date, returning per-date availability (`no_trip_scheduled`, `trip_cancelled`, `trip_departed`, `not_enough_seats`), `availableDates`, `unavailableDates`, and `totalPaise`.
3. Atomic all-or-nothing recurring hold & single payment (`POST /bookings/recurring`):
   - Hoarding limits count distinct `group_id` checkouts so a multi-date hold counts as 1 checkout.
   - Sorts target trips deterministically by `trip_id ASC` before executing `atomicDecrementSeats` inside a single DB transaction to prevent deadlocks under overlapping recurring requests.
   - If any date lacks seats, rolls back the transaction (holding zero seats) and responds `409 SEATS_UNAVAILABLE` with `details.unavailableDates` so the client can retry with the available subset.
   - Writes one `booking_groups` (`kind = 'recurring'`), N `bookings` rows (each with its own `ticket_code`, high-entropy `ticket_token` + `ticket_token_hash`, and `refund_policy_snapshot`), and one Razorpay order for the sum total.
4. Per-date cancellation & group status:
   - Existing `POST /bookings/:id/cancel` refunds each date at its own departure tier & policy snapshot; `booking_groups.status` becomes `partially_cancelled` if some dates remain active, or `cancelled` when all dates are cancelled.
   - `GET /booking-groups/:id` returns the grouped view with per-date refundability & status.
