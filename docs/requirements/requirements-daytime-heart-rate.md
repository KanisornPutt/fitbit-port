# FitBit Port — Requirements: heart rate through the day

_Status: **APPROVED 2026-12-16** (your answers and mockup picks folded in); **BUILT 2026-12-16 on `release-0.13`** (build log at the end; pushed, not released). Release **0.13.0** (your call, 2026-12-15). · Backlog item 22._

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

_Answered by you on 2026-12-16: D-H1 moved to Vitals, D-H2 gets every minute, D-H4 gets date arrows and zoom, D-H7 gets a detail tool; the rest as recommended._

- **D-H1. Where the chart lives.** **A full-width "Heart rate through the day" card at the top of the Vitals page** (your call, 2026-12-16). Heart rate is a vital and sits next to your resting heart rate there; the card picks its own day (D-H4), so it doesn't need Activity's calendar. It's the only card on Vitals that changes during the day, so it goes first, above the nightly trend cards. Activity's day-detail panel gets a small "Heart rate for this day →" link that opens Vitals on that day.
- **D-H2. How much detail.** **The detail follows the zoom, like Grafana:**
  - **Whole day or a long range:** 5-minute averages as the line, with a faint band from the lowest to the highest reading in each 5 minutes.
  - **Zoomed to 3 hours or less:** every minute, on its own, so push-and-rest intervals in a workout show clearly. The band then shows each minute's lowest and highest reading.
  - **A small "Auto / 1 min / 5 min" switch** forces either one. Auto is the default.

  One minute is the finest the app has: the sync stores minute summaries, not the raw readings every few seconds. Hovering or tapping shows the time and the bpm (average, plus lowest and highest).
- **D-H3. Context drawn on the chart, and a control to pick it.** You choose which kinds of context are drawn (your call, 2026-12-16, because with everything on the chart got crowded). After trying tick boxes, chips, a Layers menu and a tappable legend in the mockup, your pick:
  - **Full width: chips** in a row under the overview, one per kind, in that kind's colour. On: filled with the colour, bold. Off: plain outline, muted text. One tap toggles. They replace the legend.
  - **Phone: a "Layers · 4" button** in the controls row (beside Auto / 1 min / 5 min), with small colour bars for what's on. It opens a **bottom sheet** titled "Show on chart" with an on/off switch per kind and a Done button.
  - The kinds:
  - **Asleep:** the main sleep, shaded green.
  - **Naps:** shaded in their own colour (violet), so they don't look like the night.
  - **Workouts:** tinted down the whole height of the chart, plus a labelled strip along the top (from `workouts`).
  - **Dips:** per D-H5.
  - **Quietest awake stretch:** per D-H5, a dashed outline.

  Asleep, Naps, Workouts and Dips are on by default; Quietest awake stretch is off. Your choice is remembered on this device (`localStorage`) and applies to the overview and the notes under the chart too. Always drawn, with no control: your resting heart rate as a dashed reference line, and gaps of 10 minutes or more left as a break in the line.
  - **Resting line label:** at full width it's labelled at the right end ("resting" and the figure), as goal and average lines are since 0.12.2. **On a phone it has no label** (your call, 2026-12-16), so the chart can use the whole width; the resting figure is already in the figures above the chart.
- **D-H4. Time range, day stepping and zoom.**
  - **Range switch:** "Waking hours" (default: from that day's wake-up to its bedtime, or 06:00 to 22:00 with no sleep record) or "24 hours" (midnight to midnight).
  - **Day stepping:** ‹ › arrows to step one day back or forward, in both modes, plus a "Today" button when you're on another day. The arrow forward stops at today. The date shows between the arrows ("Tue, Dec 15").
  - **Zoom:** drag across the chart to zoom into that time range (press and drag on a phone). Clicking an hour label on the time axis zooms to that hour. A "Zoom out" button goes back one step, and double-click resets to the full range. The zoomed range shows as text ("2:00–4:00 PM").
  - **Zoom stays when you step days,** so you can compare the same hours across several days. Switching between Waking hours and 24 hours resets the zoom.
- **D-H5. Pointing out dips.** **Mark relative dips** (your call, 2026-12-16): up to 3 half-hours a day that are clearly lower than the level around them, so a day with several dips shows each one. Changed from "the day's quietest stretch", which on the day you asked about picked the low just after waking instead of the work dip.
  - **Rule:** a 30-minute window is a dip when its average is at least **4 bpm and 6%** below the median of the 90 minutes on either side of it. Sleep, naps and workouts (from 10 minutes before to 20 minutes after) are left out of both the window and its surroundings, as is the first half hour after waking. Overlapping candidates keep the deepest one; dips are at least 15 minutes apart; at most 3, the deepest first.
  - **Shown as:** each dip shaded in the quiet colour, with a dashed line at the level around it and the drop under it ("−6"); the same shading on the overview. One line under the chart: "Dips while awake: 2:40–3:10 PM (7 bpm below the level around it) · …", or "No clear dips while awake on this day."
  - **Quietest awake stretch (optional, off by default):** the single 30-minute stretch with the lowest average while awake, outside sleep and naps, skipping the first hour after waking and the last hour before bed, with at least 20 readings. Drawn as a dashed outline, with its own line under the chart: "Quietest stretch while awake: 2:40–3:10 PM, about … bpm." It can land on the low just after waking, which is why dips are the default.
  - **Wording:** "dip" or "quietest", never "drowsy" or "sleepy": a low heart rate can mean being sleepy, sitting still or just being calm, and the app can't tell which.
  - **Tried on your last 10 days (mockup):** 1 to 3 dips a day; each lands on a visible low in the chart. A slow, shallow low that lasts all morning can fall under the threshold; the thresholds stay in one place so they can be tuned after a few weeks of use.
- **D-H6. Today.** **Nothing new on Today** for now. Maybe later: a link from Today to the card.
- **D-H7. The coach.** Two parts:
  - **`get_day` gets a small hourly summary** (`heart_rate_by_hour`: hour, average, lowest and highest bpm, minutes covered) and the day's dips (D-H5). That's enough for "when was I flagging at work?" and keeps every chat and digest light.
  - **A new `get_heart_rate(date, from, to)` tool** for detail, used only when you ask about it: 5-minute rows, or every minute when the range is 2 hours or less. So "how did my intervals look at 6 PM?" gets real detail. A range longer than 24 hours is refused.

  One playbook line: a daytime dip is worth mentioning together with a short night or low recovery, never as a diagnosis, and anything like fainting or a racing heart means see a doctor.
- **D-H8. Days with no minute data** (freed, or before the first sync). The card shows "No minute-by-minute heart rate for this day," and adds "(minute detail was freed)" when the day falls before the freed cutoff. No chart is drawn; the day arrows still work.

## Requirements

### Backend

- **RD-01 (`GET /api/heart-rate/day?date=YYYY-MM-DD`).** Returns, for that local day:
  - `minutes`: a list of `[t, avg, min, max]`, one per minute that has a reading (`t` = local "HH:MM"). A full day is at most 1,440 rows, small enough to send whole; the page makes the 5-minute view and zooms from it without asking again.
  - `sleep`: the day's main sleep and naps as `{start, end, kind}` (local times; a night that crosses midnight is clipped to the day).
  - `workouts`: `{start, end, name}` (name from the workout's payload).
  - `resting_hr`: that day's resting heart rate, or `null`.
  - `dips`: a list of `{start, end, avg, around, drop}` per D-H5 (empty when there are none).
  - `quietest_awake`: `{start, end, avg}` per D-H5, or `null` when there's under 2 hours of awake data.
  - `waking_window`: `{start, end}` per D-H4.
  - `minute_detail`: `"present"`, `"freed"` or `"none"` (D-H8).
  - `last_synced`: when heart rate last synced (for today's "Updated at" line).

  Times are local, like the rest of the API. A date after today is refused.
- **RD-02 (dips).** One function in `app/metrics/` that RD-01 and RD-03 both use, with the D-H5 rule and its thresholds as named constants (window 30, sides 90, at least 4 bpm and 6%, at most 3, half an hour after waking skipped). Needs at least 20 readings in the window and 60 around it. A second function in the same module finds the quietest awake stretch (D-H5); ties go to the earlier window.
- **RD-03 (`get_day`).** Adds `heart_rate_by_hour` (24 rows or fewer: `{hour, avg, min, max, minutes}`), `dips` and `quietest_awake`. No per-minute data.
- **RD-04 (`get_heart_rate` tool).** On the MCP server and the in-app coach: `get_heart_rate(date, from="HH:MM", to="HH:MM")` returns rows of `{t, avg, min, max}`: per minute when the range is 2 hours or less, else per 5 minutes (minute-weighted averages). Same day only; read-only.
- **RD-05 (playbook).** The D-H7 line in `playbook.md`, plus when to reach for `get_heart_rate` (a question about a specific time, a workout or intervals).

### Frontend

- **RD-06 (Vitals card).** A full-width "Heart rate through the day" card at the top of Vitals:
  - the header: the date with ‹ › arrows and a "Today" button (D-H4); the range switch (Waking hours / 24 hours); the detail switch (Auto / 1 min / 5 min, D-H2);
  - the chart: the soft area and line in the heart colour (see Design step), with the D-H3 context, using the shared chart drawing and the existing tooltip;
  - the D-H3 layer control: chips under the overview at full width (`aria-pressed` toggle buttons); on a phone the "Layers" button and bottom sheet (`role="dialog"`, switches with `role="switch"`, 44 px rows, focus returns to the button on close, Escape closes); the switch point is the card's own width (under 560 px = phone); choices in `localStorage`, applied to the chart, the overview and the notes;
  - on a phone: no resting-line label and a narrow right margin, so the chart and overview use the full width;
  - zoom (D-H4): drag to select, click an hour label, "Zoom out" and double-click reset, the zoomed range as text; zoom kept when stepping days and reset when the range switch changes;
  - the D-H5 dip shading, level line and drop label, and its one-line note; the quietest-stretch outline and its note when ticked; the D-H8 empty states;
  - on today, a muted "Updated at 2:30 PM" from `last_synced`;
  - the picked day in the URL (`/vitals?day=2026-12-15`), so the Activity link and a reload land on the same day.

  Every control: 44 px targets, keyboard-operable, `aria-pressed` on switches. Keyboard zoom: with the chart focused, + and − zoom around the middle, ← and → pan.
- **RD-07 (Activity link).** The day-detail panel gets "Heart rate for this day →", which opens `/vitals?day=…`.
- **RD-08 (accessibility).** The chart has a text summary for screen readers: the range shown, the lowest and highest readings with their times, and the dips.
- **RD-09 (demo).** `seed_demo.py` already writes heart-rate minutes. Check that demo days have a realistic daytime shape (higher when active, an after-lunch dip, a workout with intervals) so screenshots show the card well; adjust the generator if they're flat.

### Tests

- **RD-10.** Backend: the minute list and its context, a night that crosses midnight clipped to the day, a future date refused, RD-02 (a clear dip found, a shallow one ignored, sleep/naps/workouts and the half hour after waking left out, overlapping candidates keep the deepest, at most 3), the `freed`/`none` states, `get_day`'s hourly rows, and `get_heart_rate` (per minute at 2 hours or less, per 5 minutes above, other days and over-long ranges refused). Frontend: 5-minute buckets from minutes (minute-weighted, gaps of 10 minutes or more break the line), Auto switching to every minute at 3 hours or less, day arrows (no stepping past today), zoom kept across days and reset by the range switch, the URL day, the dip note and its "no clear dips" form, the layer control (chips at full width, Layers sheet under 560 px, defaults, hiding each kind from chart, overview and notes, remembered across reloads), and no resting label under 560 px, and the empty states.

## Design step

Mockups (git-ignored, `design/mockups/daytime-hr/`, your last 10 days): A line and band, B soft area with context behind, C Grafana-style with a whole-day overview. **Your pick (2026-12-16): B with C's overview under it.** So, in RD-06:

- **Main chart:** a filled soft area under the heart-rate line (gradient from the heart colour to clear), no low-to-high band. Workouts are tinted down the whole height of the chart as well as the strip on top. Dips are drawn as in D-H5. Big figures above the chart: average, lowest and highest (with times) and resting, for the range on screen.
- **Overview under the chart:** the whole range (waking hours or 24 hours) on the card colour with a thin border, **not grey** (on grey the soft area was hard to see in the light theme). It carries the same soft area and line, sleep and workout tints, and marks the zoomed part with an outline only, without fading the rest. Drag on it to zoom to that range; tap it to centre the current zoom width there (2 hours when not zoomed).
- The hover tooltip still shows each slot's lowest and highest reading, since the band is gone.

## Checks

- [ ] `make check` passes.
- [ ] Demo: the Vitals card at 375, 1512 and 1920, light and dark, with `ui-check.js`.
- [ ] Real data, read-only: the card for 2026-12-15 marks the work-hours dip as one of the day's dips.
- [ ] Real data: zoom into a workout shows every minute and the intervals.
- [ ] A day before the minute-detail cutoff (if any) shows the "freed" state.
- [ ] Coach (real, after you approve the build): ask "When was my heart rate lowest at work today?" and check that it uses the hourly summary and words it as a possibility.

## Out of scope

- Heart-rate zones by time of day, and alerts for high or low heart rate.
- Any medical reading of the chart (arrhythmia, "you were asleep" detection).
- Per-minute data in `get_day` (detail only through `get_heart_rate`).
- Raw readings finer than one minute (not stored).
- Ranges across midnight in one view (step days instead).

## Build log (2026-12-16)

Built on `release-0.13` by two Sonnet workers (backend, frontend) and reviewed; pushed, not tagged or released.

- **Backend:** `app/metrics/daytime_hr.py` (constants, `find_dips`, `quietest_awake`, `hourly_summary`, `load_day`, which the endpoint and `get_day` share), `app/api/heart_rate.py` (RD-01), `get_day` fields and `get_heart_rate` (RD-03/RD-04, in the MCP server and the in-app coach's read tools), playbook and prompt lines (RD-05), demo seed with a realistic daytime shape (RD-09).
- **Frontend:** `components/heartrate/` (card, chart, overview, layer control, `hrModel`), Vitals page, Activity day-panel link, a `--c-nap` colour token.
- **Fixed in review:**
  - the heart-rate line had no colour: the draw-in animation's props replaced the line's style, so the stroke was lost;
  - the Vitals page shifted as the card loaded (its placeholder was much shorter than the card): the page now waits for the card's data too, the 0.10 rule;
  - the phone switch measured the content inside the card, so it flipped at about a 600 px card; it now flips at about 560 px.
- **Judgement calls by the workers, kept:** lowest/highest times show the slot's start; stepping days replaces the address instead of adding history; the previous day stays (dimmed) while the next loads; today refetches every 5 minutes; a zoom that doesn't fit the next day's window is clamped to it; `get_heart_rate` raises errors (turned into clean tool errors) like the other tools; the dips median is a true median.

**Checks:**
- `make check`: 986 backend, 727 frontend, `tsc` clean, build passes. One coach chat test failed once under full-suite load and passed on 3 reruns and the next full run; it isn't touched by this work.
- `ui-check.js` on the demo at 375 (light and dark, Layers sheet open), 895 dark, 1512 light, 1920 light: no overflow, contrast failures, small text, small targets or layout shift.
- Real data, on a scratch copy of the database (deleted after): the work-hours dip on 2026-12-15 is one of the day's dips, a nap day shows the nap, and `get_day` / `get_heart_rate` answer.
- Not done yet: the real coach check (ask "When was my heart rate lowest at work today?"), and a zoom into a real workout in the browser.
