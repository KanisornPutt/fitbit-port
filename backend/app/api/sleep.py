"""Sleep page backing endpoint (FR-023): duration, stages, consistency, debt."""

import json
from datetime import date, datetime

from fastapi import APIRouter, Query

from app.api._queries import cutoff_str, hrv_coverage_by_night, today_str
from app.db.session import get_connection
from app.metrics.config import load_config
from app.metrics.service import compute_hrv_trend, effective_sleep_goal
from app.metrics.sleep_nightly import night_qualities, quality_7d
from app.metrics.sleep import (
    asleep_minutes,
    compute_sleep_debt,
    consistency_stddev,
    duration_minutes,
    main_sleep_by_night,
    night_date,
    night_sleep_minutes,
    nightly_window,
    stage_minutes,
    stage_segments,
    time_in_bed_minutes,
)

router = APIRouter(prefix="/api", tags=["sleep"])

_duration_minutes = duration_minutes
_stage_minutes = stage_minutes
_time_in_bed_minutes = time_in_bed_minutes
_asleep_minutes = asleep_minutes


def _minutes_of_day(iso_ts: str) -> float:
    dt = datetime.fromisoformat(iso_ts)
    return dt.hour * 60 + dt.minute


def _interruptions(stages: list[dict]) -> dict:
    """Count + total duration of AWAKE intervals inside the night, excluding
    the final wake (the last stage, when it's AWAKE, is just getting up).
    Kept for one release as the alias of `full_awakenings` (R11-02), whose rule differs:
    it also leaves out the lights-out AWAKE stage and counts only wakes of 5 min or more."""
    awake_indices = [i for i, stage in enumerate(stages) if stage["type"] == "AWAKE"]
    last_index = len(stages) - 1
    counted = [i for i in awake_indices if i != last_index]
    duration = sum(_duration_minutes(stages[i]["start"], stages[i]["end"]) for i in counted)
    return {"count": len(counted), "duration_minutes": round(duration, 1)}


def _full_awakenings(stages: list[dict]) -> dict:
    """In-night AWAKE of 5 min or more, not the lights-out stage (that is time to fall asleep)
    and not the final wake (R11-02)."""
    sleep_idx = [i for i, st in enumerate(stages) if st["type"] != "AWAKE"]
    if not sleep_idx:
        return {"count": 0, "duration_minutes": 0.0}
    counted = [
        _duration_minutes(st["start"], st["end"])
        for st in stages[sleep_idx[0] : sleep_idx[-1] + 1]
        if st["type"] == "AWAKE" and _duration_minutes(st["start"], st["end"]) >= 5
    ]
    return {"count": len(counted), "duration_minutes": round(sum(counted), 1)}


# Aggregates always look back this far, whatever `days` the session list
# covers: 28 nights plus today's (possibly not yet synced) night.
_AGGREGATE_LOOKBACK_DAYS = 29


@router.get("/sleep")
def get_sleep(days: int = Query(28, ge=1, le=365)) -> dict:
    list_cutoff = cutoff_str(days)
    with get_connection() as conn:
        goal_minutes = effective_sleep_goal(conn)
        rows = conn.execute(
            "SELECT id, start_time, end_time, payload_json FROM sleep_sessions "
            "WHERE end_time >= ? ORDER BY end_time DESC",
            (cutoff_str(max(days, _AGGREGATE_LOOKBACK_DAYS)),),
        ).fetchall()
        # R11-06: `quality` (breakdown + our score) on every main-sleep STAGES night. Saves any
        # missing sleep_nightly rows, so it runs on this connection.
        quals = night_qualities(conn, cutoff_str(max(days, _AGGREGATE_LOOKBACK_DAYS)))
        # RH-05: overnight HRV readings and coverage for the listed nights.
        hrv_cov = hrv_coverage_by_night(conn, list_cutoff)
        hrv_rows = conn.execute(
            "SELECT time, rmssd_ms FROM hrv_samples WHERE time >= ? ORDER BY time", (list_cutoff[:10],)
        ).fetchall()
        hrv_nightly = dict(conn.execute(
            "SELECT date, value FROM vitals_daily WHERE metric = 'heart_rate_variability_ms' AND date >= ?",
            (list_cutoff[:10],),
        ).fetchall())
        hrv_range = {r["date"]: r for r in compute_hrv_trend(conn, days)["range_line"]}

    all_sessions = []
    for sid, start, end, payload_json in rows:
        payload = json.loads(payload_json)
        stages = payload.get("stages", [])
        all_sessions.append(
            {
                "id": sid,
                "start_time": start,
                "end_time": end,
                "type": payload.get("type"),
                "night_date": night_date(end),
                "duration_minutes": _duration_minutes(start, end),
                "asleep_minutes": _asleep_minutes(stages),
                "stage_minutes": _stage_minutes(stages),
                "segments": stage_segments(stages),
                "time_to_bed": stages[0]["start"] if stages else None,
                "time_in_bed_minutes": _time_in_bed_minutes(stages),
                "interruptions": _interruptions(stages),
                "full_awakenings": _full_awakenings(stages),
                "quality": None,
                "hrv": None,
                # RN-01 (naps): per-minute heart rate for naps only; None for main sleeps.
                "heart_rate": None,
            }
        )
    sessions = [s for s in all_sessions if s["end_time"] >= list_cutoff]

    # Backlog C8 / FR-015: aggregate per night (main sleep only, naps
    # dropped) over nights that have a synced session; missing nights are
    # skipped, not counted as 0. See app.metrics.sleep for the full rule.
    by_night = main_sleep_by_night(all_sessions)
    for s in all_sessions:
        entry = quals.get(s["night_date"])
        if entry and by_night[s["night_date"]]["id"] == s["id"] == entry["session_id"]:
            s["quality"] = entry["quality"]
    threshold = load_config()["hrv_quality"]["low_quality_coverage"]
    for s in sessions:
        if by_night[s["night_date"]]["id"] != s["id"] or s["night_date"] not in hrv_cov:
            continue
        c = hrv_cov[s["night_date"]]
        s["hrv"] = {
            "coverage": None if c is None else round(c, 3),
            "low_quality": c is not None and c < threshold,
            "samples": [[t, round(v, 1)] for t, v in hrv_rows if s["start_time"] <= t < s["end_time"]],
            # The night's own HRV (the daily value) and the normal range on that date, for the curve.
            "nightly_ms": hrv_nightly.get(s["night_date"]),
            "range": (
                {"low": round(hrv_range[s["night_date"]]["low"], 1), "high": round(hrv_range[s["night_date"]]["high"], 1)}
                if s["night_date"] in hrv_range else None
            ),
        }
    # RN-01 (naps): HRV isn't measured during naps, so a nap's curve is its per-minute heart rate.
    # A nap is any session that isn't its day's main sleep (D-N6, the same rule as the Sleep page).
    naps = [s for s in sessions if by_night[s["night_date"]]["id"] != s["id"]]
    if naps:
        with get_connection() as conn:
            for s in naps:
                # heart_rate_minutes keys are local "YYYY-MM-DDTHH:MM", like the first 16 characters here.
                s["heart_rate"] = [
                    [m, round(v, 1)]
                    for m, v in conn.execute(
                        "SELECT minute, avg_bpm FROM heart_rate_minutes WHERE minute >= ? AND minute < ? ORDER BY minute",
                        (s["start_time"][:16], s["end_time"][:16]),
                    )
                ]
    today = date.fromisoformat(today_str())
    window_7 = nightly_window(by_night, today=today, window_days=7)
    window_28 = nightly_window(by_night, today=today, window_days=28)
    durations_7 = [night_sleep_minutes(n) for n in window_7.nights]
    debt_7 = compute_sleep_debt(
        durations_7, goal_minutes=goal_minutes, window_days=len(durations_7)
    )

    bedtimes = [_minutes_of_day(n["start_time"]) for n in window_7.nights]
    waketimes = [_minutes_of_day(n["end_time"]) for n in window_7.nights]

    return {
        "sessions": sessions,
        "avg_asleep_minutes_7d": window_7.avg_asleep_minutes,
        "avg_asleep_minutes_28d": window_28.avg_asleep_minutes,
        "sleep_debt_minutes_7d": debt_7.debt_minutes,
        "bedtime_consistency_stddev_minutes_7d": consistency_stddev(bedtimes),
        "wake_time_consistency_stddev_minutes_7d": consistency_stddev(waketimes),
        "quality_7d": quality_7d(
            [{"night_date": n["night_date"], "quality": n["quality"]} for n in window_7.nights]
        ),
        "goal_minutes_per_night": goal_minutes,
        # How many nights in each window have a synced session, and which
        # night dates the window spans, so the UI can say "6 of 7 nights".
        "nights_counted_7d": window_7.nights_counted,
        "nights_counted_28d": window_28.nights_counted,
        "window_7d": {"start": window_7.window_dates[0], "end": window_7.window_dates[-1], "nights": 7},
        "window_28d": {"start": window_28.window_dates[0], "end": window_28.window_dates[-1], "nights": 28},
    }
