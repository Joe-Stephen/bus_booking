# UI Visual Identity & Motion Direction (`docs/ui-direction.md`)

Companion to [ui-polish-playbook.md](./ui-polish-playbook.md), [ui-guidelines.md](./ui-guidelines.md), and [ui-audit.md](./ui-audit.md).  
**Checkpoint:** Stop at **CP-UI1** for human choice of direction (or mix of elements) and approval of proposed dependencies.

---

## 1. Three Distinct Directions Grounded in Kerala Private-Bus Culture

### Direction 1 — **Chalo Livery** (Painted Private-Bus Livery & Punched Paper Ticket)

- **Color Palette (WCAG AA verified):**
  - Base (`--color-bg`): `#F4F6F8` — Cool Monsoon Asphalt Mist (crisp off-white, not cream)
  - Surface (`--color-surface`): `#FFFFFF` — Ticket Paper White (subtle container `#EAEFF4`)
  - Text (`--color-text`): `#111820` — Tarmac Ink (`17.87:1` on white) / Muted `#455464` (`7.17:1` on `#F4F6F8`)
  - Primary Action (`--color-primary`): `#0F5238` — Signal Canopy Green (`9.19:1` with `#FFFFFF` contrast)
  - Accent (`--color-accent`): `#F59E0B` — Painted Marigold Livery Stripe (`8.32:1` with `#111820` ink; never white text on amber)
  - Status Colors: Confirmed `#15803D` on `#DCFCE7` (`4.57:1`), Pending `#92400E` on `#FEF3C7` (`6.37:1`), Cancelled/Failed `#B91C1C` on `#FEE2E2` (`5.30:1`), Info `#0C548A` on `#E0F2FE`
- **Typography (Open-licensed, self-hosted Latin + Malayalam, `font-display: swap`):**
  - Display & Numerals: **Baloo Chettan 2** (`@fontsource-variable/baloo-chettan-2`, OFL-1.1, Ek Type) — chunky, friendly rounded letters & numerals echoing hand-painted Kerala bus nameplates (`മലബാർ എക്സ്പ്രസ്`).
  - Body, Forms & Dense Tables: **Noto Sans Malayalam** (`@fontsource-variable/noto-sans-malayalam`, OFL-1.1) — ultra-legible Latin + Malayalam body copy with generous stacked-glyph line height (`1.5` body / `1.25` display).
- **Layout Concept:**
  Asymmetric livery-band header + horizontal timetable strip cards + perforated two-part paper ticket. Search sits inside a dark-ink (`#111820`) dispatch bar trimmed with a crisp 4 px marigold livery stripe; search results read left-to-right like painted side-route boards (departure time left, stand-to-stand route center, fare + seat pill right); confirmed bookings render as a true perforated paper ticket separating journey summary from the conductor stub.

```text
SEARCH RESULTS (360px)                 BOOKING (360px)                    CONFIRMED TICKET (360px)
+----------------------------------+   +------------------------------+   +------------------------------+
| [BusIcon] BusBook    [My Tickets]|   | <- Back to buses             |   | ╔══════════════════════════╗ |
| ▒▒▒▒▒▒ Marigold Livery Stripe ▒▒▒|   | Thrissur -> Vyttila  8:30 AM |   | ║ MALABAR EXPRESS   [PAID] ║ |
| From [Thrissur Sakthan v]  [Swap]|   | [38 of 40 seats]             |   | ║ Thrissur -> Ernakulam    ║ |
| To   [Ernakulam Vyttila]         |   | o 8:30 AM Thrissur Sakthan   |   | ║ Sat, 19 Dec · 8:30 AM    ║ |
| [Today] [Tomorrow] [Sat]         |   | | 9:15 AM Chalakudy Town     |   | ║ Asha Nair · 2 seats ·₹360║ |
| [        Search buses          ] |   | ● 10:15 AM Vyttila Hub       |   | ╟───○─○─○─○─○─○─○─○─○─○────╢ |
+----------------------------------+   | Refund rules (before Pay)    |   | ║  [  CONFIRMED  ]         ║ |
  2 buses · [Earliest] [Cheapest]      |  24h+: 90% | 6h+: 50% | <6h 0%   |   ║  (STAMP)  H4JVNLU4  [QR] ║ |
+----------------------------------+   | Boarding / Drop-off / Seats  |   | ║                          ║ |
| 8:30 AM   Thrissur -> Vyttila    |   | +91 [9895123456]  [Send OTP] |   | ╚══════════════════════════╝ |
| 1h 45m    Malabar Cruiser        |   +------------------------------+   | [ Track live bus ]           |
| [38 left]          ₹180 [Select] |   | ₹180 (1 seat)  [Pay ₹180]    |   | [Share] [Cancel (₹324 back)] |
+----------------------------------+   +------------------------------+   +------------------------------+
```

- **Signature Element & Motion Idea:**
  **The Printed & Stamped Conductor Ticket** (`#1` in Playbook §2). When payment confirms, the ticket card "prints" downward (`translateY(-28px) -> 0`) out of a subtle ticket-slot rule, the perforated seam settles, an oval ink stamp (`CONFIRMED` / tick) thuds onto the stub (`scale(1.4) rotate(-8deg) -> scale(1) rotate(-4deg)` spring), the check stroke draws in, and `navigator.vibrate([15, 30, 20])` fires on supported devices. Tap anywhere to skip; reduced-motion renders an instant clean fade + check.
- **Principles:**
  1. Spend boldness in ONE place (the livery dispatch bar + printed conductor stub) while keeping form inputs quiet, spacious, and glare-proof.
  2. Never use amber/marigold for white text; pair marigold strictly with `#111820` ink.
  3. Built-in ticket metaphor makes UPI confirmation unmistakable to first-time rural/urban passengers.

---

### Direction 2 — **Stand Board** (Bus-Stand Destination Board & Split-Flap Timetable)

- **Color Palette (WCAG AA verified):**
  - Base (`--color-bg`): `#EEF1F5` — Concrete Stand Platform
  - Surface (`--color-surface`): `#FFFFFF` (Timetable Card) / Stand Board Header `#18202C` (Charcoal Metal)
  - Text (`--color-text`): `#141B24` (`17.33:1` on white) / Muted `#4B5868` (`6.40:1` on `#EEF1F5`)
  - Primary Action (`--color-primary`): `#1B4D89` — Kochi Harbour Cobalt (`8.50:1` with `#FFFFFF`)
  - Accent (`--color-accent`): `#F5B700` — Route-Board Yellow (`9.62:1` with `#141B24` ink; `9.09:1` on `#18202C` board)
  - Status Colors: Confirmed `#146C43` on `#E6F4EA`, Pending `#8F5200` on `#FFF4DB`, Cancelled/Failed `#B42318` on `#FDECEC`, Info `#0B5CAD` on `#EBF4FF`
- **Typography (Open-licensed, self-hosted Latin + Malayalam, `font-display: swap`):**
  - Display & Timetable Tiles: **Anek Malayalam** (`@fontsource-variable/anek-malayalam`, OFL-1.1, Ek Type) — condensed-to-normal variable grotesk tailored for high-density destination boards (`തൃശ്ശൂർ — വൈറ്റില`).
  - Body & Forms: **Noto Sans Malayalam** (`@fontsource-variable/noto-sans-malayalam`, OFL-1.1).
- **Layout Concept:**
  Structured departure-bay timetable grid. The top charcoal stand board holds compact `From / To / Date` pickers with yellow bay indicators. Results render as tight tabular timetable rows separated by clean horizontal rules (no stacked border-heavy boxes) with an inverted charcoal+yellow time block on the left.

```text
SEARCH RESULTS (360px)                 BOOKING (360px)                    CONFIRMED TICKET (360px)
+----------------------------------+   +------------------------------+   +------------------------------+
| ▌STANDBOARD·BusBook   [Tickets]  |   | <- Departures | Bay KL-08    |   | [BAY PASS · CONFIRMED]       |
| [Thrissur] <-> [Vyttila] [Sat19] |   | 8:30 AM  Thrissur -> Vyttila |   | ┌──────┐ Thrissur -> Vyttila |
| [        Find departures       ] |   | [38 SEATS OPEN]              |   | │8:30AM│ Sat, 19 Dec · KL08  |
+----------------------------------+   | Stop 1 -> Stop 2 -> Stop 3   |   | └──────┘ Asha Nair · 2 seats |
  Sort: [Time] [Fare] [Open seats]     | Cancellation slabs (24h/6h)  |   | ┌──────────────────────────┐ |
+--------+-------------------------+   | Boarding / Drop-off / Seats  |   | │ CODE: H4JVNLU4    [ QR ] │ |
| 08:30  | Thrissur -> Vyttila     |   | +91 [9895123456]  [Send OTP] |   | └──────────────────────────┘ |
|  AM    | Malabar Cruiser  ₹180   |   +------------------------------+   | [Track live bus]             |
| [38]   |                [Book]   |   | Total ₹180     [Pay ₹180]    |   | [Share] [Cancel (90% back)]  |
+--------+-------------------------+   +------------------------------+   +------------------------------+
```

- **Signature Element & Motion Idea:**
  **The Split-Flap Destination Board** (`#2` in Playbook §2). When search results filter/sort or live `seats:update` WebSocket events arrive, departure time tiles and seat counters perform a crisp `180 ms` 3D `rotateX` flip (`transform` only) accompanied by a momentary `#F5B700` yellow highlight flash.
- **Principles:**
  1. Timetable density: commuters scan 5–6 departures without scrolling through bloated cards.
  2. High-visibility dark board + yellow telemetry matches physical Sakthan/Vyttila bus stand signage.
  3. Built around tabular figures (`font-variant-numeric: tabular-nums`) so times and seat counts never jitter.

---

### Direction 3 — **Backwater Express** (Coastal Highway Teal, Laterite Pin & Continuous Route Ribbon)

- **Color Palette (WCAG AA verified):**
  - Base (`--color-bg`): `#F2F6F5` — Coastal Mist
  - Surface (`--color-surface`): `#FFFFFF` / Tonal Band `#E5EEEC`
  - Text (`--color-text`): `#102220` — Mangrove Ink (`16.51:1` on white) / Muted `#3E5955` (`6.97:1` on `#F2F6F5`)
  - Primary Action (`--color-primary`): `#0B6B5F` — Backwater Teal (`6.40:1` with `#FFFFFF`)
  - Accent (`--color-accent`): `#C84B28` — Laterite Marker (`4.67:1` with `#FFFFFF`, reserved for live bus marker, low-seat alerts, and key route nodes)
  - Status Colors: Confirmed `#166534` on `#DCFCE7`, Pending `#92400E` on `#FEF3C7`, Cancelled/Failed `#991B1B` on `#FEE2E2`, Info `#0E7490` on `#ECFEFF`
- **Typography (Open-licensed, self-hosted Latin + Malayalam, `font-display: swap`):**
  - Headings & Stop Names: **Manjari** (`@fontsource/manjari`, OFL-1.1, Swathanthra Malayalam Computing) — airy geometric Malayalam + Latin with warm humanist curves.
  - UI Controls & Numerals: **Anek Malayalam** (`@fontsource-variable/anek-malayalam`, OFL-1.1).
- **Layout Concept:**
  Borderless tonal bands connected by a continuous vertical route line. Instead of wrapping every widget in a bordered white box, the search hero, results list, stop timeline, and tracking sheet use alternating mist/white surface bands tied together by a left-edge transit rail.

```text
SEARCH RESULTS (360px)                 BOOKING (360px)                    CONFIRMED TICKET (360px)
+----------------------------------+   +------------------------------+   +------------------------------+
| ~~ BusBook         [My Tickets]  |   | <- Buses | Malabar Express   |   | == CONFIRMED PASS ========== |
| Where are you headed today?      |   | ● Thrissur Sakthan  8:30 AM  |   | ● Thrissur Sakthan  8:30 AM  |
| [Thrissur]  <->  [Ernakulam]     |   | │ Chalakudy Town    9:15 AM  |   | │  (2 seats · ₹360)          |
| [Today] [Tomorrow]  [Search]     |   | ● Ernakulam Vyttila 10:15 AM |   | ● Ernakulam Vyttila 10:15 AM |
+----------------------------------+   +------------------------------+   |                              |
  2 buses · Earliest · Cheapest        | Refund tiers: 90% / 50% / 0% |   | Boarding code   H4JVNLU4     |
| 8:30 AM ──●─────────● 10:15 AM   |   | Boarding / Drop-off / Seats  |   | [   QR   ]                   |
| Thrissur -> Vyttila       ₹180   |   | +91 [9895123456]  [Send OTP] |   | [Track bus] [Share] [Cancel] |
| 38 seats open         [Select]   |   +------------------------------+   +------------------------------+
+----------------------------------+   | ₹180 total      [Pay ₹180]   |
                                       +------------------------------+
```

- **Signature Element & Motion Idea:**
  **The Travelling Bus Ribbon**. A bespoke SVG bus icon glides smoothly along an animated SVG stroke-dashoffset route path during payment confirmation, search loading beyond 400 ms, and live tracking route draw.
- **Principles:**
  1. Calm, clutter-free tonal layering (eliminates "card-inside-card" fatigue).
  2. Visual continuity from search -> timeline -> live map via the same transit rail motif.
  3. High-contrast laterite orange reserved solely for active bus position and scarce-seat urgency.

---

## 2. Self-Critique Against Generic Defaults (`ui-polish-playbook.md` §3.2)

Testing each direction against _"Would I arrive at this for any generic bus/travel app prompt?"_:

1. **Direction 1 ("Chalo Livery") Critique & Revision:**
   - _Initial generic trap:_ An earlier draft used warm `#FFFBF5` off-white + dark emerald + orange CTA, which drifted dangerously close to generic "cream + terracotta" SaaS templates, and used `"Malabar Express — Malabar Cruiser"` middle-dot strings.
   - _What changed:_ Replaced cream with **cool monsoon asphalt `#F4F6F8`**, anchored the livery in **Kerala bus-body contrast** (`#111820` dark ink + 4 px `#F59E0B` marigold stripe + `#0F5238` canopy green), paired **Baloo Chettan 2** (which has unmistakable Malayalam signage weight) with **Noto Sans Malayalam**, and made the **perforated paper conductor ticket + ink stamp** the sole visual hero instead of decorating every card.
2. **Direction 2 ("Stand Board") Critique & Revision:**
   - _Initial generic trap:_ Early version looked like a generic European airport/train split-flap UI with monospace uppercase eyebrows (`DEPARTURE BAY — LIVE`) and hairline zero-radius tables.
   - _What changed:_ Stripped all tracked-out ALL-CAPS eyebrows and raw monospace labels; switched to **Anek Malayalam** condensed numerals (legible in Malayalam and English without needing monospace), grounded the board proportions in Kerala bus-stand departure bays (`KL-08`, stand names), and constrained the split-flap flip strictly to live time/seat updates.
3. **Direction 3 ("Backwater Express") Critique & Revision:**
   - _Initial generic trap:_ Teal + white + orange accent with soft cards is the #1 default palette for generic Indian travel aggregators (RedBus/AbhiBus clones).
   - _What changed:_ Eliminated card borders in favor of **tonal surface bands**, brought in **Manjari** (born in Kerala's SMC Malayalam typography community), and shifted the visual focus onto the **continuous route ribbon** rather than gradient hero banners.

---

## 3. Recommendation: **Direction 1 — "Chalo Livery"**

I recommend **Direction 1 ("Chalo Livery")**, optionally pairing its printed-and-stamped paper ticket hero with a quiet, minimal number-tick animation (no full 3D flip) when live `seats:update` counts change:

1. **Emotional Trust at Payment:** Local private-bus passengers paying ₹180–₹400 via UPI on a mobile browser need immediate proof that their ticket is real and accepted by the conductor. A perforated ticket that slides out and gets stamped is both culturally authentic to Kerala conductors and functionally reassuring.
2. **Maximum Legibility in Sunlight & Low-End Phones:** `#0F5238` primary green (`9.19:1`) and `#111820` ink (`17.87:1`) on `#FFFFFF` / `#F4F6F8` stay razor-sharp under outdoor Kerala bus-stand glare — critical for `/driver` and `/q/:qrToken` QR scans.
3. **Smallest Font Payload:** `@fontsource-variable/baloo-chettan-2` (`135.9 KB` unpacked total across all files; `latin` + `malayalam` subsets under ~`60 KB`) + subsetted `@fontsource-variable/noto-sans-malayalam` keep total per-page font payload well within the ~`100 KB` budget.
4. **Clear Differentiation from Current UI:** Moves decisively away from `#0B5CAD` generic SaaS boxes without turning into a fragile dark-mode gimmick or cream-and-serif cliché.

---

## 4. Proposed Dependencies & Hard-Boundary Confirmation (CP-UI1)

Per `rules.md` §3 and `ui-polish-playbook.md` §5.4 & §8:

### Proposed New Packages (in `apps/web`)

1. **`motion` (`^15.0.3`, runtime dependency, lazy-loaded)**
   - _Purpose:_ Provides `<LazyMotion features={domAnimation}>` + `<m.div>` for gesture-driven drag-to-dismiss `BottomSheet` (live tracking & price drawers), spring ticket stamp, and smooth number tweening (`refund` count-up / KPI count-up) where CSS transitions alone fall short.
   - _Why built-in/existing isn't enough:_ Native CSS cannot drive velocity-aware touch drag-to-dismiss gestures on mobile bottom sheets or spring-physics numeric count-ups cleanly.
   - _Bundle impact:_ ~`30.3 KB` gzipped (`domAnimation` subset), **dynamically imported (`lazy`) only when sheets/modals/ticket-stamp/count-up mount — `0 KB` added to the initial passenger entry JS bundle** (`138.98 KB` gzip baseline stays within budget).
   - _Maintenance & License:_ MIT license, actively maintained (`v15.0.3`, published 2026-12-15).
2. **Self-hosted Latin + Malayalam Font Packages (per chosen direction — `OFL-1.1` license)**
   - For **Direction 1 (Recommended)**: `@fontsource-variable/baloo-chettan-2` (`5.3.1`, OFL-1.1, Ek Type) + `@fontsource-variable/noto-sans-malayalam` (`5.3.1`, OFL-1.1).
   - _(If Direction 2 is chosen: `@fontsource-variable/anek-malayalam` + `@fontsource-variable/noto-sans-malayalam`; if Direction 3: `@fontsource/manjari` + `@fontsource-variable/anek-malayalam`.)_
   - _Why built-in isn't enough:_ Desktop browsers and many budget phones lack consistent Malayalam display weights and fall back to mismatched OS fonts; self-hosting `.woff2` `latin` + `malayalam` subsets with `font-display: swap` prevents FOUT/CLS and keeps font payload under ~`100 KB` per page.

### Already Installed (No New Install Needed)

- `lucide-react` (`^1.92.0`, MIT) — crisp tree-shaken UI icons (`~2–4 KB` gzip).
- `@playwright/test` (`^1.66.0`, Apache-2.0, devDependency) — E2E + 360/390/1280 screenshot & animation capture.
- Custom SVG illustrations (bus, stop sign, ticket stub, stamp, map pin, empty/error scenes) will be hand-built inline/sprited (`< 3 KB` each) — **no Lottie/dotLottie or confetti runtime needed**.

### Hard Boundaries Confirmed

- **Zero** API contract changes, DB schema changes, business logic changes, money/ledger changes, or authorization changes. Razorpay stays in **test mode**. `MapView` keeps all MapLibre logic isolated with visible OSM/OpenFreeMap attribution.

---

**STOPPING AT CP-UI1:** Please reply with:

1. Your chosen direction (`Direction 1: Chalo Livery`, `Direction 2: Stand Board`, `Direction 3: Backwater Express`, or any mix of elements), and
2. Approval to install `motion` (lazy-loaded) + the chosen self-hosted `@fontsource*` Malayalam+Latin font package(s).
