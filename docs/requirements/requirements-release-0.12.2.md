# FitBit Port — Requirements: release 0.12.2 (early-warning signal, automatic weekly review)

_Status: **DRAFT 2026-12-14; your answers recorded 2026-12-14; BUILT 2026-12-14** on `release-0.12.2` at your request ("implement it now, I'll review tomorrow"); not pushed. Build log at the end. Follows 0.12.1 on its own branch `release-0.12.2`. · Backlog items 13 and 14._

Two parts:

- **Part A** is the early-warning signal. It raises one signal when several overnight vitals drift the wrong way together.
- **Part B** makes the weekly review run by itself once a week and shows it on Insights.

They share nothing except the release, so either can be built or dropped on its own.

---

## Part A — Early-warning signal (backlog 13)

### Background

- **What exists.** Vitals flags each measure on its own (FR-013). A measure is flagged when it is at least 2 SD worse than your 28-night usual for 2 nights in a row. The measures are:
  - resting heart rate (up),
  - HRV (down),
  - skin temperature (up),
  - breathing rate (up),
  - SpO₂ (down).
- **What that misses.** Getting sick usually shows up as several measures drifting **a little** together, before any one of them is far enough out to flag. The flags today only catch a single large jump.
- **On your data** (read-only, 86 nights, a 28-night usual before each night). The rule with each threshold:

  | Rule | How often it would have fired |
  |---|---|
  | ≥ 1 SD worse on 2 or more measures, 2 nights running | about 4% of nights |
  | ≥ 1.5 SD worse on 2 or more measures, 2 nights running | about 1.5% of nights (roughly once every two months) |
  | 3 or more measures together | never in this period |

- **Why not the RH-06 rule.** RH-06 ("clear vs. too weak to tell from chance") tests a correlation over many days, so it can't judge one or two nights. Part A gets the same "don't cry wolf" protection differently, by requiring several measures, a margin and consecutive nights together. The backlog note suggested RH-06, so this is a change from that note.

### Decisions (recommended)

- **D-A1 — Rule.**
  - A night "leans sick" when at least **2 measures** are at least **1.5 SD** worse than your usual, in their worse direction.
  - The signal shows after **2 nights in a row**.
  - Each measure needs a valid usual (at least 7 nights, the same as the flags).
  - A night needs at least 3 of the 5 measures recorded to count.
  - The numbers sit in `config.yaml` (`early_warning:`), so they can be tuned.
- **D-A2 — Two levels.**
  - **"Worth watching":** 2 measures.
  - **"Stronger sign":** 3 or more measures, or 2 measures on 3 nights running.
  - There's no third level and no diagnosis wording. It always says "can be an early sign of getting run-down or ill; rest helps if you feel off".
- **D-A3 — Usual range.** The same baseline as the Vitals flags: 28 nights, ending before the last 14, so a slow slide doesn't pull your usual toward it. The signal and the per-measure flags can't disagree about what "usual" means.
- **D-A4 — Where it shows.**
  - **Today:** one banner at the top of the Health monitor, naming the measures ("Resting heart rate and skin temperature have run above your usual for 2 nights").
  - **Vitals:** the same line above the charts, and a band shading those nights on the charts.
  - **Coach:** sees it (D-A5).
  - It isn't on Insights, which is about patterns, not today.
  - No browser notification.
- **D-A5 — Coach.**
  - `get_day` gets an `early_warning` block (level, measures, nights) when that day has the signal.
  - The morning digest leads with it when it's on.
  - A `playbook.md` line: mention it calmly, suggest rest, lighter training and more sleep, never diagnose, and say it's a sign, not a verdict.
- **D-A6 — Clears itself.** The signal goes away as soon as a night no longer meets the rule. Nothing is stored. It's computed on read like the flags, so there's no "dismiss" button and no history table. The Vitals band shows past signals for the visible range, so you can look back.

### Requirements

- **REW-01 (metrics).** `compute_early_warning(conn, cfg)` returns `{level: null | "watch" | "strong", nights, measures: [{metric, z, direction}], since}` for the latest night. `early_warning_by_day(conn, start, end)` returns the same per night, for the Vitals band and `get_day`. Both reuse `get_metric_series` and the baseline helper.
- **REW-02 (API).** `/api/insights` gains `early_warning` (latest). `/api/vitals` gains `early_warning_days` for its range. The fields are optional, so an older frontend ignores them.
- **REW-03 (coach).** `get_day` gets the `early_warning` block. The digest prompt puts it first when it's on. The playbook gets a line, and the MCP guide's `get_day` example is updated.
- **REW-04 (Today).** A banner in the Health monitor card, using the existing `Note` style (alert icon). Its wording is set by the level. It links to Vitals.
- **REW-05 (Vitals).** The same line above the charts, plus a light band behind the nights with the signal on each vital chart. The band needs a text equivalent for screen readers.
- **REW-06 (demo).** The demo seeds one 3-night drift (resting heart rate and skin temperature up) about three weeks back, so the Vitals band shows. Today stays clear in the demo.
- **REW-07 (tests).**
  - Backend:
    - one measure alone never fires;
    - 2 measures on 1 night don't fire;
    - 2 measures on 2 nights give "watch";
    - 3 measures, or 3 nights, give "strong";
    - a missing usual or too few measures give no signal;
    - the digest and `get_day` carry it.
  - Frontend:
    - the Today banner shows only when the signal is on, with the right wording;
    - the Vitals band and line show.

---

## Part B — Automatic weekly review (backlog 14)

### Background

- **What exists.**
  - The coach already has a **weekly review prompt**: Coach → "Do my weekly review", or the MCP `weekly_review` prompt. It compares this week with last week, goes through the week's tries and may save one pattern as an `insight` note. The Insights "Coach's view" card shows the latest insight.
  - It only runs **when you ask**, and the review itself stays in the chat. Only the insight, if you accept it, is kept.
- **What's different from what's on screen now:**
  - Insights' "This week vs. last week" card is five averages with no story.
  - "What moves your HRV" is patterns over months.
  - The morning digest covers one day.
- **The gap.** A short written review that arrives by itself each week and stays readable afterwards.

### Decisions (recommended)

- **D-B1 — Runs by itself once a week, and whenever you ask (your call, 2026-12-14).**
  - **Automatic:** on the review day, **Sunday by default**, after that morning's sleep sync, using the same trigger as the digest (`maybe_run_digest` → a weekly check). It covers the **7 days ending yesterday** (Sunday–Saturday for a Sunday run), against the 7 days before.
  - If the computer is off on the review day, it runs at the first sync later that week, for the same 7 days. It never runs twice automatically for the same week.
  - **Any time:** "Run now" (on the Insights card and in Settings → Coach) writes a fresh review of the 7 days ending yesterday. It replaces any review for those same 7 days, and keeps reviews for other periods. The next automatic run still happens on the review day.
  - **Settings → Coach → Weekly review:** an on/off switch for the automatic run (on by default), and the **review day** (Sunday by default; any day of the week).
- **D-B2 — What it writes.**
  - A short recap of up to 90 words, plus up to 6 bullets covering:
    - sleep (average, best and worst night, score trend),
    - recovery,
    - resting heart rate and HRV against your usual,
    - active zone minutes and steps against your goals,
    - the week's tries (done, skipped, no answer, without judgement),
    - journal highlights (mood trend, the most-logged factors).
  - It ends with one suggestion for the coming week.
  - It reuses the existing weekly review prompt's data steps, trimmed to fit the digest's turn cap.
- **D-B3 — Where it's kept.**
  - It's saved as a coach note with `kind = "review"` and `source = "weekly"`, and `for_date` set to the **last day it covers**.
  - A new run for the same 7 days replaces the old note.
  - No new table: notes already have kind and source.
  - The insight offer (D-B5) stays chat-only.
- **D-B4 — Where it shows.**
  - **Insights:** the weekly review joins the existing **Coach's view** card, so the coach has one card on the page (your call, 2026-12-14: two coach cards read as redundant). The week's review is on top, with its dates, "Run now" and a "previous weeks" toggle listing up to 8 earlier reviews, collapsed. Below it are the latest saved pattern ("Pattern to keep in mind", an `insight` note) and the 30-day tries tally.
  - **Today:** on the review day, one line under the coach's morning note, "Your weekly review is ready", linking to Insights, once the review has been written. Other days show nothing.
  - No browser notification. The backlog note suggested one as an option; it's left for the phone-access work (backlog 15), where notifications make more sense.
- **D-B5 — No automatic insight notes.** The automatic review never saves an `insight` note by itself, because saving one needs your yes. Its last bullet may suggest one, and "Discuss in chat" on the card opens the chat with the review, where the normal offer happens.
- **D-B6 — Model and cost.**
  - Sonnet by default, following the digest's model setting (Settings → Coach). One run a week, logged in `chat_usage` as `run_kind = weekly`.
  - The automatic run makes up to 3 attempts in a week if it fails, like the digest's daily cap.
  - "Run now" is limited to 3 runs a day, so a stuck button can't run up usage.

### Requirements

- **RWR-01 (backend run).** A new `app/chat/weekly.py` modelled on `digest.py`:
  - `eligible()` checks that it's on, today is the review day or later in that week, this week's automatic review isn't done yet, last night's sleep has synced and attempts are under the cap.
  - `maybe_run_weekly()` is called from the same sync hook as the digest, after it, and never runs at the same time as the digest.
  - It uses `run_logged` with the read-only tools, then saves the note (`kind="review"`, `source="weekly"`, `for_date` = the last day covered), replacing a review for the same 7 days.
  - Its state lives in `app_settings` keys (`weekly_enabled`, `weekly_day`, `weekly_last_period`, `weekly_attempts`, `weekly_manual_runs`, `weekly_last_status`).
- **RWR-02 (prompt).** `weekly_auto_prompt(week_start)` in `coach_tools/prompts.py` shares the data steps with `weekly_review`. It's written for a saved note, not a chat: no questions back, no offers to save. Output is checked and trimmed like `format_digest`.
- **RWR-03 (notes).** `kind = "review"` is accepted by the notes API and store, and excluded from the Today coach-notes list and from `get_coach_notes` by default (the coach can ask for it). `source = "weekly"` gets a label.
- **RWR-04 (API).**
  - `GET /api/coach/weekly` returns the latest review, up to 8 earlier ones, and the switch state.
  - `PUT /api/coach/weekly/settings` sets the switch and the review day (`0`–`6`, Sunday first).
  - `POST /api/coach/weekly/run` runs it now for the 7 days ending yesterday (D-B1), at most 3 times a day. It returns at once, and the card shows "Writing…" until the note arrives.
- **RWR-05 (Insights card).** The merged Coach's view card, described in D-B4. It shows:
  - the range ("Dec 6 – 12"), the recap and the bullets;
  - "Run now", which shows "Writing…" while it runs;
  - "Discuss in chat";
  - a "Previous weeks" disclosure.

  With no review yet, it names the next review day and offers "Run now".
- **RWR-06 (Today line).** On the review day, once that week's review is written, one muted line under the morning note, linking to Insights.
- **RWR-07 (Settings).** The Coach section gets a "Weekly review" group next to the digest switch: the on/off switch, a review-day picker (Sunday–Saturday), and "Run now", with a status line (last run, or the last error) like the digest's.
- **RWR-08 (demo).** The demo seeds two saved reviews (the last two Sunday runs), written as fixed text, since the coach is off in the demo.
- **RWR-09 (tests).**
  - Backend:
    - it's due on the review day after the sleep sync, follows a changed review day, catches up later in the week, never runs twice automatically for a week, stops at the cap and is off when switched off;
    - "Run now" works on any day, replaces the review for the same 7 days, keeps other reviews, and stops after 3 runs a day;
    - it saves `kind = review`, which stays out of the default notes list;
    - it never runs at the same time as the digest.
  - Frontend:
    - the card shows the latest review and previous weeks, with the empty state and "Run now" (with "Writing…");
    - the Today line shows on the review day only;
    - the Settings switch and review-day picker work.

---

## Open questions — answered 2026-12-14

1. **A — Thresholds.** You had no preference, so it uses the recommended **1.5 SD, 2 measures, 2 nights** (about once every two months on your data). All three numbers are in `config.yaml` (`early_warning:`), so it can be loosened later if it stays too quiet.
2. **A — Include SpO₂?** **Yes**, as one of the five.
3. **B — Review day.** **Sunday morning**, covering the 7 days ending Saturday. You can run it any time with "Run now", and Settings → Coach has the switch and the review day (D-B1, RWR-07).
4. **B — Keep the manual review in chat?** **Yes.**
5. **Both — One release or two?** **One release, 0.12.2.**

## Checks

- [x] `make check` passes.
- [x] Part A on a copy of the real database: the signal history over the stored nights matches the rate above; nothing fires on today unless the rule is met.
- [ ] Part B: one real run with "Run now" (after you approve the build); the note reads well and its numbers match the Insights "This week vs. last week" card.
- [x] Demo: the Vitals band, the Insights Coach's view card (with the week's review) and Settings; `ui-check.js` at 375, 1512 and 1920, light and dark.

## Out of scope

- Any diagnosis, illness name or medical advice.
- Browser or phone notifications (deployment phase, backlog 15).
- A history table for signals; they're computed on read.
- Changing the existing per-measure Vitals flags.
- Monthly reviews.

## Build log (2026-12-14)

Built on `release-0.12.2` (branched from `release-0.12.1`). Committed locally, not pushed.

**Part A — early-warning signal**
- `app/metrics/early_warning.py`:
  - `early_warning_by_day` and `compute_early_warning`, with the thresholds in `config.yaml` (`early_warning:`).
  - The usual is worked out per night: up to 28 values before the 14 nights ending that night, at least 7.
  - A gap night breaks the streak.
  - The latest night is today's, or yesterday's until today's vitals sync.
- **Change from REW-02:** Today reads the signal from `/api/summary`, not `/api/insights`, because Today uses the summary. `/api/vitals` has `early_warning` and `early_warning_days`.
- **Coach:**
  - `get_day` has an `early_warning` block (level, nights, since, and the measures with `vital`, `side` and `z`).
  - The digest prompt leads with the signal when it's on. If it can't be worked out, the digest runs without it.
  - The playbook has an "Early-warning signal" line.
- **UI:**
  - `EarlyWarningNote` appears at the top of Today's Health monitor and above the Vitals charts.
  - On Vitals, a light column marks each signal night on every chart, and the chart's screen-reader label names those nights.
- **Demo:** a 3-night drift about three weeks back. The band shows 2 of those nights: a streak needs 2 nights before it counts, so the first drift night isn't marked. Today stays clear.

**Part B — weekly review**
- `app/chat/weekly.py`:
  - The automatic run happens on the review day, or catches up later that week. Run now is limited to 3 a day.
  - It never writes at the same time as the digest. The digest also waits for the weekly review.
  - It logs `run_kind = weekly`.
- **Storage:**
  - Reviews are coach notes with `kind = review` and `source = weekly`. A review for the same 7 days replaces the old one.
  - Reviews are left out of `list_coach_notes`, so they stay off Today's card and out of the coach's `get_coach_notes`.
  - The coach's own save tool can't write one.
  - **RWR-03, added on review (2026-12-14):** the coach reads past reviews with the read-only `get_weekly_reviews` tool (chat and Claude Desktop). Both weekly review routines read the last one and say how its "Next week:" suggestion went.
- **API:** `GET /api/coach/weekly`, `PUT /api/coach/weekly/settings` (switch and day) and `POST /api/coach/weekly/run`.
- **UI:**
  - The weekly review in the Coach's view card at the top of Insights (merged on 2026-12-14; see below): dates, recap and lines with "Next week" in bold, Run now (shows "Writing…" and re-reads every 4 s while running), Discuss in chat (prefills the review), a "Review settings" link, and "Previous weeks".
  - Today's line on the review day, once that week's review is written.
  - Settings → Coach → Weekly review: the switch, the review-day picker and Run now.
  - The Settings usage meter counts weekly reviews on their own.
- **Demo:** two fixed reviews for the last two Sunday runs.

**Found and fixed during the build**
- The sync-hook test began starting a real coach run once the hook also called the weekly review: today (Monday) is inside the catch-up window. A `conftest.py` fixture now makes the weekly hook a no-op outside its own tests.
- I checked the real database read-only: it has no weekly usage rows and no review notes. Those test runs only touched test databases.

**Checks**
- `make check`: 875 backend, 621 frontend, `tsc` clean.
- `ui-check.js` on the demo (Today with the banner, Vitals with the band, Insights with the card, Settings), at 375 light, 1512 dark, and 1920 light and dark. No contrast failures, overflow or small text.
  - Settings flags 3 small targets: the "Review day" label and the existing "Birth date" and "Look back" labels. The select itself is 44 px.
  - The Today banner was checked by briefly raising the demo's last two nights, then reseeding the demo.
- Real data (a scratch copy, deleted afterwards): the signal would have been on for about 0.7% of nights, never "stronger", and it's off today. That's quieter than the 1.5% estimate above, because the built rule leaves the last 14 nights out of each night's usual.
- Not done: a real "Run now", which needs you (Checks above).

## Change after the build (2026-12-14): one coach card on Insights

You found "Week in review" and "Coach's view" redundant, and picked option 1: merge them.
- **Now:** one card titled "Coach's view", with "Week of Dec 6 – Dec 12" on the right.
  - The week's review sits on top, with Run now, Discuss in chat, Review settings and Previous weeks.
  - Below it, side by side on wide screens:
    - **Pattern to keep in mind:** the latest `insight` note with its date and source. With none yet, it says the coach offers to keep one when it spots something across weeks (via Discuss in chat).
    - **Things to try · last 30 days:** the tally.
- **On a server without the automatic review** (an older backend), the card keeps the pattern and tries, and offers "Ask the coach for a weekly review" in chat, as before.
- **Code:**
  - `CoachInsightCard` is gone. Its helpers moved to `components/insights/coachView.ts`, and the card is `CoachViewCard`.
  - The Insights page waits for the weekly state as well as the notes, so the card doesn't push the page down as it loads.
- **Checks:** 622 frontend tests pass and `tsc` is clean. `ui-check.js` on the demo Insights page at 1512 light, 375 dark and 1920 dark found no problems.

## Your review notes (2026-12-14, evening)

- **When the review was written.** The line under the review now starts "Written Mon, Dec 14 · 9:12 AM." (Bangkok time) before "Compared with the 7 days before. Next one on …", so a Run now review on a Monday says so.
- **While it writes.** A status line reads "Running… the coach is writing a review of the last 7 days. This takes a minute or two." (with a pulsing dot, still under reduced motion). The button reads "Writing…". If the last try failed, the line says when and suggests Run now.
- **Chart labels (Sleep "The past seven nights", Activity "Active zone minutes" and every chart using the shared `TrendChart`).**
  - The goal and average labels sat on the plot and ran into the bars and each other.
  - They now live in the legend under the chart with their values ("8h goal", "7-day average 6h 58m", "pace 30/day · 210/week", "28-day avg 56"). The dashed and dotted lines stay on the plot.
  - On the sleep chart, each night's value is drawn after the lines, with a halo in the card colour, so a line never runs through it.
- **Checks:** 624 frontend tests pass and `tsc` is clean. `ui-check.js` on the demo Sleep, Activity and Insights pages at 375 and 1920 dark and 1512 light found no problems, apart from Sleep at 375, which flags the seven sleep-score rings (42 px wide each). Those come from 0.11, not this change.
- **Review lines cut with "…" (second round).**
  - This was not by design. Lines were cut at 120 characters, and the model often writes a little over the 110 it's asked for, so a real review lost the ends of two lines.
  - Lines now stay whole up to 240 characters. Past that, they're cut at a sentence or clause end. "Next week:" is never cut.
  - A review already saved keeps its cut lines, because the original text isn't stored. Run now writes a full one.
- **Nap tags** on the sleep chart are drawn over the goal and average lines with the same halo as the night values.
- **Sleep-score rings on a phone:** the row uses the card's side padding and drops its gaps, so each night is 46 px wide (it was 42). `ui-check.js` on Sleep at 375 is now clean in light and dark.
- **Checks:** 877 backend and 624 frontend tests pass.

## Third round (2026-12-14)

- **The morning digest now keeps its lines whole too.**
  - It now uses the same rule as the weekly review: a bullet a little over the 90 characters asked for stays whole. Past 180 it's cut at a sentence or clause end (`digest.cap_line`, shared by both).
  - The digest's storage guard went from 1000 to 1600 characters to fit.
  - None of the last 8 real digests had been cut.
- **The coach reads past weekly reviews** with `get_weekly_reviews` (see RWR-03 above).
- **Chart labels:** you prefer labels on the chart (as on Steps) over the legend. Options are being discussed; the change is not made yet.
- **Checks:** 880 backend tests pass.

## Chart labels, option A (2026-12-14, branch `chart-labels-a`)

You picked option A from three mockups: goal and average labels sit just past the right end of their lines. You may still keep the `release-0.12.2` version, where the labels are in the legend.
- **Layout.**
  - `components/RefLabels.tsx` draws a strip 84 px wide on the right of each chart, wherever the chart is at least 360 px wide.
  - Each label is a short name over its value ("goal / 8h", "7-day avg / 6h 58m", "28-day avg / 56"), joined to its line by a small tick.
  - When the two lines are close, their labels move apart.
  - Narrower charts (phones) list the lines in the legend instead.
- **Charts using it:** Sleep "The past seven nights", the Steps chart, and the shared `TrendChart` (Active zone minutes and others). Steps bar values are now drawn over the goal line with a halo, like the sleep chart's.
- **Checks:** 629 frontend tests pass and `tsc` is clean. `ui-check.js` on the demo Sleep, Activity and Goals pages at 1512 light, and 1920 and 375 dark, found no problems, apart from the "Daily target" label on Goals, which was flagged before this change.

## Part C — past weeks for the weekly zone-minutes goal (added 2026-12-14, you approved)

You asked whether you can check earlier weeks of the Active zone minutes goal. You couldn't: only the current Monday-to-Sunday week was worked out.

- **RPW-01 (data).**
  - The weekly goal's progress gains `past_weeks`: the last 8 completed Monday-to-Sunday weeks, oldest first.
  - Each week has `start`, `end`, `total` (null for a week with no synced data), `days_with_data` and `met`.
  - Every week is judged against the goal's current target. Weeks before the goal was set count too, so you can see where you started.
- **RPW-02 (Goals card).**
  - Under "This week", a "Past weeks" row shows one bar per week (the 8 past weeks, then this week dashed as in progress) against the weekly target line.
  - The target is labelled at the right end of the line, as on the other charts (option A).
  - Met weeks get a ✓. A tooltip gives each week's dates and total.
  - A line says "Met in N of the last 8 weeks", with the current run of met weeks.
- **RPW-03 (coach).** `get_goals` includes the same `past_weeks` (start, total, met), so the coach can say how many recent weeks met the goal.
- **Not included:** past weeks for daily goals (they already show 14 days), and changing the target per week (the current target is applied to every week).

**Part C build log (2026-12-14).**
- Built as specified:
  - `metrics/goals.past_weeks()` feeds `/api/goals` and `get_goals`.
  - `components/goals/PastWeeks.tsx` sits under "This week" on the zone-minutes goal card.
- The demo has no zone-minutes goal, so I added one to the demo database for the check, then reseeded it.
- **Checks:**
  - `make check`: 882 backend and 632 frontend tests pass, and `tsc` is clean.
  - `ui-check.js` on the demo Goals page at 1512 light, and 375 and 1920 dark, found no problems, apart from the "Daily target" label flag from before this change.
  - On a phone, the week labels skip every other week so they don't run into "now".

**Part C changed on review (2026-12-14): tabs instead of the past-weeks row.** You wanted the card as before, with a tab switch like Night / Nap.
- **Now:** the zone-minutes goal card has "This week" and "Last week" buttons. "Last week" shows that Monday-to-Sunday week the same way as this week: ring, total, Met or not, and daily bars against the pace line.
- **RPW-02 is replaced:**
  - The Past weeks row (`PastWeeks.tsx`) is removed.
  - `/api/goals` gains `last_week` (start, end, the 7 days, total, met).
- **RPW-03 stays:** the coach still gets the 8 `past_weeks` in `get_goals`.
- **Checks:** 631 frontend and 882 backend tests pass. `ui-check.js` on the demo Goals page with "Last week" selected, at 1512 light and 375 and 1920 dark, found no problems, apart from the "Daily target" label flag from before.

**Part C, second review (2026-12-14): "Last weeks" tab with tappable weeks.** The tabs stay, and the 8 weeks come back.
- **Tabs:** the zone-minutes card has "This week" and "Last weeks".
- **Last weeks:**
  - It shows the 8-week chart (RPW-02, as before).
  - Each week bar is a button; tapping one outlines it and shows that week's 7 days below, with its total, Met or "N short", and the pace line.
  - The newest past week is picked first.
  - The ‹ › arrows step between weeks; › after the newest week goes to This week.
  - Tapping "now" switches to the This week tab.
- **API:** `past_weeks` entries gain `daily` (the 7 days); the `last_week` field from the first review is removed.
- **Tap size:** week bars span their whole column, about 38 by 96 px on desktop and 27 by 96 px on a 375 px phone. That is under 44 px wide on a phone, so the 44 px ‹ › arrows are the full-size way to change week.
- **Checks:** 634 frontend and 882 backend tests pass. On the demo Goals page, `ui-check.js` was run at 1512 light, 375 dark and 1920 dark. It found no contrast, overflow or small-text problems. Its tap-size flags are the narrow week bars, at 1512 and 375 only, plus the "Daily target" label from before.
