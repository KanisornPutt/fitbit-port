"""Sleep page backing endpoint (FR-023): duration, stages, consistency, debt."""

import json
from datetime import date, datetime

from fastapi import APIRouter, Query

from app.api._queries import cutoff_str, today_str
from app.db.session import get_connection
from app.metrics.config import load_config
from app.metrics.sleep import compute_sleep_debt, main_sleep_by_night, night_date, nightly_window

router = APIRouter(prefix="/api", tags=["sleep"])

GOAL_MINUTES_PER_NIGHT = load_config()["sleep"]["goal_minutes_per_night"]


def _duration_minutes(start: str, end: str) -> float:
    return round((datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds() / 60, 1)


def _stage_minutes(stages: list[dict]) -> dict[str, float]:
    totals: dict[str, float] = {}
    for stage in stages:
        s = datetime.fromisoformat(stage["start"])
        e = datetime.fromisoformat(stage["end"])
        totals[stage["type"]] = totals.get(stage["type"], 0) + (e - s).total_seconds() / 60
    return {k: round(v, 1) for k, v in totals.items()}


def _minutes_of_day(iso_ts: str) -> float:
    dt = datetime.fromisoformat(iso_ts)
    return dt.hour * 60 + dt.minute


def _time_in_bed_minutes(stages: list[dict]) -> float | None:
    if not stages:
        return None
    return _duration_minutes(stages[0]["start"], stages[-1]["end"])


def _asleep_minutes(stages: list[dict]) -> float | None:
    """Time actually asleep: every stage except AWAKE. Distinct from the
    session span / time in bed, which includes falling-asleep, mid-night
    and final-wake AWAKE intervals."""
    if not stages:
        return None
    return round(
        sum(
            _duration_minutes(stage["start"], stage["end"])
            for stage in stages
            if stage["type"] != "AWAKE"
        ),
        1,
    )


def _interruptions(stages: list[dict]) -> dict:
    """Count + total duration of AWAKE intervals inside the night, excluding
    the final wake (the last stage, when it's AWAKE, is just getting up)."""
    awake_indices = [i for i, stage in enumerate(stages) if stage["type"] == "AWAKE"]
    last_index = len(stages) - 1
    counted = [i for i in awake_indices if i != last_index]
    duration = sum(_duration_minutes(stages[i]["start"], stages[i]["end"]) for i in counted)
    return {"count": len(counted), "duration_minutes": round(duration, 1)}


def _stddev(values: list[float]) -> float | None:
    if len(values) < 2:
        return None
    mean = sum(values) / len(values)
    variance = sum((v - mean) ** 2 for v in values) / len(values)
    return round(variance**0.5, 1)


# Aggregates always look back this far, whatever `days` the session list
# covers: 28 nights plus today's (possibly not yet synced) night.
_AGGREGATE_LOOKBACK_DAYS = 29


@router.get("/sleep")
def get_sleep(days: int = Query(28, ge=1, le=365)) -> dict:
    list_cutoff = cutoff_str(days)
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, start_time, end_time, payload_json FROM sleep_sessions "
            "WHERE end_time >= ? ORDER BY end_time DESC",
            (cutoff_str(max(days, _AGGREGATE_LOOKBACK_DAYS)),),
        ).fetchall()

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
                "time_to_bed": stages[0]["start"] if stages else None,
                "time_in_bed_minutes": _time_in_bed_minutes(stages),
                "interruptions": _interruptions(stages),
            }
        )
    sessions = [s for s in all_sessions if s["end_time"] >= list_cutoff]

    # Backlog C8 / FR-015: aggregate per night (main sleep only, naps
    # dropped) over nights that have a synced session; missing nights are
    # skipped, not counted as 0. See app.metrics.sleep for the full rule.
    by_night = main_sleep_by_night(all_sessions)
    today = date.fromisoformat(today_str())
    window_7 = nightly_window(by_night, today=today, window_days=7)
    window_28 = nightly_window(by_night, today=today, window_days=28)
    durations_7 = [n["duration_minutes"] for n in window_7.nights]
    debt_7 = compute_sleep_debt(
        durations_7, goal_minutes=GOAL_MINUTES_PER_NIGHT, window_days=len(durations_7)
    )

    bedtimes = [_minutes_of_day(n["start_time"]) for n in window_7.nights]
    waketimes = [_minutes_of_day(n["end_time"]) for n in window_7.nights]

    return {
        "sessions": sessions,
        "avg_duration_minutes_7d": window_7.avg_duration_minutes,
        "avg_duration_minutes_28d": window_28.avg_duration_minutes,
        "sleep_debt_minutes_7d": debt_7.debt_minutes,
        "bedtime_consistency_stddev_minutes_7d": _stddev(bedtimes),
        "wake_time_consistency_stddev_minutes_7d": _stddev(waketimes),
        "goal_minutes_per_night": GOAL_MINUTES_PER_NIGHT,
        # How many nights in each window have a synced session, and which
        # night dates the window spans, so the UI can say "6 of 7 nights".
        "nights_counted_7d": window_7.nights_counted,
        "nights_counted_28d": window_28.nights_counted,
        "window_7d": {"start": window_7.window_dates[0], "end": window_7.window_dates[-1], "nights": 7},
        "window_28d": {"start": window_28.window_dates[0], "end": window_28.window_dates[-1], "nights": 28},
    }
