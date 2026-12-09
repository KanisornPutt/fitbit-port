# FitBit Port — Release 0.9 Requirements Specification (choose how far back to sync)

_Status: **DRAFT 2026-12-10, awaiting approval.** Release number not final. · Follows [requirements-release-0.8.md](requirements-release-0.8.md)._

You choose how far back the app fetches your history, instead of a fixed 90 days, and can extend it later. Older days come from Google as per-minute summaries, so they are cheap to download and every feature works on them.

## Background (2026-12-10)

- **90 days is our own choice**, not an API limit: `sync_backfill_days = 90` in `backend/app/config.py`, used only on a data type's first sync.
- **Google offers per-minute summaries:** `POST v4/users/me/dataTypes/{type}/dataPoints:rollUp` with `range` and `windowSize: "60s"`. Tested read-only on 2026-12-10.
  - Heart-rate buckets have min/avg/max bpm (the same shape as `heart_rate_minutes`); steps buckets have `countSum`.
  - Minutes with no data are left out.
  - At most 14 days per call for heart rate, total calories and zone types; 90 days for the others. `pageSize` up to 10,000.
  - Source: https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/rollUp
- **Size:** about 110–120 MB of database per year of minute detail (28 MB for about 3 months today).
- **Overlap:** Settings → History import already fetches older data (workouts, total calories, daily vitals) using `EARLIEST_AVAILABLE`.
- **This account:** the watch's minute data and vitals start 2026-09-18/19, so a longer look-back finds nothing extra today. The feature is for longer histories and new computers.

## R9-01 (M) — "Look back" setting

- [ ] Settings → Sync gets a **Look back** field: a number of days, default 90, at least 1, at most 3,650 (10 years).
- [ ] Below it, live as you type: "From **Dec 10, 2025**" (today counts as day 0), in the app's date format.
- [ ] Quick choices beside the field: 90 days, 1 year, 2 years, All (from the account's earliest data).
- [ ] The value is saved in `app_settings` (`sync_lookback_days`). `SYNC_BACKFILL_DAYS` in config is only the starting value.
- [ ] **Shorter never deletes.** Lowering the number changes only what a future first sync fetches. Removing data stays the "Free up space" button with its confirm step (R8-07b). The help text says so.
- [ ] Demo mode: the field is shown but greyed out, with the tooltip "Not available in demo mode" (WhyDisabled).

## R9-02 (M) — Extending the look-back fetches only the gap

- [ ] Raising the number and pressing **Fetch older data** fetches only the days between the new start date and the oldest day already stored, for each data type.
- [ ] It runs in the background with a progress bar and can be stopped, like History import today. It does not block the normal sync, and the two never write at the same time (reuse the sync guard).
- [ ] It resumes after a restart from where it stopped (a per-type cursor, like `history_import_state`).
- [ ] When it finishes, the card says what came back, for example "Fetched Dec 10, 2025 – Sep 17, 2026: 212 days of steps, 0 days of heart rate (none older on Google)." A type with nothing older says so instead of erroring.
- [ ] A data backup is made before it starts (the normal backup, not kept forever).

## R9-03 (M) — Older days as per-minute summaries

- [ ] Minute-level types (heart rate, steps, distance, active energy, active zone minutes) fetched for older days use `dataPoints:rollUp` with `windowSize: "60s"`, in chunks that respect the 14- and 90-day limits, paging with `pageToken`.
- [ ] Heart-rate buckets are stored in `heart_rate_minutes` (min/avg/max). The extra merge fields (`sum_bpm`, `first_s`, `last_s`) get a defined rule for summary rows, so a later raw sync of the same minute merges correctly. To decide when building, with a test.
- [ ] **Steps sources stay apart.** Before relying on rollUp for steps, check whether it merges phone and Fitbit steps; use `dataSourceFamily` if needed. If it can't keep them apart, steps fall back to raw readings for older days. Sitting time depends on this.
- [ ] Daily types (sleep, daily vitals, workouts, totals) use the requests they use today.
- [ ] The normal recent sync (last few hours) keeps using raw readings. No change there.
- [ ] Respects the minute-detail cutoff (R8-07b): days before the cutoff get daily totals only, with no minute rows, the same way Takeout old days work.
- [ ] Sedentary time and the charts show the same results for a day fetched as summaries as for the same day fetched raw (a test compares both on fixture data).

## R9-04 (S) — One card instead of two

- [ ] The History import card and the new Look back setting become one **History** card in Settings → Sync, so there's one way to fetch older data. Existing History import progress and state carry over.

## How long minute detail is kept (decision, 2026-12-10)

Minute-level data is stored for as far back as it's fetched, with no automatic switch to daily-only at a fixed age. Removing older minute detail stays the user's own "Free up minute detail older than…" button with a confirm step and a kept-forever backup (R8-07b).

## Out of scope

- Fetching older data automatically without the user pressing the button.
- Any automatic deletion.
- Changing the recent sync's window or interval.

## Checks

- [ ] Backend tests for the chunking, paging, gap calculation, resume, cutoff and merge rule. No test touches `backend/data/fitbit.db` or the real backups folder.
- [ ] Frontend tests for the date preview, quick choices, greyed-out demo state and progress.
- [ ] UI check at 375, 1512 and 1920, light and dark.
- [ ] One read-only manual run against the real account for a 30-day window older than the stored data, before release.
