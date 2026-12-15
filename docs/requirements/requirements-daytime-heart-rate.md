# FitBit Port — Requirements: heart rate through the day

_Status: **DRAFT 2026-12-15**, awaiting your approval. Release **0.13.0** (your call, 2026-12-15). · Backlog item 22._

## Background

You wanted to see your heart rate across a workday, to find when you were nearly falling asleep at your desk, and the app had no way to show it.

The data is already there. Every sync stores one row per minute in `heart_rate_minutes` (min, average and max bpm), and has done since the first sync. Only two places use it today:

- the Sleep page's nap view (a per-minute curve for a nap, from 0.12.1), and
- the peak heart rate in `_queries.py`.

No page draws a day's heart rate, and the coach can't read it either: `get_day` has resting heart rate and zone minutes, but nothing from inside the day.

**What the data looks like** (checked read-only on 2026-12-15; no figures here):

1. **Coverage is nearly complete.** Most hours have a reading for every minute. Gaps are short (taking the tracker off, charging), and a gap of an hour or more is rare.
2. **A drowsy spell shows up.** On the day you asked about, your heart rate at work fell for about half an hour, to its lowest daytime level, while staying well above your sleeping level. In 5-minute averages the dip is easy to see. Per-minute data is noisier and makes it harder to see.
3. **Freshness:** the service syncs every 30 minutes, so today's line can be up to about half an hour behind. Sync now on Settings brings it up to date.
4. **Old days may have no minute data** if you used "Free up minute detail" (0.8.0). Those days keep their daily numbers, but there's nothing to draw.

## Decisions

- **D-H1. Where the chart lives.** _Recommended:_ **a "Heart rate through the day" card on the Activity page,** under the calendar and the day-detail panel, for the day you picked. Activity already has a day picker and is about what you did during the day. _Alternatives:_ (b) on the Vitals page, which is about nightly measures (resting heart rate, HRV and so on) and has no day picker; (c) a small version on Today as well, see D-H6.
- **D-H2. How much detail.** _Recommended:_ **5-minute averages as the line,** with a faint band from the lowest to the highest reading in each 5 minutes. Hovering or tapping shows the time and the bpm. _Alternatives:_ per-minute (noisy, and the dips you're looking for are harder to see), or a switch between 1, 5 and 15 minutes (more controls for little gain).
- **D-H3. Context drawn on the chart.** _Recommended:_ all of these, kept quiet:
  - **(a) Sleep and naps** shaded in the background, so the night is easy to tell apart from the day.
  - **(b) Workouts** as a labelled strip along the top (from `workouts`).
  - **(c) Your resting heart rate** as a reference line labelled at the right end, the way goal and average lines are labelled since 0.12.2.
  - **(d) Gaps** of 10 minutes or more left as a break in the line, not joined up.

  _Alternative:_ the line alone.
- **D-H4. Time range.** _Recommended:_ **the whole day (midnight to midnight), with a "Waking hours" / "24 hours" switch** that defaults to waking hours (from that day's wake-up to its bedtime, or 06:00 to 22:00 when there's no sleep record). Most of the time you'll be asking about the day, and the night already has its own chart on the Sleep page. _Alternative:_ 24 hours only.
- **D-H5. Pointing out low stretches.** _Recommended:_ **mark the day's quietest awake stretch:** the 30 minutes with the lowest average while awake and outside sleep or naps, shaded on the chart, with one line under it: "Quietest stretch while awake: 2:40–3:10 PM." It is plain wording, with no "drowsy" or "sleepy" label: a low heart rate can mean being sleepy, sitting still, or just being calm, and the app can't tell which. _Alternative:_ nothing marked; you read the chart yourself.
- **D-H6. Today.** _Recommended:_ **nothing new on Today** for now. Today is already full, and the chart is one tap away on Activity. _Alternative:_ a small sparkline of today's heart rate on Today that links to the Activity card.
- **D-H7. The coach.** _Recommended:_ **`get_day` gets an hourly summary** (`heart_rate_by_hour`: hour, average, lowest and highest bpm, minutes covered) and the quietest awake stretch (D-H5). That's enough for "when was I flagging at work?" without sending per-minute rows, the same rule as for sleep stages and naps. One playbook line: a low daytime stretch is worth mentioning together with a short night or low recovery, never as a diagnosis, and anything like fainting or a racing heart means see a doctor. _Alternative:_ the coach doesn't see it.
- **D-H8. Days with no minute data** (freed, or before the first sync). _Recommended:_ the card shows "No minute-by-minute heart rate for this day," and adds "(minute detail was freed)" when the day falls before the freed cutoff. No chart is drawn.

## Requirements

### Backend

- **RD-01 (`GET /api/heart-rate/day?date=YYYY-MM-DD`).** Returns, for that local day:
  - `buckets`: a list of `{t, avg, min, max, minutes}`, one per 5-minute slot that has at least one reading (`t` = local "HH:MM").
  - `sleep`: the day's main sleep and naps as `{start, end, kind}` (local times; a night that crosses midnight is clipped to the day).
  - `workouts`: `{start, end, name}`.
  - `resting_hr`: that day's resting heart rate, or `null`.
  - `quietest_awake`: `{start, end, avg}` per D-H5, or `null` when there's under 2 hours of awake data.
  - `waking_window`: `{start, end}` per D-H4.
  - `minute_detail`: `"present"`, `"freed"` or `"none"` (D-H8).

  Averages are minute-weighted (`sum_bpm / samples` over the slot). Times are local, like the rest of the API.
- **RD-02 (quietest awake stretch).** One function in `app/metrics/` that both RD-01 and RD-03 use: a 30-minute sliding window over minutes that are inside the waking window and outside sleep or naps, ignoring windows with under 20 minutes of readings. Ties go to the earlier window.
- **RD-03 (`get_day`).** Adds `heart_rate_by_hour` (24 rows or fewer: `{hour, avg, min, max, minutes}`) and `quietest_awake` per D-H7. No per-minute data.
- **RD-04 (playbook).** The D-H7 line in `playbook.md`.

### Frontend

- **RD-05 (Activity card).** "Heart rate through the day" card for the day picked on the calendar (today by default):
  - the D-H2 line and band in the heart colour, using the shared `TimeCurve`/chart drawing and the existing tooltip;
  - the D-H3 context (sleep shading, workout strip, resting-heart-rate line labelled at the right end, gaps as breaks);
  - the D-H4 switch (segmented control, 44 px targets, `aria-pressed`, keyboard-operable), reset to Waking hours when you pick another day;
  - the D-H5 shading and one-line note;
  - the D-H8 empty states;
  - on today, a muted "Updated at 2:30 PM" from the last sync.
- **RD-06 (accessibility).** The chart gets a text summary for screen readers (range, lowest and highest 5-minute averages with their times, and the quietest awake stretch).
- **RD-07 (demo).** `seed_demo.py` already writes heart-rate minutes. Check that demo days have a realistic daytime shape (higher when active, an after-lunch dip) so screenshots show the card well; adjust the generator if they're flat.

### Tests

- **RD-08.** Backend: bucket maths (minute-weighted, empty slots left out), a night that crosses midnight clipped to the day, gap handling, RD-02 (ignores sleep and naps, too little data gives `null`, ties), the `freed`/`none` states, and `get_day`'s hourly rows. Frontend: the card follows the calendar, the switch changes range and resets on a new day, the quietest-stretch note appears only with data, and the empty states.

## Design step

Before building, 2–3 clickable mockups of the card using your real day (git-ignored in `design/mockups/daytime-hr/`), so you can pick the look: line + band style, how strong the sleep shading is, and how the quietest stretch is marked.

## Checks

- [ ] `make check` passes.
- [ ] Demo: the Activity card at 375, 1512 and 1920, light and dark, with `ui-check.js`.
- [ ] Real data, read-only: the card for 2026-12-15 shows the work-hours dip and marks it as the quietest awake stretch.
- [ ] A day before the minute-detail cutoff (if any) shows the "freed" state.
- [ ] Coach (real, after you approve the build): ask "When was my heart rate lowest at work today?" and check that it uses the hourly summary and words it as a possibility.

## Out of scope

- Heart-rate zones by time of day, and alerts for high or low heart rate.
- Any medical reading of the chart (arrhythmia, "you were asleep" detection).
- Per-minute data for the coach.
