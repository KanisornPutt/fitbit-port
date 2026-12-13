# FitBit Port — Requirements: fetching older steps as per-minute summaries

_Status: **APPROVED 2026-12-13** as recommended (D1–D4) and **BUILT 2026-12-13** on branch `steps-summaries` (off `release-0.11`). No release picked yet. · Backlog item 4._

## Problem

0.8.2 fetches older heart rate, distance, energy and zone minutes as Google's per-minute summaries (`dataPoints:rollUp`, 60-second windows). Steps still come in raw: every Fitbit minute plus every phone interval, 1,000 records per page. Steps are the biggest share of a History fetch.

Steps were left raw because one thing hadn't been checked. The app keeps Fitbit steps and phone steps (Apple Health) apart, because they overlap in time. Would Google's summary add the two together?

## What the check found (live, read-only, 2026-12-13, two days)

| Day checked | Summary total vs Fitbit-only (raw) | Summary vs Fitbit + phone added together | Minutes where summary ≠ Fitbit |
|---|---|---|---|---|
| Day A | +0.6% | about −40% | 5 |
| Day B | +0.1% | about −20% | 2 |

- **Google doesn't add the two sources together.** For a minute the Fitbit recorded, the summary gives the Fitbit's count. For a minute the Fitbit missed, it uses the phone's count. In all 7 differing minutes, the Fitbit had nothing and a short phone interval started in that minute.
- **That's the same rule the app already uses** for daily totals (`daily_steps_from_intervals`: the wearable when it has that minute, otherwise the phone). One small difference: when a phone interval spans several minutes, the app spreads its steps evenly across them, while Google seems to put them all in the first minute. On the days checked, that changes daily totals by under 0.1%.
- **Zero minutes are kept.** The summary returns minutes with 0 steps, the same as the Fitbit's raw stream does while you wear it. Sitting time needs those minutes to tell "worn and still" apart from "not worn".
- **The summary can't be limited to one source.** A `dataSourceFamily` filter is refused (400 "Data family is missing or is not supported"). So the few phone-only minutes come mixed in.
- **Speed (estimate):** about 1,200 summary minutes per day, 10,000 per page, means about 11 requests per 90 days. Raw steps take one record per worn Fitbit minute plus the phone intervals, so 1,400+ a day at 1,000 per page, which is 130+ requests for the same span. The Checks below measure the real numbers.

## Decisions

- **D1 — Where summaries are used.** _(Superseded 2026-12-13 by D1 of [requirements-steps-distance-fix.md](requirements-steps-distance-fix.md): the sync uses summaries too.)_ _Recommended:_ **History fetch only** (`history_import.ROLLUP`), the same as the other four types. The 30-minute sync and the look-back gap fetch keep raw steps, so recent days still keep phone and Fitbit apart exactly. _Alternative:_ the gap fetch too. Not recommended: gaps are usually recent days you look at.
- **D2 — How summary rows are stored.** _Recommended:_ in `steps_intervals` as **source `FITBIT`**, one row per minute (start, start + 60 s, count), with zero minutes kept. If a later raw fetch covers the same minute, it overwrites the summary row (same `start_time, source` key), so nothing is counted twice. The cost: a few phone-only minutes a day (7 in 2 days checked) are labelled as Fitbit minutes on old days. _Alternative:_ a new source `SUMMARY`. Not recommended: a later raw fetch would add a second row for the same minute, and both would count as wearable, so steps would be counted twice.
- **D3 — Mark them as summaries?** _Recommended:_ **no.** Heart-rate summaries are marked (`last_s = 60`) because they lose the reading count, which matters for merging. A steps summary minute holds the same number as a raw Fitbit minute, so nothing needs to know the difference. _Alternative:_ add a column. Not worth a migration.
- **D4 — Days already stored.** _Recommended:_ **leave them as they are.** Only new History fetches use summaries. No re-fetch, no migration, no backup needed.

## Requirements

- **RS-01 (backend) — Client.** `HealthApiClient.get_steps_rollup(start, end)` returns `get_steps`-shaped records (`start`, `end`, `count`, `source="FITBIT"`) from `_minute_rollup("steps", …)`, keeping zero minutes. Steps use the default 90-day chunk.
- **RS-02 (backend) — History fetch.** Add `"steps": ("get_steps_rollup", store.upsert_steps)` to `history_import.ROLLUP`. Everything after the fetch (daily totals, sitting time, dropping old minute detail by retention) works unchanged.
- **RS-03 (tests).** Unit tests with recorded-shape fixtures (generic numbers, no real data): zero minutes kept, records map to FITBIT, a later raw upsert of the same minute replaces the summary row, the daily total equals the minute sum. A History-import test that steps go through the summary path.
- **RS-04 (docs).** Update `docs/guides/history-import.md` and the backlog: steps now use summaries too, with the finding above.

## Checks

- [ ] `make check` passes.
- [ ] On a copy of the database (never the real one): run a History fetch for one old week both ways (raw and summary) and compare daily steps and sitting minutes. Expected: steps within 0.5%, sitting minutes within a few minutes a day.
- [ ] Time both fetches for the same span and note the request counts.

## Out of scope

- Using summaries in the 30-minute sync or the gap fetch (D1).
- Re-fetching days already stored (D4).
- Overnight HRV from Takeout (RH-05, backlog item 1): still waiting for your export.

## Build log

- **2026-12-13, built on `steps-summaries`.** RS-01 `get_steps_rollup` in `health_api/client.py`; RS-02 steps added to `history_import.ROLLUP`; RS-03 tests in `test_rollup_history.py` (zero minutes kept as FITBIT, a raw upsert replaces the summary row, daily total) and `test_history_import.py` (steps go through rollUp); RS-04 `docs/guides/history-import.md` and the backlog.
- **Check on database copies (one week, never the real database):** the summary path took **1 request in about 2 s**; the raw path took 6 requests in about 10 s.
- **The raw-vs-summary comparison found a different bug.** The two disagreed by up to 85% on a day. The summary was right. The raw list fetch drops records whenever a range needs more than one page: a week fetched in one go returned about 40% fewer step records than the same days fetched one page each, with no duplicates and no error. Against the complete Fitbit counts the summary is about +1% for the week (phone minutes the Fitbit missed), as expected. Rollup paging is correct (the same minutes over 10 pages of 1,000 or 1 page of 10,000). Heart-rate samples page correctly; distance loses records too (about 12% in a day). Real database: **24 of the last 60 days store steps more than 5% too low** (about 9% overall; worst days about half). Logged as backlog item 9, not fixed here.
