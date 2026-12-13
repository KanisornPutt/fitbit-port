# FitBit Port — Requirements: release 0.11.1

_Status: **DRAFT 2026-12-13**, waiting for your approval. Part A (removing the old Takeout importer) is assigned to 0.11.1 (your call, 2026-12-13). Part B (RH-05, overnight HRV) has its release as a decision (D-B7). Built after 0.11.0 is released. · Backlog item 1._

## Background

Your Google Takeout export arrived on 2026-12-13 and was checked read-only. Nothing was imported. Three findings drive this release:

1. **The importer can't read it.** The 0.7.0 importer (R7-03) was built from Fitbit's old export format (`Takeout/Fitbit/…`, `sleep-*.json`, `steps-*.json`) and tested on made-up files in that format. It shipped marked untested. Since the move to Google Health, Takeout exports CSVs under `Takeout/Google Health/…` (for example `Physical Activity_GoogleData/Steps/steps_YYYY-MM-DD.csv` with `timestamp, steps, data source`). The importer recognises none of the export's 628 files, so an import writes nothing.
2. **The export holds nothing the API doesn't.** Your Fitbit's data in the export starts on the same day as the API's data, and the app already has every day since then. Only calories from another app go further back.
3. **The overnight HRV detail RH-05 needs comes from the API too.** The API's `heart-rate-variability` samples are the same 5-minute overnight RMSSD readings as the export's `Heart Rate Variability` files. 4 nights compared: every timestamp and value matched. The app's client has `get_heart_rate_variability`, but no sync job calls it.

Your real database has nothing from the importer: its three tables are empty and no sleep session or workout came from it.

## Part A — Remove the old Takeout importer

### Decisions

- **D-A1 — Remove it or rewrite it for the new format.** _Recommended:_ **remove it entirely.** There's nothing for it to import for this account, and the API covers the same data. A rewrite means new file matching and column readers for about 15 CSV types, written against one real export. _Alternative:_ rewrite it for the Google Health CSV format. Only worth it if an account ever has Fitbit history older than the API's data. If that happens, the real export is the starting point this time, not a documented format.
- **D-A2 — Its database tables.** _Recommended:_ **drop them** (`takeout_import_state`, `takeout_files_done`, `takeout_imported_dates`) with `DROP TABLE IF EXISTS` at start-up. They're empty on your database. Rows the importer could have written (`takeout-` sleep and workout ids, minute rows) aren't touched; there are none. _Alternative:_ leave the empty tables. Harmless, but dead schema.
- **D-A3 — Past docs.** _Recommended:_ **delete the Takeout guide**, and leave a short line in the History import guide saying the importer was removed in 0.11.1 and why. Release notes and old requirements docs stay as written, since they're history.

### Requirements

- **RA-01 (backend).** Delete `app/sync/takeout/` and `app/api/takeout.py`, the router in `main.py`, the `takeout-zip` / `takeout-folder` file pickers in `backup_folder.py`, and the Takeout mentions in `retention.py` and `history_import.py` comments. Drop the tables (D-A2).
- **RA-02 (frontend).** Delete `TakeoutImportSection` and its test, and remove it from the History card.
- **RA-03 (tests).** Delete `test_takeout_import.py`, the Takeout tests in `test_retention.py` and `test_backup_folder.py`, and `tests/fixtures/takeout/`. `test_cross_site_guard.py` uses the Takeout endpoint as its example write: move it to another POST endpoint so the guard keeps its tests.
- **RA-04 (docs).** Delete `docs/guides/takeout-import.md`. Update `README.md`, `docs/README.md`, the History import guide (D-A3), the backlog (item 1) and CHANGELOG ("Removed: the Fitbit Takeout importer, which couldn't read Google Health's current export").

## Part B — Overnight HRV detail (RH-05)

The original RH-05 ([requirements-hrv.md](requirements-hrv.md)): import a nightly **coverage** figure; nights with low coverage are marked "low-quality reading" and left out of the score's HRV part and the trend; optionally an overnight HRV curve on the Sleep page.

### What the data shows (read-only, 2026-12-13, 85 nights)

- Readings come every 5 minutes during sleep (95% of gaps are 5 minutes; longer gaps are missed readings). 99% of them fall inside the night's main sleep session.
- There's no coverage value in the data, and the standard-deviation field is always 0. Coverage can be worked out: **readings × 5 minutes ÷ time asleep**, capped at 100%.
- Coverage is high on almost every night: median 97%, 9 in 10 nights above 83%. **4 of 85 nights are below 30%**; 3 of those have no nightly HRV value at all, so they're already left out today. Only **1 night** has a nightly value built on low coverage.
- Google's nightly HRV value is the average of these readings (within ±4% on 8 in 10 nights).

So the coverage filter would change about one night so far. Most of RH-05's visible value is the overnight curve.

### Decisions

- **D-B1 — Source.** _Recommended:_ **the API, synced like any other type.** No Takeout needed, and it stays current.
- **D-B2 — Storage.** _Recommended:_ a new table `hrv_samples (time TEXT PRIMARY KEY, rmssd_ms REAL)`, about 75 rows a night. A sync job `heart-rate-variability` with the usual short look-back (like heart rate), included in History fetch. **Kept forever**, outside the minute-detail cutoff: it's tiny, and old nights keep their quality flag.
- **D-B3 — Coverage.** _Recommended:_ worked out on request, not stored: readings inside the night's main sleep session × 5 minutes ÷ that night's time asleep (the 0.9.1 figure), capped at 100%. A night with no samples at all has **unknown** coverage and is treated as today: its nightly value is used. That covers nights before samples were synced.
- **D-B4 — Low-quality threshold.** _Recommended:_ **below 50%** is "low-quality reading". It sits in the clear gap between the low nights and the rest. Flagged nights are left out of everything built on nightly HRV: the recovery score's HRV part, the 7-day trend, the normal range, steadiness, and the HRV findings in Insights. That's one filter on the nightly HRV series, which all of them read. _Alternative:_ 40% or 60%; on your data each changes at most one night.
- **D-B5 — Where it shows.** _Recommended:_ when last night is flagged, Today's recovery card and Vitals show a short note, "HRV reading covered only part of the night, so it's left out", with the coverage in a tooltip. The coach's `get_day` gets `hrv_coverage` and `hrv_low_quality`.
- **D-B6 — Overnight HRV curve on the Sleep page.** _Recommended:_ **yes**, for the selected night: the 5-minute readings across the night, the night's average as a line, and gaps left as gaps. The design is picked from 2–3 clickable mockups with your real data, as usual, before it's built. _Alternative:_ skip the curve and ship the filter only.
- **D-B7 — Which release.** _Recommended:_ **0.11.1 with Part A.** It's small, and it finishes RH-05 from 0.9. _Alternative:_ 0.12.0, if you'd rather keep 0.11.1 to removal only.

### Requirements

- **RB-01 (backend) — Sync.** Table `hrv_samples`; a `heart-rate-variability` sync job using `get_heart_rate_variability`, intraday look-back; History fetch includes it. Before building, check that this list pages correctly over several pages: steps and distance didn't (backlog item 9), but heart-rate samples, the closest type, did.
- **RB-02 (backend) — Coverage and quality.** `hrv.night_coverage(conn, night)` and a low-quality filter applied where `heart_rate_variability_ms` is read for the score, trend, range, steadiness and Insights (D-B4). Threshold in `metrics/config.yaml`.
- **RB-03 (backend) — API.** `/api/sleep` night detail gets `hrv_samples` (time, ms) and `hrv_coverage`; `/api/summary` and `/api/vitals` get `hrv_low_quality` for last night; coach `get_day` gets both fields.
- **RB-04 (frontend).** The note on Today and Vitals (D-B5); the overnight curve on the Sleep page (D-B6) after the mockup choice.
- **RB-05 (tests).** Coverage maths (no samples, partial, over 100% capped, readings outside the session ignored); flagged nights left out of the score, trend and Insights; the sync job and History fetch; the frontend note and curve. Generic fixture numbers only.
- **RB-06 (docs).** Backlog item 1 closed, `requirements-hrv.md` RH-05 pointing here, CHANGELOG.

## Checks

- [ ] `make check` passes.
- [ ] Part A: the app starts on a copy of the real database, the three tables are gone, and Settings → History has no Takeout section. `grep -ri takeout backend/app frontend/src` finds nothing.
- [ ] Part B: on a copy of the real database, run History fetch for HRV samples, then compare coverage per night with this doc's figures and confirm only the expected night is flagged.
- [ ] UI check (`ui-check.js`) on Settings, Today, Vitals and Sleep at 375, 1512 and 1920, light and dark.

## Out of scope

- A new importer for the Google Health CSV format (D-A1).
- Anything else from the export: it holds nothing the API doesn't give.
