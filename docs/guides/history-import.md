# History import (R3-04)

Settings, History import, "Import full history" fetches data older than what the normal sync holds. This guide records how far back the Google Health API returns data for this account, and how the import works.

## How far back does the API return data?

Probed 2026-12-05 with the app's own `HealthApiClient` and the stored token, read-only (nothing was written to the database).

**Method.** For every data type in the sync worker's job list, one 7-day window per offset, stepping back from today. Offsets: -90, -100, -110, -120, -180, -365 and -730 days. For the two types that had data at -120 (workouts, total-calories) the search was refined at -130, -135, -140 to -170, -200, -250, -300, -450, -550 and -1100 days. About 160 requests in total, none rate-limited.

| Data type | Earliest data found | Notes |
|---|---|---|
| workouts | 2026-07-30 | Nothing in any window before it, back to -1100 days |
| total-calories | 2026-07-30 | Same |
| daily-heart-rate-zones | any date (to 2024-12) | The API serves the zone *definitions* for any date, even before the device existed. The import caps it at 2026-07-30 |
| steps, heart-rate, sleep | none older than stored | Stored data starts 2026-09-19 / 2026-09-19 / 2026-09-18; windows at -90 to -730 were empty |
| distance, active-energy-burned, active-zone-minutes, time-in-heart-rate-zone | none older than stored | Empty at every offset |
| daily-resting-heart-rate, daily-heart-rate-variability, daily-oxygen-saturation, daily-respiratory-rate, daily-sleep-temperature-derivations | none older than stored | Stored data starts 2026-09-19; empty at every offset |
| irregular-rhythm-notification | none | Empty at every offset |

So for this account the history that exists beyond the normal 90-day sync is small: workouts and total calories reach back to about 30 July 2026 (the account's first data). The Fitbit Air's own sensors (steps, heart rate, sleep and the daily vitals) begin around 18-19 September 2026, which the normal sync already covers.

**Caveats.** Windows were sampled, not exhaustively scanned, so a short isolated gap between samples could in principle hide older records; the refinement around the first hit found none. If the account later gains older data (e.g. a phone source is linked), update `EARLIEST_AVAILABLE` in `backend/app/sync/history_import.py`.

## API limits observed

- Requests are paged at 1000 points; heart-rate and steps at 1-minute resolution are the heavy types.
- Steps, heart rate, distance, active energy and active zone minutes are fetched as per-minute summaries (`dataPoints:rollUp`, 60-second windows, 10,000 per page). For steps, Google merges sources per minute: the Fitbit's count where it recorded the minute, otherwise the phone's; every steps summary row is stored as source FITBIT, and a later raw fetch of the same minute replaces it (checked live 2026-12-13, [requirements-steps-summaries.md](../requirements/requirements-steps-summaries.md)).
- **Raw list paging drops records for steps and distance** (found 2026-12-13): a `steps` or `distance` list that spans more than one page returns fewer records than the same range fetched in single-page pieces, with no duplicates and no error. Heart-rate samples, active energy, zone minutes, time in zone and rollUp summaries page correctly. Fixed by backlog item 9: the sync uses rollUp for both.
- No 429 responses occurred at this volume. The client's existing backoff (`Retry-After`, up to 5 attempts) applies to the import as well.
- Filters must stay within each type's rules (sleep filters on `civil_end_time`, exercise on `civil_start_time`); the import reuses the same fetch methods, so it inherits them.
- No limit on how far back a request may start was hit: windows at -730 and -1100 days return normally (empty).

## How the import works

- `POST /api/sync/history-import` starts it as a background task (409 if already running, or not signed in). `GET /api/sync/history-import` returns per-type progress.
- For each type it walks from the day after that type's earliest stored record back to the earliest date in the table above, in `sync_chunk_days` chunks aligned to local midnights, using the same fetch and idempotent store functions as the sync. Types with nothing older are marked done without any requests.
- Progress is stored per type in `history_import_state` (`status`, `oldest_fetched`, `earliest_available`, `updated_at`, `error`), committed with each chunk, so an interrupted or failed import resumes from the last stored chunk. One type failing does not stop the others.
- The incremental sync cursor (`sync_state`) is never moved. `sync_backfill_days` stays the default for first runs.
- Baselines, recovery and trends are computed from the stored tables on every request, and the steps store recomputes `daily_summary.steps` per chunk, so no separate recompute step is needed once the import finishes.

## Takeout import

**0.12.0 brings a new importer for the current CSV export:** see [takeout-import.md](takeout-import.md). The note below is about the old one.

### The old importer (removed in 0.11.1)

The 0.7.0 Takeout importer was removed in 0.11.1. It read Fitbit's old export format, and Google Health's current export (CSV files under `Takeout/Google Health/`) uses a different one, so it imported nothing. A real export checked on 2026-12-13 held nothing older than the API's data, and the overnight HRV readings it was wanted for come from the API too. See [requirements-release-0.11.1.md](../requirements/requirements-release-0.11.1.md).
