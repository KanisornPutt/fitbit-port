# FitBit Port — HRV Requirements Specification (read HRV by the week, not the night)

_Status: **UI/UX part (UX-01..04) APPROVED 2026-12-10 (D6–D9 as recommended), not built; built FIRST.** HRV part: **APPROVED 2026-12-10 as Release 0.9**, all decisions as recommended (D1–D5). **RH-01 to RH-04 BUILT 2026-12-10** (not released; RH-05 waits for the Takeout export); sync look-back is 0.8.2 ([requirements-release-0.8.md](requirements-release-0.8.md)). · Inspired by a review of Welltory (2026-12-10)._

HRV swings a lot from night to night, so one night tells you little. This release makes the recovery score calmer and more trustworthy, adds an early-warning sign (how steady your HRV is), and turns the Insights correlations into plain-language "what moves your HRV" findings that work without journaling. No new data from Google is needed, except the optional RH-05.

## Part 1 — UI/UX fixes (APPROVED 2026-12-10, D6–D9 as recommended)

There is no 0.8.3. These fixes, from the user's review on 2026-12-10, join Release 0.9 and are **built first**, before the HRV part below. RH-01..RH-04 are already built on `release-0.9`; once the fixes are in, they are checked again on the changed pages. Build on `release-0.9`.

### UX-01 (M) — Settings: one column at every width

**Problem.** From 704 px of page width, Settings uses two columns (`pages/Settings.tsx`: `@[704px]:grid-cols-2`, with History moved under Backups to even them out). The cards are text-heavy, so two columns side by side feel confusing and overwhelming. The text itself is fine.

- [ ] One column at every width, in the phone order: Connection, Appearance, Backups, Sync, History, Coach. Remove the `twoColumns` width logic.
- [ ] The column has a readable maximum width, so lines don't get very long at 1920 (D6).
- [ ] Where a card is wide enough, its inside may change to suit: for example, the label and help text on the left and the controls on the right, falling back to the stacked phone layout. Each card is checked: Connection, Appearance, Backups (schedule, folder, minute detail), Sync, History (look-back, fetch, On this computer, Takeout) and Coach.
- [ ] **Clickable mockups first,** on real data at 1512 and 1920 (plus 375 to confirm the phone layout is unchanged). Options:
  - **A. Narrow column (about 720 px):** the phone layout, centred, with nothing inside the cards changed.
  - **B. Wider column (about 1040 px) with two zones inside each card:** text left, controls right.
  - **C. Column plus a sticky section list on the left** (Connection, Backups, Sync, History, Coach) that jumps to each card. It only shows at wide widths.
- [ ] No setting, text or behaviour changes. Layout only.

### UX-02 (M) — Today: Coach notes as a wide panel

**Problem.** Today's top area is 5 + 7 columns (Recovery and Steps on the left; Last night, Coach notes and Journal on the right). The Coach notes card grows with its content (things to try plus the latest observation with its numbers), so the right column ends up much taller than the left and leaves a large gap under Steps.

- [ ] Coach notes move out of the right column into a **full-width panel split in two**, like Health monitor, placed below the top area and above Health monitor (D7).
- [ ] The top area's two columns then end at about the same height. The Journal card stays in the right column.
- [ ] **Clickable mockups first,** on real data at 1512, 1920 and 375. Options:
  - **A. Things to try on the left, latest observation on the right.**
  - **B. Notes on top, with a goals strip below** (today's goals and their progress, taken from Goals).
  - **C. Left: things to try and goals; right: latest observation.**
- [ ] At 375 the panel stacks into one column in the same reading order. Done/Skip, "See all" and the note's sources keep working exactly as now.

### UX-03 (M) — Charts: a hover tooltip on every graph

**Problem.** On Today, hovering a bar or point shows its value. Most graphs on the other pages don't.

- [ ] First, an audit table of every chart, its page and whether it has a tooltip. From the code (2026-12-10), the shared `components/Chart.tsx`, Today's steps chart and the Journal week chart already use the shared tooltip (`tooltipProps` in `lib/chart.ts`). These probably don't: the Activity steps chart (`StepsChart`), the Sleep week chart (`sleep/WeekChart`), the Vitals charts (`VitalChart`), Night by night, the training-load mini trend (`MiniTrend`) and the sitting streak strip (`SedentaryStrip`).
- [ ] Every chart shows the same tooltip on hover: the value with its unit and the date or time, in the shared style, light and dark. Recharts charts use `tooltipProps`. Hand-drawn SVG charts get one shared hover tooltip with the same look.
- [ ] Tooltips also work with keyboard focus and with a tap on touch screens, and they never cover the point they describe or run off the screen.
- [ ] Charts with several series (for example sleep stages) show every series for the hovered day in one tooltip.

### UX-04 (S) — Insights "What moves your HRV": layout bugs

**Problems (seen at about 1700 px).**
- The strength "i" tooltip (`components/InfoTip.tsx`) runs past the card's right edge. It is placed from the icon's left edge and only kept inside the viewport, not inside the card.
- The findings list and the journal progress bars stop at about two-thirds of the card width, leaving an empty strip on the right. The cause is caps in `components/insights/Correlations.tsx`: `max-w-[56rem]` on the findings list and `max-w-[40rem]` on the locked list.

- [ ] The tooltip stays inside the card: when it would cross the right edge it lines up with the icon's right edge instead, and the text wraps. This applies to every `InfoTip` in the app.
- [ ] The findings rows and journal bars fill the card width. The sentence column grows, and the strength bar and its label keep a fixed width at the right.
- [ ] The noise tuning (many weak |r| ≈ 0–0.2 rows) is **not** part of this. It stays in the backlog for later.

### UX-05 (S) — Goals page: cards overlap at middle widths (user report, 2026-12-10)

**Problem.** At about 950 px of window width, the Goals page shows the goal cards in a narrow left column next to the sticky "Add a goal" card (`pages/Goals.tsx`: `@[704px]:grid-cols-[minmax(0,1fr)_minmax(320px,380px)]` until 1180 px). In each goal card the header buttons (reorder, In progress, Edit, Delete) sit in a row that doesn't wrap (`components/goals/GoalCard.tsx`), so they spill under the Add-a-goal card. The week chart and its "goal" label also run past the card's edge.

- [ ] Nothing in a goal card spills outside it at any width from 375 to 1920: the header buttons wrap under the title when there's no room, and the charts stay inside the card.
- [ ] Checked at 375, 768, 950, 1180, 1512 and 1920, light and dark.

### Decisions for Part 1 (approved as recommended, 2026-12-10)

- **D6 — Settings column width:** decide with the UX-01 mockups. **Recommended: B (about 1040 px with two zones inside each card),** because it uses a big screen without the side-by-side overload. A is the safe fallback.
- **D7 — Where Coach notes go on Today:** **recommended: full width directly below the top area, above Health monitor,** so the two wide panels sit together.
- **D8 — Goals in the Coach notes panel (UX-02 options B and C):** **recommended: decide with the mockups.** Only add goals if they fit without making the panel taller than Health monitor.
- **D9 — Tooltip on touch screens:** **recommended: tap to show, tap elsewhere to hide,** the same as on Today.

- **D6 chosen from the mockups (user, 2026-12-10):** **B's two zones inside each card (about 1040 px), plus C's sticky section list** on the left at wide widths (Connection, Appearance, Backups, Sync, History, Coach; it jumps to each card and highlights the one in view). Mockups: `design/mockups/ux-0.9/`.
- **D7/D8 chosen (user, 2026-12-10): Today option B as is:** Coach notes full width below the top area and above Health monitor, notes on top, a goals strip below. **D8's height limit is relaxed** (B is about 560 px against Health monitor's 368). Goal tiles use the same goals as the Goals page (the Steps card already reads its goal from there). Only goals that are set get a tile, and the strip is hidden when none are set (manager's call, following the no-goal behaviour of the Steps card).

### Implementation order for Release 0.9

1. UX-04: the smallest fix, and it touches the HRV card.
2. UX-03: the chart audit, then the tooltips.
3. Mockups for UX-01 and UX-02 (the user picks), then build them.
4. The HRV part (RH-01..RH-04, already built): checked again on Today, Vitals and Insights after the layout changes. RH-05 still waits for the Takeout export.
5. Checks across all pages, then release 0.9.

### Checks for Part 1

- [ ] UI check (`frontend/scripts/ui-check.js`) on Settings, Today, Activity, Sleep, Vitals, Insights and Journal at 375, 1512 and 1920, light and dark.
- [ ] Frontend tests for tooltips (hover, focus, tap), the single-column Settings order, the Coach notes panel (Done/Skip, See all) and InfoTip edge placement.
- [ ] No backend changes are expected. If any turn up, add backend tests too.

## Part 2 — HRV features (APPROVED and built)

## Background (2026-12-10)

- **What we have:** one HRV value per night (Fitbit's nightly RMSSD, `vitals_daily.heart_rate_variability_ms`) from the Health API and Takeout. Per-minute heart rate can't give HRV, because that needs the interval between each heartbeat.
- **Recovery today (FR-014):** the HRV part is last night's value as a z-score against a 28-day baseline (`min_sd` 10 ms), weighted 0.4 with resting HR 0.3 and sleep 0.3, centred on 70.
- **What Welltory does (reviewed):** baseline-relative RMSSD/SDNN from short spot measurements (phone camera, Apple Watch, chest strap), shown as Stress/Energy scores. Their own caveats: HRV is a context signal, not a diagnosis, and the trend matters more than one reading. **We take the trend-and-baseline presentation, not the scores** (see Out of scope).
- **Method we borrow:** a common sports-science practice (e.g. Plews, Buchheit and colleagues). Take the log of RMSSD, compare its **7-day rolling average** with a **normal range of baseline mean ± 0.5 SD**, and track the **coefficient of variation (CV)** of the 7 nights as a stability signal.
- **Measured on the user's data (read-only, 2026-12-10, ~11 weeks of nights).** Aggregates only. The dated, real-data comparison is in the git-ignored `design/mockups/hrv/`.

  | HRV part of the score | Typical day-to-day jump | Largest jump | Verdict-word changes | Rest / Push days kept |
  |---|---|---|---|---|
  | Last night only (today) | 5.8 | 19.3 | 23 | 3 / 2 |
  | 7-day trend only | 3.0 | 16.0 | 10 | 0 / 0 |
  | **Blend, 50/50 (recommended)** | **4.3** | **17.6** | **12** | **1 / 0** |

  Trend-only is calmest, but it never says "Rest day" or "Ready to push", so it would hide a genuinely bad night. The blend keeps the one clear bad night (HRV about half its usual) as "Rest day" and drops only the borderline calls that sat right on a cut-off.
- **Journal:** 15 entries so far, and only one habit has ever been ticked (3 times). Journal-only correlations will stay locked for a long time. Data we already store (workouts, sleep, activity) can answer the same question with no typing.
- **A gap in today's correlations:** the minimum sample (`journal_correlation.min_sample_size` 14) counts **all** journal days. A habit ticked once among 14 entries can show an "r" that means nothing.

## RH-01 (M) — Recovery's HRV part: last night blended with the 7-day trend

- [ ] HRV is compared on a log scale (ln RMSSD) for both the baseline and the reading. HRV is skewed, so a 10 ms drop matters more at 60 ms than at 120 ms.
- [ ] HRV subscore = **blend × last-night subscore + (1 − blend) × 7-day-trend subscore**. `recovery_score.hrv_trend_blend` in `metrics/config.yaml`, default **0.5** (D1). The trend subscore uses the mean of ln RMSSD over the last 7 calendar days, scored against the same baseline window as today (28 days, D2).
- [ ] The trend needs at least **3 nights** in the last 7. Below that, the HRV part is last night only, as today.
- [ ] Applies to `compute_recovery` and `recovery_by_day` alike (they must agree; there is already a Today/Vitals agreement test). Resting HR and sleep are unchanged. The overall weights, centre, slope and word bands are unchanged.
- [ ] A day without its own HRV reading still gets no HRV part. It never borrows the trend alone (same rule as today).
- [ ] **Anomaly flags are unchanged.** They are meant to catch single-night drops (illness pattern), so they keep using nightly values.
- [ ] Today's HRV row says what it is built from, for example "HRV: last night + 7-day trend", with the two parts in the tooltip.

## RH-02 (M) — Vitals HRV chart: normal range and 7-day line

- [ ] The HRV chart shows the nightly dots plus a **7-day average line**, over a shaded **normal range** = baseline mean ± 0.5 SD of ln RMSSD, converted back to ms for display.
- [ ] The card's verdict reads from the 7-day line: **"Inside your normal range"**, **"Above"** or **"Below"**. When the 7-day line is below the range, the card adds "for N days" (how long it has been there).
- [ ] The existing anomaly-flag pill ("Below usual · 2 nights") stays and keeps its own meaning (nightly drops).
- [ ] Other vitals keep their current band. This item is HRV only.
- [ ] `get_metric_trend` for `hrv` (coach tool) returns the 7-day average and the range, so the coach can say "your HRV trend is inside your normal range" instead of reading single nights.

## RH-03 (S) — HRV steadiness

- [ ] The CV of ln RMSSD over the last 7 nights, shown on the Vitals HRV card as **"Steady"** or **"Less steady than usual"**. It needs at least 5 of the last 7 nights; with fewer it shows "Not enough nights yet".
- [ ] "Less steady than usual" = this week's CV is above the user's own 80th percentile of 7-day CV over the last 60 days, once at least 30 nights exist (D3). There is no fixed threshold, because typical CV differs between people.
- [ ] It is information, not an alarm. It doesn't change the recovery score and isn't an anomaly flag. The tooltip says what it means in one sentence: HRV swinging more than usual often comes with stress, poor sleep or getting ill.
- [ ] `get_insights` includes it, so the weekly review can mention it when it's unusual.

## RH-04 (M) — "What moves your HRV" (upgrade of the Insights correlations card)

- [ ] **Plain words, not r.** Each finding reads like "After workout days, your HRV averaged **8 ms higher** (24 nights vs 41)." The strength bar stays; r and n go into the tooltip.
- [ ] **Automatic factors from data already stored**, so it works without journaling (D4):
  - Workout day (any logged workout)
  - Short sleep (asleep under your usual minus 1 hour)
  - Late bedtime (sleep start more than 1 hour after your usual)
  - Very active day (active zone minutes in your top quarter)

  "Usual" is the user's own median over the baseline window.
- [ ] Journal factors (caffeine, alcohol, late meal, stress, gym) stay, marked "from your journal".
- [ ] **Minimum per side:** a factor shows only when it has at least **5 "yes" days and 5 "no" days** with a next-night value (`journal_correlation.min_per_group`), **in addition to** the existing total minimum. This fixes the gap above. Until then, its row says how many "yes" days it has and how many it needs.
- [ ] Applies to the existing metrics: next-night HRV and next-night resting HR.
- [ ] Wording never claims a cause. It uses "after … your HRV tends to be …" and never "… lowers your HRV". There's one footnote: "Patterns in your own data, not proof of cause."
- [ ] The coach's `get_insights` uses the same findings and wording rules.

## RH-05 (S, conditional) — Overnight HRV detail from Takeout

> **2026-12-13:** the readings come from the API instead, no Takeout needed. Approved and built in 0.11.1: see [requirements-rh05-overnight-hrv.md](requirements-rh05-overnight-hrv.md).

Only if the user's Takeout export has it. Check it read-only first (this is the pending Takeout follow-up).
- [ ] If the "Heart rate variability details" files hold 5-minute RMSSD with a coverage value, import a nightly **coverage** figure. Nights with low coverage (threshold set after seeing the data) are marked "low-quality reading" and left out of the score's HRV part and the trend.
- [ ] Optional: an overnight HRV curve on the Sleep page for nights that have detail.
- [ ] If the export doesn't have it, or the format is unclear, RH-05 moves to the backlog and the rest ships without it.

## RH-06 (S, APPROVED option A and BUILT 2026-12-10) — Hide findings that are probably chance

**Problem (user review):** most rows on "What moves your HRV" are "weak" or "about the same", so the card reads as noise. **Measured read-only on the user's data:** 8 of 18 factor/metric pairs currently pass the 5-yes/5-no rule and show. Of those, **only 1** has a correlation larger than chance would usually give (|r| ≥ 1.96/√n, about p < 0.05). The other 7 have |r| of 0.00–0.18, within what chance alone produces at this sample size (the chance line is ~0.22–0.24 for 70–80 nights).

Options:
- **A — Chance test (recommended; CHOSEN by the user 2026-12-10).** A finding shows only when |r| ≥ 1.96/√n **and** the difference is at least 2% of the "no" average (the coach's existing `MIN_REL_DIFF`), so tiny-but-certain effects don't show once there are hundreds of nights. Everything else collapses into one quiet line: "7 other patterns checked, no clear link yet", with a "Show them" toggle that lists them greyed. The line adapts by itself: as nights add up, smaller real effects pass. The user's data today: 1 finding shown, 7 collapsed.
- **B — Fixed strength cut-off.** Show only |r| ≥ 0.2 (or 0.3), collapse the rest. It's simpler to explain, but it doesn't account for how many nights there are, so with few nights chance results get through. The user's data today: 1 shown (the same one).
- **C — Top 3 always.** Always show the 3 strongest. The card is never empty, but today 2 of the 3 would be noise. Not recommended.

All options:
- Keep the 5-yes/5-no rule and the no-cause wording.
- Note honestly that 18 pairs are checked, so about one could pass by luck. The footnote becomes "Patterns in your own data, not proof of cause. Many habits are checked, so treat a single finding as worth watching."
- The coach's `get_insights` uses the same rule, so the card and the coach always agree.
- `journal_correlation.significance_z: 1.96` in config.
- Tests for the threshold, the collapsed line and the toggle.

## Coach and demo

- [ ] Playbook text about reading HRV is updated generically: trend over single nights, normal range, steadiness, no diagnosis. No personal data in the playbook.
- [ ] Demo data (`make demo`) exercises every new state: inside/above/below the range, less steady, findings both shown and locked.

## Decisions (approved as recommended, 2026-12-10)

- **D1 — Blend weight.** Choices: last night only, 50/50, or trend only. **Recommend 50/50** (table above): about half as many verdict flips, and a clearly bad night still reads "Rest day". Configurable.
- **D2 — Baseline window.** The literature often uses ~60 days for the normal range. **Recommend keeping 28 days** for now, the same window the score and the other vitals use, so the range and the score can't disagree. Revisit once the 0.8.2 look-back brings longer history; it stays one config value.
- **D3 — Steadiness cut-off.** **Recommend the user's own 80th percentile** over 60 days (needs 30+ nights), not a fixed CV figure.
- **D4 — Automatic factors.** **Recommend the four listed** (workout, short sleep, late bedtime, very active day). All are already stored and all are relative to the user's own usual.
- **D5 — Release number and order.** Sync look-back is 0.8.2. The two touch different code (metrics and Insights vs sync and Settings), so they can be built in parallel without clashing. **Recommend: this is 0.9**, after 0.8.2. A longer history from look-back also helps D2 later.

## Out of scope

- Welltory-style Stress/Energy scores. One nightly RMSSD can't support a sympathetic/parasympathetic split, and Welltory's own blog warns that LF/HF oversimplifies.
- Phone-camera or manual HRV measurements.
- An all-day "battery": it needs daytime HRV, which we don't get.
- Blood pressure, "biomarker" counts, and any diagnosis or medical wording.
- Changing resting-HR or sleep scoring, the score's weights, or the word bands.

## Checks

- [ ] Backend tests: ln conversion, blend (including fewer than 3 nights → last night only), normal range, steadiness (5-night minimum, percentile rule, 30-night minimum), the automatic factors, min-per-side, and `compute_recovery` agreeing with `recovery_by_day`. No test touches `backend/data/fitbit.db`.
- [ ] Frontend tests: range and 7-day line rendered, verdict words, steadiness states, plain-language findings, locked rows.
- [ ] UI check (`frontend/scripts/ui-check.js`) at 375, 1512 and 1920, light and dark.
- [ ] `make check` passes. `make eval`: the coach still answers HRV questions without diagnoses.
- [ ] Before release: recompute the comparison table on the real data with the built code (read-only) and record it here.

## Build log (2026-12-10)

Built by two Sonnet workers (backend, frontend) and reviewed in the manager session, in the same checkout as the 0.8.2 build, with agreed file ownership.

- **Backend:** new `metrics/hrv.py` (log scale, 7-day trend, normal range, steadiness). Recovery blend in `metrics/recovery.py` and `metrics/service.py`. Automatic factors and the min-per-side rule in `metrics/service.py` and `metrics/journal_correlation.py`. `hrv_trend` on `/api/vitals`, `hrv_parts` on recovery. Coach `get_metric_trend("hrv")` and `get_insights`. Playbook. Demo seed. 23 new tests in `tests/test_hrv_release.py`.
- **Frontend:** Today HRV row ("last night + 7-day trend", parts in a tooltip). The Vitals HRV card gets the normal range, 7-day line, verdict and steadiness, and its 7-day figure uses the same log-scale average as the verdict. Insights gets the "What moves your HRV" card. New `InfoTip` component.
- **Review fixes:**
  - The HRV floor (`min_sd.hrv`) went from 0.2 to **0.08** ln units. 0.2 was sized for a ~50 ms baseline and would have overridden a typical person's own spread (~0.1–0.15).
  - `InfoTip` gets a 44 px tap target.
  - Closed tooltips are `display: none`. Invisible ones had widened the Vitals page to 588 px on a 375 px phone.
  - Open tooltips shift back on screen.
- **Checks:**
  - Backend: 633 pass. The 10 failures are all in history import, which 0.8.2 is replacing (in progress, reported to that session).
  - Frontend: 457 pass, `tsc` clean.
  - UI check on demo data at 375, 1512 and 1920, light and dark, on Today, Vitals and Insights: no overflow, contrast, small-text or tap-target failures.
- **Built score on the user's data (read-only, ~11 weeks):**

  | | Typical day-to-day jump | Largest jump | Verdict-word changes | Rest / Push days |
  |---|---|---|---|---|
  | Before (last night only) | 5.8 | 19.3 | 23 | 3 / 2 |
  | **Built (50/50 blend, log scale)** | **4.2** | **17.5** | **11** | **1 / 0** |

  This matches the spec's prediction (4.3 / 17.6 / 12 / 1 / 0). The clear bad night still reads "Rest day".
- **Not yet:** RH-05 (Takeout HRV details) waits for the export. The running service (:8000) still serves the old code until it's restarted.

### RH-06 built (2026-12-10, option A)
- **Backend:** each correlation row gets `clear` (`metrics.service.is_clear`: sufficient, |r| ≥ `significance_z`/√n, and |difference| ≥ `min_rel_diff` × the "no" average). Config `journal_correlation.significance_z: 1.96` and `min_rel_diff: 0.02`. `/api/insights` thresholds gain `correlation_significance_z`.
- **Coach:** `get_insights` lists only clear findings, says how many others were checked without a clear link, and uses the "worth watching" footnote. The old local `MIN_REL_DIFF` is gone, so the card and the coach share one rule.
- **Card:** clear findings as before. Unclear ones fold into "N other patterns checked, too weak to tell from chance", with a Show/Hide toggle that lists them greyed as "no clear link" (their tooltip gives the chance line). With none clear, it says "No clear link yet." The footnote says many habits are checked.
- **Checks:** backend 667 passed (new tests: chance test, minimum difference, the bar lowering with more nights, API field). Frontend 490 passed (fold, toggle, nothing-clear). `make check` passes. On the user's real data (service restarted): 1 clear finding, 7 folded. UI check at 375, 1512 and 1920, light and dark, with the list open: no overflow, contrast, small-text or tap-target failures.
- **Same day:** the InfoTip text-wrap fix (tooltip text spilling past the card at ~2000 px), commit 1f555f4.
