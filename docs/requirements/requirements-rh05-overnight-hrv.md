# FitBit Port — Requirements: RH-05, overnight HRV detail from the API

_Status: **APPROVED 2026-12-13** as recommended (D-B1–D-B7): ships in **0.11.1** with the importer removal, built on branch `release-0.11.1`; no release yet. The overnight curve (D-B6) is built after you pick a mockup. · From [requirements-hrv.md](requirements-hrv.md) RH-05; found while checking the Takeout export (backlog item 1). The importer removal is in [requirements-release-0.11.1.md](requirements-release-0.11.1.md)._

## How this relates to Takeout

When RH-05 was written for 0.9, the 5-minute overnight readings were thought to exist only in the Takeout export, so RH-05 waited for it. The check on 2026-12-13 found that the API's `heart-rate-variability` samples are the same readings (4 nights compared, every timestamp and value matched). RH-05 therefore needs no importer: the normal sync fetches the readings, and they stay current.

The original RH-05 ([requirements-hrv.md](requirements-hrv.md)): import a nightly **coverage** figure; nights with low coverage are marked "low-quality reading" and left out of the score's HRV part and the trend; optionally an overnight HRV curve on the Sleep page.

## What the data shows (read-only, 2026-12-13, 85 nights)

- Readings come every 5 minutes during sleep (95% of gaps are 5 minutes; longer gaps are missed readings). 99% of them fall inside the night's main sleep session.
- There's no coverage value in the data, and the standard-deviation field is always 0. Coverage can be worked out: **readings × 5 minutes ÷ time asleep**, capped at 100%.
- Coverage is high on almost every night: median 97%, 9 in 10 nights above 83%. **4 of 85 nights are below 30%**; 3 of those have no nightly HRV value at all, so they're already left out today. Only **1 night** has a nightly value built on low coverage.
- Google's nightly HRV value is the average of these readings (within ±4% on 8 in 10 nights).

So the coverage filter would change about one night so far. Most of RH-05's visible value is the overnight curve.

## Decisions

- **D-B1 — Source.** _Recommended:_ **the API, synced like any other type.** No Takeout needed, and it stays current.
- **D-B2 — Storage.** _Recommended:_ a new table `hrv_samples (time TEXT PRIMARY KEY, rmssd_ms REAL)`, about 75 rows a night. A sync job `heart-rate-variability` with the usual short look-back (like heart rate), included in History fetch. **Kept forever**, outside the minute-detail cutoff: it's tiny, and old nights keep their quality flag.
- **D-B3 — Coverage.** _Recommended:_ worked out on request, not stored: readings inside the night's main sleep session × 5 minutes ÷ that night's time asleep (the 0.9.1 figure), capped at 100%. A night with no samples at all has **unknown** coverage and is treated as today: its nightly value is used. That covers nights before samples were synced.
- **D-B4 — Low-quality threshold.** _Recommended:_ **below 50%** is "low-quality reading". It sits in the clear gap between the low nights and the rest. Flagged nights are left out of everything built on nightly HRV: the recovery score's HRV part, the 7-day trend, the normal range, steadiness, and the HRV findings in Insights. That's one filter on the nightly HRV series, which all of them read. _Alternative:_ 40% or 60%; on your data each changes at most one night.
- **D-B5 — Where it shows.** _Recommended:_ when last night is flagged, Today's recovery card and Vitals show a short note, "HRV reading covered only part of the night, so it's left out", with the coverage in a tooltip. The coach's `get_day` gets `hrv_coverage` and `hrv_low_quality`.
- **D-B6 — Overnight HRV curve on the Sleep page.** _Recommended:_ **yes**, for the selected night: the 5-minute readings across the night, the night's average as a line, and gaps left as gaps. The design is picked from 2–3 clickable mockups with your real data, as usual, before it's built. _Alternative:_ skip the curve and ship the filter only.
- **D-B7 — Which release.** _Recommended:_ **0.11.1, with the importer removal.** It's small, and it finishes RH-05 from 0.9. _Alternative:_ 0.12.0, if you'd rather keep 0.11.1 to removal only.

## Requirements

- **RB-01 (backend) — Sync.** Table `hrv_samples`; a `heart-rate-variability` sync job using `get_heart_rate_variability`, intraday look-back; History fetch includes it. Before building, check that this list pages correctly over several pages: steps and distance didn't (backlog item 9), but heart-rate samples, the closest type, did.
- **RB-02 (backend) — Coverage and quality.** `hrv.night_coverage(conn, night)` and a low-quality filter applied where `heart_rate_variability_ms` is read for the score, trend, range, steadiness and Insights (D-B4). Threshold in `metrics/config.yaml`.
- **RB-03 (backend) — API.** `/api/sleep` night detail gets `hrv_samples` (time, ms) and `hrv_coverage`; `/api/summary` and `/api/vitals` get `hrv_low_quality` for last night; coach `get_day` gets both fields.
- **RB-04 (frontend).** The note on Today and Vitals (D-B5); the overnight curve on the Sleep page (D-B6) after the mockup choice.
- **RB-05 (tests).** Coverage maths (no samples, partial, over 100% capped, readings outside the session ignored); flagged nights left out of the score, trend and Insights; the sync job and History fetch; the frontend note and curve. Generic fixture numbers only.
- **RB-06 (docs).** Backlog item 1 closed, `requirements-hrv.md` RH-05 pointing here, CHANGELOG.

## Checks

- [ ] `make check` passes.
- [ ] On a copy of the real database, run History fetch for HRV samples, then compare coverage per night with this doc's figures and confirm only the expected night is flagged.
- [ ] UI check (`ui-check.js`) on Today, Vitals and Sleep at 375, 1512 and 1920, light and dark.

## Build log

- **2026-12-13, built on `release-0.11.1` (everything but the curve, D-B6).** RB-01: table `hrv_samples`, `store.upsert_hrv_samples`, sync job `heart-rate-variability` (intraday look-back, backfills when the table is empty, so the first sync fills every stored night), History fetch label and earliest-date query. Paging checked first: 30 days over 10 pages returned the same readings as day by day (one source, the Fitbit). RB-02: `_queries.hrv_coverage_by_night`, `low_quality_hrv_nights`, `hrv_quality`; threshold and sample length in `metrics/config.yaml` (`hrv_quality`). The filter sits in `get_metric_series` for `heart_rate_variability_ms`, which every nightly-HRV reader goes through (score, trend, range, steadiness, Insights, anomaly flags, training load, coach trends, charts). RB-03: `hrv_quality` on `/api/summary` and `/api/vitals`; `hrv` (coverage, low_quality, samples) on main-sleep sessions in `/api/sleep`; `get_day` adds `vitals.hrv.coverage` / `low_quality` and reports a flagged night's HRV as missing ("low-quality reading"). RB-04 (note): `HrvQualityNote` on Today's recovery card (under the HRV row) and the Vitals HRV card. RB-05: `test_hrv_quality.py` (7) and `HrvQualityNote.test.tsx` (2).
- **Check on a copy of the real database:** all readings since the first night fetched and stored; 85 nights, 3 with no readings (unknown, kept), median coverage 97%. Exactly **1 night flagged**, and it had a nightly HRV value, so the nightly series drops 1 of 82 nights, as the doc predicted.
- **2026-12-13, overnight curve (D-B6).** Mockups A (under the stage timeline), B (bars by stage), C (figures + sparkline) compared, then A and C tried live on the Sleep page; **A picked**. In the night panel it stretched the calendar beside it on wide screens, so the stage timeline and the HRV curve moved into their own full-width card, **"Through the night"**, below the calendar row (same time axis; figures: night's HRV, overnight range, highest at, readings cover; shaded normal range, dashed night's HRV; a low-quality night says why). The selected-night panel keeps the stage totals. `/api/sleep` `hrv` adds `nightly_ms` and `range` (the nightly-HRV normal range on that date). Tests: `OvernightHrv.test.tsx` (4). ui-check on Sleep at 1512 light and 375 dark: no overflow, contrast or small-text issues (the load-time layout shift comes from the sleep-score card, as before).
- **Open:** the shaded band is the *nightly* HRV normal range, narrower than the 5-minute readings swing; a range from past overnight readings could replace it later.

