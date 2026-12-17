# UI/UX Audit Report (`docs/ui-audit.md`)

**Audit Date:** 2026-12-17  
**Target Build:** `ui-foundation-and-api-reads` (`9b92e2f`, `apps/web/dist` production Vite bundle) served locally against isolated seeded PostgreSQL 19 fixtures.  
**Viewports Inspected:** `360x800` (primary mobile), `390x844` (standard mobile), `1280x800` (desktop).  
**Bundle Baseline:** `index` JS `138.98 KB` gzip (`477.93 KB` raw), `index` CSS `2.75 KB` gzip (`13.60 KB` raw), `maplibre-gl` split chunk `311.28 KB` gzip (`1,127.07 KB` raw).

---

## 1. Lighthouse Mobile Scores (Pre-Polish Baseline)

Measured via `lighthouse@13.9.0` (mobile profile, `--max-wait-for-load=15000`) on `apps/web/dist`:

| Page            | Route             | Performance | Accessibility | Best Practices | SEO | FCP     | LCP     | CLS     | Budgets Status                                    |
| --------------- | ----------------- | ----------: | ------------: | -------------: | --: | ------- | ------- | ------- | ------------------------------------------------- |
| Home Search     | `/`               |         100 |           100 |            100 |  91 | `0.8 s` | `0.8 s` | `0.000` | Passes Perf (>=85) & A11y (>=95)                  |
| Trip Detail     | `/trips/:id`      |          80 |           100 |             96 |  91 | `0.8 s` | `3.8 s` | `0.173` | **FAILS** Perf (<85), LCP (>2.5 s) & CLS (<0.1)   |
| Appless QR Flow | `/q/:qrToken`     |         100 |           100 |            100 |  91 | `0.8 s` | `0.8 s` | `0.000` | Passes Perf (>=85) & A11y (>=95)                  |
| Ticket Pass     | `/t/:ticketToken` |          85 |            95 |            100 |  91 | `0.8 s` | `3.8 s` | `0.097` | Borderline A11y (95), slow LCP (3.8 s), CLS 0.097 |

_Root cause of Trip Detail & Ticket regressions:_ Loading `<Skeleton variant="card" />` / `<Skeleton variant="ticket" />` dimensions do not match the loaded multi-card height (route timeline + refund policy table + booking form + sticky bar on `/trips/:id`, and full ticket card + 3 action buttons + trust footer on `/t/:ticketToken`), causing `CLS 0.173` / `0.097` and pushing LCP to `3.8 s`.

---

## 2. Visual Identity, Craft & Motion Diagnosis (Playbook §1–§2)

1. **Generic SaaS look & feel (High):** Built on `#0B5CAD` blue + `#F8FAFC` slate with identical `8 px` bordered `.ui-card` boxes (`0 1px 2px` shadow) on every screen. Zero Kerala private-bus character (no livery contrast, destination-board hierarchy, or paper-ticket craft).
2. **Default template chrome & copy anti-patterns (Medium):** Middle-dot meta strings (`Malabar Express · Malabar Cruiser`, `Local Private Bus Booking · All times in IST (Asia/Kolkata)`), `"WORD — fragment"` headings (`Super Admin — Payouts & Platform Health`, `Malabar Express — Malabar Cruiser`), and yellow warning triangles (`⚠`) on normal `"In transit"` status badges.
3. **Typography defaults (High):** Relies purely on OS `system-ui` / `Segoe UI`, with no self-hosted Malayalam+Latin display or UI fonts, so Malayalam signage has no intentional typographic pairing or verified self-hosted fallback.
4. **Zero motion system & loaders (High):** No motion tokens (`--dur-*`, `--ease-*`), no `prefers-reduced-motion` lite mode, no road-and-bus search loader, no live seat-count roll/pulse, no countdown ring on payment holds, no dedicated payment-waiting bus-on-road stepper, no ticket print-and-stamp signature moment, no smooth `requestAnimationFrame` bus marker interpolation, and no spring sheet/dialog transitions.
5. **Zero custom SVG iconography/illustrations (Medium):** Empty states, splash, ticket stub, and tracking states have no bespoke bus/stop/ticket/stamp SVGs.

---

## 3. Concrete Visual & UX Defects Observed in `360x800`, `390x844`, `1280x800` Screenshots

| Screen / Component       | Severity   | Viewport(s)       | Observed Defect in Screenshots / Code                                                                                                                                                                                                                                                                       |
| ------------------------ | ---------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PhoneField` (`+91`)     | **High**   | 360, 390, 1280    | `.ui-phone-prefix` lacks `white-space: nowrap; flex-shrink: 0;` — renders `+9` above `1` (`+9\n1`) on `/trips/:id`, `/q/:qrToken`, and `/admin` login across all widths.                                                                                                                                    |
| `MapView` (`/track`)     | **High**   | 1280x800, 360x800 | On `1280x800`, MapLibre canvas only fills the top-left ~300x300 px corner, leaving huge blank whitespace (`map.resize()` missing after dynamic CSS load, plus undefined `--color-surface-muted`). On `360x800`, attribution text duplicates twice in a tall white strip; no bottom sheet for ETA/next stop. |
| Appless QR (`/q/:token`) | **High**   | 360, 390, 1280    | Renders all ~26+ departures across 30 days as stacked cards above the form, forcing ~3,500 px of vertical scrolling before reaching boarding point, seats, name, phone, and Pay.                                                                                                                            |
| Trip Detail (`/trips`)   | **High**   | 360, 390, 1280    | `CLS 0.173` & `LCP 3.8 s`; `Boarding point` select text clips (`Thrissur Sakthan Stand (8`); `StickyActionBar` floats over mid-page tabs on full scroll and has no expandable breakdown drawer.                                                                                                             |
| Home Search & Results    | **Medium** | 360, 390          | Top header consumes ~150 px before the search card; result cards wrap the price + `Select seats` block onto a second left-aligned row leaving dead space on the right; chips wrap awkwardly.                                                                                                                |
| Ticket (`/t/:token`)     | **Medium** | 360, 390, 1280    | Flat pale-green rectangle with raw code + QR; no perforated paper stub, stamp, or hierarchy; 3 stacked buttons on mobile; `CLS 0.097`.                                                                                                                                                                      |
| Driver (`/driver`)       | **High**   | 360, 1280         | Renders **two** identical `"Location permission is off"` banners (red danger + yellow warning) AND nests a green `"Screen kept awake"` badge inside the red error banner. Active trip uses warning triangle badge.                                                                                          |
| Operator (`/operator`)   | **High**   | 360, 1280         | Initial load flashes `0` KPIs and `"No trips scheduled for today"` simultaneously alongside skeleton cards; 7 pill tabs wrap onto 4 rows on 360 px; 3% occupancy bar (`1/40`) is barely a 2 px dot.                                                                                                         |
| `PushPermissionPrompt`   | **Low**    | Ticket / Group    | Still uses legacy `.alert` / `.btn` CSS classes instead of design-system `Banner` / `Button`.                                                                                                                                                                                                               |
| `MyBookingsPage`         | **Low**    | 360, 1280         | Notification preference checkboxes use unstyled default `<input type="checkbox">` controls without 48 px touch wrappers.                                                                                                                                                                                    |
