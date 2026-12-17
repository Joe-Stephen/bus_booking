# UI/UX Improvement Plan (`docs/plans/ui-improvement.md`)

Companion to [ui-guidelines.md](../ui-guidelines.md) and [ui-audit.md](../ui-audit.md).  
**Checkpoint:** Stop after writing this plan and wait for human sign-off at **CP-UI1** before implementing foundation/batches.

---

## 1. Proposed Design Tokens (`/apps/web/src/ui/tokens.css`)

- **Palette (Light theme only; dark mode out of scope for v1):**
  - `--color-primary`: `#0B5CAD` (`--color-primary-contrast`: `#FFFFFF`, contrast **6.8:1** — WCAG AA/AAA pass)
  - `--color-primary-hover`: `#084785`
  - `--color-surface`: `#FFFFFF`
  - `--color-surface-alt`: `#F8FAFC` (app background) / `#F1F5F9` (subtle container)
  - `--color-border`: `#CBD5E1` (strong `>= 3:1` UI boundary)
  - `--color-text`: `#0F172A` (contrast on white **17.4:1**, on `#F8FAFC` **16.5:1**)
  - `--color-text-muted`: `#475569` (contrast on white **7.6:1**, on `#F8FAFC` **7.2:1** — passes 4.5:1 AA everywhere)
  - `--color-success` / bg: `#15803D` on `#F0FDF4` (**5.0:1**)
  - `--color-warning` / bg: `#B45309` on `#FFFBEB` (**5.0:1**)
  - `--color-danger` / bg: `#B91C1C` on `#FEF2F2` (**6.4:1**)
  - `--color-info` / bg: `#0369A1` on `#F0F9FF` (**5.8:1**)
  - `--color-focus-ring`: `#0284C7` (3 px outline, 2 px offset)
- **Typography:**
  - `--font-sans`: `system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans Malayalam', 'Noto Sans', sans-serif` (we can bundle `@fontsource/noto-sans-malayalam` cleanly OR rely on Android/system `Noto Sans Malayalam` + optional self-hosted Malayalam subset — see §3 Dependency Proposals).
  - Type scale (`rem`): `0.75rem` (`12px`), `0.875rem` (`14px`), `1rem` (`16px` mobile body floor), `1.125rem` (`18px`), `1.25rem` (`20px`), `1.5rem` (`24px`), `2rem` (`32px`). Line height `1.5` body / `1.35` headings (Malayalam stacked glyphs safe).
- **Spacing:** `4px` base (`4, 8, 12, 16, 24, 32, 48px` as `--space-1`..`--space-12`).
- **Radii & Elevation:** Cards `8px`, Sheets/Modals `12px`, Pills `9999px`; Level 1 border card (`0 1px 2px rgba(15,23,42,0.05)`), Level 2 raised sheet/dialog (`0 10px 25px rgba(15,23,42,0.14)`).
- **Touch targets & Motion:** Minimum `48 x 48 px` (`min-height: 48px; min-width: 48px`) across buttons, tabs, steppers, and inputs, >= `8px` gap; `180ms cubic-bezier(0.2, 0, 0, 1)` respecting `@media (prefers-reduced-motion: reduce)`.

---

## 2. Design System (`/apps/web/src/ui`) & i18n (`/apps/web/src/i18n`)

- **Core Components to build once in `/apps/web/src/ui`:**
  `Button` (primary/secondary/ghost/danger + loading), `IconButton`, `TextField`, `PhoneField` (`+91` prefix, `inputMode="numeric"`), `OTPInput` (6-digit auto-advance, paste, `autocomplete="one-time-code"`), `DatePicker` (`Today`/`Tomorrow`/`This Weekend` quick chips), `Stepper` (48 px `- / count / +`), `Card`, `Badge` / `StatusChip` (color + text/icon), `Tabs`, `BottomSheet`, `Modal` / `ConfirmDialog` (focus trap + Escape + restore focus), `Toast` / `Banner`, `Skeleton`, `EmptyState`, `ErrorState` (with retry), `OfflineBanner`, `ListItem`, `PriceBreakdown`, `Timeline` (ordered stops & estimated times), `StickyActionBar`, `Table` (collapses into stacked cards `< 768 px`).
- **i18n & Indian Formatters (`/apps/web/src/i18n`):**
  All user-facing strings keyed via `t(key, params?)` (English active, structured for future Malayalam/Hindi). Formatting helpers: `formatInrIndian` (`₹1,25,000`), `formatTime12h` (`6:30 AM` IST), `formatDateShort` (`Thu, 17 Dec`).
- **Dev Preview Route (`/ui-preview`, active in `import.meta.env.DEV` only):**
  Displays every design-system component & state (`loading`, `empty`, `error`, `long Malayalam string test`) for fast visual verification.

---

## 3. Dependency Proposals (**Ask Before Adding — Rule §3 & §3.3**)

1. **`lucide-react` (runtime dependency in `apps/web`):**
   - _Purpose:_ Crisp, consistent, tree-shaken 24 px SVG UI icons (arrows, swap, bus, QR, shield/lock, clock, phone, alert, GPS signal) replacing inconsistent Unicode glyphs (`←`, `→`).
   - _Why built-in isn't enough:_ Hand-authoring/maintaining 20+ accessible vector icons is brittle and easy to mismatch stroke widths.
   - _Maintenance & License:_ MIT license, actively maintained (`lucide.dev`), ~2–4 KB gzipped after Vite tree-shaking.
2. **`@playwright/test` (`devDependency` at workspace/web level — zero production bundle impact):**
   - _Purpose:_ Automated browser E2E UI + responsive screenshot regression tests (`search -> book -> pay (mock) -> ticket`, QR guest flow, cancel refund preview, driver start/stop, operator ticket verify) per `ui-guidelines.md §9.6`.
   - _Maintenance & License:_ Apache-2.0, Microsoft-maintained; can reuse existing installed Chrome (`channel: 'chrome'` or Chromium).
3. _No CSS framework or Radix runtime requested:_ Writing lightweight accessible modals/sheets directly in `/apps/web/src/ui` + CSS token modules avoids adding runtime bloat and keeps passenger entry JS near `~125 KB` gzip (well below the `150 KB` budget).

---

## 4. API Read-Only Data Questions (Hard Boundary §9 — Ask First)

Per `ui-guidelines.md §9` (_"do not change API contracts... If the UI needs data the API doesn't provide, stop and ask"_):

1. **Refund policy visibility before Pay button (`GET /trips/:id` & `GET /q/:qrToken`):**
   Currently `findPublicTripById()` returns stops and stop-fares, **but omits the operator's active cancellation/refund policy rules (`RefundRule[]`)**. May I add read-only `refundPolicy: { name: string; rules: RefundRule[] } | null` to `GET /trips/:id` (which feeds both Trip Booking & QR Booking) so passengers see `"Cancel 24h+ before: 90% back"` cleanly _before_ reserving/paying?
2. **Operator Today View "Recent Bookings" (`GET /operator/bookings`):**
   Currently operators have `GET /operator/trips` and `GET /operator/tickets/verify`, **but no paginated `GET /operator/bookings` list endpoint** for "recent bookings" on Today view (§4.8). Should I add a read-only paginated `GET /operator/bookings` endpoint scoped by `operator_id` (or defer recent-bookings list until approved)?

_If you prefer ZERO API additions at all, I can show refund preview cleanly immediately after seat hold (before Razorpay opens) and focus Operator Today View on live trips, occupancy bars, payout snapshot, and ticket verification._

---

## 5. Delivery Batches & Verification

- **Batch 0 — Foundation:** Tokens, `/apps/web/src/ui` components, `/apps/web/src/i18n`, offline listener, `/ui-preview` (dev only), contrast verification script + unit tests.
- **Batch A — Customer Search → Booking → Ticket → My Tickets:** Home search (swap button, Today/Tomorrow chips, sort/filter chips), Trip detail timeline + `Stepper` + `StickyActionBar` + `PriceBreakdown`, `/my-bookings` Upcoming/Past tabs, `/t/:ticketToken` scannable SVG QR + refund preview modal + share, shaped `Skeleton` loaders (fixing CLS/LCP).
- **Batch B — Appless QR Flow & Payment States:** Strip global chrome on `/q/:qrToken`, 3-step indicator, `PhoneField` + `OTPInput`, resume banner, UPI-first payment guidance, calm countdown timer, retry/expired-hold/failed/late-success recovery states.
- **Batch C — Live Tracking (`/track/:tripId`):** Full-height `MapView` (remove duplicate attribution), mobile `BottomSheet` with ETA, next stop, last-updated relative time, boarding stop highlight, Recenter button, calm stale/waiting states.
- **Batch D — Driver App (`/driver`):** Distraction-free driver layout (no passenger nav), sunlight-readable high-contrast GPS + WakeLock status banner, large touch buttons (`>= 56 px`), explicit `ConfirmDialog` on End Trip.
- **Batch E — Operator Dashboard (`/operator`):** "Today" default tab with occupancy bars, payout snapshot cards, collapsible responsive mobile tables → cards, clean grouped navigation (no horizontal tab scrollbar clip), prominent green/red ticket verification feedback.
- **Batch F — Super Admin (`/admin`), Playwright E2E Suite & Final UI Report:** Admin queue + payout statement detail dialog + Operators list + Audit Log filter + Integrity Check panel, Playwright E2E critical journey tests, fresh 360/390/1280 screenshots + Lighthouse comparison + `PROGRESS.md` final update.

**After each batch:** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm test:integration`, acceptance checklist sweep, Malayalam wrap check, Lighthouse mobile check, and clean batch merge/commit.

---

**STOPPING AT CP-UI1:** Please approve (1) the proposed palette/tokens, (2) adding `lucide-react` + `@playwright/test`, and (3) whether to allow the two additive read-only API fields (`refundPolicy` on `GET /trips/:id`, `GET /operator/bookings`).
