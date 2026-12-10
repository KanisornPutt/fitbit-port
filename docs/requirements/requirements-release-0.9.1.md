# FitBit Port — Release 0.9.1 Requirements: one sleep figure

_Status: **APPROVED 2026-12-10**, D1–D4 as recommended. Building on `release-0.9.1`. · Replaces the backlog item "Sleep: the Sleep page counts time in bed, the coach counts time asleep"._

## Problem

The app has two figures for a night's sleep:
- **Time in bed** (`duration_minutes`): from bedtime to wake time, including time awake in the middle.
- **Time asleep** (`asleep_minutes`): the same span without the AWAKE stages.

Different parts of the app use different figures, so the same night can show two different lengths. In practice the gap averages about 15 minutes a night and can reach about an hour on a broken night.

| Where | Uses today |
|---|---|
| Sleep page: 7- and 28-day averages, headline, goal bar, sleep debt (`/api/sleep`) | in bed |
| Sleep page: week chart, Recent sessions, calendar | in bed |
| Sleep page: selected night (`NightDetail`), "Night by night" | both / asleep |
| Today: "Last night" bar and its "short of goal" | in bed |
| Recovery score, sleep part (`metrics/service.py`) | in bed |
| Sleep goal progress (`metrics/goals.py`): Goals page, Today, coach `get_goals` | in bed |
| Coach `get_day`, `get_metric_trend`, insights "short sleep" factor | asleep |

So the coach can say "6h 40m asleep" while the page says 7h, and the coach's goal check uses a third mix.

## Decisions

- **D1 — Which figure is "your sleep".** _Recommended:_ **time asleep** everywhere a night is summed up, compared with a goal, or fed into a score. Time in bed is shown as a second figure where it already appears (selected night, Today's "Last night" detail). _Alternative:_ time in bed everywhere. It's simpler, but it counts time lying awake as sleep and disagrees with what Fitbit and Google show.
- **D2 — Nights without stages** (some older nights, short naps). _Recommended:_ fall back to time in bed, as the selected night already does. A night is never dropped or counted as 0.
- **D3 — The sleep goal.** _Recommended:_ keep your goal value as it is (no migration) and measure it against time asleep. Because time asleep is shorter, a few more nights will fall short. The goal's label says "asleep" so this is clear. _Alternative:_ lower the stored goal by your average gap once. Not recommended, because it changes a number you set.
- **D4 — Recovery score.** _Recommended:_ the sleep part also uses time asleep. Baselines are worked out from stored data on every request, so past scores change slightly and consistently. Nothing is stored or migrated.

## Requirements

- **R91-01 (backend)** One helper picks a night's figure: `night_sleep_minutes(session)` = time asleep if the night has stages, else time in bed (D2). It lives in `app/metrics/sleep.py`. `sleep_minutes_by_night`, the recovery sleep input, sleep goal progress, `/api/sleep` averages and sleep debt, and the coach's own helpers all use it.
- **R91-02 (API)** `/api/sleep` renames `avg_duration_minutes_7d/28d` to `avg_asleep_minutes_7d/28d` so the name says what it is. Per-session `duration_minutes`, `asleep_minutes` and `time_in_bed_minutes` stay as they are. `/api/summary`'s sleep entry keeps all three fields.
- **R91-03 (Sleep page)** Averages, the headline, the goal bar, the week chart, Recent sessions and the calendar show time asleep (D2 fallback). Labels and tooltips say "asleep". Naps in the week chart use the same rule.
- **R91-04 (Today)** The "Last night" bar, its goal comparison and "N short" use time asleep. The detail rows keep both "In bed" and "Asleep".
- **R91-05 (Goals)** Sleep goal progress (Goals page, Today, the coach's `get_goals`) is measured on time asleep (D3). The sleep goal card says "asleep".
- **R91-06 (Recovery)** The recovery sleep sub-score uses time asleep (D4).
- **R91-07 (Coach)** Remove the "the page counts time in bed" workaround wording from the page-notes prompt (5be4d35), since the page and the tools now agree. Keep the rule that notes never dispute the page's figures.

## Acceptance

- [ ] For one night, the Sleep page, Today, the Goals page and the coach's `get_day` / `get_goals` give the same "asleep" figure.
- [ ] A night with no stages shows its time in bed everywhere, not a dash or 0.
- [ ] The selected night and Today's detail still show both "In bed" and "Asleep".
- [ ] Tests cover the helper (stages, no stages, all AWAKE), `/api/sleep` averages and debt, goal progress and the recovery input on a night with a long AWAKE stretch.
- [ ] `make check` passes. The Sleep page, Today and Goals are checked with `ui-check.js` at 375, 1512 and 1920, light and dark.
- [ ] Release: version 0.9.1, a CHANGELOG entry, `docs/releases/v0.9.1.md`. Push and tag only when you say so.

## Out of scope

Takeout import and RH-05 (waiting for the export), motion, and changing how stages are read from Google.

## Build log

- **2026-12-10, built on `release-0.9.1`.** R91-01..07 as specified. Backend: `night_sleep_minutes` in `metrics/sleep.py`, used by `sleep_minutes_by_night` (so recovery and goal progress follow), `/api/sleep` (renamed `avg_asleep_minutes_7d/28d`, debt), `_night_details` and the coach's `_asleep_hours_by_night`, which now keeps nights without stages instead of dropping them. Frontend: `nightMinutes` in `sleepModel.ts`, used by the Sleep page, Today (story headline, recovery hint, Last night: "Asleep" is now the big figure, "In bed" second) and the Goals sleep card ("Measured on time asleep").
- **Extra change:** Recent sessions lost its dashed goal line. Its bars are time in bed, so a goal line on them would contradict the asleep figure beside them. The week chart carries the goal.
- **Checks:** `make check` passes (673 backend, 492 frontend). `ui-check.js` on Sleep and Today at 375, 1512 and 1920, light and dark: clean. Goals at 1920 flags one small tap target on the steps goal's "Daily target" field, which this change didn't touch. Demo data: one night reads 7h 9m asleep in `/api/sleep`, `/api/summary`, the coach's `get_day` and Today.
- **Not yet:** version bump, CHANGELOG, `docs/releases/v0.9.1.md`. The running service (:8000) still serves the old code until it's restarted.
