# UI/UX Audit Report (`docs/ui-audit.md`)

**Audit Date:** 2026-12-17  
**Target Build:** `main` (`phase-10-done` production Vite bundle, `apps/web/dist`) served locally against isolated seeded Postgres 19 fixtures.  
**Viewports Inspected:** `360x800` (primary mobile), `390x844` (standard mobile), `1280x800` (desktop).

---

## 1. Lighthouse Mobile Scores (Baseline)

Measured via `lighthouse@13.9.0` (mobile profile) on production build `apps/web/dist`:

| Page            | Route             | Performance | Accessibility | Best Practices | SEO | FCP      | LCP        | CLS     | Budgets Met?                          |
| --------------- | ----------------- | ----------: | ------------: | -------------: | --: | -------- | ---------- | ------- | ------------------------------------- |
| Home Search     | `/`               |          93 |           100 |            100 |  91 | `768 ms` | `768 ms`   | `0.000` | Meets Perf (>=85) & A11y (>=95)       |
| Trip Detail     | `/trips/:id`      |          88 |           100 |            100 |  91 | `764 ms` | `3,411 ms` | `0.091` | Slow LCP (>2.5 s) + CLS spike on load |
| Appless QR Flow | `/q/:qrToken`     |          89 |           100 |            100 |  91 | `777 ms` | `3,408 ms` | `0.000` | Slow LCP (>2.5 s) waiting on API load |
| Ticket Pass     | `/t/:ticketToken` |          90 |           100 |            100 |  91 | `761 ms` | `3,404 ms` | `0.077` | Slow LCP (>2.5 s) + CLS spike on load |

_Note on bundle & PWA:_ Main JS bundle (`index`) is `117.99 KB` gzip (`maplibre-gl` split at `311.28 KB` gzip). Wait/loading screens currently render a tiny text paragraph (`<p>Loading ticket...</p>`) instead of structured Skeleton cards, creating visible layout shift (`CLS 0.077–0.091`) and high `LCP > 3.4 s`.

---

## 2. Global Chrome, Typography, Touch & System-Wide Findings

| Issue                                                                                               | Severity | Rule / Section Violated | Observed Evidence                                                                                                                  |
| --------------------------------------------------------------------------------------------------- | -------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Hard-coded inline styles & CSS literals (no semantic tokens / `/apps/web/src/ui` design system)** | High     | §3, §3.1, §3.2          | Inline `style={{ ... }}` scattered across every page; zero design-system components (`Button`, `TextField`, `Modal`, `Skeleton`).  |
| **Touch targets < 48 x 48 px across every screen**                                                  | High     | §3.1 (`48x48 px`)       | All `.btn` / `.btn-small` measured `44 px` height; all `input`/`select`/`.tab-btn` measured `42 px` height across 360/390/1280 px. |
| **Global nav exposes staff portals (`Operator Portal`, `Driver`) to passengers & bloats QR header** | Critical | §4.6, §2.1              | On `360x800`, 4 top-nav buttons wrap onto 2 rows (~190 px height) on every page, including `/q/:qrToken` and `/driver`.            |
| **No i18n message layer or Noto Sans Malayalam font stack**                                         | High     | §3.1, §6                | All UI text hardcoded inline in TSX; ISO dates (`2026-12-17`) and 24-hour/raw strings used instead of `"Thu, 17 Dec"` & AM/PM.     |
| **No offline detection banner or offline read-only guidance**                                       | Medium   | §5                      | Only Driver page mentions offline buffering; customer pages show raw fetch failures when offline.                                  |
| **No `:focus` skip-link sizing (`23 px` height)** and missing modal focus traps                     | Medium   | §8                      | Native inline confirm buttons instead of focus-trapped accessible `<ConfirmDialog>`/`<Modal>`.                                     |

---

## 3. Screen-by-Screen Findings

### 3.1 Customer: Home Search & Results (`/`)

- **Hierarchy & Clarity (High):** Empty landing state shows 3 inputs (`From Stop`, `To Stop`, `Date`) and nothing below. No swap-stops button, no `Today`/`Tomorrow` quick date chips, no recent/popular stop suggestions.
- **Results List (High):** Cards show raw `YYYY-MM-DD`, missing prominent large departure time (`6:30 AM`), trip duration, color-coded seat urgency badge (`3 seats left` / `Sold out`), and sort/filter chips (`Earliest`, `Cheapest`).
- **Missing States (Medium):** No shaped skeleton during search; no empty state with Previous/Next day quick retry shortcuts when 0 buses are found.

### 3.2 Customer: Trip Details, Booking & Recurring (`/trips/:id`)

- **Missing Refund Policy Before Payment (Critical):** Booking screen does NOT display the operator's cancellation policy slab table before holding/paying (`ui-guidelines.md §2.2`, `§4.2`). _(Blocked on API check: `GET /trips/:id` omits `refundPolicy` — flagged for CP-UI1!)_
- **Missing Route Timeline & Sticky Action Bar (High):** Stop schedule timeline is buried/plain; primary **Pay** button scrolls out of view on `360x800` (`scrollHeight = 1,210 px`) instead of pinning a **StickyActionBar** with expandable price breakdown (`fare × seats`, fees, total).
- **Poor Controls & Jargon (High):** Uses plain text `<input>` for `Seats` instead of a 48 px `Stepper`; primary CTA reads `"Hold Seats & Pay"` (internal jargon `"Hold"` violates §2.7); OTP verification is an awkward extra button inside the form without dedicated 6-digit `OTPInput` UX.
- **Loading CLS (High):** Lighthouse measured `CLS = 0.091` and `LCP = 3,411 ms` due to unshaped loading text.

### 3.3 Customer: Payment Flow (`/trips/:id` pending state & `/bookings/:id`)

- **Recoverability & Clarity (High):** Status updates via Razorpay checkout/polling exist, but UPI guidance (`"Complete payment in your UPI app, then come back"`), calm countdown timer (`"Seats reserved for 4:52"`), expired-hold one-tap re-check, payment-pending guard, and Razorpay trust footer are plain alerts rather than dedicated payment states.

### 3.4 Customer: Appless QR Flow (`/q/:qrToken`)

- **Chrome Leak (Critical):** Renders full global nav bar (`Search Trips`, `My Tickets`, `Operator Portal`, `Driver`) plus footer legal buttons on `360x800`, violating §4.6 (`"Strip chrome: no global navigation, minimal header with operator/bus name, 3 clear steps"`).
- **Truncated Controls & Missing Steps (High):** Departure `<select>` clips mid-text (`2026-12-17 — Thrissur - Ernakulam N`); no visible 3-step stepper (`1. Trip → 2. Details & OTP → 3. Pay`); phone/OTP flow lacks `+91` `PhoneField` + `OTPInput`.

### 3.5 Customer: Standalone Ticket (`/t/:ticketToken`) & My Tickets (`/my-bookings`) & Group (`/booking-groups/:id`)

- **No Scannable QR Code on Ticket (High):** `/t/:ticketToken` shows only text code `AUD201` without rendering a scannable SVG QR (despite `@bus-booking/web` already shipping `renderQrSvg`), no Share button, and `"Track Live Bus"` `<a>` renders with raw text underline.
- **Formatting & Tabs (Medium):** `/t/:ticketToken` displays raw `CONFIRMED`, `AUD201`, and ISO date `2026-12-17`; `/my-bookings` mixes all tickets in one list without `Upcoming` / `Past` tabs, clean refund-progress chips, or `PhoneField` / `OTPInput`.
- **CLS on Ticket Load (High):** Lighthouse recorded `CLS = 0.077` on `/t/:ticketToken`.

### 3.6 Customer: Live Tracking (`/track/:tripId`)

- **Map & Attribution Duplication (High):** Screenshot `tracking__360x800.png` shows duplicate OpenFreeMap/OSM attribution strings inside AND right below the map box, and lacks a bottom sheet with ETA, next stop, last-updated relative time, `"Recenter"` button, and passenger boarding-stop highlight (§4.5).
- **Raw Status Copy (Medium):** Heading reads `Live Bus Tracking — IN PROGRESS` instead of plain badge `"Bus in transit"`.

### 3.7 Driver App (`/driver`)

- **Chrome & Distraction (High):** Displays customer navigation bar + footer on a driver-focused screen (§4.7 requires minimal single-purpose UI).
- **Low Urgency & Missing Confirm Dialog (High):** `GPS Status: GPS Error | Screen Wake Lock: ON` renders in small muted body font (`16 px`); `End Trip` uses secondary small outline styling and executes without an explicit high-visibility confirmation dialog. Button heights (`44 px`) are below sunlit glove-friendly sizing (`>= 56–64 px`).

### 3.8 Operator Dashboard (`/operator`)

- **Wrong Default Tab & Tab Overflow (High):** Opens on `Routes, Stops & Fares` config instead of **"Today view first"** (§4.8); on `1280x800` and `360x800`, 8 horizontal pill tabs overflow into a visible scrollbar hiding `Fleet Map` and `Payouts`.
- **Missing Today Overview & Responsive Cards (High):** Lacks today's occupancy progress bars, pending payout/next payout snapshot cards at the top, and card fallback for tables on `360 px` viewports. Verification tab lacks large instant green/red result card formatting.

### 3.9 Super Admin (`/admin`)

- **Incomplete Console Views (High):** Only renders Payout Queue + Reconciliation summary (showing an empty `<table>` header on 0 payouts instead of `EmptyState`). Does not expose the **Operators list**, **Payout line-item detail modal**, **Audit Log** viewer, or **Data Integrity check** UI (despite backend routes `GET /admin/operators`, `GET /admin/payouts/:id`, `GET /admin/audit-log`, and `GET /admin/integrity` already existing).
