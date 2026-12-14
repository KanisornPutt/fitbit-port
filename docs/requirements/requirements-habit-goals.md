# FitBit Port — Requirements: habit goals (bedtime, wake time) and results as context

_Status: **APPROVED 2026-12-14** as recommended, with your changes to D-G4 (both bedtime figures shown), D-G9 (in this release, every daily goal) and D-G10 (sleep goal shows in bed and asleep, judged on asleep). Design picked (option B). **BUILT 2026-12-14** on `release-0.13` (build log at the end), not pushed. Release: your call (suggested 0.13.0, after the 0.12 line is tagged). · Backlog item 20._

## Background

The Goals page offers seven goal types. Each one is a single number, judged daily or (for active zone minutes) weekly: steps, active zone minutes per week, active energy, total calories, resting heart rate (lower is better), HRV and sleep per night (time asleep).

**Your rule (2026-12-14):** a goal is something you can **decide to do**. If you miss a goal, there should be something you could have done differently. Sleep score, resting heart rate and HRV fail this test. They come from your body (wake-ups, deep sleep, fitness, stress, illness), and a goal you can't act on feels unfair. They still matter, but as **context**: a picture of what your habits are doing, never graded against a target.

So this doc does two things:

1. **Adds habit goals you control:** go to bed by a set time, and wake up by a set time. Daily goals can also be set as "on N days a week".
2. **Moves results out of goals:** resting heart rate and HRV stop being goal options and appear next to the goals as results, with sleep score. Resting heart rate stays visible as context (your call, 2026-12-14).

**What your data shows** (checked read-only on 2026-12-14, nothing written; figures kept out of this doc):

1. **Every sleep session has a start and an end time** in local time with the offset (`2026-12-14T01:59:00+07:00`), so bedtime and wake time can be read straight from the session. No new sync is needed.
2. **Every recent staged night begins with a short awake stage.** The session starts when the tracker sees you settle down, a few minutes before you fall asleep. So the session start is close to "lights out", and the first non-awake stage is when you fell asleep.
3. **A night belongs to the day you wake up** (FR-023), and the main sleep is the longest session of that day (the naps rule, D-N6). Bedtime and wake time follow the same rule, so a nap never counts as a bedtime.
4. **Your goals today** are steps, active zone minutes and sleep. You have no resting heart rate or HRV goal, so D-G2 changes nothing in your own database. It matters for the demo data and any other account.

## Decisions

- **D-G1 — What counts as a goal.** _Recommended:_ the rule above. **Goals:** steps, active zone minutes, active energy, total calories, sleep per night, and the new bedtime and wake time. **Results (context only):** sleep score, resting heart rate and HRV. The add-goal list and the coach's `set_goal` stop offering resting heart rate and HRV. _Alternative:_ keep them as goals but mark them "harder to control". This blurs the rule.

- **D-G2 — Existing resting heart rate or HRV goals.** _Recommended:_ a one-time migration deletes them from `goals`, after the usual backup. The result appears in the Results section (D-G3) whether or not a goal existed, so nothing visible is lost apart from the target line. _Alternative:_ leave old ones in place as read-only cards. That leaves two ways to see the same figure.

- **D-G3 — Where results show.** _Recommended:_ a **"Results" section on the Goals page**, under the goals. It has three small tiles: sleep score, resting heart rate and HRV. Each shows **this week's average against last week's** and against your usual range, with a plain word ("steady", "better", "worse"). There's no target and no met/missed colour, and the tiles use the neutral style, not the goal colours. One line under them: "These follow from your habits. They aren't goals, so they aren't scored." _Alternative:_ show results only in the weekly review and the coach. Simpler, but the Goals page would then show habits with no sign of what they do.

- **D-G4 — What "bedtime" measures.** **Both times are shown on the same goal (your call, 2026-12-14).** Each night shows **settled** (the session start: when the tracker sees you settle down) and **fell asleep** (the first non-awake stage), for example "Settled 22:52 · asleep 23:10". _Recommended:_ the hit or miss is judged on **settled**, the moment you control. Fell asleep is shown as a **clock time** for information, never as a duration (no "took 18 minutes"), because you can't decide it, which is the same reason sleep score is not a goal. The card's note says: "Judged on when you settle down; time to fall asleep is shown for reference." _Alternative:_ judge on fell asleep. This is closer to sleep, but it punishes slow nights you can't help.

- **D-G5 — What "wake time" measures.** _Recommended:_ the **session end**: your final wake-up as the tracker records it. Lying in bed awake afterwards doesn't count, because the tracker can't tell that apart from being up. _Alternative:_ none worth offering.

- **D-G6 — How a night is judged.** _Recommended:_ a night is a **hit** when the time is **at or before** the target ("Bed by 23:00": 22:58 is a hit, 23:05 is a miss). There's no grace window, because the target already *is* the "by" time. Times are compared on a clock that runs **noon to noon** for bedtime, so 00:30 counts as later than 23:00, not earlier. Wake time uses the normal midnight-to-midnight clock. _Alternative:_ a ±15-minute grace window. Kinder, but the card then shows a "hit" that's later than the goal.

- **D-G7 — "N of 7 nights".** _Recommended:_ bedtime and wake goals are **weekly**: you pick a time **and** how many nights a week (1–7, default 5). The week is Monday to Sunday, like the active zone minutes goal, and it reuses its "This week / Last weeks" tabs. "5 of 7" leaves room for a late Friday without failing the week, so the target doesn't need a weekday/weekend split. _Alternative:_ judge every night with no weekly count. Strict, and one late night breaks the streak.

- **D-G8 — Nights with no data.** _Recommended:_ a night with no synced main sleep (tracker not worn, not synced yet) shows as a grey **"no data"** dot. It's **neither a hit nor a miss**. The weekly target stays N, so a missing night makes the week harder, but never counts as a failure on its own. _Alternative:_ judge the week only on nights with data (N scaled down). Fairer, but harder to explain on the card.

- **D-G9 — "N days a week" for daily goals.** **In this release (your call, 2026-12-14).** _Recommended:_ every daily goal (steps, active energy, total calories, sleep) gets an optional **"days a week"** setting. **Off** (the default, and every existing goal): the goal works exactly as today, judged every day. **On** (1–7 days): the goal becomes weekly like D-G7, for example "10,000 steps on 5 days a week". Each day is a hit or a miss, the week is met at N hits, and the card shows the same seven dots as a time goal. Today's steps are still filling up, so today shows as "still to come" until the day is over, unless it's already a hit. Missing days follow D-G8. You can turn it on or off when editing a goal; the goal's history is judged by its current setting, as targets are today. _Alternative:_ steps and sleep only. Smaller, but active energy and calories would then work differently for no reason, and the code is the same.

- **D-G10 — The sleep goal's measure.** **Unchanged: judged on time asleep (your call, 2026-12-14).** It matches the 0.9.1 decision, and the sleep score's duration part keeps using this goal. **New:** the sleep goal's card shows **both figures** for each night: time in bed and time asleep, for example "In bed 7h 50m · asleep 7h 10m". Hit or miss, averages and streaks still use time asleep only. The gap between the two shows how much of the night was spent awake. The card also gets one line when bed or wake goals exist: "Your levers: bed by 23:00, up by 07:00".
- **D-G11 — The coach.** _Recommended:_
  - **(a) `get_goals`** reports bed and wake goals with this week's nights (date, time, hit / miss / no data) and the count against N, plus the same 8 past weeks as active zone minutes.
  - **(b) `set_goal`** accepts `bedtime` and `wake_time` with a clock time and nights a week, and an optional days a week for daily goals (D-G9). It refuses resting heart rate and HRV, with a reply that explains why ("that's a result, not a habit").
  - **(c) The playbook and weekly review prompt:** never grade results. When habits and results move together, link them as a possibility ("You were in bed by 23:00 on 6 nights, and your sleep score averaged higher than last week"), never as cause and effect.

  _Alternative:_ (a) only. The coach could then still set heart-rate goals in chat, against D-G1.

## Requirements

### Backend

- **RG-01 (schema).** `goals` gets a `days_per_week INTEGER` column (NULL for existing goals, which means judged every day). The column is added by `_migrate()` as usual. For `bedtime` and `wake_time`, `target` holds minutes after midnight (0–1439).
- **RG-02 (goal metrics).** `app.metrics.goals` adds the `bedtime` and `wake_time` metrics. Each night comes from the main sleep (D-N6 rule), keyed by wake date (FR-023): bedtime is the session start (D-G4), wake time is the session end (D-G5). Bedtime is compared on the noon-to-noon clock (D-G6). Validation: target 0–1439, and `days_per_week` 1–7 and required for these two metrics. For daily goals `days_per_week` is optional (NULL or 1–7); the weekly active zone minutes goal doesn't take it. `PATCH /api/goals/{id}` can change it.
- **RG-03 (progress).** `with_progress` for a time goal returns `period: "week"`, `period_start`, `nights` (7 entries: `{date, time, asleep_time, hit}`, where `time` is the settle time for bedtime or the wake time, `asleep_time` is the fell-asleep time for bedtime only (D-G4), and `hit` is true, false or null for no data), `hits`, `needed` (= `days_per_week`), `met` (`hits >= needed`) and `in_progress` (week not over and not yet met). `past_weeks` gets the same per-night shape for the last 8 weeks.
- **RG-03b (days a week, D-G9).** A daily goal with `days_per_week` set returns the same weekly shape: `period: "week"`, `days` (7 entries: `{date, value, hit}`, with today's `hit` null while it's still accumulating and not yet met), `hits`, `needed`, `met`, `in_progress` and `past_weeks`. A daily goal without it is unchanged.
- **RG-04 (D-G1/D-G2).** `resting_heart_rate_bpm` and `heart_rate_variability_ms` leave `GOAL_METRICS`, so creating them is refused in the API and in `set_goal`. A one-time migration deletes existing goals with those metrics, after a backup (D-G2). `LOWER_IS_BETTER` becomes empty; keep the direction code in case a future goal needs it.
- **RG-05 (results).** `/api/goals` gets a `results` block: sleep score, resting heart rate and HRV. Each has this week's average, last week's, the usual range (from the existing baselines) and a word: steady, better or worse. It reuses existing figures (the sleep score from `night_qualities`, vitals baselines). No new scoring.
- **RG-05b (sleep goal, D-G10).** The sleep goal's nightly points (in `with_progress`, `/api/goals/series` and `get_goals`) add `in_bed_minutes` next to the measured value (time asleep). Progress, met and streaks use time asleep only, as today.
- **RG-06 (coach, D-G11).** `get_goals` and `set_goal` as in D-G11 (a) and (b). One playbook line and one weekly-review prompt line for (c).

### Frontend

- **RG-07 (add goal).** The add-goal list gets **Bedtime** and **Wake time** and loses resting heart rate and HRV. A time goal asks for a clock time (a time input in the app's 12/24-hour setting, with suggestions such as 22:30, 23:00, 23:30 for bed and 06:30, 07:00, 07:30 for wake) and "nights a week" (a 1–7 stepper, default 5). Daily goals get an optional "Days a week" switch with the same stepper (D-G9), off by default, in both the add flow and the edit dialog.
- **RG-08 (time goal card, design option B).** Built as described under Design: a ring for hits out of needed this week, last night's time shown large (for bedtime with "fell asleep …" under it), a 14-night clock chart with the goal line (hits in the goal colour, misses grey; bedtime shows settled as a filled dot and fell asleep as a hollow dot), and the footer "This week: 4 of 5 nights so far · last week met (5 of 7)". A tooltip on each night shows its times, e.g. "Settled 22:52 · asleep 23:10". A daily goal with days a week on uses the same ring and footer above its existing bar chart. "This week / Last weeks" tabs work like the zone-minutes card: tap a week to see its nights. Streaks count **weeks met**, not nights.
- **RG-09 (results section, D-G3).** Three tiles under the goals. They aren't draggable, have no edit or delete, and use neutral colours. If a figure has no data this week, its tile says "No data this week".
- **RG-10 (sleep card, D-G10).** The sleep goal's card shows time in bed next to time asleep for each night (in the chart tooltip and the latest-night line), with time asleep as the measured figure and time in bed muted. The "Your levers" line is shown only when a bed or wake goal exists. The sleep score is unchanged.
- **RG-11 (demo).** `seed_demo.py` adds a bed goal (23:00, 5 nights) and a wake goal (07:00, 5 nights), sets the steps goal to 5 days a week, and drops any heart-rate or HRV goal, so screenshots show both new cards and the results section.

### Tests

- **RG-12.**
  - Backend: noon-to-noon comparison (23:59 a hit and 00:01 a miss for "by 00:00"; 00:30 later than 23:00), wake-date attribution, settle and fell-asleep times, naps ignored, no-data nights, `hits`/`needed`/`met`, past weeks, validation (`days_per_week` required and in range), RG-04 refusal and migration, the `results` block, days a week on daily goals (today still filling up, turning it on and off, existing goals unchanged), `set_goal` for time goals and days a week, and its heart-rate refusal.
  - Frontend: add flow for both time goals, the days-a-week switch in add and edit, card states (hit, miss, no data, still to come), week tabs, weeks-met streak, results tiles with and without data, and the sleep card's in-bed figure and levers line.

## Checks

- [x] `make check` passes.
- [x] Demo: both time-goal cards, the steps goal in days-a-week mode and the results section on the Goals page. `ui-check.js` at 375, 1512 and 1920, light and dark.
- [x] On a scratch copy of the real database (deleted afterwards): a bed and a wake goal show the right nights, with naps ignored; your existing goals are unchanged.
- [ ] Coach (real, after you approve the build): "Set me a bedtime goal of 11 pm, 5 nights a week" creates it; "Set a resting heart rate goal" is refused with the reason; the weekly review mentions habits next to results without grading results.

## Design

Mockups made with your real data in the git-ignored `design/mockups/habit-goals/`. **Picked 2026-12-14: option B, "Ring + chart"** (your call), for bedtime, wake time and days-a-week goals:

- A **ring** shows nights (or days) hit out of the number needed this week, e.g. "3/5".
- **Last night's time** is shown large. For bedtime, "fell asleep 1:10 AM" sits underneath.
- A **chart of the last 14 nights** on a clock axis, earlier times higher up, with a dashed goal line. Hits use the goal's colour and misses are grey. Bedtime shows the settle time as a filled dot and the fall-asleep time as a hollow dot joined to it. A days-a-week goal (steps) uses the existing bar chart instead.
- The **footer** reads "This week: 3 of 5 nights so far · last week met (5 of 7)".
- "This week / Last weeks" tabs as in RG-08 are kept for browsing past weeks.

The sleep card (asleep bar inside a lighter in-bed bar, plus the levers line) and the Results tiles (this week, last week, usual range, and a steady/better/worse word) are as in the mockup.

## Out of scope

- Sleep score, resting heart rate and HRV as goals (D-G1).
- A sleep consistency goal ("same bedtime ± 30 minutes"). Bed and wake goals with N of 7 already push the same way. Revisit if you want it.
- Movement through the day ("250 steps each hour"): it needs hourly step data, which hasn't been checked.
- Reminders or notifications at bedtime.

## Build log (2026-12-14)

Built on `release-0.13` (branched from `release-0.12.2`), not pushed.

- **RG-01:** `goals.days_per_week` column, added by `_migrate()`.
- **RG-02/RG-03:** `bedtime` and `wake_time` in `app/metrics/goals.py`: nights from the main sleep per wake date, noon-to-noon bedtime check, `nights`, `recent` (14) and `past_weeks` (8) with hit / miss / no data / to come.
- **RG-03b:** days a week on steps, active energy, total calories and sleep; sleep entries carry time in bed.
- **RG-04:** resting heart rate and HRV refused with "… is a result, not a habit"; existing ones deleted by the migration (a restored old backup is migrated the same way). Your database had none.
- **RG-05/05b:** `results` in `/api/goals` (sleep score, resting heart rate, HRV; low-quality HRV nights left out, as everywhere else) and `in_bed_minutes` on the sleep series.
- **RG-06:** `get_goals` and `set_goal` (MCP tool and chat confirmation cards) handle time goals and days a week, and refuse result goals. One line in the playbook and one in the shared prompt rules: results are never graded.
- **RG-07–RG-10:** add and edit flow (time input, nights stepper, days-a-week switch), the option B card (`HabitBody`, `ClockChart`, `HabitWeeks`, `WeekTabs`), the Results section, the sleep card's time in bed and levers line, and Today's goal strip ("bed by 11:00 PM · 3/5 nights").
- **RG-11:** the demo has steps (5 days a week), a 7h sleep goal, bedtime 23:00 and wake 07:00 (5 nights each).
- **Found in review and fixed:** the days-a-week switch was a 28 px tap target (now 44 px, like Settings); Today's strip said "lower is better" next to a clock time; the Goals headline counted bed and wake goals as "still filling up today" (habit goals are now told apart: "1 weekly goal still open this week", or "1 of 2 weekly goals met this week" when all goals are weekly).
- **Spec details settled in the build:** times follow the browser's locale (the app has no 12/24-hour setting); the footer reads "(hits of needed)", e.g. "last week met (5 of 5)".

**Checks:**
- `make check`: 930 backend, 673 frontend, `tsc` clean, build OK.
- `ui-check.js` on the demo Goals page at 375 (light, dark), 1512 (light, dark) and 1920 (dark), and Today at 1920: no overflow, contrast failures, small text or chart ratio problems. The only flagged tap target is the add form's existing "Daily target" label, not part of this change.
- Real data, on a scratch copy of the database (deleted afterwards): your three goals are unchanged; bedtime and wake goals fill all 14 recent nights and 8 past weeks; every bedtime is the main sleep's start, including the 2 nights in the window that also had a nap; all three result tiles have this week, last week and a usual range.
- **Left:** the real coach check (after you've tried it): "Set me a bedtime goal of 11 pm, 5 nights a week" and "Set a resting heart rate goal".
