# FitBit Port — Release 0.8 Requirements Specification (performance and polish, before 1.0)

_Status: **R8-01 to R8-04 (sync speed) APPROVED and BUILT 2026-12-08**: sync 2 min 42 s → 11.2 s, database 309 MB → 28 MB. **R8-05 (warm coach) and R8-07 (optional data shrinking) BUILT 2026-12-09.** R8-06 (motion) still to come; it needs clickable mockups first. · Follows [requirements-release-0.7.md](requirements-release-0.7.md)._

The last release before 1.0: a faster sync, a quicker coach, and a light motion pass. No new data or coach features.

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

### R8-06 (M) — Motion pass (mockups first)
- [ ] **Mockups first:** 2–3 clickable motion options on real data for the user to pick from.
- [ ] Subtle motion where it helps you follow what changed: the coach panel and sheet opening and closing; streamed answers appearing smoothly; cards and page notes fading in as data arrives; key numbers counting up on first view; toasts and confirmation cards.
- [ ] `prefers-reduced-motion` respected (everything instant). Calm timing (about 150–300 ms), no bounces, no layout shift.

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
