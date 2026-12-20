# FitBit Port — Requirements: Heart load (our own Cardio Load)

_Status: **DRAFT 2026-12-20**, written with all the recommendations from our discussion (your answer: "draft as recommended"); **design picked 2026-12-20** (see Design); **APPROVED 2026-12-20**; **BUILT 2026-12-20** on `release-0.13` (see Build log). Release **0.13.x** (0.13 is still open). · Backlog item 24._

## Background

Google Health shows a **Cardio Load**: how hard your heart worked, with a weekly target. The Health API doesn't expose it (noted in `app/metrics/training_load.py`), so we'd compute our own from the minute heart rate we already store.

**What it's for** (from our discussion, 2026-12-20):

1. **One number for all effort.** Steps, zone minutes and workouts are separate today and miss intensity: an easy hour and a hard hour look alike. Heart load counts how hard as well as how long, including everyday movement.
2. **"Am I keeping my fitness?"** A weekly target set from *your* usual week.
3. **"Am I doing too much too fast?"** A week far above your usual is when injury and overtraining risk rises; steps and minutes don't show that.
4. **Flexible weeks.** A missed day can be made up later in the week.
5. **Better Insights and coach advice.** Load read together with recovery (HRV, resting heart rate, sleep), replacing today's active-minutes check.

What it is **not**: energy burned (calories are separate), a strength measure (wrist heart rate under-counts strength work), or Google's number.

### How Google's works (their own write-up, checked 2026-12-20)

- Every minute of the day counts, not only workouts. Each minute's average heart rate adds a little load, and higher heart rates add more than their share (their example: 140→145 bpm adds about 0.1 a minute, 170→175 about 0.3).
- It starts at the light zone, and uses the watch's movement sensors so a stress-raised heart rate doesn't count.
- Based on TRIMP (training impulse); uses age, resting heart rate and sex. The exact formula isn't public.
- The target is weekly: your typical week over the previous 4 weeks. At the target you maintain fitness; above it you build it; a colour change warns when you're adding load too fast. After a break the target comes down slowly.
- Typical values in their charts: about 0–300 a day, 150–900 a week.

Sources: [Google, "Evolving Cardio Load" (2025)](https://services.google.com/fh/files/blogs/evolving_cardio_load_2025.pdf); [Google Health Help: Cardio Load](https://support.google.com/googlehealth/answer/15402655?hl=en).

### What the app already has (checked read-only 2026-12-20; no figures here)

- **Every-minute heart rate** (`heart_rate_minutes`): about 3 months of it, enough for a 4-week baseline from day one.
- **Resting and max heart rate** from the zones built in 0.13 (`app/metrics/hr_zones.py`), including your own max from Settings.
- **Steps per minute** (`steps_intervals`), to stand in for Google's movement check.
- **Workouts** with start and end, and the workout panel on Vitals.
- **Goals** with a weekly-total kind (used by zone minutes) and Monday–Sunday weeks.
- **Insights → training load card** (FR-016): active zone minutes trending up while HRV trends down = "overreaching". Direction only, no sense of your usual load.
- **Recovery score** (FR-014): HRV, resting heart rate and sleep against your baseline.

**A trial on your data** (read-only, 2026-12-20; ranges only): with the D-C1 formula and no extra scaling, a typical week lands in the hundreds and a hard day in the low hundreds, the same range as Google's. The step/workout check (D-C2) removes only a few per cent, because minutes at 40% of your reserve and up are nearly all movement anyway.

## Decisions

_All as recommended (your answer, 2026-12-20). Change any before approval._

- **D-C1. Formula: Banister TRIMP per minute.** For each minute that counts (D-C2):
  - `x` = (minute's average − resting) ÷ (max − resting), your heart-rate reserve fraction, with resting and max from the zones (same day, same fallbacks).
  - load = `x × b × e^(k·x)`, one minute's worth.
  - Constants by sex (D-C3): men `b = 0.64, k = 1.92`; women `b = 0.86, k = 1.67`; not set: the middle, `b = 0.75, k = 1.8`.
  - Higher heart rate counts much more than its share, like Google's. No extra scaling (the trial shows the raw units already sit in Google's range).
  - Rejected: zone points (minutes in zone × 1–5). Simpler but coarse.
- **D-C2. Which minutes count.** At or above 40% of your reserve (Fitbit's light zone, where Google starts), **and** inside a workout or with steps in that minute or the 2 either side. Our stand-in for Google's movement check; sitting with a stress-raised heart rate doesn't count.
- **D-C3. Sex.** A new optional field in Settings → Health profile ("Sex, for heart load: not set / female / male"), stored only on this computer. Not set uses the middle curve. It only changes the curve's shape slightly.
- **D-C4. Name and scale.** **"Heart load"**, never "Cardio Load", so it isn't mistaken for Google's number. One line wherever it's explained: "Worked out here from your heart rate; similar to Google's Cardio Load, but not the same number."
- **D-C5. Weekly target and status.**
  - Week = Monday–Sunday, like the weekly goals.
  - **Target** = your average weekly load over the previous 4 full weeks. A week with almost no heart-rate data (under 4 days with minutes) is left out of the average. First target once there are **3** full weeks (changed 2026-12-20 after the mockup: on your data, a target from only 2 weeks of history judged the very first weeks too harshly).
  - **Status for the week, as % of the target:**
    - under 80%: **Under your usual**
    - 80–110%: **Maintaining**
    - 110–150%: **Building fitness**
    - over 150%: **Too much too fast** (the common warning level when a week jumps well above your usual)
  - During the week: "N to go" toward 100%, and the status the week is heading for. The status is final on Sunday night.
  - After a break the target falls only as the 4-week average does, so it comes down slowly, like Google's.
- **D-C6. Where it shows.**
  - **Activity:** a **"Heart load" card**: this week's total against the target band (the four status bands), the status, and daily bars for the week; a range switch for past weeks (8 weeks of weekly totals with the target line).
  - **Vitals workout panel:** each workout's heart load, next to its time in zones.
  - **Today:** a small tile ("Heart load · 62% of your week · Maintaining").
  - Look and layout from mockups (2–3 options, real data, git-ignored), as usual.
- **D-C7. Goals.** A new goal metric **"Heart load · weekly"**. Target: **"follow my target"** (the D-C5 target, changing each week; default) or **a number you set**. Counts like the zone-minutes weekly total.
- **D-C8. Insights and the coach.**
  - The Insights training-load check uses heart load instead of active minutes, and compares this week with your usual (as the % in D-C5) instead of a trend direction.
  - It reads load together with the recovery score (HRV, resting heart rate, sleep) and shows one of:
    - **Load spike, recovery dropping:** over 150% **and** recovery below your baseline on 2 or more of the last 3 days. The main warning.
    - **Load high, recovering well:** over 110% and recovery at or above baseline. Good news.
    - **Below your usual for 3 weeks:** under 80% for 3 weeks in a row. Fitness may be slipping.
    - Otherwise nothing to report.
  - Each finding says why, with the numbers, like the other Insights cards.
  - **The coach** gets daily and weekly heart load, the target and the status in `get_day` / a weekly read, and the same findings; the playbook explains what heart load is and isn't.

## Design (mockups, 2026-12-20)

Mockup with your real data in the git-ignored `design/mockups/heart-load/`. Your picks:

- **Activity: B · Band bar.** The week's total and "of N · %" as the headline, the status chip ("Heading for: …" during the week), and "N to go to your usual week · N days left". Under it one bar split into the four status bands (under · maintaining · building · too much; names under the bands when wide, only the 80% / 110% / 150% edges on a phone), with a thin fill and a marker at this week's %. Then the week's days as bars (Mon–Sun). ‹ › steps through past weeks.
- **Today: the ring tile.** A small ring that fills to your usual week (100%); above 100% a second, darker lap. "Heart load · this week", the %, "of your usual", and the status chip.
- **Insights: C · Weeks chart, with more detail** (your call: Insights is where you go for detail). The training-load card shows:
  - this week's % of your usual;
  - the last 8 weeks as columns coloured by status, each with its own usual band (80–110%) and target line behind it, this week highlighted (outlined while it's still running);
  - **recovery under each week**: the week's average recovery score in a small circle, orange when below your normal;
  - the finding for the selected week (D-C8), with its numbers;
  - the findings past weeks would have triggered, each a link to that week.
- **Status colours:** under = grey, maintaining = the app's green, building = teal, too much = orange-red; each with a dark-mode version.
- The explainer line ("Worked out here from your heart rate … not the same number") sits under the Activity card.

## Requirements

- **RC-01. Load maths.** A backend module (e.g. `app/metrics/heart_load.py`) that turns a day's minutes, resting, max, steps and workouts into per-minute load (D-C1, D-C2) and returns the day's total and per-workout totals. Days with no resting rate or max have no load ("unknown", not 0).
- **RC-02. Storage.** Daily totals stored (e.g. a `heart_load_daily` table: date, load, minutes counted, computed_at) and recomputed for a day whenever its minutes, steps or workouts change in a sync, or when max heart rate or sex changes in Settings (then all days). A one-off backfill for every day with minute data.
- **RC-03. Week and target.** Weekly totals, the target (D-C5), % of target, status and "to go", for the current week and any past week.
- **RC-04. API.** Heart load in the Activity and Today payloads (or its own endpoint), and per workout in `GET /api/heart-rate/day`.
- **RC-05. Activity card, Today tile, workout panel** per D-C6, after the mockup step.
- **RC-06. Settings.** The optional sex field (D-C3), with the one-line reason.
- **RC-07. Goal.** "Heart load · weekly" (D-C7), in the Goals add form and on goal cards.
- **RC-08. Insights.** The new rules (D-C8) replace the active-minutes check; the old config `training_load.load_metric` goes. Wording never says "injury" as a certainty; it says "risk".
- **RC-09. Coach.** Per D-C8, with tests.
- **RC-10. Explain.** A short "How heart load works" note (on the Activity card's info or Settings): what it counts, the target, the statuses, the limits below.
- **RC-11. Demo data.** Demo weeks that show all four statuses across the 8-week view, including one spike week with dropping recovery.
- **RC-12. Checks.** Tests for the formula (each constant set, the 40% floor, the step/workout check), recompute triggers, the target with left-out weeks and the 2-week start, every status band edge, the goal, and the Insights rules. Browser check with `ui-check.js` at 375, 1512 and 1920, light and dark. No layout shift.

## Accuracy and limits (to say in RC-10)

- Follows your real effort well; the trend over weeks matters more than any one number.
- A model, not a measurement. Read it against your own usual week, not against other people or Google.
- Less reliable for strength training and very hard intervals (wrist heart rate), with heart-rate medication, or with a wrong max heart rate (set your own in Settings if you know it).
- Days without minute data count as unknown, which lowers a week's total.

## Out of scope

- Matching Google's number.
- A readiness-adjusted target (Google Premium's "Recovery / Maintain / Build" focus). Possible later, using the recovery score.
- Swimming and other times the tracker has no heart rate.

## Next steps

1. Your review of this doc (D-C1–D-C8).
2. ~~Mockups~~ done: Activity B · Band bar, Today ring tile, Insights weeks chart with recovery.
3. ~~Approve~~ approved 2026-12-20; building (see Build contract).

## Build contract (2026-12-20)

What the backend returns and the frontend reads, so both halves can be built at once.

**Storage (replaces RC-02's recompute idea).** Heart load is computed **live** from the minutes, like sitting time, so there is nothing to keep in step after a sync or a Settings change. When "Free up minute detail" removes minutes, `retention.derive` first saves each day's load in a new table `heart_load_daily (date PRIMARY KEY, load REAL, minutes INTEGER, computed_at TEXT)`, created with `CREATE TABLE IF NOT EXISTS` (no change to existing tables). Days with saved values and no minutes read from that table. Wipe clears it.

**Maths** (`app/metrics/heart_load.py`): D-C1 and D-C2 exactly. Resting and max per day from `hr_zones.resting_heart_rate` / `max_heart_rate`. Sex from `app_settings.profile_sex` ("female" / "male", else the middle curve). A day without resting or max: `load` null. Steps check: `steps_intervals` with count > 0 in the minute or the 2 either side; workouts from `workouts` (local times).

**`GET /api/heart-load?weeks=N`** (N 1–26, default 8; the weeks before them are read too, for targets):
```
{"today": "YYYY-MM-DD", "recovery_normal": 70,
 "weeks": [ {"start": "YYYY-MM-DD", "end": "YYYY-MM-DD", "partial": bool,
   "days": [{"date", "load": n|null}] x7, "total": n, "days_with_data": n,
   "target": n|null, "pct": n|null, "status": "under"|"maintaining"|"building"|"too_much"|null,
   "to_go": n|null, "days_left": n,
   "recovery_avg": n|null, "recovery_low_days": n, "recovery_days": n,
   "finding": null | {"kind": "spike_recovery_dropping"|"high_recovering_well"|"below_usual_3_weeks",
                      "pct": n, "recovery": [n...], "weeks_pct": [n, n, n]} } ],  oldest first, the current week last }
```
- Target: mean total of the previous 4 full weeks that have ≥ 4 days with data; needs ≥ 3 such weeks, else null. Status bands: < 80 under, 80–110 maintaining, > 110–150 building, > 150 too much.
- Finding rules (D-C8), for the week in question: spike = pct > 150 and recovery below `recovery_normal` on ≥ 2 of that week's last 3 days with a recovery score; high = pct > 110 and the average of those days ≥ normal; low = this week and the 2 before all < 80 (a running week counts only once finished). Recovery per day from `metrics.service.recovery_by_day`; normal = `recovery_score.centre` in config.

**`GET /api/heart-rate/day`**: each workout's `hr` gains `load` (sum over its minutes that count; null if no load).

**`GET/PUT /api/profile`** gains `sex`: "female" | "male" | null. PUT changes it only when the body includes it (like `max_hr`).

**Insights**: `/api/insights` `training_load` becomes `{"weeks": <the 8-week list above>}` (same shape); the old active-minutes fields and `training_load.load_metric` config go.

**Goals**: new goal metric `heart_load`, kind weekly total. `POST /api/goals` with `{"metric": "heart_load", "follow_target": true}` = follow the weekly target (no fixed number); otherwise a `target` number. Goal payloads say `follow_target` and the week's effective target.

**Coach**: `get_day` gains `heart_load` `{"day": n|null, "week_total", "week_target", "week_pct", "week_status"}`; the insights coach tool returns the new training-load block; playbook: what heart load is and isn't.

## Build log (2026-12-20)

Built by a backend and a frontend worker against the contract above, then reviewed.

- **Backend:** `app/metrics/heart_load.py` (one query per table for a range; resting and max per day give the same answers as `hr_zones`), `app/api/heart_load.py`, `heart_load_daily` (saved before minutes are freed, also on the history-import path), profile `sex`, goal metric `heart_load` (a NULL target means "follow my target", so no table change), the new Insights block, coach, demo seed (all four statuses and one spike week with dropping recovery, on every weekday). `app/metrics/training_load.py` and the `training_load` config section are gone.
- **Choices the contract left open:** `pct` is a whole number and the status comes from it; `to_go` only for the running week; `days_left` counts the days after today (0 on Sunday, shown as "last day of the week"); findings use the last 3 days that have a recovery score, priority spike → high → low, the low finding only on finished weeks; x is capped at 1 above max.
- **Frontend:** `components/heartload/` (band bar, day bars, card, ring tile, status chip, model), Insights `TrainingLoadCard` rewritten as the weeks chart, Settings sex field, workout panel figure, goal form with "Follow my target".
- **Review fixes:** the ring always looked full (the draw animation replaced its dash length; now uses the app's ring animation); week labels on Insights show the day with the month only when it changes (they read "Nov Nov Nov"); weeks without a target are outlined, not grey like "under".
- **Checks:** `make check` 1075 backend and 834 frontend tests, tsc, build. ui-check on demo data: Today, Activity, Insights at 375 light and dark, 1512 light, 1920 dark (and Settings at 375): 0 overflow, 0 contrast failures, 0 small text, layout shift ≤ 0.001. Accepted: Insights week columns are 30px wide on a phone (full height, 216px); Settings field labels flagged as targets (existing pattern). Past-finding button selects its week (checked by hand).
- **Known limits:** a follow-target goal can't be switched to a number by editing (delete and re-add); a past finding selects its week on Insights only; an import that drops heart-rate minutes saves load with whatever steps exist at that moment.

## Design update: Today card and colour (2026-12-20, after the build)

You said the Today ring tile looked out of place next to its peers, and that Steps and Heart load were both too big. Mockups in `design/mockups/heart-load-tile/` (git-ignored). Picks:

- **Today: "Like Steps", Compact size, for both Steps and Heart load.** Heart load becomes a full card built the same way as Steps: title + Ask, an 88px ring with the % inside, the week's total with "of N usual · N to go" and the status chip beside it, then this week's day bars (Mon–Sun) with your usual day (target ÷ 7) as a dashed line. Steps gets the same compact form: 88px ring, the count, "of N steps · N to go", then the past week's bars with the goal line. Both charts are short (no y-axis, no legend; tooltips give the values). Heart load's title links to the Activity card.
- **Heart load has its own colour: plum** (`--c-load`, light #9c3d8f, dark #d98bd0; text contrast 6.0:1 and 7.2:1). Used for its ring and day bars on Today and Activity. The status keeps its colour in the chip only. Insights' weeks chart stays coloured by status.

**Built 2026-12-20.** Shared `components/today/CompactWeekBars.tsx` (Recharts, 104px, no y-axis or legend, the line label drawn over the bars with a halo). `StepsCard` and `HeartLoadTile` use it; both keep the numbers beside the ring at narrow column widths. "No verdict until the day ends." was dropped from Steps (the "In progress" pill says it). `--c-load` in `index.css`; Activity's day bars switched from green to plum. Checks: `make check` (1075 + 835 tests), ui-check on demo data at 375 dark and light, 1512 light, 1920: 0 overflow, 0 contrast, 0 small text, no layout shift. Card heights at 1512 with the coach rail open: Heart load 463 → 370px, Steps about 405 → 328px.
