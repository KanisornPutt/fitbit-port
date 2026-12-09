# FitBit Port — Release 0.8 Requirements Specification (performance and polish, before 1.0)

_Status: **R8-01 to R8-04 (sync speed) BUILT 2026-12-08**: sync 2 min 42 s → 11.2 s, database 309 MB → 28 MB. **R8-05 (warm coach) and R8-07/R8-07b (freeing minute detail on request) BUILT 2026-12-09.** **2026-12-10: R8-06 (motion) moved out of 0.8 to the backlog; R8-08 (choose the backup folder) and R8-09 (bring minute detail back) moved in, APPROVED and BUILT (2f50437). **Released as 0.8.0 on 2026-12-10.**.** 0.8.0 is tagged when both are built. · Follows [requirements-release-0.7.md](requirements-release-0.7.md)._

A faster sync, a quicker coach, and control over where your data lives: freeing old minute detail, choosing the backup folder, and bringing freed detail back. No new data or coach features.

## Baseline (measured 2026-12-08)

- **Incremental sync: 2 min 42 s** (2026-12-07 17:03:01 → 17:05:43 UTC). Heart rate alone re-fetched **76,859** readings, because every run re-fetches a 2-day overlap, at about one reading every 5 s. The 16 data types run one after another.
- **Database:** `heart_rate` holds **2.79 million** rows (2026-09-19 → today), most of the ~282 MB file. The app only ever reads it per minute (`MAX(bpm)` grouped by minute in `api/_queries.py`).
- **Coach:** a typical answer takes about 5 s, of which about 3 s is the model. The rest is starting a new Claude Code process and the MCP tool server for every message.

## Sync speed (now)

### R8-01 (M) — Shorter look-back for intraday types
- [ ] Each sync job gets its own overlap. **Intraday** types (heart rate, steps, distance, active energy, active zone minutes, time in heart-rate zone) re-fetch from **the last stored reading minus a few hours** (configurable, e.g. 3 h). **Daily** types (sleep, daily vitals, workouts, calories, heart-rate zones, irregular rhythm) keep `sync_overlap_days` (2), because they finalise late.
- [ ] Correctness is unchanged. The interval tables recompute day totals from all stored intervals, so a shorter window can't undercount. Tests cover late-arriving data inside the new window.

### R8-02 (M) — Fetch data types in parallel
- [ ] Run sync jobs concurrently with a small limit (3–4 at once, configurable), with the existing 429 backoff respected so the Google API isn't flooded.
- [ ] DB writes stay safe: SQLite WAL mode and short transactions, or a single writer. No "database is locked" errors under load.
- [ ] Sync status and per-type results are unchanged for the UI.

### R8-03 (S) — Batched database writes
- [ ] Upserts use `executemany` inside one transaction per chunk, instead of row-by-row statements. Applies to heart rate, steps and the other interval tables.

### R8-04 (M) — Heart rate stored per minute
- [ ] Store heart rate as **one row per minute**: `minute`, `min_bpm`, `avg_bpm`, `max_bpm`, `samples`, plus the dominant motion context if it's used anywhere. Every reader moves to it; queries that used `MAX(bpm)` per minute use `max_bpm`.
- [ ] **One-time migration** of the existing rows into per-minute rows: idempotent, done in batches, the old table dropped only after a verified count, then `VACUUM`. The orchestrator takes a fresh backup and runs it on the real database.
- [ ] Expected: about 12× fewer heart-rate rows and a much smaller database and backups. Before/after sizes are recorded below.

## Later in 0.8

### R8-05 (M) — A warm coach process per conversation
- [ ] Keep one Claude Code session alive per active conversation (the Agent SDK's persistent client), so follow-ups skip process and MCP start-up. Idle sessions close after a few minutes; at most N warm at once.
- [ ] Same guarantees as before: read-only tools plus confirm-first writes, the turn cap, the usage log, and the API key blanked.

### R8-06 — Motion pass: moved to the backlog (2026-12-10)
See `docs/backlog.md` → "Motion pass".

### R8-07 (M) — Optional data shrinking (user request, 2026-12-08)
The database grows by roughly 125 MB a year, almost all of it minute-level data (steps, distance, active energy, per-minute heart rate). Daily data grows by only ~1–2 MB a year. **By default nothing is deleted: the database keeps growing.**
- [ ] Settings → Backups (or Data) gets an option: **"Keep minute-level detail for the last [1 / 2 / 3 / 4 / 5] years"**, default **Keep everything**. It shows the current database size and how much each choice would free up.
- [ ] When a limit is set, minute-level rows older than it are removed. **Before removing, each affected day's derived numbers are saved** (sitting minutes and any total not already in `daily_summary`), so every chart and the coach keep showing the same values for old days.
- [ ] Daily data is never removed: daily summaries, sleep with stages, vitals, workouts, journal, goals, coach notes.
- [ ] It runs right after a successful backup (never without one), then `VACUUM`. Choosing a limit asks for confirmation and says it can't be undone (except by restoring a backup).

## Acceptance

- Sync: an incremental sync after 30 minutes finishes in **under ~20 s** (target; actual recorded). A full 90-day backfill isn't slower than today.
- `make check` passes; demo data and the coach still work.

## Build log
Sync speed (R8-01 to R8-04), built 2026-12-08. Guide: [sync-performance.md](../guides/sync-performance.md).

| Item | Commit |
|---|---|
| R8-03 batched `executemany` upserts | 558d99d |
| R8-01 per-job look-back (`SYNC_INTRADAY_OVERLAP_HOURS`=3) | e0a506d |
| R8-02 concurrent jobs (`SYNC_CONCURRENCY`=4), WAL + busy timeout | 4ee7fed |
| R8-04 `heart_rate_minutes` + `python -m app.sync.migrate_hr` | 43ed5b9 |

Synthetic store benchmark (`backend/scripts/bench_store.py`, 76,859 readings, temporary database): row by row 0.163 s, `executemany` 0.124 s, per-minute rows 0.094 s; 6,405 rows instead of 76,859 and a 5.8 MB to 0.3 MB file. **Live results (2026-12-08, real database):**

| | Before | After |
|---|---|---|
| Incremental sync | 2 min 42 s | **11.2 s** (first sync after the migration, ~22 min after the previous one; no errors) |
| Heart-rate readings re-fetched per sync | 76,859 | 4,891 |
| Heart-rate rows stored | 2,786,124 | **107,224** minutes (verified 1:1 against the old distinct minutes) |
| Database file | 309 MB | **28 MB** |
| Migration run time | — | 4.4 s |

Done after a verified backup (`~/.local/share/fitbit-port/backups/pre-0.8-*`, integrity check ok). Sitting time, the only reader of heart rate, computes as before.

### R8-05 and R8-07, built 2026-12-09

**R8-05 warm coach** (`app/chat/warm.py`). One `ClaudeSDKClient` per conversation. It is reused only while the model, local date, playbook and session all match. It closes after `COACH_WARM_IDLE_S`=300 s idle, and at most `COACH_WARM_MAX`=2 run at once (the least recently used idle one is closed first). It is discarded after any error, timeout, Stop or turn cap. `COACH_WARM_ENABLED=false` brings back the one-shot path. `total_cost_usd` is cumulative per live session, so the usage log records the per-message difference. Live check (Sonnet, one run each, so the numbers are noisy):

| Follow-up message | Time to first word | Whole answer |
|---|---|---|
| Warm off | 5.13 s | 5.85 s |
| Warm on | 4.98 s | 5.01 s |

Most of the wait is the model and its tool calls, not process start-up.

**R8-07 optional data shrinking** (`app/retention.py`).
- **Where:** Settings → Backups → "Minute-level detail" (`GET`/`PUT /api/backup/minute-detail`).
- **Cutoff:** the first day of the month N years back.
- **Order:** backup, then derive each old day's sitting minutes (into `daily_derived`) and any daily total missing from `daily_summary`, then delete, all in one transaction, then `VACUUM`.
- **Re-applied** after each successful backup, so the cutoff moves forward month by month.
- **Guards** against fetching or rewriting removed days again: the sync upserts and daily recomputes, the history-import floor, and the Takeout import. For Takeout days older than the cutoff, the daily totals are still imported, and those days' minute rows are dropped again.
- **The applied cutoff never moves back**, even after choosing Keep everything later.
- **A choice that would remove nothing** is saved without the confirmation step.

### R8-07b — Freeing space only when you ask (user decision, 2026-12-09)
This replaces the "keep N years" setting built earlier the same day. Mockup: `design/mockups/minute-detail/` (git-ignored).
- [ ] **Nothing is ever removed automatically.** The nightly backup no longer re-applies a limit, and no limit is stored. Every removal is one run that you start.
- [ ] Settings → Backups → "Minute-level detail" shows:
  - the database size and the date the minute detail starts;
  - a period picker, "Free up minute detail older than [1–5 years]", and how much that would free;
  - a **"Free up X…"** button, greyed out when nothing is that old.
- [ ] The button opens a **confirmation dialog**. It lists what is removed and what is kept. "Back up and remove" stays greyed out until you tick "I understand this can't be undone, except by restoring that backup". Cancel has focus first, and Esc or a click outside closes it.
- [ ] **The backup before removing is kept forever.** It is a full copy of the whole database, named `fitbit-before-freeing-YYYYMMDD-HHMMSS.db.gz`, in the backups folder. The nightly clean-up never deletes it. The dialog and the "Done" message show its full path, with **Show in folder** and **Copy path**, and advise copying it to another drive (not cloud storage: it holds the encrypted Google sign-in).
- [ ] If the backup fails, nothing is removed and the message says so. A failure after the removal (compacting) is reported honestly.
- [ ] Guards from R8-07 stay: sync, history import and Takeout never re-fetch or rewrite removed days; old Takeout days keep their daily totals.
- [ ] The restore guide covers the kept-forever backups and explains that a restore replaces the whole database.

## Moved in on 2026-12-10 (APPROVED 2026-12-10)

### R8-08 (M) — Choose where backups are saved ("export")
- [ ] Settings → Backups gets a **Backup folder** row: the current folder, **Change…**, and **Show in folder**. The default stays `~/.local/share/fitbit-port/backups/`. A folder chosen in Settings wins over `BACKUP_DIR` in `.env`, and **Reset to default** is offered.
- [ ] **Change…** opens the system folder picker (`zenity` or `kdialog` on Linux, `osascript` on macOS) through the backend. If no picker is available, it falls back to a text field for the path.
- [ ] **Checks before saving.** The folder must exist or be creatable, and a test file must write and delete. It must not be inside the app's repo or the live database folder. Folders that look cloud-synced (Dropbox, Google Drive, OneDrive, iCloud, Nextcloud) get a **warning** that backups hold the encrypted Google sign-in, but the user may still choose them.
- [ ] **Existing backups: you decide, no default (user decision, 2026-12-10).** After a new folder passes the checks, and if the old folder holds backups, a dialog asks: "Move your N existing backups (X MB) to the new folder?" It offers two equal buttons, **Move them** and **Leave them where they are**. Neither is highlighted or focused first (focus goes to the dialog's title). **Closing the dialog without choosing (Esc, a click outside, ✕) changes nothing: the folder stays as it was.** Moving copies each file, checks its size, then deletes the original. Kept-forever backups move too. "Leave them" switches the folder and the card notes "N older backups remain in …".
- [ ] **Folder missing at backup time** (e.g. a USB drive is unplugged): the nightly backup goes to the default folder instead, and the Backups card shows a warning until the chosen folder is back. A backup is never skipped silently. Freeing minute detail (R8-07b) **refuses to run** while the chosen folder is missing.
- [ ] Nightly backups and kept-forever backups use the same folder.
- [ ] Demo mode: the folder picker and moving backups are switched off.

### R8-09 (M) — Bring minute detail back from a kept-forever backup ("import")
- [ ] **Choosing the backup: both ways (user decision, 2026-12-10).** The section lists the kept-forever backups the app finds in the backup folder, and in the default folder if that's different, each with a **Bring back** button. A **Choose a backup file…** button opens the system file picker for one stored elsewhere (e.g. copied to a USB drive). Any FitBit Port backup (`.db.gz` or `.db`) is accepted, nightly ones included, because the minute detail is the same.
- [ ] Bring back asks for confirmation first: "Copy the minute detail from this backup back into your data. Nothing else changes: journal, goals and notes added since stay as they are."
- [ ] **How it works (a merge, not a restore):**
  1. Unzip the backup to a temporary file in the backups folder, after checking free disk space.
  2. Run `PRAGMA integrity_check` and confirm it is a FitBit Port database.
  3. `ATTACH` it read-only.
  4. For the 5 minute-level tables, `INSERT OR IGNORE` only the rows **before the current cutoff**.
  5. Lower `minute_detail_cutoff` to that backup's own cutoff, or clear it if the backup had none.
  6. Delete the temporary file.
- [ ] Daily summaries, `daily_derived` and everything else are left untouched. Sitting minutes for the returned days come from the minute data again, and the saved value stays as a fallback.
- [ ] A normal backup runs first, as a safety net. The kept-forever backup is **kept**, and the user may delete it in their file manager.
- [ ] The result shows the rows brought back per table and the new database size. Errors leave the database unchanged: one transaction, rolled back on any failure.
- [ ] Tests use synthetic data only: free → bring back reproduces the original rows exactly; it is idempotent; a newer journal entry survives; a corrupt or foreign file is refused.

## 0.8.1 (APPROVED and RELEASED 2026-12-10)

Fixes collected after 0.8.0: Takeout file pickers, the bring-back section always shown, tooltips on disabled buttons, and the backup schedule below.

### R8.1-01 (M) — Backup schedule settings (user decision, 2026-12-10)
**Problem.** The nightly backup is a fixed 03:00 timer. If the computer is asleep or off at that moment, the backup is skipped and never made up. No automatic backup ran from Dec 5 to Dec 10.

**Settings → Backups → Automatic backups:**
- [ ] **Back up automatically:** a switch, **on** by default.
- [ ] **Time:** an hours-and-minutes picker, default **00:00** (midnight), in the app's time zone.
- [ ] **Catch up if missed:** **on** by default. If the computer was off or asleep at the set time, the backup is made as soon as the app is running again, at most once per day. When this is off, a missed backup waits for the next day's time.
- [ ] **Warn when the last backup is over 2 days old:** **on** by default. The Backups card shows a warning pill and line.
- [ ] **When automatic backups are off, the other three options are greyed out**, with a tooltip saying "Turn on automatic backups first". No warning is shown then.
- [ ] "Back up now" always works, and its backup counts as that day's backup.

**How it runs:**
- [ ] The fixed cron job is replaced by a check that **runs with the existing sync tick** (every `SYNC_INTERVAL_MINUTES`, 30 by default, whether or not the sync itself ran), plus once at startup. There's no separate timer (user decision, 2026-12-10: a 5-minute timer was overkill). A backup can be up to one sync interval late.
- [ ] A backup is due when the last backup is older than the most recent scheduled time, and either catch-up is on or that time was within the last sync interval.
- [ ] Retention is unchanged.
- [ ] Settings live in `app_settings`; `BACKUP_HOUR` in `.env` is only the starting value.
- [ ] Demo mode stays without a scheduler.


## 0.8.2 (APPROVED 2026-12-10) — choose how far back to sync

You choose how far back the app fetches your history, instead of a fixed 90 days, and can extend it later. Older days come from Google as per-minute summaries, so they are cheap to download and every feature works on them.

### Background (2026-12-10)

- **90 days is our own choice**, not an API limit: `sync_backfill_days = 90` in `backend/app/config.py`, used only on a data type's first sync.
- **Google offers per-minute summaries:** `POST v4/users/me/dataTypes/{type}/dataPoints:rollUp` with `range` and `windowSize: "60s"`. Tested read-only on 2026-12-10.
  - Heart-rate buckets have min/avg/max bpm (the same shape as `heart_rate_minutes`); steps buckets have `countSum`.
  - Minutes with no data are left out.
  - At most 14 days per call for heart rate, total calories and zone types; 90 days for the others. `pageSize` up to 10,000.
  - Source: https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/rollUp
- **Size:** about 110–120 MB of database per year of minute detail (28 MB for about 3 months today).
- **Overlap:** Settings → History import already fetches older data (workouts, total calories, daily vitals) using `EARLIEST_AVAILABLE`.
- **This account:** the watch's minute data and vitals start 2026-09-18/19, so a longer look-back finds nothing extra today. The feature is for longer histories and new computers.

### R8.2-01 (M) — "Look back" setting

- [ ] Settings → Sync gets a **Look back** field: a number of days, default 90, at least 1, at most 3,650 (10 years).
- [ ] Below it, live as you type: "From **Dec 10, 2025**" (today counts as day 0), in the app's date format.
- [ ] Quick choices beside the field: 90 days, 1 year, 2 years, All (from the account's earliest data).
- [ ] The value is saved in `app_settings` (`sync_lookback_days`). `SYNC_BACKFILL_DAYS` in config is only the starting value.
- [ ] **Shorter never deletes.** Lowering the number changes only what a future first sync fetches. Removing data stays the "Free up space" button with its confirm step (R8-07b). The help text says so.
- [ ] Demo mode: the field is shown but greyed out, with the tooltip "Not available in demo mode" (WhyDisabled).

### R8.2-02 (M) — Extending the look-back fetches only the gap

- [ ] Raising the number and pressing **Fetch older data** fetches only the days between the new start date and the oldest day already stored, for each data type.
- [ ] It runs in the background with a progress bar and can be stopped, like History import today. It does not block the normal sync, and the two never write at the same time (reuse the sync guard).
- [ ] It resumes after a restart from where it stopped (a per-type cursor, like `history_import_state`).
- [ ] When it finishes, the card says what came back, for example "Fetched Dec 10, 2025 – Sep 17, 2026: 212 days of steps, 0 days of heart rate (none older on Google)." A type with nothing older says so instead of erroring.
- [ ] A data backup is made before it starts (the normal backup, not kept forever).

### R8.2-03 (M) — Older days as per-minute summaries

- [ ] Minute-level types (heart rate, steps, distance, active energy, active zone minutes) fetched for older days use `dataPoints:rollUp` with `windowSize: "60s"`, in chunks that respect the 14- and 90-day limits, paging with `pageToken`.
- [ ] Heart-rate buckets are stored in `heart_rate_minutes` (min/avg/max). The extra merge fields (`sum_bpm`, `first_s`, `last_s`) get a defined rule for summary rows, so a later raw sync of the same minute merges correctly. To decide when building, with a test.
- [ ] **Steps sources stay apart.** Before relying on rollUp for steps, check whether it merges phone and Fitbit steps; use `dataSourceFamily` if needed. If it can't keep them apart, steps fall back to raw readings for older days. Sitting time depends on this.
- [ ] Daily types (sleep, daily vitals, workouts, totals) use the requests they use today.
- [ ] The normal recent sync (last few hours) keeps using raw readings. No change there.
- [ ] Respects the minute-detail cutoff (R8-07b): days before the cutoff get daily totals only, with no minute rows, the same way Takeout old days work.
- [ ] Sedentary time and the charts show the same results for a day fetched as summaries as for the same day fetched raw (a test compares both on fixture data).

### R8.2-04 (S) — One card instead of two

- [ ] The History import card and the new Look back setting become one **History** card in Settings → Sync, so there's one way to fetch older data. Existing History import progress and state carry over.

### How long minute detail is kept (decision, 2026-12-10)

Minute-level data is stored for as far back as it's fetched, with no automatic switch to daily-only at a fixed age. Removing older minute detail stays the user's own "Free up minute detail older than…" button with a confirm step and a kept-forever backup (R8-07b).

### Out of scope

- Fetching older data automatically without the user pressing the button.
- Any automatic deletion.
- Changing the recent sync's window or interval.

### Checks

- [ ] Backend tests for the chunking, paging, gap calculation, resume, cutoff and merge rule. No test touches `backend/data/fitbit.db` or the real backups folder.
- [ ] Frontend tests for the date preview, quick choices, greyed-out demo state and progress.
- [ ] UI check at 375, 1512 and 1920, light and dark.
- [ ] One read-only manual run against the real account for a 30-day window older than the stored data, before release.

### 0.8.2 build log (2026-12-10)

- **Steps stay raw for older days.** A read-only probe showed rollUp merges phone and Fitbit steps into one stream (`dataSourceFamily` can isolate Fitbit only, not the phone), and it zero-fills nearly every minute, which would count every minute as worn and inflate sitting time. Older steps and time in heart-rate zone use raw list fetches; heart rate, distance, active energy and active zone minutes use rollUp 60s (zero buckets dropped).
- **Heart-rate summary rows:** `first_s = 0`, `last_s = 60` (a raw row never has 60), `samples = 1`, `sum_bpm = round(avg)`. Raw replaces a summary, a summary never replaces raw, summary replaces summary. Heart-rate rollUp matched raw min/avg/max on a one-day probe.
- **"All"** uses `earliest_data_date`, found by a steps dailyRollUp scan in 90-day chunks, cached in `app_settings` and refreshed when a fetch starts. It is also the floor for every type.
- API: `GET /sync/history`, `PUT /sync/history/lookback`, `POST /sync/history/fetch`, `POST /sync/history/stop`; the old `/sync/history-import` routes are gone. `history_import_state` gains `days_fetched`, `range_start`, `range_end`, `note`.
- Still to do before release: the one read-only 30-day run against the real account (needs the service restarted on the new code, which runs the small migration: back up first).
- **History card result (user feedback, 2026-12-10):** "Last fetch" is split in two. The lasting part, "On this computer", shows the oldest minute detail, the oldest daily data, and where the last fetch aimed (`last_fetch`: target, finished time, outcome, saved in `app_settings`). The "Just updated <dates>: N days of …" box shows only right after a fetch the open page watched finish. Its lines live in the backend's memory only and are never saved.
- **Fetch progress fix (user report, 2026-12-10):** a fetch that followed a finished one started at 100%, because progress counted each type's saved "done" mark from the previous run, and then stayed there about a minute while the earliest-date check ran (about 40 requests, oldest first). Progress now counts only types finished in the current run, and the check shows as its own stage ("Checking how far back your data goes…", `phase: "checking"`). The check now scans newest first and stops after two empty 90-day chunks: about 3 requests for this account. On the real account the same run went from 61 s to 6 s, and the check still finds Sep 19. Trade-off: data older than a gap of more than 180 days with no steps isn't found for "All".
