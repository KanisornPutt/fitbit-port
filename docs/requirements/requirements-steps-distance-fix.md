# FitBit Port — Requirements: missing steps and double-counted distance

_Status: **APPROVED 2026-12-13** as recommended (D1–D5). · Backlog item 9, found while building item 4 ([requirements-steps-summaries.md](requirements-steps-summaries.md))._

## Problem

Two bugs make the stored steps and distance wrong. Everything built on them is wrong on the same days: Today, Activity, goals and streaks, sitting time, Insights and the coach's answers.

### Bug 1 — Google's paging drops steps and distance records

When a `steps` or `distance` list needs more than one page, Google returns fewer records than exist. There are no duplicates and no error. The last page just ends early. Checked live on 2026-12-13, read-only, for one week:

| Data type | One request, paged | Same week in 6-hour pieces (one page each) |
|---|---|---|
| steps | 6 pages, about 40% of records missing | all records |
| distance | 10 pages, about 25% missing | all records |
| active energy | 6 pages, same records | ✓ |
| time in heart-rate zone | 10 pages, same records | ✓ |
| zone minutes | 1 page, same records | ✓ |
| heart rate (1 day) | 34 pages, same records | ✓ |
| steps summary (`rollUp`) | 10 pages of 1,000, same minutes as 1 page | ✓ |

Only steps and distance are affected. They're the two types that mix the Fitbit with phone sources (Apple Health). Both sources lose records, mostly the Fitbit's.

**When the sync hits it.** The 30-minute sync re-fetches about 3 hours, which fits in one page, so normal days are fine. A window grows past one page (about 16 hours for steps) when the app catches up after the laptop was off or asleep, on the first 90-day backfill, and on look-back gap fetches. Those fetch up to 7 days per request.

**Damage in the real database** (all days with minute detail, compared with Google's per-minute summary): **34 of 85 days store steps more than 5% too low**, about 8% overall. On the worst days about half is missing.

### Bug 2 — daily distance adds the phone and the Fitbit together

`distance_intervals` has no source column. Daily distance sums every record. When the phone and the Fitbit both record the same walk, it's counted twice. Steps don't have this problem: they keep sources apart and use the Fitbit first. Over 4 hours checked live, raw records added up to about 65% more than Google's merged summary. Over all stored days, distance is **about 47% too high**, even though some days also lost records to Bug 1.

### What Google's summary gives instead

Google's per-minute summary (`rollUp`, 60-second windows) merges sources per minute. It uses the Fitbit's value where the Fitbit recorded that minute, and the phone's where it didn't. That's the rule the app already uses for daily steps. Its paging is reliable, and it includes recent minutes: today its newest minute was 1 minute behind the raw list, with the same step total. History fetch already uses it for heart rate, distance, energy, zone minutes and, since item 4, steps.

## Decisions

- **D1 — How the sync fetches steps and distance.** _Recommended:_ **the per-minute summary, in the 30-minute sync too.** That's one code path for sync and History. It fixes both bugs with no table changes, and it needs fewer requests: 90 days of steps is about 11 requests, against 130 or more pages of raw records. This replaces D1 of the steps-summaries doc ("the sync keeps raw steps"). That choice assumed raw was the exact version, and it isn't. What you lose: the phone's own records for minutes the Fitbit covered. The app ignores those for daily steps already. For sitting time, the "moving" check takes the higher of the Fitbit and phone counts per minute, so a phone walk spread over a worn, still minute can count it as moving. With the summary, a worn minute follows the Fitbit only, which is closer to what happened. Expect sitting time to shift by a few minutes a day. _Alternative:_ keep raw records, fetched in windows that fit one page (one local day, page size 5,000, split in half if a page token still comes back), and add a source column to distance with the steps rule. More code, a table migration, about 8× the requests, and it still depends on Google's list behaving.
- **D2 — Repair stored days.** _Recommended:_ **yes, re-fetch every day with minute detail** (19 Sep → today) through the summary. For each day: delete its `steps_intervals` and `distance_intervals` rows, store the summary minutes, recompute the daily totals. Deleting first is needed: otherwise the old phone distance rows stay and keep double-counting. About 85 days of minutes, 10,000 per page, so about 20 requests for both types. Days before 19 Sep have no Fitbit minute data and aren't touched.
- **D3 — When the repair runs.** _Recommended:_ **once, by itself**, on the first sync after the update, with a backup first. A flag in the database records that it's done, and it's written to the log. The History card shows a one-off line: "Steps and distance re-checked for N days." If you aren't signed in, it waits for the next sync that is. _Alternative:_ a "Re-check steps and distance" button in Settings → History. Not recommended: you'd have to know to press it, and every day stays wrong until you do.
- **D4 — Things already written from the wrong figures.** _Recommended:_ **leave them.** Past coach notes, digests and journal check-ins are kept as written. Everything the pages show (totals, goals and streaks, sitting time, Insights, baselines) is worked out from the tables on every request, so it corrects itself after the repair.
- **D5 — Which release.** _Recommended:_ **0.11.0.** It isn't released yet, and wrong steps would make the new sleep and recovery work look worse than it is. The `steps-summaries` branch (item 4) merges into `release-0.11` first. _Alternative:_ 0.11.1 straight after.

## Requirements

- **RF-01 (backend) — Sync uses summaries.** The `steps` and `distance` sync jobs fetch with `get_steps_rollup` and `get_distance_rollup`. Steps keep zero minutes and use source FITBIT. Distance drops zero minutes, as History fetch does today. The raw `get_steps` / `get_distance` methods and their tests are removed, or kept with a comment saying they mustn't be used for ranges that need more than one page. Builder's choice: removed is preferred.
- **RF-02 (backend) — Repair.** A `repair_steps_distance(conn, client)` function, run once from the sync (D3): make a backup, then for each 90-day block from the first day with minute detail to today, fetch both summaries, delete the block's rows in both tables, store, recompute daily totals, commit. On success, set a meta flag (e.g. `repair_steps_distance_v1`). On failure, don't set it: the database is unchanged block by block, and the repair tries again on the next sync. Log the start, each block, and the end with the day count. Respect the minute-detail cutoff, so days that keep totals only are left alone.
- **RF-03 (frontend) — History card note.** After the repair, the History card shows "Steps and distance re-checked for N days" once, like the existing "Just updated" note.
- **RF-04 (tests).** Sync jobs for steps and distance call the rollUp methods (a guard against going back to paged raw lists). Repair: rows replaced, phone distance rows removed, daily totals recomputed, flag set only on success, runs once, a failure partway leaves completed blocks done and retries. Generic fixture numbers only, never the real database.
- **RF-05 (docs).** Update `docs/guides/sync-performance.md` and `history-import.md`, the backlog (item 9 closed), and CHANGELOG ("steps were missing on some days and distance was double-counted; both re-checked automatically").

## Checks

- [ ] `make check` passes.
- [ ] On a copy of the real database: run the repair. Daily steps should match Google's summary within 0.5% on every day, and distance should drop to about Google's figure. List the 10 biggest changes per type.
- [ ] Sitting time before and after on the copy, per day. Expected: a shift of a few minutes on most days, larger only on days that were missing steps.
- [ ] After approval to touch real data: back up, run on the real database through the service, then check Today, Activity and Goals in the browser at 375, 1512 and 1920, light and dark.

## Out of scope

- Heart rate, energy, zone minutes and time in zone: their paging checked out correctly.
- Rewriting past coach notes or digests (D4).
- Overnight HRV from Takeout (RH-05): waits for your export.

## Build log

- **2026-12-13, built on `steps-summaries`.** RF-01: the `steps` and `distance` sync jobs call `get_steps_rollup` / `get_distance_rollup`. The raw `get_steps` / `get_distance` stay in the client with a docstring saying the sync must not use them (their tests exercise the client's retry and token code). RF-02: `app/sync/steps_distance_repair.py`, called from `sync_all` after the sleep re-fetch; flag `steps_distance_repair_v1` holds `{"days", "finished_at"}`; `python -m app.sync.steps_distance_repair` forces a run. A conftest fixture keeps it out of other sync tests (`@pytest.mark.real_repair` opts in). RF-03: History card, "On this computer" list, shown for 7 days after the run (`recentRepair`). RF-04: `test_steps_distance_repair.py` (6) and two History card tests. RF-05: CHANGELOG (Unreleased), sync-performance and history-import guides, backlog. `make check` passes (739 backend, 563 frontend).
- **Run on a copy of the real database (no backup, never the real file):** 86 days re-checked. Steps up about 9% overall; the biggest single-day changes were days that had lost about half their steps. Distance down about 32%; on the worst days it had been more than doubled. Day totals now equal Google's per-minute summary by construction.
- **Sitting time moved more than the doc expected:** a median of **about 10 minutes more a day**, and up to about an hour either way on single days, not "a few". Most of it is the expected change: worn, still minutes no longer count as moving because a phone interval spread across them. Days that got missing steps back move the other way. Worth a look in the app after the real run.
- **Run on the real database, 2026-12-13 (user's go-ahead):** service restarted on this code; the startup sync made a backup, re-checked 86 days in under a minute, and the sync finished with 16 of 16 types ok. Totals match the copy run, and all step rows are source FITBIT. Today, Activity and Goals show the new figures (coach notes written earlier keep their old numbers, D4). `ui-check.js` on Settings (History card note) at 375 and 1512 light and 1920 dark: no overflow, contrast or small-text issues. Two small labels (Birth date, Look back) and a layout shift from the "On this page" nav and Appearance card show up too; both were there before this change.
- **Independent check against the user's Takeout export (2026-12-13, read-only):** stored daily steps are a median of +0.6% above the export's Fitbit-only steps (phone minutes fill the Fitbit's gaps, as designed), and distance is within 1% of the export's Fitbit distance.
