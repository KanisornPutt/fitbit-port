# FitBit Port — Requirements: import a Google Health Takeout export

_Status: **APPROVED 2026-12-13** as recommended (D-T1–D-T10, RT-01–RT-09). Building on `release-0.12`. Ships in **0.12.0** with the account switch ([requirements-account-switch.md](requirements-account-switch.md)) and backup restore ([requirements-backup-restore.md](requirements-backup-restore.md)). Backlog item 10. It carries out RA-10 of the account-switch doc._

## Why, and what it adds for you today

The 0.7.0 importer read Fitbit's old JSON export. It was removed in 0.11.1 because it recognised none of the files in Google Health's current CSV export (background: [requirements-release-0.11.1.md](requirements-release-0.11.1.md)). This one is specified from **your real export** (read in place on 2026-12-13, never unpacked or copied, never committed), not from documentation.

**What it adds for this account today: nothing.**
- For every data type the app stores, your export starts on or after the first day already in your database. The one exception is a single sleep from one day earlier.
- The importer is worth having for an account whose Fitbit history is older than the API's reach, and for rebuilding after a wipe when no backup is at hand.
- You assigned it to 0.12.0, so it's specified in full. D-T8 makes the "nothing new" case a clear answer rather than an empty import.

## What the real export looks like (findings, 2026-12-13)

Counts and shapes only. No values were printed.

- **Layout.** One `.zip` of 628 files under `Takeout/Google Health/`. The health data is in `Physical Activity_GoogleData/<Type>/<type>_YYYY-MM-DD.csv` (one file per month or per day, depending on the type) and `Health Fitness Data_GoogleData/User*_YYYY-MM-DD.csv`. Every type has a `readme.txt` beside it.
- **Timestamps are UTC** (`2026-…T…Z`). Sleep and exercise rows carry their own `utc_offset`. Daily totals have to be summed by **local** day (the app's `TIMEZONE`).
- **Several data sources in one file.** Steps, distance and active energy each mix the watch with phone sources ("Phone Health Connect", "Phone Health Kit") and sometimes "Google Health App". **Summing every source double-counts.** On the 86 days both hold:

  | Daily step totals compared with the API | Days within 5% |
  |---|---|
  | all sources, UTC days | 3 of 86 |
  | all sources, local days | 1 of 86 |
  | **watch only, local days** | **84 of 86** |
  | phone only, local days | 2 of 86 |

- **Sleep and workout IDs are the API's IDs.** All 93 sleeps in your database appear in the export under the same `sleep_id`, and so do 199 of its 210 exercises (`exercise_id`). That makes a far stronger account check than comparing totals (D-T2), and a clean way to skip what's already stored.
- **The export keeps old versions of sleeps.** It has 179 sleep rows against your 93. Of the 86 extra, 85 overlap a sleep you already have that was updated later: they're superseded versions. The last one comes from a day before your database starts. The importer must keep **only the newest version** of overlapping sleeps (D-T5).
- **Heart rate comes every few seconds**: about 3 million rows over 87 days. The app stores one value per minute (`heart_rate_minutes`), so it's averaged per minute.
- **Account ID.** `User Profile_GoogleData/user_profile.csv` → `encoded_fitbit_id` equals the API's `legacyUserId` (checked in the account-switch work).
- **Sensitive files the importer must never open:** `Coarse Physical Location`, `Semantic Location Context`, `Weather Forecast`, `Social_GoogleData`, `SURVEYS_GoogleData`, `Device Events`, and every profile field except the ID.

## What we're building

On the **History** card in Settings, an **Import from Google Takeout** section. You choose the `.zip` (or the extracted folder). The app checks whose export it is and shows what it would add, then imports it in the background with a progress bar. It **only fills gaps**: anything the database already holds from Google's API is left as it is.

## Decisions

- **D-T1 — Input.** _Recommended:_ the `.zip` exactly as downloaded, read in place and streamed file by file (never unpacked to disk), or an already extracted folder. Takeout splits large exports into parts (`…-1-001.zip`, `…-2-002.zip`), so you can choose several parts at once; they're read as one export. Chosen with the native picker, as before. If you choose a FitBit Port backup (`.db.gz`) by mistake, the message points to **Restore…** on the Backups card.
- **D-T2 — Whose export is it (RA-10, with a stronger data check).** _Recommended:_ check in this order, before anything is written:
  1. **ID.** `encoded_fitbit_id` vs the saved `account_legacy_user_id`. Equal → go ahead. Different → refuse with the D-04 message and **Go to Wipe data**.
  2. **Shared IDs**, when there's no ID to compare (no profile file, or the account has no `legacyUserId`). Look at sleep and exercise IDs inside the dates both hold. If at least 5 records overlap in time and at least 80% of their IDs match, go ahead. If records overlap in time but no IDs match, refuse.
  3. **Daily steps** (watch source, local days), when there are too few sleeps and workouts: go ahead if at least 80% of the shared days are within 5%, otherwise refuse.
  4. **Nothing to compare** (empty database after a wipe, or the export only covers dates the database doesn't): ask once, "Is this export from the account connected now?", as RA-10 step 3 says.

  _Alternative:_ RA-10 as written (steps 1, 3 and 4). The shared-ID check was added because the real export showed IDs are shared.
- **D-T3 — When the export and the database disagree.** _Recommended:_ **the database wins.** The export only adds:
  - minute and interval rows for minutes not yet stored;
  - sleeps and workouts whose ID isn't stored (and, for sleeps, which don't overlap a stored sleep);
  - daily rows for dates with no row yet.

  Rows are filtered **before** the existing `store.upsert_*` functions are called, because those overwrite on conflict. This way the API-shaped rows and the daily recomputes are reused rather than written twice. Reason: every page and figure has been checked against the API's numbers, and the API's later processing (re-scored sleeps, corrected steps) is newer than the export's copy. _Alternative:_ the export wins. That would replace checked figures with less-processed ones.
- **D-T4 — Which data types.** _Recommended:_ the types the app already stores, mapped to the existing store functions:

  | Export | Stored as |
  |---|---|
  | `Steps`, `Distance` | `steps_intervals`, `distance_intervals` → daily totals |
  | `Active Energy Burned` | `active_energy_intervals` → daily total |
  | `Calories` | daily total calories |
  | `Active Zone Minutes`, `Time In Heart Rate Zone` | `azm_intervals`, daily zone minutes |
  | `Heart Rate` | `heart_rate_minutes` (per-minute average) |
  | `Heart Rate Variability` | `hrv_samples` (RMSSD) |
  | `Daily Heart Rate Variability`, `Daily Resting Heart Rate`, `Daily Oxygen Saturation`, `Daily Respiratory Rate`, `Daily Sleep Temperature Derivations` | the matching daily vitals |
  | `UserSleeps` + `UserSleepStages` | `sleep_sessions`, shaped like the API's sleep payload, then `sleep_nightly` as usual |
  | `UserExercises` | `workouts`, shaped like the API's payload |

  **Not imported:**
  - the sensitive files listed above;
  - Google's own sleep scores and readiness (the app computes its own);
  - body temperature samples, floors, swim, live pace, micro motion, moods, weight and height (the app doesn't store these, or gets them from the API's profile).

  Adding one later is one mapping entry.
- **D-T5 — Cleaning rules from the findings.** _Recommended:_
  - **Sources:** one fixed list in code. Phone sources are skipped. For each type, the build confirms on the real export that the remaining source(s) match the API's daily figures on at least 90% of shared days, and records the result in the build log. Steps and distance use the watch. Active energy and calories are mostly "Google Health App", so that one has to be confirmed in the build.
  - **Time:** UTC → the app's `TIMEZONE` before anything is grouped by day.
  - **Sleeps:** group overlapping sleeps and keep the one with the latest `sleep_last_updated`. A stored sleep always wins over its group (D-T3).
  - **Heart rate:** average per minute, rounded as the API sync does.
- **D-T6 — Minute detail you've freed.** _Recommended:_ respect the minute-detail cutoff. For dates before it, the daily totals are built from the export's minutes, and then the minute rows are dropped (`retention.derive_and_drop_days`, as History fetch already does). An import never quietly undoes **Free up**.
- **D-T7 — How it runs.** _Recommended:_ a background job like History fetch:
  - a progress bar (files done out of total, and the current type);
  - a **Stop** button;
  - one transaction per file.

  Every write is "add if missing", so running it again after a stop or a crash simply carries on with no "files done" table. It runs inside the shared maintenance pause (RB-01), so the scheduled sync doesn't write at the same time. A safety backup `fitbit-before-import-<time>.db.gz` is made first and never pruned; if it fails, nothing is imported.
- **D-T8 — Preview before importing.** _Recommended:_ after the account check, show what the import would add, per type: the date range in the export, and how many days, sleeps and workouts are new. If nothing is new (your case today), say "This export has nothing the app doesn't already have" and offer no Import button.
- **D-T9 — Privacy.** _Recommended:_
  - Only the files in D-T4 and `user_profile.csv` are opened. From the profile, only `encoded_fitbit_id` is read; it's compared and never stored.
  - The export is never copied or unpacked.
  - Log lines carry counts and file types, never values or IDs.
  - Test fixtures are invented files that copy only the real **column headers**, which aren't personal.
  - Turned off in demo mode.
- **D-T10 — One Import card for backups and Takeout?** _Recommended:_ **no; keep two entry points.** Restore lives on the Backups card and the Takeout import on the History card, and each one recognises the other's file and points to it (D-B1, D-T1). The two flows differ too much (replace everything vs fill gaps) to share one dialog. _Alternative:_ one "Import…" card that detects the file type. Neater, but it hides which of two very different things is about to happen.

## Requirements

- **RT-01 (backend) — Reader.** `app/sync/takeout/`:
  - streams CSV rows from one or more zips or a folder, by export type (D-T1);
  - checks each file's header against the expected columns, and reports an unknown header as "this export's format changed" rather than guessing;
  - never opens a file outside the D-T4 list and the profile.
- **RT-02 (backend) — Account check.** D-T2, returning `{"result": "match" | "refused" | "ask", "how": "id" | "shared_ids" | "steps" | "nothing_to_compare"}`.
- **RT-03 (backend) — Mapping and cleaning.** D-T4 and D-T5 build API-shaped records, filtered as in D-T3 and cut at the minute-detail cutoff as in D-T6. The source list and the mapping are each one table in code.
- **RT-04 (backend) — Preview.** D-T8: per-type counts of what's new, computed without writing.
- **RT-05 (backend) — Job and API.**
  - `POST /api/takeout/pick` (native picker).
  - `POST /api/takeout/check {paths}` → account check and preview.
  - `POST /api/takeout/import {paths, confirmed_owner}`.
  - `GET /api/takeout/status` (progress, last result).
  - `POST /api/takeout/stop`.

  Safety backup and maintenance pause as in D-T7. 409 in demo mode. All POSTs are under the cross-site guard.
- **RT-06 (frontend) — History card section.** Choose file(s) → check (progress) → account result (refusal with **Go to Wipe data**, or the one-time question) → preview table → Import → progress bar with Stop → done summary ("Added N days of steps, M sleeps, …"). Afterwards, stats and caches refresh.
- **RT-07 (tests).**
  - Invented fixture export built from the real headers. It includes:
    - two sources on the same minutes (phone not counted);
    - a superseded sleep (only the newest kept);
    - a sleep already stored (left alone);
    - a step row at 23:30 UTC (counted on the next local day);
    - a heart-rate run within one minute (averaged);
    - a location file (never opened, which the test proves with a reader spy).
  - Account check, every branch.
  - Database-wins rule: a stored daily total is unchanged after import.
  - Minute cutoff respected.
  - Re-running is a no-op.
  - Stop and resume.
  - Safety backup fails → nothing written.
  - Unknown header → clear error.
  - Demo refused.
  - Frontend: states and gating.

  Temp databases only.
- **RT-08 (docs).**
  - New `docs/guides/takeout-import.md`: how to request the export (Google Health only), what's imported and what's skipped, privacy.
  - The History import guide's 0.11.1 note updated.
  - README.
  - CHANGELOG.
  - Mark backlog item 10 done.
- **RT-09 (build rule).** Built and checked against the real export, read in place, as the 0.11.1 decision requires. The D-T5 source confirmation and the checks below go in the build log as counts and percentages only.

## Checks

- [ ] `make check` passes.
- [ ] Real export, **copy** of the real database:
  - [ ] the account check matches by ID;
  - [ ] the preview says nothing new (or only the one older sleep);
  - [ ] importing changes no existing row (hash every table before and after, except for the added rows).
- [ ] Real export, **empty** database (a wiped copy):
  - [ ] after the import, daily step totals are within 5% of the API's figures on at least 90% of days;
  - [ ] one sleep per night, with the API's IDs;
  - [ ] Sleep, Activity and History pages look right in the UI check.
- [ ] UI check (`ui-check.js`) on Settings → History at 375, 1512 and 1920, light and dark: each state of the section.

## Out of scope

- Fitbit's old JSON export (removed in 0.11.1 and not coming back).
- Types the app doesn't store (D-T4's "not imported" list).
- Letting the export overwrite API data (D-T3).
- Importing exports from other people or other apps (Apple Health, Garmin).

## Build log

- **2026-12-13, built on `release-0.12`** (8a26208 backend, e0a97b0 frontend, then review fixes). D-T1–D-T10 and RT-01–RT-07 as recommended. The export was read in place. A worker's first listing printed the header line of every CSV, location files included (no values). The importer itself never opens those files, and a test proves it.
- **D-T5 source rules, confirmed against the API on the real export** (percentages only; wiped copy of the real database, then import, compared with the API's daily figures):

  | Type | Rule | Days within 5% of the API |
  |---|---|---|
  | Steps | watch only | 99% |
  | Distance | watch only | 100% |
  | Active energy | **every source** (their sum is the API's figure; the app's source alone matched 16%) | 100% |
  | Calories | **per day:** the Google Health app's figure when it has the day, else other non-phone sources | 91% |
  | Active zone minutes | watch | 100% (±1 min) |

  Sleeps: the same count as stored, with the API's IDs, and never more than one main sleep per night. Heart-rate minutes, overnight HRV and daily vitals came in at the stored counts (vitals exclude Google's zone limits, which aren't mapped).
- **Review fixes:**
  - Imported sleeps get `main_sleep`/`nap` flags by the app's longest-sleep rule. Without them, an imported nap could have shown as last night on Today.
  - A workout that overlaps a stored one is skipped. On the real export, all 10 manual logs missing from the database overlapped workouts the API lists under other IDs, so importing them would have doubled the sessions.
  - The `autodetected_confirmed` flag isn't used: most workouts the API returns are marked unconfirmed.
- **Copy of the real database:** the account check matched on shared IDs (no account is saved until your next reconnect). The import added three things: today's calorie total (overwritten by the next sync), the one sleep older than the database, and one short auto-detected workout. No existing row changed.
- **Checks:** `make check` passes. UI check on Settings → History at 375, 1512 and 1920, light and dark (demo data). `POST /api/takeout/stop` is exempt from the maintenance 503, so Stop works during the import.
