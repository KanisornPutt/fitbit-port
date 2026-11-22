"""Today page backing endpoint (FR-022)."""

import json
from datetime import datetime

from fastapi import APIRouter

from app.api._queries import metric_summary, today_str
from app.db.session import get_connection

router = APIRouter(prefix="/api", tags=["summary"])

VITALS_FOR_SUMMARY = ["resting_heart_rate_bpm", "heart_rate_variability_ms"]


def _last_night_sleep(conn) -> dict | None:
    row = conn.execute(
        "SELECT id, start_time, end_time, payload_json FROM sleep_sessions "
        "ORDER BY end_time DESC LIMIT 1"
    ).fetchone()
    if not row:
        return None
    sid, start, end, payload_json = row
    payload = json.loads(payload_json)
    duration_minutes = round(
        (datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds() / 60
    )
    stage_minutes: dict[str, float] = {}
    for stage in payload.get("stages", []):
        s = datetime.fromisoformat(stage["start"])
        e = datetime.fromisoformat(stage["end"])
        stage_minutes[stage["type"]] = stage_minutes.get(stage["type"], 0) + (
            e - s
        ).total_seconds() / 60
    return {
        "id": sid,
        "start_time": start,
        "end_time": end,
        "type": payload.get("type"),
        "duration_minutes": duration_minutes,
        "stage_minutes": {k: round(v) for k, v in stage_minutes.items()},
    }


def _today_activity(conn, today: str) -> dict:
    row = conn.execute(
        "SELECT payload_json FROM daily_summary WHERE date = ?", (today,)
    ).fetchone()
    payload = json.loads(row[0]) if row else {}
    return {
        "steps": payload.get("steps"),
        "active_energy_kcal": payload.get("active_energy_kcal"),
    }


@router.get("/summary")
def get_summary() -> dict:
    today = today_str()
    with get_connection() as conn:
        last_night_sleep = _last_night_sleep(conn)
        vitals = {metric: metric_summary(conn, metric, 28) for metric in VITALS_FOR_SUMMARY}
        today_activity = _today_activity(conn, today)
    return {
        "date": today,
        "last_night_sleep": last_night_sleep,
        "vitals": vitals,
        "today_activity": today_activity,
    }
