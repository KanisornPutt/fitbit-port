"""Sleep page backing endpoint (FR-023): duration, stages, consistency, debt."""

import json
from datetime import datetime

from fastapi import APIRouter, Query

from app.api._queries import cutoff_str
from app.db.session import get_connection
from app.metrics.config import load_config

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


def night_date(end_time: str) -> str:
    """The local date a night is attributed to: its wake (end) date, so a
    night belongs to the morning you wake up (FR-023 attribution rule)."""
    return end_time[:10]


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


@router.get("/sleep")
def get_sleep(days: int = Query(28, ge=1, le=365)) -> dict:
    cutoff = cutoff_str(days)
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, start_time, end_time, payload_json FROM sleep_sessions "
            "WHERE end_time >= ? ORDER BY end_time DESC",
            (cutoff,),
        ).fetchall()

    sessions = []
    for sid, start, end, payload_json in rows:
        payload = json.loads(payload_json)
        stages = payload.get("stages", [])
        sessions.append(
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

    recent_7 = sessions[:7]
    recent_28 = sessions[:28]
    durations_7 = [s["duration_minutes"] for s in recent_7]
    durations_28 = [s["duration_minutes"] for s in recent_28]
    avg_7d = round(sum(durations_7) / len(durations_7), 1) if durations_7 else None
    avg_28d = round(sum(durations_28) / len(durations_28), 1) if durations_28 else None
    debt_minutes_7d = (
        round(sum(GOAL_MINUTES_PER_NIGHT - d for d in durations_7), 1) if durations_7 else None
    )

    bedtimes = [_minutes_of_day(s["start_time"]) for s in recent_7]
    waketimes = [_minutes_of_day(s["end_time"]) for s in recent_7]

    return {
        "sessions": sessions,
        "avg_duration_minutes_7d": avg_7d,
        "avg_duration_minutes_28d": avg_28d,
        "sleep_debt_minutes_7d": debt_minutes_7d,
        "bedtime_consistency_stddev_minutes_7d": _stddev(bedtimes),
        "wake_time_consistency_stddev_minutes_7d": _stddev(waketimes),
        "goal_minutes_per_night": GOAL_MINUTES_PER_NIGHT,
    }
