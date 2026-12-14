# FitBit Port — Requirements: nap detail, and the coach noticing naps

_Status: **APPROVED 2026-12-13** as recommended (D-N1–D-N6); **BUILT 2026-12-14** on `release-0.12.1` (build log at the end). Release 0.12.1 (your call, 2026-12-13), alongside [requirements-release-0.12.1.md](requirements-release-0.12.1.md). · Backlog item 16._

## Background

Naps are already synced, with Google's own main-sleep/nap flag on each session, but they only appear on the Sleep page, and only lightly: a ring on the calendar, a line such as "Plus a 25m nap at 14:10" under the selected night, a segment stacked on the seven-night chart, and a "Nap" tag in Recent sessions. They're left out of the sleep score, totals, goal and averages, which is how you want it. The coach never sees them: `get_day` and the digest read only each night's main sleep.

**What your data shows** (checked read-only on 2026-12-13, nothing written; counts kept out of this doc):

1. **Fitbit records short naps.** Your 22-minute nap is there.
2. **Almost every nap has full sleep stages** (light, deep, REM, awake), the same `STAGES` type as a night. One older nap has only the simpler `CLASSIC` levels (asleep, restless, awake). The existing stage timeline handles both.
3. **No nap has any HRV readings.** The tracker takes its 5-minute HRV readings during the main sleep only, so an HRV curve can't be drawn for a nap.
4. **Heart rate covers every minute of every nap** (`heart_rate_minutes`), so a heart-rate curve can take the HRV curve's place.
5. **Which night a nap belongs to:** a nap belongs to the day you woke from it. An afternoon nap on the 13th sits with the night that ended on the morning of the 13th. That's the pairing the coach needs: the night before the nap.

## Decisions

- **D-N1 — Where a nap's detail shows.** _Recommended:_ **in the "Through the night" card.** When the selected day has a nap, a small switch at the top of the card picks **Night** or **Nap 14:10** (one button per nap). The nap view uses the same layout: its stage timeline, then the curve (D-N2). The card title follows the choice ("Through the night" or "During the nap"). _Alternative:_ a separate "Naps" card below it. More room, but one more card on a long page, and it would be empty most days.
- **D-N2 — The curve for a nap.** _Recommended:_ **heart rate** (per-minute average), on the same time axis as the stage timeline, with a short note: "HRV isn't measured during naps, so this shows heart rate." _Alternative:_ the stage timeline only, with no curve.
- **D-N3 — Today.** _Recommended:_ **one small line on the Last night card** when there's a nap since last night's wake-up: "Plus a 22m nap at 14:10". No figures beyond length and time, no link, and nothing when there's no nap. _Alternative:_ nothing on Today.
- **D-N4 — Sleep score and figures.** **Unchanged** (your call): naps stay out of the score, totals, goal, averages, the recovery score and Insights' sleep figures.
- **D-N5 — How the coach sees naps.** _Recommended:_ all three of these:
  - **(a) `get_day`** gets a `naps` list for that day (start, end, minutes asleep, stage minutes or levels), so chat can answer "did I nap?" and see a nap next to that night's sleep and recovery.
  - **(b) The morning digest** gets yesterday's naps, because an afternoon nap happens after that morning's digest is written. The prompt tells it to mention a nap only when it fits a pattern worth saying: after a short night, a low sleep score or low recovery. It says this as a possible reason ("You napped yesterday after a short night; your body may have been catching up"), never as a diagnosis.
  - **(c) `get_insights`** gets a naps pattern: days with a nap compared with days without, on the night before (time asleep, sleep score) and on that morning's recovery. It uses the existing clear/too-weak-to-tell rule (RH-06), so it stays quiet until there are enough naps.

  _Alternative:_ (a) only. Simpler, but the coach then only notices naps when you ask.
- **D-N6 — Which sessions count as naps.** _Recommended:_ keep today's rule everywhere (the longest session of a day is the main sleep; the rest are naps), so the Sleep page, Today and the coach agree. Google's `nap` flag is only shown, never relied on. _Alternative:_ use Google's flag. It agrees today, but a second long sleep on one day would then be neither.

## Requirements

### Backend

- **RN-01 (`/api/sleep`).** Each nap session (any session that isn't its day's main sleep, per D-N6) gets `heart_rate`: a list of `[minute, avg_bpm]` covering the nap, from `heart_rate_minutes`, and an empty list if there are none. It also gets `hrv: null`, as today. Main sleeps are unchanged.
- **RN-02 (`get_day`).** Add `naps`: a list of `{start, end, minutes_asleep, stages}` for naps that belong to that day. `stages` holds minutes per stage (deep, light, REM, awake) for a `STAGES` nap, or `{asleep, restless, awake}` for a `CLASSIC` nap. The list is empty when there's no nap. Clock times are local, like the rest of `get_day`. No per-minute heart rate goes to the coach (the same rule as for stage timelines).
- **RN-03 (digest).** The digest's context gets yesterday's naps, using the same shape as RN-02. Its prompt gets the rule from D-N5(b): mention a nap at most once, only when it fits a short night, a low score or low recovery, worded as a possibility.
- **RN-04 (`get_insights`).** A naps finding: nap days against no-nap days on the night before (time asleep, sleep score) and that morning's recovery. It uses the RH-06 "clear" rule (at least 5 days in each group, |r| ≥ 1.96/√n, a difference of at least 2%). The rest fold into the existing "too weak to tell" line. The Insights page shows it like the other findings.
- **RN-05 (playbook).** One line in `playbook.md`: naps aren't counted in sleep figures. A nap after a short night or low recovery is worth mentioning as possible catch-up sleep, but a single nap is not a problem.

### Frontend

- **RN-06 (Sleep page, D-N1/D-N2).** The "Through the night" card gets a Night/Nap switch when the selected day has naps: a segmented control with 44 px tap targets, keyboard-operable, using `aria-pressed`. In the nap view: the stage timeline (`SleepTimeline` with the nap's segments), then a heart-rate curve on the same axis (reusing the HRV curve's drawing, axis and tooltip, labelled in bpm), and the D-N2 note. Picking another day resets the switch to Night. Days without naps look exactly as today.
- **RN-07 (Today, D-N3).** On the Last night card, one muted line when a nap belongs to today: "Plus a 22m nap at 14:10" (more than one: "Plus 2 naps, 1h 5m in all"). Nothing else changes on Today.
- **RN-08 (demo).** `seed_demo.py` adds a few naps (staged, with heart-rate minutes), so the demo and screenshots show the nap view.

### Tests

- **RN-09.** Backend: RN-01 (nap heart-rate list, main sleep unchanged), RN-02 (staged and classic naps, empty list), RN-03 (yesterday's naps in the digest context), RN-04 (too few naps folds away; a clear case is reported). Frontend: the switch appears only on nap days, switching shows the nap's timeline and heart-rate curve, it resets on a new day, and Today's line appears only with a nap.

## Checks

- [x] `make check` passes.
- [x] Demo: a nap day on the Sleep page shows the switch, the nap timeline and the heart-rate curve; Today shows the one line. `ui-check.js` at 375, 1512 and 1920, light and dark.
- [x] On a copy of the real database, `get_day` for a nap day lists the nap; the sleep score and totals for that day are unchanged.
- [x] Coach (real, after you approve the build): ask "Did I nap this week, and why might that be?" and check the answer uses the nap with that night's sleep and recovery. Done by you with the real coach; confirmed 2026-12-14.

## Out of scope

- Naps in the sleep score, totals, goal or recovery (D-N4).
- A nap's own score.
- HRV for naps: the tracker doesn't record it.

## Build log (2026-12-14)

Built on `release-0.12.1`, not pushed.

- **RN-01:** `/api/sleep` sessions carry `heart_rate`: per-minute bpm for naps, `null` for the main sleep.
- **RN-02:** `get_day` has `naps` (start, end, time asleep, stages), with the main sleep left out.
- **RN-03:** the morning digest gets yesterday's naps, with an instruction to mention a nap at most once and only when it fits a pattern.
- **RN-04:**
  - `compute_nap_patterns` (180 days, the RH-06 "clear" rule) feeds `/api/insights` (`naps`) and `get_insights`.
  - The Insights page has a **Naps** card. It shows how many days had a nap and states only the clear findings. Otherwise it says there are too few nap days, or that there's no clear link yet.
- **RN-05:** a "Naps" line in `playbook.md`.
- **RN-06:**
  - "Through the night" gets a Night/Nap switch, and its title reads "During the nap" in the nap view.
  - The HRV curve's drawing is now a shared `TimeCurve`, and the nap heart-rate curve uses it in the heart colour.
  - The nap view shows the stages, average and lowest bpm, the curve and the D-N2 note.
- **RN-07:** Today's Last night card shows one muted line. Times use the app's 12-hour clock ("Plus a 22m nap at 2:10 PM").
- **RN-08:**
  - Demo naps come from their own random generator, so the rest of the seed is unchanged.
  - They come after most short nights, plus a few others.
  - Yesterday has a 22-minute nap at 14:10, and today has one once it's over.
  - Each demo nap has heart-rate minutes.
- **RN-09 tests:** backend for the sleep API, `get_day`, the digest and insights. Frontend for the switch and nap view, Today's line and the Naps card.

**Checks:**
- `make check`: 845 backend, 607 frontend, `tsc` clean.
- `ui-check.js` on the demo (the Sleep nap view and the Insights Naps card) at 375 light, 1512 dark, 1920 light and dark: no contrast failures, overflow or small text.
  - The only flagged targets at 375 are the existing seven-night score buttons (42 px wide), not part of this change.
- Real data: checked on a scratch copy of the database, deleted afterwards.
  - `get_day` lists the nap on every nap day.
  - One nap pattern passes the "clear" rule.
  - Sleep scoring and totals code is untouched, so those figures can't change.
- Real coach check: done by you; confirmed 2026-12-14. Nothing is left for naps.
