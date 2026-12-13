# FitBit Port — Requirements: release 0.11.1 (remove the old Takeout importer)

_Status: **APPROVED 2026-12-13** as recommended (D-A1–D-A3). Release 0.11.1 (your call, 2026-12-13), built on branch `release-0.11.1`; no release yet. · Backlog item 1. RH-05 (overnight HRV) is in its own doc: [requirements-rh05-overnight-hrv.md](requirements-rh05-overnight-hrv.md)._

## Background

Your Google Takeout export arrived on 2026-12-13 and was checked read-only. Nothing was imported. Three findings drive this release:

1. **The importer can't read it.** The 0.7.0 importer (R7-03) was built from Fitbit's old export format (`Takeout/Fitbit/…`, `sleep-*.json`, `steps-*.json`) and tested on made-up files in that format. It shipped marked untested. Since the move to Google Health, Takeout exports CSVs under `Takeout/Google Health/…` (for example `Physical Activity_GoogleData/Steps/steps_YYYY-MM-DD.csv` with `timestamp, steps, data source`). The importer recognises none of the export's 628 files, so an import writes nothing.
2. **The export holds nothing the API doesn't.** Your Fitbit's data in the export starts on the same day as the API's data, and the app already has every day since then. Only calories from another app go further back.
3. **The overnight HRV detail RH-05 needs comes from the API too.** The API's `heart-rate-variability` samples are the same 5-minute overnight RMSSD readings as the export's `Heart Rate Variability` files. 4 nights compared: every timestamp and value matched. The app's client has `get_heart_rate_variability`, but no sync job calls it.

Your real database has nothing from the importer: its three tables are empty and no sleep session or workout came from it.

## Decisions
- **D-A1 — Remove it or rewrite it for the new format.** _Recommended:_ **remove it entirely.** There's nothing for it to import for this account, and the API covers the same data. A rewrite means new file matching and column readers for about 15 CSV types, written against one real export. _Alternative:_ rewrite it for the Google Health CSV format. Only worth it if an account ever has Fitbit history older than the API's data. If that happens, the real export is the starting point this time, not a documented format.
- **D-A2 — Its database tables.** _Recommended:_ **drop them** (`takeout_import_state`, `takeout_files_done`, `takeout_imported_dates`) with `DROP TABLE IF EXISTS` at start-up. They're empty on your database. Rows the importer could have written (`takeout-` sleep and workout ids, minute rows) aren't touched; there are none. _Alternative:_ leave the empty tables. Harmless, but dead schema.
- **D-A3 — Past docs.** _Recommended:_ **delete the Takeout guide**, and leave a short line in the History import guide saying the importer was removed in 0.11.1 and why. Release notes and old requirements docs stay as written, since they're history.

### Requirements

- **RA-01 (backend).** Delete `app/sync/takeout/` and `app/api/takeout.py`, the router in `main.py`, the `takeout-zip` / `takeout-folder` file pickers in `backup_folder.py`, and the Takeout mentions in `retention.py` and `history_import.py` comments. Drop the tables (D-A2).
- **RA-02 (frontend).** Delete `TakeoutImportSection` and its test, and remove it from the History card.
- **RA-03 (tests).** Delete `test_takeout_import.py`, the Takeout tests in `test_retention.py` and `test_backup_folder.py`, and `tests/fixtures/takeout/`. `test_cross_site_guard.py` uses the Takeout endpoint as its example write: move it to another POST endpoint so the guard keeps its tests.
- **RA-04 (docs).** Delete `docs/guides/takeout-import.md`. Update `README.md`, `docs/README.md`, the History import guide (D-A3), the backlog (item 1) and CHANGELOG ("Removed: the Fitbit Takeout importer, which couldn't read Google Health's current export").

## Checks

- [ ] `make check` passes.
- [ ] The app starts on a copy of the real database, the three tables are gone, and Settings → History has no Takeout section. `grep -ri takeout backend/app frontend/src` finds nothing.
- [ ] UI check (`ui-check.js`) on Settings at 375, 1512 and 1920, light and dark.

## Out of scope

- A new importer for the Google Health CSV format (D-A1).

## Build log

- **2026-12-13, built on `release-0.11.1`.** RA-01–RA-04 as specified (83c161c). The cross-site guard tests now use `POST /sync/history/stop` and `GET /sync/history`. On a copy of the real database, start-up drops the three tables and leaves everything else. `grep -ri takeout backend/app frontend/src` finds only the `DROP TABLE` lines and their comment.

