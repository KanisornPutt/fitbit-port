"""Generic metric-trend endpoint (FR-021), used across pages — the Activity
page's steps/active-minutes/sedentary-time lines, and anywhere else a single
metric's 7/28-day trend is needed."""

import json

from fastapi import APIRouter, HTTPException, Query

from app.api._queries import ALL_METRICS, cutoff_str, metric_summary
from app.db.session import get_connection

router = APIRouter(prefix="/api/trends", tags=["trends"])


@router.get("")
def get_trend(metric: str = Query(...), days: int = Query(28, ge=1, le=365)) -> dict:
    if metric not in ALL_METRICS:
        raise HTTPException(status_code=400, detail=f"unknown metric: {metric}")
    with get_connection() as conn:
        return metric_summary(conn, metric, days)


@router.get("/workouts")
def get_workout_trend(days: int = Query(28, ge=1, le=365)) -> dict:
    cutoff = cutoff_str(days)
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, start_time, end_time, payload_json FROM workouts "
            "WHERE start_time >= ? ORDER BY start_time DESC",
            (cutoff,),
        ).fetchall()

    workouts = []
    for wid, start, end, payload_json in rows:
        payload = json.loads(payload_json)
        workouts.append(
            {
                "id": wid,
                "start_time": start,
                "end_time": end,
                "exercise_type": payload.get("exercise_type"),
                "display_name": payload.get("display_name"),
                "metrics_summary": payload.get("metrics_summary"),
            }
        )
    return {"days": days, "workouts": workouts}
