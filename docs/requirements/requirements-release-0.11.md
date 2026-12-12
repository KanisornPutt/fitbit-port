# FitBit Port — Release 0.11.0 Requirements: sleep breakdown and sleep score

_Status: **APPROVED 2026-12-11 as recommended** (D1–D10, with D2 as updated for the Health profile). UI mockups come first (R11-11); the UI is built only after you pick a direction. Also in 0.11.0: log files and a Logs card in Settings (R11-10, its own doc, still a draft for its own approval)._

## Problem

The Sleep page shows how long you slept, your stages, bedtime, consistency and debt. It doesn't say **how well** you slept: how long you took to settle, how broken the night was, how restless you were, or whether your body actually recovered. Google, Apple and Oura each roll this into a breakdown plus one score. We want the same from our own data: a breakdown, plus our own score built from our own formula.

## What others do (research, 2026-12-11)

| | Google / Fitbit (Apr 2026) | Apple (watchOS 26) | Oura |
|---|---|---|---|
| Parts | duration, time to sound sleep, sound sleep (calm HR), restlessness (wakes < 5 min), interruptions (awake ≥ 5 min), full awakenings | duration 50, bedtime consistency 30, interruptions 20 | total sleep, efficiency, restfulness, REM, deep, latency, timing |
| Weights | not published ("duration is the majority") | published (50/30/20) | not published ("total sleep is the most significant") |
| Targets | by age, sex and sleep amount (numbers not published) | not published | AASM general recommendations |
| Heart | inside "sound sleep" / "time to sound sleep" | none | resting HR is an input |
| Bands | 90+ Excellent · 80–89 Good · 60–79 Fair · < 60 Poor | 96+ Very High · 81–95 High · 61–80 OK · 41–60 Low · ≤ 40 Very Low | 85+ Optimal · 70–84 Good · 60–69 Fair · < 60 Pay attention |

All three keep their formula private, so ours will never match their numbers. It's **our score** and is labelled that way.

### Published standards we can use

The **National Sleep Foundation sleep-quality consensus** (Ohayon et al., *Sleep Health* 3 (2017) 6–19) gives "good" and "not good" thresholds by **age group**: young adult 18–25, adult 26–64, older adult 65+. It has **no sex split**.

| Indicator | Good | Not good |
|---|---|---|
| Time to fall asleep (latency) | ≤ 30 min (≤ 15 best) | > 60 min (46–60 also not good, except 65+) |
| Awakenings > 5 min | 0–1 (0–2 for 65+) | ≥ 4 |
| Awake time after first falling asleep (WASO) | ≤ 20 min | ≥ 41 min (18–64); ≥ 51 min (65+) |
| Sleep efficiency (asleep ÷ in bed) | ≥ 85 % | ≤ 74 % (≤ 64 % for 18–25) |
| REM % of sleep (adults) | 21–30 % | ≥ 41 % |
| Deep (N3) % of sleep (adults) | 16–20 % | ≤ 5 % |

**Duration** (NSF 2015, Hirshkowitz et al.): 7–9 h for 18–64 and 7–8 h for 65+.

The REM and deep thresholds come from lab sleep studies. A wrist tracker's stages are rougher, so these get a small weight.

**Heart rate and HRV.** There is no clinical reference range for wearable HRV. Across a large Fitbit population study (Natarajan et al., *Lancet Digital Health* 2020), RMSSD falls with age but shows **no sex difference**. Healthy people of the same age differ several-fold, so a population range can't judge one person's night. The heart parts therefore use **your own baseline**.

## Data we have (checked read-only on the real DB, 90 nights)

- **Stages:** start/end/type per interval in `sleep_sessions.payload_json.stages`. ✅
- **Overnight heart rate:** `heart_rate_minutes` has min/avg/max per minute, about 28 samples a minute, with full overnight coverage. ✅ It can be freed after N years (R8-07b), so any per-night figure built from it must be saved before it goes (R11-03).
- **Nightly HRV, resting HR, normal ranges:** already in `vitals_daily` and the baselines (FR-013, RH-02). ✅
- **`minutesToFallAsleep`** from the API is **0 on every stored night**, so latency has to be worked out from the stages. ⚠️
- **Short awakenings:** the Google Health API's sleep record has a `shortAwakenings` list and `outOfBedSegments`, but `client.get_sleep_sessions` keeps only `stages` and `summary`. Stored nights have a median of **1** in-night AWAKE stage, so the brief stirs that make up "restlessness" aren't stored. ❌ Needs a sync change plus a re-fetch (R11-01).
- **Existing `interruptions`** (`api/sleep.py`) counts **every** AWAKE stage except the last, of any length. It wrongly includes the AWAKE stage at lights-out, which is really time to fall asleep, and it doesn't separate wakes of ≥ 5 min from short ones. R11-02 replaces it.

## Decisions

- **D1 — Standards or your own baseline?** _Recommended: both, split by kind of measure._
  - **Sleep behaviour** (duration, latency, awakenings, WASO, efficiency, deep/REM share) is judged against the **published standards for your age group**. These don't move when you've had a bad month, which answers the worry that a bad stretch makes a poor baseline.
  - **Body signals** (sleeping heart rate, overnight HRV) are judged against **your own normal range**, as Vitals already does. No population range can judge them. The range uses the median and spread of the last 60 nights, so a few bad nights barely move it.
  - **Bedtime regularity** is compared with your own usual bedtime. There's no standard for when to sleep, only for keeping it steady.
- **D2 — Health profile.** _Updated 2026-12-11 after the user's input._ A new Settings card, **Health profile**, stores your **birth date**, which you enter yourself. It picks your age group, which changes on your birthday. Notes on the other fields:
  - **Google doesn't give a birth date.** The Google Health API's Profile only returns an **age in years**, and it probably needs an extra permission, to be confirmed in R11-00. The real birthday is only in the People API, which needs another permission. _Recommended:_ enter it yourself. If the Profile age is readable, use it to pre-fill a suggestion and to warn when it doesn't match the date entered.
  - **Height and weight** are separate Google data types under the health-metrics permission we already have. _Recommended:_ show the latest values read-only on the card when Fitbit has them, but **don't use them in the score**: no sleep standard depends on them. A high BMI is a risk factor for sleep apnoea, which is information to show, not something to score.
  - **Sex isn't asked.** Google doesn't provide it, and none of the standards above split by sex. Add it later only if a standard that needs it is adopted.
- **D3 — No birth date set.** _Recommended:_ use the adult 26–64 standards, and show "Using adult standards — set your birth date in Settings → Health profile" once on the score card. The score still works.
- **D4 — Score parts and weights** (100 points, values in `metrics/config.yaml` under `sleep_score`, NFR-016). _Recommended:_

  | Part | Points | Built from | Full points | Zero points |
  |---|---|---|---|---|
  | **Duration** | 35 | time asleep vs target: your sleep goal if set, else the age group's lower bound (7 h) | ≥ target | ≤ target − 3 h, linear between |
  | **Continuity** | 25 | latency 5 · awakenings ≥ 5 min 7 · WASO 8 · restlessness 5 | NSF "good" | NSF "not good", linear between |
  | **Restoration** | 20 | sleeping HR 10 · overnight HRV 10 vs your normal range (D6) | at or better than your usual | ≥ 2 SD worse |
  | **Depth** | 10 | deep % 5 · REM % 5 | in the NSF good band | ≤ 5 % deep / ≥ 41 % REM, or far below |
  | **Regularity** | 10 | bedtime vs your 14-night circular median | within ± 30 min | ≥ 2 h off, linear between |

  - Restlessness has no published standard. It is scored against your own 60-night median (more stirs than usual costs points), until enough nights exist (D7).
  - A part with missing data is left out and the rest are rescaled, like the recovery score (FR-014). A night with no stages (CLASSIC) or shorter than 3 h gets no score.
  - _Alternative:_ Apple's simpler 50/30/20 (duration, bedtime, interruptions). It's easier to explain, but it ignores the heart data, which the user asked for.
- **D5 — Score bands.** _Recommended:_ **85+ Great · 70–84 Good · 60–69 Fair · < 60 Low**, in the app's existing colours. "Low", never red: the 0.2 review found red overused. Each part shows the same four words.
- **D6 — Sleeping heart rate.** _Recommended:_ the average HR over asleep minutes, compared with your own 30-night sleeping-HR baseline, lower being better. We don't compare it with the day's resting HR, as Fitbit's old score did, because Fitbit's resting HR is itself largely measured during sleep, so the two move together. Also show the **lowest** 5-minute average and when it happened. An early low suggests good recovery; a low just before waking often means a late meal or alcohol. This is information only, not part of the score.
- **D7 — Time to sound sleep and sound sleep** (Google-style, from overnight HR). _Recommended:_
  - **Time to sound sleep:** from bedtime to the start of the first 10-minute stretch that is all non-AWAKE stages with HR ≤ that night's sleeping average + 5 bpm.
  - **Sound sleep:** total minutes of non-AWAKE stages meeting the same calm-HR rule.
  - Both are shown in the breakdown. Only plain **latency** (lights-out to first sleep stage) is scored, because "sound sleep" is our own definition with no standard behind it.
- **D8 — Re-fetch history for short awakenings.** _Recommended:_ yes, one re-fetch of every stored night's sleep record after the sync change, run as part of the release (sleep records are small: 90 nights ≈ a few requests). Nights the API no longer returns keep their current data and show restlessness as "—".
- **D9 — Recovery score.** _Recommended:_ **unchanged** in 0.11. Its sleep part stays time asleep vs baseline. Feeding the sleep score into recovery would count HRV twice, since recovery already uses HRV. Revisit after living with the score for a few weeks.
- **D10 — Naps.** _Recommended:_ naps get no score and don't affect the night's score (the main-sleep rule, FR-015).

- **D11 — Regularity direction (open, found while building the mockups, 2026-12-12).** As written in D4, an *earlier* bedtime than usual costs points too. For someone whose usual bedtime is very late, a night in bed before midnight can score 0/10 for regularity, which punishes exactly the habit being built. Options:
  - (a) both ways, as written (Apple-like)
  - (b) **only later than usual costs points**
  - (c) compare with a target bedtime you set

  The mockups have a toggle for (a) and (b). That night scores 80 under (a) and 90 under (b). Decide when picking the mockup.
  - **Decided 2026-12-12: (a) both ways.** A big change in bedtime does affect sleep, even an earlier one. But an earlier bedtime is never presented as a failure:
    - When regularity loses points because bed was ≥ 30 min **earlier** than usual, the score card's "most points lost" line adds a positive note in the good colour: "Going to bed earlier is a good change. Regularity drops while your usual is still later; it catches up as earlier nights become your usual."
    - The coach does the same (R11-08).
    - **Earliest sensible bedtime: 10 PM** (`sleep_score.healthy_bedtime_from: "22:00"`). In UK Biobank (Nikbakhtian et al., *Eur Heart J – Digital Health* 2021, 88,026 people), falling asleep at 10:00–10:59 PM went with the lowest heart-disease risk. Before 10 PM went with about 24 % higher risk, and midnight or later with about 25 % higher. This is an association, not proof of cause.
      - So the "good change" note appears only when the earlier bedtime is at or after 10 PM, or still after midnight (moving toward the window).
      - A bedtime between noon and 9:59 PM gets a neutral note instead, in the warn colour: "Earlier than 10 PM. Falling asleep between 10 and 11 PM is linked with the lowest heart risk; much earlier isn't better."
      - The coach follows the same limit.

## Requirements

- **R11-00 (check, before building)** Make a one-off **read-only** API call: read the Profile (is the age readable with our current permissions?) and the latest height and weight, then a few recent nights, and confirm that `shortAwakenings` and `outOfBedSegments` actually come back for this account, and in what shape. If they don't, restlessness falls back to the HR-only proxy (minutes asleep where the minute's max − min HR > 15 bpm). The doc is updated with the outcome before R11-01.
  - **Outcome (2026-12-11, GET requests only).**
    - **`shortAwakenings` comes back on every STAGES night**, as far back as the oldest stored night (Sep 2026). A night typically has about 10–30. Each one has `startTime`/`endTime` with UTC offsets and a `type`. That `type` is AWAKE on older nights and LIGHT or REM on newer ones, so the restlessness figures use the count and minutes only, never the type. CLASSIC nights have none.
    - **`outOfBedSegments` didn't appear** on any night checked, so R11-01 keeps it only if present.
    - **Each record also carries `metadata.mainSleep` / `metadata.nap`.** It's kept in the payload; whether it replaces the longest-session rule (FR-015) is a later choice.
    - **Profile (`users/me/profile`) is refused** with `ACCESS_TOKEN_SCOPE_INSUFFICIENT`. Reading the age would need a new permission and a reconnect, so the Health profile has no "Google's age" line: birth date is entered by you only (D2).
    - **Height (1 record) and weight (3 records) are readable** with the current permissions (`heightMillimeters`, `weightGrams`).
    - The HR-only restlessness fallback isn't needed.
- **R11-01 (sync)** `get_sleep_sessions` and `upsert_sleep_sessions` keep `shortAwakenings` (start/end) and `outOfBedSegments` in `payload_json`. There is no schema change: the payload is JSON. A one-off re-fetch covers all stored nights (D8) and is recorded in `app_settings`, so it runs once.
- **R11-02 (night metrics)** New `app/metrics/sleep_quality.py` works out per main-sleep night:
  - latency (leading AWAKE before the first sleep stage)
  - time to sound sleep and sound-sleep minutes (D7)
  - full awakenings (in-night AWAKE ≥ 5 min, not the first or last stage) and their minutes
  - WASO (all awake time between first sleep and final wake)
  - restlessness (count and minutes of short awakenings plus AWAKE < 5 min)
  - efficiency
  - deep % and REM %
  - sleeping HR (average, lowest 5-min and its time)
  - overnight HRV (from `vitals_daily`)
  - bedtime offset from the 14-night median

  The old `interruptions` field becomes `full_awakenings` and leaves out the lights-out AWAKE stage. `interruptions` stays in the API for one release as an alias, for the frontend switch.
- **R11-03 (stored per night)** The HR-based figures (sleeping HR, lowest 5-min, sound sleep, time to sound sleep) are saved per night in a new table `sleep_nightly` (night_date PK, figures, computed_at). They are worked out at sync for new nights, backfilled once for stored nights, and covered by retention's "save derived numbers before freeing" step (R8-07b). The stage-based figures are cheap and computed on request.
- **R11-04 (score)** `compute_sleep_score(night, standards, baselines, weights)` returns the total, band and each part with its value, points, max points, the standard or usual range it was judged against, and its band (D4, D5). Standards by age group live in `metrics/config.yaml` under `sleep_standards`, with the source cited in a comment.
- **R11-05 (health profile)** Settings → **Health profile**: birth date (optional, not in the future), stored as `app_settings.profile_birth_date`. Shown read-only beside it: the latest height and weight from Fitbit, if any (R11-00 found Google's age not readable, D2). `GET/PUT /api/settings/profile`. The age group follows from the birth date (D2, D3). Nothing else is asked.
- **R11-06 (API)** `/api/sleep` sessions gain a `quality` block (R11-02 figures plus R11-04 score) for main-sleep nights, and the response gains `avg_score_7d` and `nights_scored_7d`. `/api/summary`'s last night gains `score` and `band`.
- **R11-07 (UI: values)** The new values the UI must show:
  - **Sleep page:** a score card for the selected night with its five parts, and the new breakdown rows: time to fall asleep, time to sound sleep, sound sleep, full awakenings, awake time, restlessness, efficiency, sleeping HR (with its lowest point), HRV. The week view gains the nightly score.
  - **Today:** the Last night card shows the score and band.
  - **Settings:** the Health profile card (R11-05).

  Each figure has an **i** tooltip naming the standard, or "your usual", it's judged against. Layout comes from R11-11.
- **R11-08 (coach)** `get_day` gains the score, band and breakdown, plus the bedtime offset and its direction. When regularity lost points because bed was earlier than usual, the coach calls it progress toward an earlier bedtime, not a slip (D11). The playbook carries this rule. `get_metric_trend` accepts `sleep_score`. The digest mentions the score in one phrase when it's notable (Low, or the best of the week). The playbook explains that the score is ours and is not Fitbit's.
- **R11-09 (demo)** `seed_demo.py` generates short awakenings, overnight HR and a birth date, so `make demo` shows every new card.
- **R11-10 (also in 0.11.0) — Log files and a Logs card in Settings.** Specified separately in [requirements-logging.md](requirements-logging.md) (D1–D7, RL-01..07, with its own acceptance list). It doesn't depend on the sleep work, so it can be built before, after or alongside it.

- **R11-11 (UI mockups, before any UI is built)** 2–3 clickable HTML mockups with real data, in git-ignored `design/mockups/sleep-score/` (**built 2026-12-12**: A score dial, B against the standard, C night story; served by the `design-mockups` launch config at http://localhost:4173/sleep-score/), compared side by side. They cover all three places:
  - the **Sleep page**: score card, five-part breakdown, new night rows, score in the week view
  - **Today's sleep section**: the Last night card with score and band
  - the **Settings → Health profile** card: birth date, plus Fitbit's height, weight and age shown read-only

  Light and dark at 375 and 1512 px, in the app's palette (neutral background, one main colour, several secondary colours; "Low", not red). The user picks one direction, or a mix, and that choice is recorded here before R11-07 is built.

- **R11-11 picks (2026-12-12, round 1).**
  - **Settings:** the Health profile card as mocked: approved.
  - **Today:** direction A: a small five-part dial, the band, and one line on what cost the most points.
  - **Sleep page:** a mix ("D" in the mockup) of three pieces:
    - A's score dial with the five part bars
    - A's 7-night ring strip, now with "points kept per part" bars and the week's weakest part, so the card has no empty space
    - B's ranges against the standard, made compact: name and standard on one line, a thin track under it, and groups laid out in columns. At 1512 px that's about 440 px tall instead of 1,030; at phone width about 955 instead of 1,770.

    - **Page order (decided):** headline → coach note → **score card + 7 nights** → the four stat tiles → Night by night → The past seven nights → calendar and selected night → **How the night went** → Recent sessions. The order can still be adjusted while building.
  - **Round 2 (2026-12-12):** the ranges go in **their own card**, "How the night went". The not-scored numbers join that card as a last group, "Also from this night · not scored", drawn the same way:
    - time to sound sleep, sound share of sleep and lowest heart rate (with its time), each against your own usual (median of the last 30 nights)
    - efficiency, against the NSF standard (good ≥ 85 %)

    There's no separate "Also from this night" card.
  - **Round 3 (2026-12-12):** the ranges card gets more room for readability: 16 px names, the standard on its own 14 px line, 19 px values, a 10 px track, a divider and 12 px padding per row, and columns at least 400 px wide (two columns at 1512 px, one on a phone).
  - **Round 4 (2026-12-12):** round 3 was too big, so sizes moved to the middle: 15 px names, 13 px standard line, 17 px values, a 9 px track, 8 px row padding, and columns at least 360 px wide. That's about 740 px tall at 1512.
  - **Round 5 (2026-12-12):** a smaller step (about 690 px) was tried and rejected. **Round 4's sizes are final for the build**; they may be tweaked after seeing the real page.

- **R11-12 (added 2026-12-12, user request) — Auto theme times you can set.** Settings → Appearance gets two time inputs under the Auto · Light · Dark switch: **Switch to dark mode at** (default 19:00) and **Switch to light mode at** (default 07:00). Auto follows them instead of the fixed hours.
  - Minute precision. Either order works: dark 19:00 / light 07:00 wraps past midnight; dark 01:00 / light 06:00 is also fine. The two times can't be equal (the change is refused with a short message and the old time stays).
  - Stored in the browser (`localStorage` key `fp-theme-schedule`) like the Light/Dark choice, so the boot script still sets the right theme before first paint. Back at the defaults, the key is removed.
  - The inputs are always shown; while Light or Dark is chosen they are dimmed with a WhyDisabled reason ("These times are for Auto. Choose Auto to use them."). The status line follows the times ("Auto · light until 7:30 PM").
  - Out of scope: sunset/sunrise from your location (logged as a question in the backlog).

## Release plan (0.11.0)

Work happens on branch `release-0.11`. Main gets the release only when it's done.

1. **R11-00** read-only API check (Profile age, height and weight, `shortAwakenings`) → write the outcome here.
2. **R11-11 mockups** → the user picks a direction. Can run alongside step 3.
3. **Backend:** R11-01 sync + re-fetch → R11-02 night metrics → R11-03 `sleep_nightly` + retention → R11-04 score + standards config → R11-05 profile API → R11-06 `/api/sleep` and `/api/summary`. Tests on synthetic nights only.
4. **Frontend** (R11-07) from the chosen mockup: Sleep page, Today, Settings Health profile. Checked with `ui-check.js` at 375 / 1512 / 1920, light and dark.
5. **Coach and demo:** R11-08, R11-09. **Built 2026-12-12.** `get_day`'s sleep block has the score, band, parts, most_lost, bedtime offset/note, and the worst measures. `get_metric_trend("sleep_score")` works. The digest mentions the score only when the band is Low or it's the best of the week. The playbook has the sleep score rules, including the earlier-bedtime framing (D11). The demo seeds short awakenings, overnight per-minute HR, a birth date, height and weight.
6. **Logging** (R11-10), once its own doc is approved. It's independent of the sleep work, so it can go in at any step.
7. Release: version bump, CHANGELOG, `docs/releases/v0.11.0.md`, `make check`, tag. Push only when the user says.

## Acceptance

- Every main-sleep night with stages has a score from 0 to 100. Its parts add up to the total after rescaling, and each part states what it was judged against.
- With no birth date, adult standards are used and the card says so. Setting a birth date that makes you 65+ visibly changes the awakenings and WASO thresholds.
- The lights-out AWAKE stage counts as latency, never as an awakening.
- Restlessness shows real counts after the re-fetch, or "—" for nights the API didn't return.
- Freeing minute detail (R8-07b) leaves sleeping HR and sound sleep intact for freed nights.
- Tests use synthetic nights only (never `data/fitbit.db`). `make check` passes. The UI is checked with `ui-check.js` at 375 / 1512 / 1920, light and dark.

## Out of scope

- Changing the recovery score (D9).
- Asking for sex, weight or other profile data (D2).
- Sleep coaching plans or bedtime reminders.
- Overnight HRV detail from Takeout (RH-05, still waiting for an export).
- Matching Google's, Apple's or Oura's numbers.

## Sources

- NSF sleep-quality recommendations (Ohayon et al. 2017) — https://pubmed.ncbi.nlm.nih.gov/28346153/
- NSF sleep-duration recommendations: Hirshkowitz et al., *Sleep Health* 1 (2015) 40–43
- Google Health Help, Sleep Score — https://support.google.com/fitbit/answer/14236513
- Google Health API, sleep data type — https://developers.google.com/health/data-types/sleep
- Apple Watch User Guide, sleep score — https://support.apple.com/en-is/guide/watch/apded441a669/watchos
- Oura, Sleep Score and Sleep Contributors — https://support.ouraring.com/hc/en-us/articles/360025445574-Sleep-Score
- HRV in 8 million Fitbit users: Natarajan et al., *Lancet Digital Health* 2 (2020) e650–e657 (abstract only)

## Build contract (2026-12-12)

This is the API and module contract the backend and frontend are built against, so both can be built at the same time. The reference prototype (real-data formulas, read-only) is `design/mockups/sleep-score/prototype_build_data.py`. The picked UI is `design/mockups/sleep-score/index.html?dir=D`, with Today in direction A.

### Backend

- **Sync (R11-01):** `get_sleep_sessions` also returns `short_awakenings: [{start, end}]` (local ISO; the type is ignored), `out_of_bed: [...]` only if present, and `main_sleep`/`nap` from `metadata`. `upsert_sleep_sessions` stores them in `payload_json` as `short_awakenings`, `out_of_bed`, `main_sleep` and `nap`. One-off re-fetch of all stored nights: `app/sync/sleep_refetch.py`, run once (flag `app_settings.sleep_refetch_done`), triggered by the first sync after upgrade, with `make sleep-refetch` to force it.
- **Body measures:** a sync job reads `height` and `weight` (latest point) and stores `app_settings.profile_height` / `profile_weight` as JSON `{"value": cm|kg, "date": "YYYY-MM-DD"}`, at most once a day.
- **`app/metrics/sleep_quality.py`**, pure functions, no DB:
  - `night_metrics(payload, start, end, hr_minutes)` returns the R11-02 figures.
  - `score_night(metrics, prior_nights, *, goal_minutes, age_group, cfg)` returns `quality` (below).
  - `age_group(birth_date, today)` returns `young_adult` (18–25) / `adult` (26–64) / `older_adult` (65+), or `adult` when unknown.
- **`sleep_nightly` table** (night_date PK, session_id, sleep_hr, low5_bpm, low5_time, sound_minutes, time_to_sound_minutes, computed_at). `ensure_sleep_nightly(conn, sessions)` fills missing rows, or rows whose session_id changed, from `heart_rate_minutes`. It's called by `/api/sleep`, `/api/summary`, the coach reads and `retention.derive()`, before minute rows are freed.
- **Config:** `metrics/config.yaml` gains `sleep_score` (weights per D4, `healthy_bedtime_from: "22:00"`, `regularity_window_nights: 14`, `usual_window_nights: 60`, `sleeping_hr_window_nights: 30`, min nights 10 for usual-based parts, 5 for regularity) and `sleep_standards` per age group (NSF 2017 table, cited).
- **Profile API:** `GET /api/profile` returns `{birth_date, age, age_group, age_group_source: "birth_date"|"default", height: {value,date}|null, weight: {value,date}|null}`. `PUT /api/profile {birth_date: "YYYY-MM-DD"|null}` is validated: not in the future, age 0–120.

### `quality` object

It's on every main-sleep STAGES night of `/api/sleep` `sessions[]` as `quality` (null for naps, CLASSIC nights or nights under 3 h), and on `/api/summary`'s last night as `quality`.

```json
{
  "score": 80, "band": "Good",                 // Great ≥85 · Good 70–84 · Fair 60–69 · Low <60; null if no parts
  "age_group": "adult", "age_group_source": "default",
  "parts": [{"key": "duration", "points": 35.0, "max": 35}, ...],   // order: duration, continuity, restoration, depth, regularity; points null = missing, rescaled out
  "most_lost": ["regularity", "continuity"],   // parts that lost ≥ 2 points, most first, at most 2
  "bedtime_offset_minutes": -160,               // vs the circular median of the previous 14 nights; null if < 5
  "bedtime_note": "good_change" | "before_10pm" | null,   // D11: ≥ 30 min earlier than usual; before_10pm when bed is 12:00–21:59
  "measures": [
    {"key": "latency", "part": "continuity", "label": "Time to fall asleep", "value": 6, "unit": "min",
     "source": "standard" | "usual", "note": "good ≤ 30 min",
     "good": [0, 30] | null, "bad": [60, 90] | null, "usual": null | 15.0, "domain": [0, 90],
     "verdict": "Good" | "Fair" | "Low" | null, "extra": null | "at 6:31 AM"}
  ]
}
```

Measure keys, in display order:
- **duration:** `time_asleep`
- **continuity:** `latency`, `full_awakenings`, `waso`, `restlessness`
- **restoration:** `sleeping_hr`, `hrv`
- **depth:** `deep_pct`, `rem_pct`
- **regularity:** `bedtime` (value = minutes from the usual bedtime, `extra` = clock time)
- **unscored:** `time_to_sound_sleep`, `sound_pct`, `lowest_hr`, `efficiency`

Verdicts:
- **Standard-based:** Good inside the good zone, Low inside the not-good zone, otherwise Fair.
- **Usual-based:** Good when at or better than usual (within a small tolerance), Low when ≥ 2 SD worse, otherwise Fair.

`/api/sleep` also gains `quality_7d: {avg_score, nights_scored, best: {night_date, score}, part_pct: {duration: 0–100, ...}, weakest_part}` over the same 7-night window as the averages.

### Frontend

- **Sleep page order:** headline → coach note → `SleepScoreCard` + `SleepWeekCard` (two columns ≥ 1100 px, equal height) → stat tiles → Night by night → The past seven nights → calendar and selected night → `HowTheNightWent` → Recent sessions.
- **Sizes:** round 4.
- **Today:** `LastNightCard` gains a five-part dial (104 px), the band chip and the "most points lost" line (direction A).
- **Settings:** a `HealthProfileCard`.
- **Build tweaks after the first look (2026-12-12):**
  - Settings order: Health profile, Connection, Appearance, Coach, Sync, History, Backups.
  - The ranges card is renamed "Against the standard / usual", with 18 px section heads and 32 px between sections.
  - The 7-night scores moved under the bar chart in "The past seven nights", so the score card stands alone.
  - The calendar and the selected night are the same height.
  - Today's dial (112 px) sits in the figures row, and the goal delta sits in the band line, so the Last night card stays shorter than Recovery (the columns stay staggered).
  - The Sleep page dial is 185 px.
- **Notes:** the earlier-bedtime notes (good / warn) appear under "most points lost".
- **Colours:** one colour per part (duration sleep, continuity steps, restoration heart, depth hrv, regularity mood). The Low band uses ink, never red.
