# ui-guidelines.md — UI/UX Guidelines and Improvement Procedure

Companion to `rules.md`, `architecture.md` and `build-playbook.md`. If this file conflicts with `rules.md`, **rules.md wins**.

Purpose: turn the current simple UI into a fast, trustworthy, polished product for passengers, drivers and operators in India, without touching business logic.

---

## 1. Who we design for

- **Passengers:** mostly on mid/low-end Android phones, often on patchy 4G, often in a hurry, many arriving from a QR scan with no account. English plus Malayalam readiness (Kerala first). Pay with UPI.
- **Drivers:** using the phone mid-route, sometimes with gloves or in sunlight. Need huge buttons and almost no reading.
- **Operators/conductors:** small business owners, not technical. Need to see "today" at a glance and verify tickets fast.
- **Super admin:** the platform owner; dense tables are acceptable but must be clean.

Design for the passenger on a 360 px wide phone first. Desktop is secondary for passengers, primary for operator/admin dashboards (but still responsive).

## 2. Principles

1. **Speed is UX.** Fewer steps, fewer fields, instant feedback. A QR scan should reach a payable booking in under ~5 taps.
2. **Show the price and the refund policy before the pay button.** No surprises, no hidden fees. If a convenience fee exists, show it as its own line.
3. **Honest urgency only.** Show real seat counts ("3 seats left") from live data. No fake countdowns, fake popularity, or dark patterns.
4. **Every state is designed:** loading, empty, error, offline, success, expired, and "something changed" (for example, seats sold out while the user was on the page).
5. **One primary action per screen**, always visible (sticky bottom bar on mobile).
6. **Recoverable:** a closed payment window, a failed payment or a lost connection must always lead to a clear next step, never a dead end.
7. **Plain language.** Short sentences, no jargon, no internal terms ("hold", "webhook", "order"). Use "reserved for 10 minutes", "payment pending".
8. **Accessible by default** (section 8).
9. **Consistent:** one design system, no one-off styles.

## 3. Design system

Create a small design system in `/apps/web/src/ui` (or a shared package if reused by several apps). Do not hard-code colors, spacing or font sizes in feature code.

### 3.1 Tokens (proposed defaults; the human may change the palette)

- **Color roles (semantic, not literal):** `primary`, `primary-contrast`, `surface`, `surface-alt`, `border`, `text`, `text-muted`, `success`, `warning`, `danger`, `info`, `focus-ring`.
  - Suggested direction: a confident blue or teal primary on a clean white/very light grey surface, with strong, calm status colors (green for confirmed, amber for pending, red for cancelled/failed).
  - Every text/background pair must meet **WCAG AA** contrast (4.5:1 body, 3:1 large text and UI components). Verify with a script or tool and record results.
  - Build tokens as CSS variables so a dark theme can be added later without refactoring. Dark mode is **not required** for v1.
- **Typography:** system UI font stack for Latin plus **Noto Sans Malayalam** (or another well-supported Malayalam font) as the fallback so mixed text renders correctly. Self-host fonts or use `font-display: swap`; keep font payload small. Scale: 12 / 14 / 16 / 18 / 20 / 24 / 32. Body text 16 px minimum on mobile. Line height roomy enough for Malayalam glyphs.
- **Spacing:** 4 px base scale (4, 8, 12, 16, 24, 32, 48).
- **Radius:** small and consistent (for example 8 px cards, 12 px sheets, full for pills).
- **Elevation:** at most two levels (flat card with border, raised sheet/modal).
- **Touch targets:** minimum **48 x 48 px**; at least 8 px between adjacent targets.
- **Motion:** 150 to 250 ms ease-out for transitions; respect `prefers-reduced-motion`.
- **Icons:** one consistent open-license icon set (propose, for example Lucide), tree-shaken.

### 3.2 Core components (build once, reuse everywhere)

Button (primary/secondary/ghost/danger, loading state), IconButton, TextField (label above, helper/error text, inputmode and autocomplete attributes), PhoneField (+91 prefix, numeric keypad), OTPInput (auto-advance, paste support, `autocomplete="one-time-code"`), DatePicker (mobile-friendly, quick chips: Today, Tomorrow, Weekend), Stepper (seat count), Card, Badge/StatusChip, Tabs, BottomSheet, Modal/Dialog (focus trap), Toast/Banner, Skeleton, EmptyState, ErrorState, ListItem, PriceBreakdown, Timeline (route stops), StickyActionBar, Table (responsive: becomes cards on small screens), ConfirmDialog.

Rule: new UI uses these components. If a component is missing, add it to the design system first.

### 3.3 Dependencies

Prefer a small, well-maintained stack. **Ask before adding any dependency.** Reasonable proposals: Tailwind CSS (or CSS modules with tokens), a headless accessible primitives library (for example Radix UI) for dialogs/sheets/tabs, and an icon library. Avoid large UI kits that bloat the bundle.

## 4. Screen specifications

### 4.1 Customer: search and results

- **Home/search:** From, To (with stop search and recent/popular routes), Date with quick chips, one clear "Search buses" button. Prefill the last search. Swap-places button.
- **Results list:** each card shows departure time (large), arrival/duration, from to stops, operator and bus name, fare, **seats left** (badge; red/amber when low, "Sold out" disabled state), and one tap to open. Sort (earliest, cheapest) and simple filters as chips. Live seat counts update in place without layout jumps.
- **Empty:** "No buses on this date" with next/previous day shortcuts and a "notify me" idea noted as future (do not build).

### 4.2 Customer: trip details and booking

- **Trip details:** route timeline with stops and times, boarding/dropping selection if applicable, bus info, a compact **cancellation policy** table in plain language ("Cancel up to 24 h before: 90% back").
- **Booking form:** seat-count stepper with max by availability, passenger name and phone (prefilled for returning users), email optional. Inline validation, keyboard types matched to fields.
- **Sticky bottom bar:** total price with a tap-to-expand breakdown (fare × seats, fees, total) and the primary **Pay ₹X** button.
- **Hold awareness:** after reserving, show a calm timer ("Seats reserved for 9:42") and what happens if it runs out; if it expires, offer one-tap re-check.
- **Recurring booking:** calendar with presets (Next 7 days, Weekdays only, Custom), availability dots per date, unavailable dates clearly marked, summary of dates and total before paying.

### 4.3 Customer: payment

- UPI first; show a short "Complete the payment in your UPI app, then come back" message with a visible status that updates when the webhook confirms.
- Handle: user returns without paying (offer to retry, show remaining hold time); payment pending (explain that confirmation may take a minute, do not allow duplicate payment); payment failed (clear reason if known and a retry button); late success after expiry (explain refund path in plain words).
- Show a trust footer: secure payment by Razorpay, refund policy link.

### 4.4 Customer: ticket and my tickets

- **Ticket:** status chip, large ticket code and scannable QR for the conductor, journey summary (from, to, date, time, bus, seats, passenger), **Track bus** button when the trip is near or active, **Cancel** with a clear refund preview ("You will get ₹X back (Y%)") and a confirm step, share ticket link, add-to-calendar (optional, ask first).
- **My tickets:** Upcoming / Past tabs, cards with status, quick access to the QR. Cancelled and refunded states show refund progress.

### 4.5 Customer: live tracking

- Full-height map with a bottom sheet: ETA, next stop, bus name, last-updated time.
- Moving bus marker (smooth, no map reloads), route line, passenger's boarding stop highlighted, "Recenter" button.
- Clear stale state ("Last seen 2 min ago") and unavailable state ("Tracking starts when the trip begins").
- Keep all map code inside the `MapView` wrapper; always show attribution.

### 4.6 Appless QR flow

- Strip chrome: no global navigation, minimal header with operator/bus name, 3 clear steps (Choose trip → Your details → Pay). Show progress. Resume gracefully after switching apps.
- Works without an account; offer "Save this ticket" via the ticket link and optional notifications at the end, not at the start.

### 4.7 Driver app

- Single-purpose screen: today's trip, a huge **Start trip** / **End trip** button (confirm on End), a GPS status indicator with plain words ("Sharing location", "Waiting for GPS", "Location off: tap to fix"), viewers count optional.
- High contrast, readable in sunlight, minimal text, keep screen awake, clear warnings when permission is denied or the screen locks.

### 4.8 Operator dashboard

- **Today view first:** today's trips with occupancy bars, status, next departure, quick actions (open trip, cancel trip with impact summary, verify ticket).
- Revenue/payout snapshot cards (pending balance, next payout), recent bookings, simple trends.
- Management screens (buses, routes, schedules, drivers, refund policy): forms with sensible defaults, inline validation, preview of generated trips, destructive actions behind confirm dialogs.
- **Ticket verification:** large input/scan field, instant green/red result with passenger name and seat count.
- Tables collapse into cards on mobile; filters and date ranges persist.

### 4.9 Super admin

- Operators list, payouts approval queue with line-item detail, audit log with filters, integrity-check results. Clean dense tables are fine; keep actions explicit and confirmable.

## 5. States and feedback (required for every screen)

| State        | Requirement                                                                              |
| ------------ | ---------------------------------------------------------------------------------------- |
| Loading      | Skeletons shaped like the final layout; no spinners-only screens longer than 300 ms      |
| Empty        | Friendly explanation + next action                                                       |
| Error        | Plain-language message, retry button, no technical details; log details separately       |
| Offline      | Banner and graceful read-only behavior where possible; queue nothing involving money     |
| Success      | Clear confirmation with the next step                                                    |
| Conflict     | "Seats just sold out" or "price changed": explain and offer alternatives                 |
| Long content | Names, stop names and Malayalam text must wrap, never overflow or truncate critical info |

## 6. Microcopy

- Write in a friendly, direct tone: "Pay ₹450", not "Proceed to payment gateway".
- Use the ₹ symbol and Indian number formatting (₹1,25,000), 12-hour times with AM/PM, dates like "Fri, 18 Dec".
- Error messages say what happened and what to do next: "That OTP didn't match. Check the code and try again."
- All user-facing strings go through the i18n layer (message keys + locale). English now; structure so Malayalam and Hindi can be added without code changes. Never concatenate translated fragments into sentences.

## 7. Performance budgets

- Mobile Lighthouse (4G, mid-range Android profile): Performance ≥ 85, Accessibility ≥ 95, Best Practices ≥ 95, PWA checks passing, on the search, booking and ticket pages.
- Passenger entry JavaScript (QR flow) ideally under about 150 KB gzipped; lazy-load the map, charts, and operator/admin code; route-based code splitting.
- No layout shift when seat counts update or fonts load (reserve space).
- Images: avoid decorative images; use SVG icons; compress anything else.
- Service worker caches the app shell and static assets only. **Never cache booking, payment, ticket-status or location API responses in a way that can show stale or wrong data.**

## 8. Accessibility checklist

- Semantic HTML, labels tied to inputs, visible focus states, logical tab order, no keyboard traps (dialogs trap focus correctly and restore it).
- Contrast AA, never rely on color alone (status chips also use text/icons).
- Live seat count and payment status changes announced with `aria-live` (polite).
- Respect `prefers-reduced-motion` and user font-size settings (use rem).
- Form errors announced and linked with `aria-describedby`.
- Test with keyboard only and a screen reader pass on the booking flow.

## 9. UI improvement procedure (what the agent does)

**Hard boundaries:** do not change API contracts, database schema, business rules, money logic or authorization. UI work only. If the UI needs data the API doesn't provide, stop and ask (write the proposed change to `decisions.md`). Keep tracking map code inside `MapView`. Keep all existing tests passing.

1. **Audit.** Run the app. Capture screenshots of every screen and state at 360x800, 390x844 and 1280x800. Write `/docs/ui-audit.md`: for each screen, list problems (hierarchy, spacing, clarity, missing states, accessibility, copy, performance) with severity. Include current Lighthouse scores.
2. **Plan.** Write `/docs/plans/ui-improvement.md`: proposed tokens (palette, type scale), component list, dependency proposals (ask first), order of work, and the screens in each batch. Wait for the human's approval of the palette and dependencies (checkpoint **CP-UI1**), unless the human already approved them.
3. **Foundation.** Implement tokens, the component library and a simple internal "components preview" page (dev only) showing every component and state.
4. **Batches** (merge after each passes its checks): (a) customer search to ticket flow, (b) QR/appless flow and payment states, (c) tracking page, (d) driver app, (e) operator dashboard, (f) admin.
5. **Per batch checks:** responsive screenshots, keyboard and screen-reader pass, Lighthouse run, all states present (section 5), copy through i18n, no hard-coded colors/sizes, existing unit and integration tests still green.
6. **Automated UI tests:** add end-to-end tests (Playwright, ask before adding) for the critical journeys: search → book → pay (mock) → ticket; QR guest flow; cancel with refund preview; driver start/stop; operator verify ticket. Add screenshot assertions only for a few stable key screens to avoid flaky tests.
7. **Report** (and update `PROGRESS.md`): before/after screenshots, Lighthouse before/after, accessibility findings, UNVERIFIED items (for example real-device checks), and remaining backlog.

### Acceptance checklist (every screen)

- [ ] Uses design-system components and tokens only
- [ ] Works at 360 px width; no horizontal scroll
- [ ] All states designed (loading, empty, error, offline, success)
- [ ] 48 px touch targets; AA contrast; keyboard navigable
- [ ] Strings through i18n; Malayalam text does not break the layout (test with a long Malayalam sample)
- [ ] Price and refund policy visible before payment
- [ ] No stale data shown for seats, payments or location
- [ ] Lighthouse budgets met or exceptions justified
- [ ] No business-logic changes included

## 10. Out of scope for the UI pass

Dark mode, native apps, seat-map selection UI, wallet UI, animations beyond subtle transitions, marketing website, regional-language translations themselves (only readiness), and any gamification or fake-urgency features.
