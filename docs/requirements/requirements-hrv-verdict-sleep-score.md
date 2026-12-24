# FitBit Port — Requirements: an HRV verdict you can act on, and the sleep score by the calendar

_Status: **APPROVED 2026-12-25** as recommended ("Approve and build"). Layouts picked by you from mockups (HRV **B**, calendar **2b**). Proposed release **0.14.x** on `release-0.14`. · Backlog items 32 and 33._

## Background

You reported two problems (2026-12-25):

1. **HRV says "below your normal range for N days" when the last nights are fine.** The line on the Vitals card reads only the 7-day average, which stays low for days after a dip. The same card also shows a green "Within usual" tag, which reads only the latest night against a much wider range (±2 SD). The two contradict each other, and neither says what to do.
2. **On Sleep, the score is far from the calendar.** After picking a night you scroll back to the top to see its score.

Measured on the current page: next to Blood oxygen, the HRV card is taller and leaves about 70 px blank in its neighbour. On a phone it is 437 px tall against 367 px for the others.

## Goal

- One HRV verdict from two signals (your recent nights and the weekly average), with one line on what to do.
- The score of the night you picked is visible where you picked it, and a month of scores can be read at a glance.

## Decided by you (2026-12-25)

- **D-V1. Recent nights = the last 3 nights.**
- **D-V2. Layout B:** HRV takes the full-width row at the top of the 28-night grid; resting heart rate moves into the grid below.
- **D-V3. Night panel:** the score goes beside the date.
- **D-V4. Calendar 2b:** an Hours / Score switch.
- **D-V5. Smaller score numbers** than the first mockup, in both places: 13 px on phones and 15 px on desktop in the calendar, 24 px in the panel.

## Decisions, approved 2026-12-25 as recommended

- **D-V6. "Dipping" is a quiet heads-up, not a warning.** Three nights is a small sample, and the normal range is narrow (±half an SD), so a 3-night average can fall below it by chance fairly often. Use a neutral tag and soft wording; only "Still low" uses the attention colour. _Recommended._
- **D-V7. The verdict replaces the "Within usual" tag on the HRV card.** The ±2 SD check on the latest night keeps running for the early-warning signal and Today. If it flags the latest night, the card adds "Last night was unusually low". _Recommended._
- **D-V8. HRV always has the top row,** also when another vital is flagged. Flagged vitals still lead the cards below it. _Recommended:_ it keeps every row even. (Other option: a flagged vital takes the top row, and HRV drops into the uneven grid.)
- **D-V9. The calendar opens on Score** and remembers your last choice in this browser. _Recommended._
- **D-V10. The coach uses the same verdict** in the digest and its HRV tool, so chat and page agree. _Recommended._

## The HRV rule

Both signals are compared with the normal range the card already uses (28-day usual ± half an SD, on the log scale).

| 7-day average | Last 3 nights | Verdict | What to do (draft wording) |
|---|---|---|---|
| Below | In range or above | **Bouncing back** | Train as normal if you feel good, and keep your sleep steady. |
| Below | Below | **Still low** | Go easier and put sleep first. If you also feel unwell, rest. |
| In range | Below | **Dipping** | Nothing to fix yet. An easier day or an early night can help. |
| In range | In range or above | **Normal** | Nothing to change. |
| Above | Below | **Dipping** | As above. |
| Above | In range or above | **Above usual** | Carry on. Higher than usual isn't always better, so go by how you feel. |

## Requirements

**HRV**

- **RV-01. Verdict in the backend.** `hrv_trend` in `/api/vitals` gains the 3-night average (log scale, like the 7-day one), its position against the range, the nights used, and the verdict key. The page and the coach read it; neither works it out again.
- **RV-02. Missing nights.** The 3 nights are the latest 3 with a reading from the last 5 days. With fewer than 3, there is no recent-nights signal: show the weekly average's position only, without a verdict or advice. With no normal range yet, keep today's "not enough history" wording.
- **RV-03. Card content.** Verdict tag; one sentence; last 3 nights, 7-day average and normal range; "What to do"; steadiness with its info tip; the HRV quality note when there is one; the chart with the last 3 nights filled in. "Below for N days" appears only in "Still low". The latest single night and the 28-day average leave the card (both stay in the chart's tooltip or the info tip).
- **RV-04. Layout.** Wide: text left, chart right, full-width row. Phone: stacked, about 460 px tall (437 px today). The other four cards sit two by two with no blank space.
- **RV-05. Page headline.** The Vitals headline must not say everything is within usual while the verdict is "Still low".
- **RV-06. Coach.** The digest and the HRV tool include the verdict and the 3-night average. The tool's "read this, not single nights" note is updated to match.
- **RV-07. Unchanged:** recovery score, sleep score, early-warning signal, steadiness, and Today's cards.

**Sleep**

- **RV-08. Night panel.** Score and band tag beside the date. A night without a score shows neither.
- **RV-09. Calendar switch.** Hours is today's calendar, unchanged. Score shows the date top left, the score lower right just above a band-coloured line, on a light tint, with a band legend. Nights without a score, today and future days look as they do now.
- **RV-10. Not colour alone.** The number is always shown, and each cell's label for screen readers includes score and band. The switch works by keyboard and its targets are at least 44 px tall.

**Checks**

- **RV-11. Tests:** every row of the rule table, values exactly on the range limits, missing nights, the coach's wording, the switch and its memory, nights with no score. Browser check with `ui-check.js` at 375 / 1512 / 1920, light and dark, including equal card heights per row.

## Out of scope

- Changing the normal range or the 7-day average.
- Scores on the Activity or Journal calendars.
- Notifications when the verdict changes (see backlog 29, Reminders).

## Build log

**2026-12-25, BUILT on `release-0.14`** (not released, not pushed).

- **Backend.** `metrics/hrv.py`: `recent_nights`, `position_of` and `verdict_of`; `hrv_trend` gains `recent` (average, position, dates) and `verdict`. The coach's HRV tool, `get_insights` text and the daily digest prompt carry the same verdict (`HRV_VERDICT_WORDS`).
- **Vitals.** Wording in `components/vitals/hrvVerdict.ts`, card text in `HrvSummary` (`Vitals.tsx`); the last 3 nights are filled dots on the chart. HRV leads the grid, then flagged vitals. The page headline says "Your HRV is still low for you" when that is the verdict.
- **Small choices.** The 28-day average is in the steadiness tip. With fewer than 3 recent nights the first figure is the latest night. The "unusually low" line counts nights when there is more than one.
- **Sleep.** `CalendarCell.score` and a `controls` slot in `MonthCalendar`; the switch is remembered in `lib/calendarView.ts` (`fp.sleep.calendar`). The goal check and nap ring show only in Hours; the nap stays in each cell's label.
- **Tests.** `make check` passes (1151 backend, 878 frontend), including the whole rule table, range limits, missing nights, coach wording and the switch's memory.
- **Browser check** (scratch copy of the database, sync and coach off): 375 and 1512 in light and dark, 1920 in dark. No contrast, tap-target, text-size or overflow findings; every row of cards is even with no blank space. The HRV card on a phone is 468 px (491 px for "Still low", whose text runs one line longer).
- **Seen, not changed:** on a phone, the Sleep page header shifts slightly on load when the "Latest synced night" pill wraps (0.014, limit 0.01). It isn't part of this work.
