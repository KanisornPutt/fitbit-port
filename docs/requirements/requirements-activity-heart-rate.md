# FitBit Port — Requirements: heart rate during an activity, with zones

_Status: **APPROVED 2026-12-17** (your go: "build it"); design picked (B · List, Heat); **BUILT 2026-12-17 on `release-0.13`** (not released; build log at the end) (all recommendations accepted: your answer, 2026-12-17); mockups next, then approval. Release **0.13.x** (0.13 is still open; your call on whether it joins 0.13.0). · Backlog item 23._

## Background

0.13.0 added "Heart rate through the day" at the top of Vitals: a day's heart rate with zoom, every-minute detail, and context bars for sleep, naps and workouts. You want the same for a single activity:

- open a run, walk or workout and see its heart rate, without hunting for it on the day chart;
- click any context bar on the day chart (workouts, naps, sleep) to zoom straight to it;
- see heart-rate zones 1–5: on the chart, and as time in each zone.

**What the app already has** (checked read-only on 2026-12-17; no figures here):

1. **Every-minute heart rate** in `heart_rate_minutes`, the same data the day chart draws. A workout's curve is a slice of it, so no new sync is needed.
2. **Workouts** (`workouts`): start, end, name and type, plus a summary from Google on most of them: average heart rate, calories, and **time in Fitbit's own 4 zones** (light, moderate, vigorous, peak). Walks and runs also have distance, steps, pace and active zone minutes. Some workouts have no heart-rate summary at all.
3. **Fitbit's zone limits** per day (`vitals_daily`, `heart_rate_zone_{light,moderate,vigorous,peak}_{min,max}_bpm`). They change rarely. They are **4 zones**, not 5.
4. **Your birth date** (Settings → profile, used for sleep scoring). With it we can estimate a maximum heart rate.
5. **Where workouts show now:** the Workouts list on Activity, the day-detail panel on Activity (with the "Heart rate for this day →" link), and the amber strip on the Vitals day chart. None of these can be clicked to see the workout's heart rate.
6. **The day chart's zoom isn't in the URL.** Only the day is (`/vitals?day=`), so no other page can open it already zoomed.

## Decisions

_All answered "as recommended" by you on 2026-12-17._

- **D-A1. What a click on a workout opens.**
  - **A. Go to Vitals**, on that day, zoomed to the workout (with a few minutes either side), plus a workout panel under the chart (D-A4). One place for heart rate; it's the "seamless" version you described.
  - **B. Open in place** on Activity: the workout row expands to show a small heart-rate chart and the zones.
  - **C. Both:** expand in place with a small chart, and an "Open in Vitals →" link for the full zoomable view.
  - _Recommended: **A**._ It reuses the chart you already have instead of building a second one, and Back returns you to Activity. B or C would mean two heart-rate charts to keep in step.

- **D-A2. Which bars on the day chart are clickable.** All of them (your call, 2026-12-17): workouts, naps and the main sleep. A click zooms to that bar's time range with a little margin, and adds it to the zoom stack, so Back / "Whole day" work as now. On a phone a tap does the same; the bars get a bigger tap target than they look. Keyboard: the bars can be reached with Tab and opened with Enter.
  - **Open point: the overnight sleep bar** starts the evening before. _Recommended: zoom to the part on this day_ (midnight to waking), since the chart is one day. Going to the day before would leave the page you're on.
  - The range switch moves to "24 hours" by itself if the bar lies outside the waking window (e.g. sleep or an early run).

- **D-A3. Zones 1–5: how they're worked out.** Fitbit gives 4 zones; 5 need our own split. Three ways:
  - **A. Heart-rate reserve (Karvonen):** zones are set between your resting heart rate and your maximum: zone 1 = 50–60% of the reserve, zone 2 = 60–70%, zone 3 = 70–80%, zone 4 = 80–90%, zone 5 = 90–100%. Uses your own resting rate, so it follows your fitness. Google uses the same heart-rate-reserve method for its own **4** zones (checked 2026-12-17: light below 40% of the reserve, moderate 40–59%, vigorous 60–84%, peak 85% and up; max heart rate from 220 − age, or your own). So our zones are built the same way, just cut into five even steps; they won't line up with Google's 4.
  - **B. % of maximum heart rate:** zone 1 = 50–60% of max ... zone 5 = 90–100%. Simpler, but ignores your resting rate.
  - **C. Fitbit's 4 zones plus "below zone"** as zone 1. Matches the zone times in Google's workout summary exactly, but the zones aren't evenly spread and it's still Fitbit's model, not 1–5.
  - **Maximum heart rate** for A and B: estimated from age (208 − 0.7 × age, which fits adults better than 220 − age). If you've reached a higher heart rate than that in your data, we use the higher one instead. If you have no birth date, we use Fitbit's peak-zone maximum.
  - _Recommended: **A**, with an optional "Max heart rate" setting_ in Settings for when you know your real maximum (from a hard test). Under the chart: "Zones from your resting rate and an estimated max of N bpm."

- **D-A4. What the workout view shows.** When the day chart is zoomed to a workout (from a click or a link), a **workout panel** appears under it:
  - name, icon, start–end, duration;
  - **average and highest heart rate** (worked out from the minutes);
  - **time in zones 1–5:** a stacked bar plus minutes per zone;
  - the extras Google gives (distance, pace, calories, active zone minutes), when present.
  - It disappears when you zoom away from the workout.
  - _Recommended: as above._ Should naps get a small panel too (lowest, average heart rate)? _Recommended: no, not now._

- **D-A5. Zones on the chart.** A new **"Zones" layer** in the chips / Layers menu: five faint horizontal bands behind the line, from zone 1 (light) to zone 5 (strong), with a "Z1"…"Z5" label at the edge on wide screens.
  - _Recommended: **off by default on the day view, on by itself when zoomed to a workout**_, so the resting day isn't covered in bands. **Changed 2026-12-17 after the mockup:** tapping the Zones chip turns zones on or off **for the view you're looking at only**. Opening another workout, Back, "Whole day", or another day returns it to automatic. There's no "auto" label: in the mockup, a choice that stuck had no way back to automatic.
  - Optional: colour the line by zone, instead of or as well as the bands. _Recommended: not now._ It's harder to read in both themes; the bands are enough.

- **D-A6. The link carries the zoom.** Vitals gets `from` and `to` in the URL (`/vitals?day=2026-12-10&from=17:40&to=18:35`), so a workout click, Back, a bookmark and a refresh all land on the same view. Zooming inside the chart updates the URL without adding a history entry for every step.
  - _Recommended: yes._ It's also what the coach can link to later.

- **D-A7. Where the links are.** Every workout row opens it: the Workouts list on Activity, the day-detail panel's workout rows. Rows show a small "›" so they look clickable.
  - _Recommended: as above._

- **D-A8. The coach.** `get_day`'s workouts gain average / highest heart rate and time in zones 1–5. `get_heart_rate` gains a `zone` per row. The coach's prompt mentions the zones and how they're set, so it can explain them.
  - _Recommended: yes._ The answer to "how hard was my run?" then uses the same numbers you see.

## Design (mockups, 2026-12-17)

Mockup with your real workouts in the git-ignored `design/mockups/activity-hr/`. Your picks:

- **Workout panel: B · List.** Under the chart: the workout's name, icon, date and start–end; the figures on the left (average, highest, duration, then distance, pace and calories when present); on the right, one row per zone with **Z5 at the top**: the zone name and its bpm range, a bar in the zone's colour (scaled to the longest zone), the minutes and the % of the workout. "Below Z1: N min" under it when there is any. On a phone (and narrow cards) the zone rows go under the figures, full width.
- **Zone colours: Heat**, from pale yellow (Z1) through orange to deep red (Z5), with a lighter set for dark mode. Blue read as calm, not effort (your call).
- **The heart line turns ink while zones are on**, line and its min–max band, so it stays readable over the red and orange bands. With zones off it's red as before.
- **Zone bands** run across the chart behind the line, with "Z1"…"Z5" at the right edge (inside the chart on a phone). The workout's own amber tint is left out while zones are on, so the bands show; its amber strip on top stays.
- **The Zones chip** shows five small bars in the zone colours; on a phone it's a row in the Layers sheet.
- **Clicked bars:** the zoom text names what you clicked ("Nap · 5:04 PM–5:36 PM" style, made-up times here), and the overview strip's bars are clickable too.
- The "Google's summary for comparison" line in the mockup is only for checking our numbers; it is **not** in the build.

## Requirements

- **RA-01. Clickable bars.** On the Vitals day chart, every workout, nap and sleep bar can be clicked or tapped, and reached with Tab and opened with Enter. A click zooms to the bar's time range with a margin of about 10% of the range (at least 5 minutes) on each side, and pushes onto the zoom stack. It switches the range to "24 hours" when needed. The hover tooltip says what the click does ("Morning run · zoom in").
- **RA-02. URL zoom.** `/vitals?day=&from=HH:MM&to=HH:MM` opens the chart zoomed to that range. Bad or reversed times are ignored and the day view opens. Zooming, panning and "Whole day" keep the URL in step (replace, not push).
- **RA-03. Workout links.** Each workout row on Activity (Workouts list and day detail) is a link to Vitals for that workout (RA-02 range from RA-01's margin). The rows look and feel clickable: a hover state, a "›", a 44 px tap target.
- **RA-04. Zones.** A backend function gives zones 1–5 (lower and upper bpm) for a day, by the method picked in D-A3, using that day's resting heart rate (or the nearest earlier one) and the max heart rate from D-A3. It returns which inputs it used, for the note under the chart.
- **RA-05. Workout panel.** When the chart's range is a workout (within the margin), the panel from D-A4 shows under the chart. Time in zones comes from the minute data (each minute counted in the zone of its average). If more than a quarter of the workout has no minutes, the panel says so and shows Google's own summary instead.
- **RA-06. Zones layer.** Per D-A5, with the same chip / bottom-sheet control as the other layers. The bands and their labels pass the contrast check in light and dark.
- **RA-07. Max heart rate setting.** Optional, in Settings → profile: "Max heart rate (bpm)", blank = estimated. Bounded to a sensible range (120–230).
- **RA-08. Coach.** Per D-A8, in `get_day`, `get_heart_rate`, the prompt and the playbook, with tests.
- **RA-09. Demo data.** The demo has a few workouts with a believable shape (warm-up, effort, cool-down), so the screenshots and checks show all five zones.
- **RA-10. Checks.** Tests for the zone maths (A/B and the max-heart-rate fallbacks), time in zones, the URL parsing, and clicks on each kind of bar. Browser check with `ui-check.js` at 375, 1512 and 1920, light and dark, including a workout opened from Activity and the zones layer on a phone. No layout shift when the panel appears (it reserves its space, or the page waits for its data, per the 0.10 motion rule).

## Out of scope

- Zones for days without minute data (after "Free up minute detail"): the panel falls back to Google's 4-zone summary.
- A heart-rate view for activities Google didn't log as workouts (e.g. a brisk walk it missed). Zooming the day chart by hand covers this.
- Cardio Load (backlog item 24): it will reuse this doc's zones, so it comes after.

## Next steps

1. ~~Your answers~~ done: all as recommended.
2. ~~Mockups~~ done: B · List, Heat.
3. ~~Approve~~ approved and built 2026-12-17.

## Build contract (2026-12-17)

What the backend returns and the frontend reads, so both halves can be built at once.

**Zones** (`app/metrics/hr_zones.py`, RA-04):
- Max heart rate, in order: your own setting (`app_settings.profile_max_hr`); else 208 − 0.7 × age from your birth date, raised to the highest **minute average** in the 90 days up to that day if that's higher (minute averages, not single-reading maxima, so one bad reading can't inflate it); else Fitbit's peak-zone maximum for the nearest earlier day; else none. `max_source`: `setting` / `age` / `reached` / `fitbit`.
- Resting rate: that day's, else the nearest earlier one within 30 days; else no zones.
- Zone k (1–5): from resting + (0.4 + 0.1k) × (max − resting) to resting + (0.5 + 0.1k) × (max − resting), rounded. Zone 1 = 50–60% of the reserve … zone 5 = 90–100%. Below zone 1 is "below".
- A minute's zone is the zone of its average.

**`GET /api/heart-rate/day`** gains:
- `zones`: `{"bounds": [[lo, hi] ×5], "resting": n, "resting_date": "YYYY-MM-DD", "max": n, "max_source": "..."}` or `null`.
- each `workouts[]` entry gains `id`, `type` (exercise type), `hr` = `{"avg", "max", "zone_minutes": [z1..z5], "below_minutes", "coverage"}` (from minutes inside the workout; `null` if no minutes; `zone_minutes` `null` if no zones), and `extras` = `{"distance_km", "pace_sec_per_km", "calories", "google_avg_hr", "google_zone_minutes": {"light", "moderate", "vigorous", "peak"}}` (each `null` when Google didn't give it).

**`GET/PUT /api/profile`** gains `max_hr` (int or null, 120–230) and, read-only, `max_hr_estimate` (from age, or null). PUT changes `max_hr` only when the body includes it.

**Coach:** `get_day` workouts gain `avg_hr`, `max_hr`, `zone_minutes` `{"Z1".."Z5", "below"}`; `get_day` gains `heart_rate_zones` (bounds and how they were set); `get_heart_rate` rows gain `zone` (0 = below, 1–5).

**URL:** `/vitals?day=YYYY-MM-DD&from=HH:MM&to=HH:MM`. The margin around a workout (RA-01) is 10% of its length, at least 5 minutes, clamped to the day.

## Build log (2026-12-17)

- Built by two Sonnet workers in parallel against the build contract (backend, frontend), then reviewed here.
- **Backend:** `app/metrics/hr_zones.py` (max heart rate, resting, bounds, zone of a minute, workout heart rate); the day payload's `zones` and workout `id`, `type`, `hr`, `extras`; `max_hr` and `max_hr_estimate` on the profile API (PUT changes `max_hr` only when sent; a PUT without `birth_date` still clears it, so the Settings card always sends it); coach `get_day` and `get_heart_rate`; demo workouts with a warm-up, efforts and a cool-down.
- **Frontend:** zoom in the URL (replace, never a history entry per step); clickable bars on the chart and the overview; the Zones layer with the Heat tokens and the ink line; `WorkoutPanel` (option B); workout rows on Activity as links; the Max heart rate field.
- **Fixed in review:** bar click areas raised to 44 px wide (44 px tall on the chart; 24 px tall on the overview strip, which is also a drag area); the workout label on the chart from 11 to 12 px; zone rows given fixed columns so the bars line up on a phone, and the bpm range kept on one line.
- **Checks:** `make check` 1013 backend and 778 frontend tests, tsc and the build clean. `ui-check.js` on demo data at 375, 1512 and 1920, light and dark: no overflow, no contrast failures, no small text, no layout shift on Vitals (Activity 0.0014, under the 0.01 limit). Still flagged by design: the overview bars' 24 px height and the inline "Settings" link in the zones note.
- Browser Back after opening a workout from Activity returns to Activity.
