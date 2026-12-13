# Import older Fitbit history from Google Takeout (R7-03)

> **Checked against a real export 2026-12-13: this importer does not read Google Health's current export.** Exports made after the move to Google Health contain `Takeout/Google Health/…` CSV files (for example `Physical Activity_GoogleData/Steps/steps_YYYY-MM-DD.csv` with `timestamp, steps, data source`, `Health Fitness Data_GoogleData/UserSleeps_*.csv`), not the Fitbit JSON files below. The importer recognises none of them, so an import writes nothing. For the account checked, the export starts on the same day as the API's data, so there was no older history to import anyway. See backlog item 1.

The Google Health API holds this account's device data only from 2026-09-18 (see [history-import.md](history-import.md)). Older history lives in Fitbit's own export, which you can request through Google Takeout. Settings, History import, "Import a Fitbit export (Google Takeout)" reads that export and fills the gaps.

## 1. Request the export

1. Go to takeout.google.com signed in to the Google account your Fitbit data lives in.
2. Choose "Deselect all", then tick only **Fitbit** (the entry may be called Google Health after the account migration). Pick .zip and a size that suits you.
3. Create the export. It can take hours to days; Google emails you when it is ready.
4. Download the .zip file(s) to this computer. Large exports are split into several zips; keep them in one folder.

If you still have a Fitbit login (not migrated), Fitbit's own "Data Export" page produces the same kind of files.

## 2. Where to save it, and importing

Save it anywhere **outside this repository** (for example `~/Downloads`). In Settings, History import, type the full path of the .zip, of the unzipped folder, or of a folder holding several zip parts, and press Import. The files are read in place: nothing is extracted, copied or uploaded, and the only thing written is the app's database. You can keep using the app while it runs; if it is interrupted, press Resume (finished files are skipped).

The API is `POST /api/takeout/import` with `{"path": "..."}` (optionally `"restart": true` to redo everything) and `GET /api/takeout/import` for per-type progress.

## 3. What is imported

Files are recognised by name anywhere in the tree (usually `Takeout/Fitbit/...`), so the exact folder layout does not matter.

| Data | Files recognised | Stored as |
|---|---|---|
| Sleep with stages | `sleep-*.json` (`levels.data` stages; wake, light, deep, rem, and the older asleep/restless) | `sleep_sessions` (id `takeout-<logId>`), same stage payload as the sync |
| Steps | `steps-*.json` (per minute) | `steps_intervals` (source FITBIT), day totals recomputed |
| Distance | `distance-*.json` (per minute, centimetres) | `distance_intervals` in millimetres |
| Calories | `calories-*.json` (per minute, summed per day) | `daily_summary.total_calories_kcal` |
| Resting heart rate | `resting_heart_rate-*.json` | `vitals_daily` `resting_heart_rate_bpm` (a 0 reading is ignored) |
| HRV | CSV `Daily Heart Rate Variability Summary*` (`rmssd`) | `heart_rate_variability_ms` |
| SpO2 | CSV `Daily SpO2*` (`average_value`) | `oxygen_saturation_avg_pct` |
| Breathing rate | CSV `Daily Respiratory Rate Summary*` | `respiratory_rate_breaths_per_min` |
| Skin temperature | CSV `Computed Temperature*` (`nightly_temperature`) | `skin_temp_nightly_celsius` (no baseline is stored) |
| Active zone minutes | CSV `Active Zone Minutes*` in the `Active Zone Minutes (AZM)` folder | `azm_intervals`, day totals recomputed |
| Workouts | `exercise-*.json` | `workouts` (id `takeout-<logId>`, calories, steps, distance, average heart rate) |

**Skipped on purpose:** intraday `heart_rate-*.json` (large; the app stores daily resting heart rate), minute-level SpO2, device temperature and other files the app has no use for. Files that are not recognised at all are listed in the progress panel (a count and the first few names); nothing fails because of them.

## 4. How gaps are filled

For each data type and each local date, if the app already has that data from the API, the export's rows for that date are skipped and counted as "left as is". Only dates the API has nothing for are written. Rows the import wrote itself are remembered, so running it again is safe: the same rows are written again with the same keys (no duplicates), and they are never mistaken for API data. Metrics, baselines and trends are computed from the stored tables on every request, so they include the imported history straight away.

## 5. Times and time zones

Everything is converted to the app's time zone and attributed to the local calendar day, the same way the sync does. The rules used: `MM/dd/yy HH:mm:ss` timestamps (the per-minute JSON files) are UTC; ISO timestamps without an offset (sleep, exercise, CSV) are local time; ISO timestamps with `Z` or an offset are converted. These rules follow the documented and commonly seen export format; they have not yet been checked against a real export for this account, so spot-check a few days (bedtimes, step totals) after the first import.

## 6. Privacy

The export contains your personal health data (and possibly profile, location and device details). Keep it private: do not put it in this repository, do not share it, and delete it when you no longer need it. The importer never uploads it and never copies it into the repo; test fixtures in `backend/tests/fixtures/takeout/` are synthetic.
