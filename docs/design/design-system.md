# FitBit Port — Visual Design System (v0.1)

_Decided 2026-11-22; **redesigned 2026-11-29** (Direction C "Field Notes" + the "Garden" palette)._ Not a functional/non-functional requirement — this is the visual direction for implementing FR-022–FR-028 (the dashboard pages).

**Reference implementation for the redesign:** `design/mockups/direction-c/index.html?palette=garden` (workspace root; serve with the `design-mockups` launch config, http://localhost:4173). It's a static, responsive mockup of Today and Sleep with real data, built and verified at 375–2560px in light and dark. Where this file and the mockup disagree, the mockup wins, except for the open items listed under "Colour tokens". The original 2026-11-22 reference artifact (https://claude.ai/artifact/11bLBwJDPVruBj4Fnyzn5B, Pulse-inspired dark teal) is superseded.

## Where this came from

Color/accent palette inspired by [Luraxx/pulse](https://github.com/Luraxx/pulse) (a Whoop-style open-source iOS readiness tracker for the same Fitbit-Air-via-Google-Health-API problem) — dark UI, teal-green primary accent, multi-colored status/ring system. Dismissed earlier directions: a 9-way comparison of real companies' design systems (Linear/Notion/Stripe/Vercel/Spotify/Apple/Google via the `design-drift` token files) — none of those landed; this app-specific, data-dense, dark style is the one that did.

**Layout structure** (added 2026-11-23) inspired by [FlavioAdamo/openfit](https://github.com/FlavioAdamo/openfit)'s actual screenshot (not just its stated principles, already credited in `inspiration-and-credits.md`) — see "Layout patterns" below for the sidebar + card-grid structure this introduces. This replaces the current top-tab navigation.

## Colour tokens — "Garden" palette (chosen 2026-11-29)

Source: the user's coolors palette `da2c38 · 226f54 · 87c38f · f4f0bb · 43291f`, plus one added amber (`#D98E04`) because the palette has no orange for "warning".
- **Surfaces are neutral:** white in light mode, near-black in dark mode. Not tinted.
- **One main colour** (forest green) carries brand, navigation, the active state and primary buttons.
- **Secondary colours each have one fixed job:** one per metric, plus three status levels.
- **Colour is never the only signal:** status always pairs with an icon and words.
- **Fill vs. text:** `*` tokens are fills (charts, bars, swatches). `*-text` tokens are the text-safe shades, ≥4.5:1 on every surface in that theme. Values are copied verbatim from the reference mockup.

| Role token | Light | Dark | Used for |
|---|---|---|---|
| `--bg` | `#FDFDFC` | `#0C0C0D` | Page background |
| `--surface` | `#FFFFFF` | `#18181B` | Cards |
| `--surface-2` | `#F4F4F2` | `#232327` | Raised/inset areas, chips |
| `--sidebar` | `#FAFAF9` | `#111113` | Sidebar |
| `--border` / `--rule` / `--rule-strong` | `#E7E7E4` / `#D6D6D2` / `#A1A1AA` | `#2C2C31` / `#3F3F46` / `#71717A` | Card borders, dividers, axis rules |
| `--track` | `#ECECE9` | `#2C2C31` | Empty part of bars/rings |
| `--fg` / `--fg-muted` | `#18181B` / `#52525B` | `#F4F4F5` / `#A1A1AA` | Body text / secondary text |
| `--main` (= `--main-text`) | `#226F54` | `#3FA37F` | Brand, nav active, primary buttons, links |
| `--on-main` | `#FFFFFF` | `#0C0C0D` | Text on `--main` fills |
| `--ink` | `#43291F` | `#C9A08C` | Headline emphasis, deep accents |
| `--hl-fill` | `#F4F0BB` | `#226F54` (mixed 55% transparent) | The story-headline highlight |
| `--c-sleep` / text | `#87C38F` / `#3E7B46` | `#87C38F` / `#87C38F` | Sleep series, calendar bars |
| `--sleep-strong` / `--sleep-soft` | `#226F54` / `#CDE7D0` | `#CDE7D0` / `#2F5A3A` | Sleep-stage shades (deep → light) |
| `--c-steps` / text | `#D98E04` / `#936003` | `#F5BE4E` / `#F5BE4E` | Steps/activity series (**added amber**; dark lightened 2026-11-29, see below) |
| `--c-heart` / text | `#C5232E` / `#C5232E` | `#E0505A` / `#F47E86` | Resting heart rate (fills deepened 2026-11-29, see below) |
| `--c-hrv` / text | `#1F6F80` / `#1F6F80` | `#6CB4C2` / `#6CB4C2` | HRV (deep teal, changed 2026-11-29, see below) |
| `--c-mood` / text | `#43291F` / `#43291F` | `#C9A08C` / `#C9A08C` | Journal mood series |
| `--good` / text | `#174C3A` / `#174C3A` | `#2E8A68` / `#39A07A` | Goal met, in range |
| `--warn` / text | `#D98E04` / `#936003` | `#F0A830` / `#F0A830` | Elevated, well short (**added amber**) |
| `--attention` / text | `#DA2C38` / `#C5232E` | `#F47E86` / `#F47E86` | Genuine anomalies only (e.g. the RHR flag) |

**Open items (resolved 2026-11-29 in the UI foundation; values above are the shipped ones in `frontend/src/index.css`):**
- [x] **HRV and mood aren't distinguishable.** Fixed by moving **HRV** to a deep teal, a blue-shifted step from the palette's forest green: `#1F6F80` light, `#6CB4C2` dark. Mood keeps the palette's brown (`#43291F` / `#C9A08C`), because the journal is the brown "ink" side of the app and is on hold.
  - Contrast as text, worst case over `--bg`/`--surface`/`--surface-2`: 5.2:1 light, 6.7:1 dark.
  - Separation from mood (CIE ΔE₇₆, normal / deuteranopia / protanopia): light 46 / 37 / 36, dark 43 / 34 / 25. Before: dark was 0 (same colour).
  - Bonus: the old brown HRV was nearly identical to sleep green for deuteranopes (ΔE 2); the teal is 40+.
- [x] **Heart and steps both read "warm".** Fixed by separating them in lightness, not only hue:
  - Light: the heart **fill** now uses the existing text shade `#C5232E` (was `#DA2C38`). Lightness gap to amber `#D98E04`: ΔL* 17 → 22; luminance ratio 1.8 → 2.1.
  - Dark: heart fill deepened to `#E0505A` and steps lightened to `#F5BE4E` (was `#F47E86` vs `#F0A830`: ΔL* 8, luminance ratio 1.27). Now ΔL* 26, ratio 2.3; deuteranopia ΔE 39.
  - Dark `--c-heart-text` stays `#F47E86` (the darker fill would be only 3.9:1 as text on `--surface-2`). `--attention` and `--warn` are unchanged; they're status colours, not chart series.
  - Every `*-text` token is ≥4.5:1 on `--bg`, `--surface` and `--surface-2` in its theme; graphic fills are ≥3:1 on `--surface` except light amber (2.8:1, unchanged from the palette, always paired with words or an axis).

## Typography (redesign, 2026-11-29)

- **Figtree:** headings, the large date masthead, story headlines, big metric numbers.
- **Noto Sans:** body and UI text. Base size 16px; secondary text ≥14px; nothing under 12px (chart tick labels only).
- **Numbers:** `font-variant-numeric: tabular-nums lining-nums` everywhere digits appear.
- **Formats:** durations as "6h 49m"; steps with thousands separators; one date format.
- Replaces the earlier Inter + JetBrains Mono pairing.

## Layout patterns

_Pre-redesign patterns, kept for history. For the redesign, the reference mockup's layout wins wherever it differs. In particular, it has no top-bar day strip; it uses an editorial masthead and story headline instead, and a bottom tab bar on phones. The History-calendar colour/label rules below still describe the required logic._

- **Overall structure (from openfit)**: a persistent **left sidebar** (not the current top-tab bar), ~240–260px wide, same `bg-card` fill as cards, containing: app name/icon at top; nav items grouped under small uppercase section labels (e.g. "WELLBEING": Today/Sleep/Vitals/Activity/Insights; "MANAGEMENT": Settings); each nav item has a small colored icon/dot and the active item gets a lighter background pill, not just a text-color change. A simple account/status footer anchors the bottom of the sidebar (e.g. connection status, in place of openfit's profile switcher — this app is single-user).
- **Main content area (from openfit)**: a top bar with the page title + current date, then content organized as a vertical stack of card-grid rows, not one long column: (1) a row of small compact stat cards (icon, big number, one-line comparison — e.g. steps/sleep/RHR at a glance), (2) one or two larger detail cards side by side (chart + ring/progress indicator + a sub-metrics strip along the bottom), (3) a smaller grid card for secondary readings (openfit's "Nightly signals" 2×2 — maps to our SpO2/breathing/skin-temp), (4) a trends row of compact cards (today vs. 7-day avg vs. comparison, one per metric).
- **Cards**: `border-radius: 18px`, `1px solid` border, dark fill, `padding: ~1.1rem 1.25rem`.
- **Section labels**: small uppercase, letter-spaced, muted color, above each card's content (e.g. "HEALTH MONITOR", "STEPS").
- **Row pattern**: label (with a small colored status dot) on the left, value (JetBrains Mono) + status badge on the right, `1px` bottom border between rows.
- **Status dot + badge pairing**: a filled circle (8px) before the label, colored to match the badge (green = in range, amber = elevated) — this is the one recurring visual idiom to carry through every metric list (Vitals page, Today page, etc.).
- **Day strip**: 7 small rounded-rect pills (day letter + date number + a small status dot), current day gets a highlighted border + tinted background in the accent color. Lives in the top bar (openfit-style), not inline in the page body.
- **Progress bar / ring**: thin (8px) linear bar for simple progress; a circular ring (as already used for the recovery/sleep/strain preview) for anything goal-relative (e.g. steps-toward-goal, sleep-score) — openfit uses rings specifically for "percent of a goal," reserve linear bars for simple trend fills.
- **Goals page (new)**: follows the same card-grid pattern — one card per goal (current value, target, a ring showing progress), not a form-heavy settings-style page.
- **History calendar (new, added 2026-11-23; cell style and detail panel revised 2026-11-29 per FR-028a/FR-023/FR-025/FR-011a)**: inspired by Apple Health's "State of Mind" calendar — a month-grid view where each day cell holds a small colored indicator instead of a flat chronological list. Tapping a day opens that day's detail (and for Journal, lets you edit it — reusing the existing upsert-by-date `POST /api/journal`). Applies to three places, each with its own color logic (never arbitrary — always tied to a real threshold already in this app):
  - **Cell shape (FR-028a)**: a small colored **dot/indicator below the date number**, not a large flat-color block — the current block cells are mostly empty space and are being replaced. Below or beside the dot, a short summary label (a number, not just a color) — e.g. Journal's `felt_rating`, Sleep's duration vs. goal delta, Activity's steps-over/under-goal delta.
  - **Journal**: dot colored by `felt_rating` (1–2 → `status-red`, 3 → `status-amber`, 4–5 → `status-green`/`accent`). A day with no entry is an empty/outline cell, not a zero. _(FR-011a)_ Once named mood tags ship, the detail panel also lists that day's tags as small chips below the rating — tags are descriptive context, they do not change the dot's color, which stays tied to `felt_rating` only.
  - **Sleep**: dot colored by that night's duration vs. `metrics/config.yaml`'s `sleep.goal_minutes_per_night` (green at/above goal, amber within ~60 min under, red further under). _(FR-023)_ The detail panel for a selected night adds **time to bed**, **time in bed**, and **interruptions** (count + duration), derived from `sleep_sessions.payload_json.stages`' start/end/type intervals — alongside the existing total duration and stage breakdown.
  - **Activity**: dot colored by steps vs. the user's own Steps goal from the new Goals page, if one is set; if no Steps goal exists yet, cells stay neutral (no color-coded judgment without a real threshold to judge against) and just show the raw value on hover/tap. _(FR-025)_ Where a goal exists, shade **intensity scales with how far above/below goal** the day was (graded, not flat binary green/red), and on days the goal was exceeded the detail panel lists that day's workouts inline (from the existing `workouts` table).
  - Each of these three pages also gets a **7-day summary chart** above or alongside the calendar — a compact view of the current week's trend plus an average/total, replacing the flat "recent sessions" list as the primary view (the list can still exist, but isn't the main UI anymore).

## Redesign direction (decided 2026-11-29; palette: Garden)

The user compared three responsive mockups in `design/mockups/` (A Night Calm, B Pulse Athletic, C Field Notes) and chose **C · Field Notes**:
- Editorial, human style.
- Figtree headings and Noto Sans body, with tabular lining numerals.
- Each page opens with a one-sentence data-generated "story" headline and a lede.
- Charts carry annotations written on them ("goal 8h", "nap", "7-day avg").
- The calendar is styled as a planner page.
- The journal is the emotional centre of Today.

The palette went through two rounds:
1. C's own warm brown was rejected, as were four single-hue alternatives (lagoon, lavender, ink, blush).
2. The user asked for a neutral white/black background with one main colour and several secondary colours, and supplied three coolors palettes (Olive Grove, Garden, Lagoon Sunset).

**Garden** was chosen on 2026-11-29. Its tokens are in "Colour tokens" at the top of this file. The other palettes remain in the mockup only as a record.

## Journal check-in (Release 0.2, 2026-11-30; see requirements-release-0.2.md R2-01…R2-08)

- **Progressive layout.** All four steps (Mood → Feelings → Factors → Note) sit on one scrolling card, each unlocking in place below the previous, with Save pinned at the bottom. After the first mood pick, Feelings scrolls into view once. The "Wizard" variant was not chosen. The same component is used on Today (compact) and Journal.
- **Sticky, scroll-linked step bar.** Sticky at the top of the card (top of the full-screen sheet on phones). It marks the current step from scroll position (IntersectionObserver, `aria-current="step"`), marks steps done once they have a value or are skipped (a fill that grows with progress, shown by a check mark and not by colour alone), and jumps to a step on tap (smooth scroll, instant under reduced motion, focus moved to the section heading).
- **Face marks on the calendar.** Journal calendar days show a face mark for the five mood levels, never colour alone. The dot colour stays tied to `felt_rating`; tags and factors never change it. "Selected" and "today" look clearly different.
- **Read view.** The selected calendar day is the only date source. It opens a read view of what was logged (mood, tags, factors, habits, note) with an "Edit" action that opens the check-in for that day.
- Open: Journal calendar tap targets were 41px at 375px (<44px); fixed in a follow-up commit, not yet re-walked.

## Theme: light and dark, automatic by local time (required, added 2026-11-29)

- [x] Every palette ships with a light and a dark variant, both meeting the contrast rules: ≥4.5:1 for text, ≥3:1 for large text ≥24px.
- [x] **Auto (default):** dark from 19:00 to 06:59 local time (Asia/Bangkok), light from 07:00 to 18:59. The two switch hours are named config values, not literals scattered through the code. While the app is open, Auto re-evaluates every minute and switches without a reload.
- [x] **Manual override:** a visible Auto · Light · Dark control. It lives on the Settings page only (Settings → Appearance), on every screen size; the sidebar and phone top bar carry no theme control. An explicit Light/Dark choice persists across reloads; choosing Auto clears it. The control states the current mode in words (e.g. "Auto · dark until 7:00 AM").
- [x] **No flash** of the wrong theme on load: the theme is applied before first paint. `color-scheme` matches the active theme. Theme transitions are ≤200ms and respect `prefers-reduced-motion`.
- [x] Charts, status colours and calendar shading are defined as theme tokens and verified in both themes, not only the page chrome.

Implemented 2026-11-29 (UI foundation): `frontend/src/lib/themeConfig.ts` holds `DARK_START_HOUR`/`LIGHT_START_HOUR`; Vite inlines a boot script and background style into `<head>` from it; the switch is `components/ThemeSwitch.tsx`, rendered only in Settings → Appearance (removed from the shell by R2-10, 2026-11-30). Verified with tests (boundaries, persistence, boot script) and in the browser at 375–2560px.

**Switch times you set (R11-12, 0.11):** Settings → Appearance has "Switch to dark mode at" / "Switch to light mode at" time inputs under the switch (defaults 19:00 / 07:00, minute precision, may wrap past midnight, can't be equal). Stored in `localStorage` `fp-theme-schedule` and read by the boot script, so there is still no flash. Dimmed with a WhyDisabled reason while Light or Dark is chosen.

## Responsive layout (required for the UI/UX redesign, added 2026-11-29)

The redesign must work on both large and small screens, not just whatever window it happened to be built in. Today it breaks in both directions. In a ~1024px window, content cramps and stacks. In the user's real 1920×1057 window, content stretches to a ~1,600px column, which causes most of the "strange proportions" (measured in backlog.md, "Re-walk in the user's real Chrome window"):
- Calendar cells are 140px squares, making the calendar 855px tall.
- Detail panels stretch to that height while 65–85% of them is empty.
- Weekly charts are 1,559×100px.
- Label→value rows are ~1,200px apart.

Whatever visual direction is chosen, these are acceptance criteria, not suggestions:

- [ ] **Verified at five widths:** 375 (phone), 768 (tablet), 1280 (laptop), 1920 (the user's desktop) and 2560 (large monitor). Each page is checked at each width before the redesign counts as done, with screenshots in a real browser window, not only a narrow preview pane.
- [ ] **No horizontal scrolling** at any of those widths.
- [ ] **Bounded content width on large screens.** The main content column has a maximum width, or extra width goes to more columns, never to stretching single elements. At 1920 and 2560 nothing should look like small text floating in a large empty card.
- [ ] **Bounded element sizes.** Calendar cells, charts, stat cards and detail panels each get a size range, not a percentage of the window. A calendar month fits on one screen at 1280×800 and up. Chart aspect ratios stay readable (roughly between 2:1 and 5:1, never ~15:1).
- [ ] **Panels size to their content.** A detail panel beside a calendar is never stretched to the calendar's height just to fill the row.
- [ ] **Short label→value distance.** Label/value rows (Health Monitor, week-vs-week, correlations) keep the label and its value close enough to read as one row: cap the row width or lay them out in columns.
- [ ] **Small screens.** At 375–768 the sidebar becomes a collapsible menu or bottom bar, card grids collapse to one column, the calendar stays usable as a month grid (dots without per-cell text if needed, details on tap), and tap targets are at least 44×44px.
- [ ] **Type and spacing scale with the screen size** (e.g. a slightly larger base size at ≥1920), so text doesn't get relatively smaller as the screen gets bigger.

Breakpoint values and exact sizes are part of the chosen design direction and get filled in here once it's picked.

**Shell values (from the mockup, implemented 2026-11-29):** sidebar 232px (200px at 768–1023px); below 768px a bottom tab bar (Today, Journal, Sleep, Activity, More) with 52px targets. Main column max 1180px, 1320px at ≥2400px. Root font 16px, 17px at ≥1800px, 18px at ≥2400px. Page padding 16px (phone) / 28px (tablet) / 48px (≥1024px). Charts: aspect ~3:1, 160–300px tall. The per-page criteria above are still open until each page is restyled.

## Motion (Release 0.10, option C · "Guided"; spec: requirements-motion.md)

Calm motion that guides the eye on a page's first view and confirms what you just did. Everything lives in `frontend/src/lib/motion.ts` (tokens and hooks) and `frontend/src/components/Motion.tsx` (`MotionPage`, `Entrance`, `CountUp`, `Crossfade`, `Skeleton`). The keyframes are the `fp-*` classes in `index.css`, which read the tokens through `--fp-*` CSS variables.

| Token | Value | Used for |
|---|---|---|
| `ENTER_MS` | 280 ms | card entrance, sheet open, toast in |
| `EXIT_MS` | 210 ms | sheet close, toast out |
| `STAGGER_MS` | 70 ms | gap between cards, at most 6 staggered |
| `RISE_PX` | 8 px | entrance offset |
| `FILL_MS` | 300 ms | count-ups, rings, bars, line draw |
| `BAR_STAGGER_MS` | 30 ms | gap between bars in one chart |
| `FADE_MS` | 150 ms | streamed words, crossfades |

**Rules:**
- **First view only.** A page's first view in an app load plays the entrance: the first card (the hero) first, the rest from 60% of its duration. Revisits, refetches and syncs render final content on the first frame. Settings and Coach have no entrance.
- **Only `opacity`, `transform` and SVG `stroke-dashoffset` animate.** Nothing that changes layout, and no bounce, spring or looping motion. The one exception is the typing dots, which loop only while the coach is waiting.
- **Reduced motion:** when the OS asks for it, nothing moves (the global rule in `index.css` and `useReducedMotion()`). There's no in-app setting.
- **Where it applies:**
  - Every `<Card>` joins the page entrance automatically. Card-like wrappers use `<Entrance>`.
  - Headline numbers use `<CountUp>`.
  - Bars and lines use `growProps` / `drawProps`.
  - Recharts uses `useChartAnimation()`.
  - Day panels use `<Crossfade k={date}>`.
  - Loading states use `<Skeleton>` blocks (`--skeleton`) that pulse with `fp-breathe` (still with reduced motion; user decision 2026-12-26) plus a visually hidden status line.
  - No layout shift on first view (ui-check `layoutShift` < 0.01): a page waits for every query its story reads (`isFetched`, so an error can't loop), shows `<StorySkeleton>` in the headline's own type sizes meanwhile, then lands at once. Count-ups hold their final width while counting.
- **Checking:** `frontend/scripts/ui-check.js` reports `layoutShift` (fail at ≥ 0.01; reload before checking a first view) and any animations still running.

## What's real vs. illustrative in the reference artifact

The reference mockup's **Health Monitor** card numbers are real synced data (confirms the style works with actual values, not just placeholders). The **recovery/sleep/strain rings** and the **health notice banner** are explicitly marked as Phase 5 previews in the mockup — those visual patterns are approved, but the scores/flags behind them don't exist until the metrics layer (FR-012–FR-014) ships.

## Implementation note (for whichever session builds this)

Apply as Tailwind theme tokens / CSS variables (`tailwind.config` or `:root` custom properties), not hardcoded per-component colors — so this can still be tuned later without a rewrite, consistent with how the rest of this project treats config (see NFR-016 in non-functional-requirements.md).

Scope (as of the 2026-11-23 "Dashboard Refinement" phase, which bundles this with two small functional additions — see architecture-overview.md's phase list):
1. Restyle Today/Sleep/Vitals/Activity/Insights/Settings to this system, **including replacing the current top-tab nav with the sidebar layout above** — a structural change, not just a color pass.
2. Add a **Goals page** (new `GET/POST /api/goals`, the existing-but-unused `goals` DB table) styled per the "Goals page" pattern above.
3. Add a **period comparison view** (e.g. this week vs. last week) using data the metrics layer already computes — UI-only, no new backend logic.

CSV export was considered and deliberately deferred, not forgotten.
