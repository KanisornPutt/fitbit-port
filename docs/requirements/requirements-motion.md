# FitBit Port — Release 0.10 Requirements: Motion (option C · "Guided")

_Status: **RELEASED 2026-12-10 as v0.10.0** ([release notes](../releases/v0.10.0.md)), coach chat motion fixed in v0.10.1 ([notes](../releases/v0.10.1.md)), all decisions as recommended (D1–D4). Motion option C was chosen on 2026-12-10 from the clickable mockup `design/mockups/motion/index.html` (git-ignored, real data). · Replaces backlog "Motion pass" (formerly R8-06)._

Subtle, calm motion that guides the eye on first view and confirms what you just did, without slowing you down. It's built from a few shared pieces and one set of timings, so it doesn't spread through the code.

## Background (2026-12-10)

- **What moves today:**
  - Theme colour changes (≤200 ms, after first paint).
  - Tooltip fades, switch toggles, a few check-in transitions (150–300 ms) and one spinner.
  - Recharts draw-in at 250 ms (`lib/chart.ts`, `ANIMATION_MS`), off under reduced motion.
- **Already in place:**
  - A global `prefers-reduced-motion` rule in `index.css` that turns off every CSS transition and animation.
  - `usePrefersReducedMotion` for the charts.
- **Backlog problem this fixes:** charts replay their draw-in on **every** page switch, so a page looks empty for a moment each time.
- **Mockup:** three options were compared on real data: A · Quiet, B · Settle and C · Guided. The user chose **C**. Code-wise, C is B plus a hero-first order, staggered bars, typing dots and an Undo timer bar (about 50–80 extra lines). The structure is the same.

## Motion rules (apply to every item)

- **Timings come from one place** (`frontend/src/lib/motion.ts`). Components never hard-code durations.

  | Token | Value | Used for |
  |---|---|---|
  | `ENTER_MS` | 280 | card entrance, panel/sheet open, toast in |
  | `EXIT_MS` | 210 (75 % of enter) | panel/sheet close, toast out |
  | `STAGGER_MS` | 70 | gap between cards |
  | `RISE_PX` | 8 | card / toast entrance offset |
  | `FILL_MS` | 300 | count-up, ring fill, bar grow, line draw |
  | `BAR_STAGGER_MS` | 30 | gap between bars in one chart |
  | `FADE_MS` | 150 | streamed words, small state changes |
  | `EASE_OUT` | `cubic-bezier(.2,.7,.2,1)` | entrances |
  | `EASE_IN` | `ease-in` | exits |

- **Calm:** no bounce, overshoot, spring, shake, pulse or looping motion. The one exception is the typing dots, and only while waiting.
- **No layout shift.** Animate only `opacity`, `transform` and SVG `stroke-dashoffset`. Never animate width, height or margins. Numbers use tabular figures, so count-ups don't change width.
- **Reduced motion:** when the OS asks for it, nothing moves. Content appears in its final state, and streamed text still arrives in pieces, just without fades. There is one check (`useReducedMotion`), shared by CSS and JS. There's no in-app setting; the app follows the OS (decided 2026-12-10).
- **No animation library.** Use CSS transitions/keyframes and the browser's Web Animations API. Recharts keeps its own animation, switched by the same rules.
- **Screen readers** get final values only. Counting numbers are `aria-hidden`, with the final value in visually hidden text. Nothing is announced twice.

## RM-01 (M) — Motion foundation

- [ ] `lib/motion.ts` holds the tokens above and the shared helpers:
  - `useReducedMotion()`: merges with the existing `usePrefersReducedMotion`, so there is one hook.
  - `useFirstView(pageKey)`: returns true the first time a page is shown in this app load (D2).
  - `<Entrance index hero>`: the card wrapper.
  - `<CountUp value format>`
  - Ring, bar and line helpers.
- [ ] `docs/design/design-system.md` gets a **Motion** section: the tokens, the rules above and what moves where (this doc's items).
- [ ] Unit tests:
  - With reduced motion on (mocked `matchMedia`), no animation starts and every value renders final.
  - `useFirstView` is true once per page, then false.
  - `CountUp` ends on the exact formatted value: durations as "6h 44m", steps with separators.

## RM-02 (M) — Page entrance: main card first, then the rest

- [ ] **First view of a page only** (D2). Revisiting the page, refetches and background syncs never replay the entrance.
- [ ] Each page names its **hero card**. It enters first: fade plus 8 px rise, 280 ms.
- [ ] The other cards follow in reading order. They start at 60 % of the hero's duration, then 70 ms apart, each 280 ms.

  | Page | Hero |
  |---|---|
  | Today | Recovery |
  | Sleep | This week (chart and stats) |
  | Activity | Today's steps / this week |
  | Vitals | first vital card |
  | Insights | coach insight card |
  | Journal | calendar + day panel |
  | Goals | first goal |
  | Settings | none (no entrance; settings should feel instant) |

- [ ] If a page is still loading on first view, the entrance runs when its data arrives, not on the loading state.
- [ ] Cards below the fold don't wait: at most **6 cards** are staggered. The rest appear together with the 6th.

## RM-03 (M) — Numbers, rings, bars and charts settle in once

Fixes the backlog's "charts replay on every page switch".
- [ ] Inside an entering card, motion starts when the card is about half landed:
  - **Headline numbers** count up from 0 over 300 ms (ease-out).
  - **Goal rings** fill from empty to their value over 300 ms.
  - **Bar charts** grow from the baseline over 300 ms, 30 ms apart from left to right.
  - **Line charts** draw left to right over 300 ms, and their dots fade in at the end.
  - **Stage bars** and **subscore bars** grow from the left over 300 ms.
- [ ] Recharts: `isAnimationActive` is true **only on the page's first view**, with duration `FILL_MS`. On revisits charts render finished. This replaces `useChartAnimation`'s always-on behaviour.
- [ ] Which numbers count: each card's one or two headline numbers only. Axis labels, table cells, tooltips and list rows never count.

## RM-04 (S) — Coach panel and sheet

- [ ] **Sheet, 768–1099 px:** slides in from the right with a fade over 280 ms, and the scrim fades in. Closing takes 210 ms, ease-in.
- [ ] **Phone, under 768 px:** the full-screen sheet slides up from the bottom (40 px offset plus fade, 280 ms). Closing is the reverse, 210 ms.
- [ ] **Docked panel, 1100 px and up:** collapsing to the rail and expanding are **instant** (D3).
- [ ] Focus moves as today. Animation never delays focus or Escape.

## RM-05 (S) — Streamed answers and typing dots

- [ ] While the coach is waiting (no text yet), the "Thinking…" line shows **three typing dots** that fade in turn (900 ms loop). This covers the wait before the first tool call and between tools. The text "Thinking…" stays for screen readers and stays visible next to the dots. "Looked up: …" lines keep their current text.
- [ ] Dots show **only while really waiting**. There's no fixed delay: when the first word arrives, the dots go.
- [ ] Each new chunk of streamed text fades in over 150 ms. Only chunks appended since the last render animate. Re-rendering history never animates.
- [x] **Added in 0.10.1:** each recent chunk keeps its own fading span until its fade has finished. In 0.10.0 the next token, arriving a few tens of ms later, cut the fade short, so streamed text just popped in.
- [x] **Added in 0.10.1:** new bubbles rise in (8 px plus fade, 280 ms): your message, and the coach's reply when its Thinking line appears. This happens once; history, reopened chats and a remounted panel don't replay it.
- [ ] Under reduced motion: no dots animation (the static dot and "Thinking…" stay), and text appears without fades.

## RM-06 (S) — Confirmation cards, toasts and Undo

- [ ] **ConfirmCard** (coach actions): enters with fade plus 8 px rise, 280 ms. When its state changes (pending → saved / declined / failed), the content crossfades over 150 ms. The card's height doesn't jump: the result line takes the actions row's place.
- [ ] **SavedToast:** rises 16 px with a fade, 280 ms. It leaves with a 210 ms fade.
- [ ] **Undo timer bar:** wherever there's an Undo, a thin bar along the bottom of that element shrinks linearly over the Undo window. That's CoachNotesCard Done/Skip (8 s, `UNDO_MS`), and any future undo toast. Hidden under reduced motion; Undo still works.

## RM-07 — More places (approved: a–f, see D4)

| ID | Where | What | Size | Recommend |
|---|---|---|---|---|
| RM-07a | Journal / Sleep / Activity calendars | Picking a day crossfades the day panel (150 ms) instead of swapping instantly. No slide, because the panel sizes to its content. | S | **Yes** |
| RM-07b | Every headline number after a sync | When a value changes because new data arrived (not on first view), it counts from the old value to the new one over 300 ms. No colour flash. | S | **Yes** |
| RM-07c | Goal rings (Today, Goals) | The first time a goal is met that day, the ring completes and a check mark draws in once (300 ms). No confetti, no repeat on revisit. | S | **Yes** |
| RM-07d | Loading states ("Loading sleep data…") | Static skeleton blocks sized like the cards they become, so nothing jumps when data lands. No shimmer loop. | M | **Yes** |
| RM-07e | Settings modals and delete confirmations | Fade plus scale 0.98 → 1, 200 ms; the backdrop fades. | XS | **Yes** |
| RM-07f | "Ask about this" | The card you asked about gets an outline in `--main` that fades out over 600 ms, so you see what was attached. | XS | **Yes** |
| — | Whole-page route transitions | Crossfading the whole page on navigation. RM-02 already covers first views, and revisits should be instant. | M | **No** |
| — | Pulsing alerts / anomaly pills | Looping attention motion. It goes against "restrained red" and calm, and the user would learn to tune it out. | S | **No** |

## Verification

- [ ] `make check` passes (frontend tests, `tsc`, build).
- [ ] `frontend/scripts/ui-check.js` at 375, 1512 and 1920, light and dark, on every page:
  - no contrast, overflow or text-size failures;
  - **cumulative layout shift < 0.01** on first view, measured with a `PerformanceObserver` for `layout-shift`, which this release adds to the script.
- [ ] Every page checked again with reduced motion emulated: content is final immediately, and nothing animates.
- [ ] Each page's first view settles within **1 s** (hero plus 6 cards ≈ 0.85 s). A revisit shows final content on the first frame.
- [ ] The user checks the feel in their own Chrome, at 1512.

## Out of scope

- An in-app motion setting or a choice of options (follow the OS; decided 2026-12-10).
- Animation libraries (Framer Motion and the like), sounds, haptics, confetti, parallax and scroll-triggered animations.
- Motion on chart hover/tooltips beyond what Recharts does today.

## Decisions (approved as recommended, 2026-12-10)

- **D1 — Motion option.** **Decided 2026-12-10: C · Guided.**
- **D2 — What counts as "first view".** Choices:
  - (a) Once per page per app load, in memory: a full reload animates again.
  - (b) Once per page per day, stored.
  - (c) Every navigation.

  **Recommend (a).** It's simplest, it fixes the replay problem, and a reload feeling "fresh" is expected.
- **D3 — Docked coach panel (≥1100 px) collapse/expand.** Choices: instant, or animate its width. **Recommend instant.** Changing the panel's width reflows every chart on the page, so animating it means 200 ms of charts resizing, which reads as jank and breaks "no layout shift". The sheet and phone sheet overlay the page, so they animate (RM-04).
- **D4 — More places.** **Recommend RM-07a–f yes**, route transitions and pulsing alerts no. RM-07d (skeletons) is the largest. It can be split out if the release feels big.

## Effort

RM-01 to RM-06: about two medium and four small items. They share helpers, so most of the work is RM-01 plus wiring the cards. RM-07a–f add four small items, two extra-small ones and one medium (skeletons). Suggested build order: RM-01 → RM-02/03 (Today first, as the reference) → the other pages → RM-04 to RM-06 → RM-07.

## Delivery plan (Release 0.10)

1. **Foundation and reference (main session).** `lib/motion.ts` holds the tokens, `useReducedMotion`, the per-page first-view tracker and the card-entrance context. `Card`, `ProgressRing`, `ProgressBar` and a new `CountUp` follow it. Recharts' `useChartAnimation` follows the card context, which fixes the replay. Today is wired as the reference page.
2. **Other pages (Sonnet workers, one file set each).** Sleep, Activity, Vitals, Insights, Journal and Goals: hero order, headline count-ups, and hand-drawn bars/lines growing in.
3. **Coach and feedback.** Sheet and phone-sheet slide (RM-04), typing dots and chunk fades (RM-05), ConfirmCard, SavedToast and the Undo timer bar (RM-06).
4. **Extras.** RM-07a–f.
5. **Checks.** `make check`. Then `frontend/scripts/ui-check.js` on demo data at 375, 1512 and 1920, light and dark, with the new layout-shift measurement; every page with reduced motion emulated; and a first-view settle time under 1 s.
6. **Commit** on `release-0.10`. Version bump, CHANGELOG, tag and push wait for the user.

## Delivery notes

- **2026-12-10, built on `release-0.10`.** RM-01 to RM-07f as specified, with Sonnet workers for the pages and the coach, reviewed in the main session.
- **Extra change:** first-view layout shift. Count-ups hold their final width, and Today, Journal, Insights, Goals and Activity wait for every query their headline reads (`isFetched`), showing `StorySkeleton` meanwhile.
- **Checks:** `make check` passes (673 backend, 502 frontend). `ui-check.js` on demo data at 375, 1512 and 1920, light and dark, on all 7 pages is clean, with layout shift under 0.01 everywhere. The one flag is the Goals "Daily target" label counted as a tap target; it predates this release. A revisit shows no entrance and no running animation. Reduced motion shows final values with nothing running, and the coach sheet opens and closes instantly.
- **Not checked in the browser:** the saved toast, the Undo bar and the Settings dialogs (demo writes return 403; the dialogs need a picker or a backup file); their CSS timings were checked directly and unit tests cover them. Coach streaming, typing dots and confirm cards could not be checked either, because the coach is off in demo.
- **Released** 2026-12-10 as v0.10.0 (CHANGELOG, `docs/releases/v0.10.0.md`).
- **0.10.1, 2026-12-10:** streamed text fades no longer cut short, and new chat bubbles rise in (see RM-05). Checked live on the Coach page with a faked stream (no real coach call); 3 new tests. Released as v0.10.1 (`docs/releases/v0.10.1.md`).
- **Fix on `release-0.11`, 2026-12-12 (RM-07f):** the Ask outline was a fixed overlay measured at the click, so when the click opened a collapsed docked panel the page moved and the outline stayed behind. It is now drawn on the card itself and starts two frames after the click, once the panel has opened; if the push left the Ask button out of view, the button scrolls back in first. Checked live at 1920 with the panel collapsed: the card moved 162 px left and the outline started about 27 ms after the click, around the card's new position.
