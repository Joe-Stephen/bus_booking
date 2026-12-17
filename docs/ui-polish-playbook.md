# ui-polish-playbook.md — Visual Identity, Motion and Loaders

Addendum to `ui-guidelines.md`. The functional UI exists and works; this pass makes it **attractive, distinctive and alive** (animations, loaders, polish) without hurting speed or accessibility.

Precedence:
- **This file wins** over `ui-guidelines.md` on visual style and motion. In particular it **overrides** "animations beyond subtle transitions are out of scope" in `ui-guidelines.md` section 10.
- **`rules.md` and `ui-guidelines.md` still win** on: no business-logic/API/schema/money/auth changes, accessibility, i18n, state coverage, and performance budgets (with the adjustments in section 8).
- Like the playbook: never claim a check passed unless you ran it; mark anything you cannot verify `UNVERIFIED` in `PROGRESS.md`.

---

## 1. Why the current UI feels low-standard (diagnose first)

Typical causes in agent-built UIs: default component styling, one border radius and one shadow on everything, identical cards, no visual hierarchy, no brand identity, generic fonts, no loading or transition design, flat empty/error states, and no iteration against screenshots. Your job is to fix these with **deliberate choices**, not to add effects everywhere.

## 2. Design identity: be specific to this product

Ground the design in the subject: **local private buses in Kerala/India**, passengers hurrying to a stop, conductors, painted bus liveries, destination boards, paper tickets and punched stubs, route numbers, Malayalam signage. Distinctive visual choices should come from that world, not from a generic SaaS template.

**Avoid these defaults (they read as generated/templated):**
- Cream background + high-contrast serif + terracotta accent; near-black + single acid accent; newspaper-style hairlines with zero radius.
- The "SaaS card kit": identical rounded cards, one radius everywhere, the same soft grey shadow, decorative gradient washes.
- Template chrome: tracked-out ALL-CAPS eyebrow labels above headings, middle-dot meta strings, "WORD — fragment" labels, "→" appended to buttons, monospace for small labels, numbered markers on content that is not a sequence.
- Fade-and-slide-up entrance on every section, and hover transitions on every card.
- Accenting a single word in a headline.

**Spend boldness in one place.** Pick one memorable signature element; keep everything else quiet and disciplined. Suggested signature candidates (agent may propose others):
1. **The ticket:** the confirmed booking "prints" and is stamped like a paper bus ticket (perforated edge, stub, stamp animation). This is the emotional payoff of the product.
2. **The destination board:** departure times and seat counts that flip/roll like a bus destination board or split-flap display when data updates.
Choose one as the hero; use the other only as a small supporting motif, or not at all.

## 3. Process: plan, critique, build, critique again

### 3.1 Design plan (write `/docs/ui-direction.md`)
Create **three distinct directions** (not variations of one). For each, give:
- **Color:** 4 to 6 named hex values (base, surface, text, primary action, accent, status colors).
- **Type:** the typefaces and their roles. Choose deliberately, not the usual default families. Every font must support **Latin and Malayalam** (verify rendering of a long Malayalam sample), have an open license, and be self-hosted with `font-display: swap` and a small payload (subset, variable fonts where it helps).
- **Layout concept:** one-sentence prose plus an **ASCII wireframe** of the search results screen, the booking screen and the ticket.
- **Signature element and motion idea.**
- **Principles:** what makes this direction unique.

Example seed direction (a starting point to improve on, not a mandate): *"Livery"*: ink-dark road tones, a saturated marigold and a signal green taken from painted bus liveries, cool off-white surfaces (not cream), chunky friendly display type with strong Malayalam support, ticket-stub shapes as the recurring motif.

### 3.2 Self-critique before showing the human
Run each direction through this test: "Would I arrive at this for any bus/travel app prompt?" If yes, revise that part and note what changed and why. Then **recommend one direction** with reasons.

### 3.3 Checkpoint CP-UI1 (stop and wait)
Post the three directions, the critique and your recommendation. The human picks one (and may mix elements). Also list the dependencies you propose (section 5). Do not build before approval.

### 3.4 Build with a visual feedback loop
Take screenshots (360x800, 390x844, 1280x800) and short screen recordings or frame sequences of animations after each batch. Critique them like a design lead: hierarchy, spacing rhythm, alignment, contrast, density, consistency, motion timing. Fix before moving on. Before finishing a batch, **remove one accessory**: cut one decoration that doesn't serve the product.

## 4. Visual quality bar

- **Hierarchy:** each screen has one obvious primary element and one primary action. Size, weight and color tell the story; not every element shouts.
- **Variety with consistency:** vary radius and elevation by role (pills for chips, sheets for overlays, tighter radius for data rows), but from a defined token set.
- **Spacing rhythm:** 4 px base, generous breathing room on mobile, tighter on dense operator tables.
- **Type scale:** clear, with intentional weights; line lengths under about 80 characters; Malayalam given extra line height.
- **Illustration and iconography:** a small custom SVG set in the chosen style (bus, road, stop sign, ticket, stamp, map pin, empty-state scenes). Keep each SVG small (a few KB), inline or sprite, no raster hero images.
- **Color use:** accent color reserved for the main action and key status; status colors consistent (confirmed, pending, cancelled, failed).
- **Real content:** design with realistic data (real Kerala stop names, Malayalam names, long operator names, ₹ amounts), not "Lorem ipsum" or "Test User".
- **Copy:** active voice, sentence case, plain words. A CTA says exactly what happens ("Pay ₹450"); the same action keeps the same name through the flow (button "Cancel booking" → toast "Booking cancelled"). Errors say what happened and what to do, with no apology and no vagueness. Empty states invite an action.

## 5. Motion system

### 5.1 Principles
1. **Motion explains.** It shows what changed, where something went, or that work is in progress. If it explains nothing, remove it.
2. **Answer the user's action** (tap, expand, confirm, pay) generously. Use **non-user-triggered motion sparingly**, only to draw attention (for example one orchestrated moment when the ticket is issued).
3. **One signature moment** (section 2), quiet elsewhere.
4. Fast and soft: UI transitions 150 to 250 ms, larger transitions up to 400 ms, signature moment up to about 1.2 s and skippable by tap.
5. **Animate only `transform` and `opacity`** (and `clip-path`/`filter` sparingly). Never animate layout properties (`width`, `height`, `top`, `left`) on scrolling or frequently updating content.
6. Smooth on a mid-range Android phone at 60 fps, including with 4x CPU throttling.

### 5.2 Tokens (define once, use everywhere)
`--dur-instant: 100ms; --dur-fast: 160ms; --dur-base: 240ms; --dur-slow: 400ms;` and easing tokens: `--ease-out` (entering), `--ease-in` (leaving), `--ease-standard`, plus one `--spring`-like curve for playful moments. Provide matching constants for any JS animation library.

### 5.3 Reduced motion and low-end devices (mandatory)
- Respect `prefers-reduced-motion`: replace movement with simple fades or instant changes; keep loaders (a static or pulsing indicator is fine) but remove parallax, flips, bounces, large translations and looping decoration.
- Provide a **lite mode** that disables heavy animations when the device is weak (for example low `navigator.deviceMemory`, low `hardwareConcurrency`, or a "save data" hint), and a way to force it for testing.
- Animations must never block interaction or delay showing important information (price, status, refund preview).

### 5.4 Tech approach (ask before adding dependencies)
- **CSS first:** transitions, keyframes, and `@starting-style` where supported.
- **View Transitions API** for route/page transitions as progressive enhancement (feature-detect; fall back to none).
- **Motion library** (for example `motion`/Framer Motion) only for what CSS can't do well (gesture-driven bottom sheets, shared-element transitions, number tweening). Use its tree-shakable/lazy feature set and **lazy-load it** on screens that need it, not in the passenger entry bundle.
- **Lottie/dotLottie** only for a few rich illustrations (success, empty, error), lazy-loaded. Prefer hand-built SVG/CSS animation for small things.
- **No** confetti libraries, particle systems, heavy 3D, or autoplay video.
- Report each dependency's size (gzipped), license and maintenance status before adding it.

## 6. Loaders and state animations (build all of these)

| Moment | Treatment |
|---|---|
| App launch / PWA splash | Branded static splash (icon + color) that matches the first screen's background; no long animation |
| Route/page change | Thin top progress bar and/or View Transition; skeleton of the next screen |
| Lists (search results, tickets) | **Shimmer skeletons shaped like the real cards**; staggered reveal only on first load, short and capped (at most the first ~6 items) |
| Buttons | Inline spinner replacing/accompanying the label, button disabled, width stays stable (no jump); success tick on completion where it helps |
| Search | Small road-and-bus animation (SVG/CSS) while results load beyond ~400 ms; instant skeletons before that |
| Seat count updates (live) | Number roll/tick plus a brief highlight; low-stock badge pulses once, not forever; no layout jump |
| Hold timer | Countdown ring that changes color near expiry, announced politely to screen readers |
| Payment waiting | Dedicated screen: animated bus moving along a road/progress line with plain-language steps ("Waiting for your UPI app → Confirming payment → Issuing ticket"); never looks frozen; shows remaining hold time and a safe "I've paid / try again" path |
| **Booking success (signature)** | The ticket **prints/slides out and gets stamped**, check mark draws, subtle haptic (`navigator.vibrate`, feature-detected) on supported phones; skippable; reduced-motion version is a simple fade with a check |
| Payment failed / expired | Calm shake or color change (once), clear reason and next step, no dramatic effects |
| Cancel and refund | Confirm sheet; refund amount counts up to its final value; progress states for refund processing |
| Live tracking | **Smooth marker interpolation** between GPS points (requestAnimationFrame easing, no teleporting), pulsing "live" dot, route line that draws on first load, "last seen" indicator turns muted when stale |
| Bottom sheets / dialogs | Spring-like open/close, drag to dismiss, backdrop fade, focus handled correctly |
| Tabs / filters / chips | Sliding indicator, content cross-fade |
| Swap From/To | Icon rotates and fields swap with a short crossfade |
| Pull to refresh (mobile lists) | Native-feeling indicator where it makes sense |
| Toasts/banners | Slide and fade in/out, auto-dismiss with pause on hover/focus, announced via `aria-live` |
| Empty and error states | Small custom illustration, one gentle entrance, clear action |
| Offline / reconnecting | Banner with subtle pulse; sockets show "Reconnecting…" status |
| Driver app | Large Start/End buttons with press feedback; GPS status dot with clear pulse states; no decorative motion |
| Operator dashboard | Skeleton tables, count-up on key numbers (once), occupancy bars that animate on load, smooth row insert/remove for live data |

Every loader/animation must also have a reduced-motion variant and must not delay interaction.

## 7. Batches

1. **Foundation:** approved direction → tokens (color, type, spacing, radius, elevation, motion), font setup, icon/illustration set, base components restyled (Button, Field, Card/ListItem, Chip, Sheet, Dialog, Toast, Skeleton, Stepper, Timeline). Dev-only **component and motion gallery** page showing every component, state, loader and its reduced-motion variant.
2. **Customer core:** search → results → trip → booking → payment waiting → ticket (signature moment).
3. **QR/appless flow** and returning-user states.
4. **Tracking:** map styling to match the brand (tile style choice within the approved provider's terms), marker/route animation, bottom sheet.
5. **Driver app.**
6. **Operator dashboard and admin.**
7. **Final polish:** consistency sweep, copy sweep, performance and accessibility pass, screenshots and recordings.

After each batch: all existing unit/integration/e2e tests green; screenshots at three sizes; throttled-CPU check; reduced-motion check; accessibility check (keyboard, focus, contrast, aria-live); Lighthouse; update `PROGRESS.md`.

## 8. Performance and quality budgets (adjusted for animation)

- Lighthouse mobile: Performance **≥ 80** (QR/booking pages **≥ 85**), Accessibility **≥ 95**, Best Practices **≥ 95**. Explain and fix any regression versus the pre-polish baseline.
- Passenger entry JS: keep within about **+30 KB gzipped** of the pre-polish baseline; motion and Lottie code loaded lazily.
- No layout shift from animations, skeletons or font loading (reserve space; skeleton dimensions match real content).
- Animations hold ~60 fps on a 4x CPU-throttled profile in Chrome DevTools; report any exceptions.
- Total font payload per page under about 100 KB (subset), SVG illustrations small and inlined/sprited.
- The service worker must still never cache booking, payment, ticket-status or location API responses in a way that can show stale data.

## 9. Hard boundaries

- UI only: no changes to API contracts, DB schema, business rules, money logic or authorization. If a visual needs data the API lacks, stop and ask.
- Keep the map code inside `MapView`; keep attribution visible.
- No fake urgency, fake social proof, or manipulative animation. Seat counts and timers must reflect real data.
- All strings through i18n; layouts must survive Malayalam text expansion.
- No dark mode, native apps, or marketing pages in this pass (unless the human asks).

## 10. Deliverables

- `/docs/ui-direction.md` (three directions, critique, chosen direction, tokens)
- Component and motion gallery page (dev only)
- Updated screens in all batches, with before/after screenshots and short recordings or frame strips of key animations (ticket issue, payment waiting, live tracking)
- Performance, accessibility and reduced-motion results in `PROGRESS.md`
- A `UNVERIFIED` list for real-device checks the human must do (animation smoothness on a real mid-range Android phone, sunlight readability for the driver screen, haptics)
