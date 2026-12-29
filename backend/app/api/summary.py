"""Today page backing endpoint (FR-022)."""

import json
from datetime import datetime, timedelta

from fastapi import APIRouter

from app import rhythm
from app.api._queries import TZ, hrv_quality, metric_summary, today_str
from app.api._vital_meta import annotate_flags
from app.db.session import get_connection
from app.api.sleep import _asleep_minutes, _time_in_bed_minutes
from app.metrics.sleep import night_date, stage_segments
from app.metrics.sleep_nightly import night_qualities
from app.metrics.early_warning import compute_early_warning
from app.metrics.service import compute_anomaly_flags, compute_recovery

router = APIRouter(prefix="/api", tags=["summary"])

VITALS_FOR_SUMMARY = ["resting_heart_rate_bpm", "heart_rate_variability_ms"]

# How recently a session must have ended to count as "last night". Wide
# enough that at 1:30 AM (before tonight's sleep) yesterday morning's wake
# still counts; narrow enough that by the next morning, with last night not
# yet synced, the night before last isn't mislabeled as last night.
LAST_NIGHT_MAX_AGE = timedelta(hours=20)
# Older than this, there's no "recent" sleep to show at all.
LATEST_SLEEP_MAX_AGE = timedelta(days=7)


def _session_summary(sid: str, start: str, end: str, payload_json: str) -> dict:
    payload = json.loads(payload_json)
    stages = payload.get("stages", [])
    duration_minutes = round(
        (datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds() / 60
    )
    stage_minutes: dict[str, float] = {}
    for stage in stages:
        s = datetime.fromisoformat(stage["start"])
        e = datetime.fromisoformat(stage["end"])
        stage_minutes[stage["type"]] = stage_minutes.get(stage["type"], 0) + (
            e - s
        ).total_seconds() / 60
    return {
        "id": sid,
        "start_time": start,
        "end_time": end,
        "night_date": night_date(end),
        "type": payload.get("type"),
        "duration_minutes": duration_minutes,
        "stage_minutes": {k: round(v) for k, v in stage_minutes.items()},
        # Same helpers /api/sleep uses (R2-11).
        "asleep_minutes": _asleep_minutes(stages),
        "segments": stage_segments(stages),
        "time_to_bed": stages[0]["start"] if stages else None,
        "time_in_bed_minutes": _time_in_bed_minutes(stages),
        "quality": None,
    }


def _is_nap_only(payload_json: str) -> bool:
    """The API flags each sleep as main sleep and/or nap; one marked nap and not main is a nap."""
    payload = json.loads(payload_json)
    return bool(payload.get("nap")) and not payload.get("main_sleep")


def _recent_sleep(conn) -> tuple[dict | None, dict | None]:
    """(last_night, latest): `latest` is the main sleep of the newest synced night within
    LATEST_SLEEP_MAX_AGE; `last_night` is that same session only if it ended within
    LAST_NIGHT_MAX_AGE. A stale session is never mislabeled as last night, but the Today
    card can still show it, dated, instead of claiming there's no sleep data at all.

    A nap is never "last night": the newest night is the newest wake date of a session the
    API doesn't flag as a nap, and its main sleep is that date's longest session, the same
    rule /api/sleep and the coach use (main_sleep_by_night)."""
    now = datetime.now(TZ)
    rows = conn.execute(
        "SELECT id, start_time, end_time, payload_json FROM sleep_sessions "
        "WHERE end_time >= ? ORDER BY end_time DESC",
        ((now - LATEST_SLEEP_MAX_AGE).isoformat(),),
    ).fetchall()
    if not rows:
        return None, None
    newest = next((r for r in rows if not _is_nap_only(r[3])), rows[0])
    day = night_date(newest[2])
    row = max(
        (r for r in rows if night_date(r[2]) == day),
        key=lambda r: datetime.fromisoformat(r[2]) - datetime.fromisoformat(r[1]),
    )
    age = now - datetime.fromisoformat(row[2])
    if age > LATEST_SLEEP_MAX_AGE:
        return None, None
    latest = _session_summary(*row)
    # R11-06: the same `quality` /api/sleep gives that night (None for naps, CLASSIC, < 3 h).
    entry = night_qualities(conn, latest["night_date"]).get(latest["night_date"])
    if entry and entry["session_id"] == latest["id"]:
        latest["quality"] = entry["quality"]
    return (latest if age <= LAST_NIGHT_MAX_AGE else None), latest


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
        last_night_sleep, latest_sleep = _recent_sleep(conn)
        vitals = {metric: metric_summary(conn, metric, 28) for metric in VITALS_FOR_SUMMARY}
        today_activity = _today_activity(conn, today)
        recovery = compute_recovery(conn)
        hrv_q = hrv_quality(conn)
        # Same FR-013 flags the Vitals page shows, so a metric flagged there
        # is never shown as in range on Today.
        all_flags = compute_anomaly_flags(conn)
        early_warning = compute_early_warning(conn)
        rhythm_alerts = rhythm.alerts(conn, unseen_only=True)
    return {
        "date": today,
        "last_night_sleep": last_night_sleep,
        "latest_sleep": latest_sleep,
        "vitals": vitals,
        "today_activity": today_activity,
        "recovery": recovery,
        # RH-05: last night's overnight HRV coverage; a low-quality reading is left out.
        "hrv_quality": hrv_q,
        "anomaly_flags": annotate_flags({m: all_flags[m] for m in VITALS_FOR_SUMMARY if m in all_flags}),
        # 0.12.2 REW-02: several vitals drifting the worse way together, or None.
        "early_warning": early_warning,
        # RR-04: irregular-rhythm alerts not marked "Got it" yet, newest first.
        "rhythm_alerts": rhythm_alerts,
    }
