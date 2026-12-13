# Sync performance

How the sync stays fast (Release 0.8, R8-01 to R8-04). The worker is `backend/app/sync/worker.py`, the writes are in `backend/app/sync/store.py`.

## What changed

- **Per-job look-back (R8-01).** Daily types (sleep, daily vitals, workouts, calories, heart-rate zones, irregular rhythm) still re-fetch `SYNC_OVERLAP_DAYS` (2) before their cursor. Intraday types (heart rate, steps, distance, active energy, active zone minutes, time in heart-rate zone) re-fetch from their newest stored reading or the cursor, whichever is older, minus `SYNC_INTRADAY_OVERLAP_HOURS` (3), and never further back than the daily overlap. A device that uploads late is still caught as long as its readings fall inside that window. Day totals are recomputed from all stored intervals, so a short window cannot undercount. Time in heart-rate zone has no interval table (its day total is built from the fetched records), so it always fetches whole local days.
- **Parallel jobs (R8-02).** `SYNC_CONCURRENCY` (4) jobs run at once; 1 means one after another. Results keep the job order, so sync status looks the same. Every request still backs off on a 429, and a 429 now pauses all requests of the sync, not only the one that got it. The access token is refreshed once, not once per job.
- **Steps and distance come from per-minute summaries (backlog item 9, 2026-12-13).** Their raw lists lose records when a range needs more than one page (no error, no duplicates), and raw distance double-counts overlapping phone and Fitbit records. Both jobs call `dataPoints:rollUp` with 60-second windows instead (`get_steps_rollup`, `get_distance_rollup`); Google merges sources per minute, Fitbit first. Steps keep 0-step minutes (worn and still) as source FITBIT. The raw `get_steps` / `get_distance` methods stay in the client but are not used by the sync. A one-off re-check (`app/sync/steps_distance_repair.py`, flag `steps_distance_repair_v1`) re-fetched every stored day after a backup.
- **Safe writes (R8-02).** Every database connection uses SQLite WAL mode with a 30 s busy timeout, and the sync commits one short transaction per chunk, one writer at a time. Other writers (a page saving a journal entry, the migration below) wait instead of failing with "database is locked". WAL adds `fitbit.db-wal` and `fitbit.db-shm` next to the database file; the nightly backup uses SQLite's backup API and is unaffected.
- **Batched writes (R8-03).** Each chunk is written with `executemany`, not one statement per row.
- **Heart rate per minute (R8-04).** `heart_rate_minutes` holds one row per local minute: `minute` ("2026-12-08T10:15"), `min_bpm`, `avg_bpm`, `max_bpm`, `samples`, plus `sum_bpm` (keeps the average exact), `first_s`/`last_s` (seconds of the first and last reading seen) and `motion_context`. Re-fetched or split minutes are merged, not double counted: readings after or before what is stored are added, readings that cover it replace it, a shorter re-delivery is ignored. The old per-reading `heart_rate` table (about 12 times more rows) is gone after the migration.

## Migrating an existing database

The migration runs by itself, in a background thread, the first time the server starts on a database that still has the `heart_rate` table; the dashboard keeps working meanwhile and new syncs write to the new table. To run it by hand (server stopped or running):

```
cd backend && uv run python -m app.sync.migrate_hr
```

It converts one local day at a time (progress saved after each day, so an interrupted run resumes), checks that every old minute exists in `heart_rate_minutes` and that the counts agree with `SELECT COUNT(DISTINCT substr(timestamp, 1, 16)) FROM heart_rate`, and only then drops the old table and runs `VACUUM`. If the check fails the old table is kept and the command exits with an error. Take a backup first (`backup-restore.md`); `VACUUM` needs free disk space about the size of the database.

## Measuring

`cd backend && uv run python scripts/bench_store.py [N]` times storing N synthetic readings the old way and the new ways on a temporary database. Timings of a real sync (per data type) are in the Release 0.8 build log.

Heart rate timestamps keep their `+07:00` offset in the old table; the minute key is the local wall-clock minute, the same first 16 characters the old queries grouped by. A timezone with daylight saving would map the repeated hour onto one key; this account's does not.
