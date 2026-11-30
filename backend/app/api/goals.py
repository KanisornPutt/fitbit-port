"""Goals (Dashboard Refinement phase): lets the user set a target for a
tracked metric and see progress against its current value, reusing the
existing metric-summary helper — no new computation layer, just the
previously-unused `goals` table (FR-021's sibling)."""

from datetime import UTC, date, datetime, timedelta

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.api._queries import (
    ALL_METRICS,
    VITALS_METRICS,
    cutoff_str,
    get_metric_series,
    metric_summary,
    rolling_average,
    today_str,
)
from app.db.session import get_connection
from app.metrics.service import sleep_minutes_by_night

router = APIRouter(prefix="/api/goals", tags=["goals"])


class GoalCreate(BaseModel):
    metric: str
    target: float = Field(gt=0)


class GoalUpdate(BaseModel):
    target: float = Field(gt=0)


# Goal-only metrics that aren't plain daily series in ALL_METRICS:
# `sleep_minutes_per_night` (R2-16) is derived from sleep sessions, and
# `active_zone_minutes` (R2-17) is a WEEKLY goal: the target is a per-week
# total (WHO guideline: 150), progress is the Monday-start week to date.
SLEEP_GOAL_METRIC = "sleep_minutes_per_night"
WEEKLY_METRICS = {"active_zone_minutes": "active_zone_minutes_total"}
GOAL_METRICS = ALL_METRICS | {SLEEP_GOAL_METRIC} | set(WEEKLY_METRICS)


def week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def goal_series(conn, metric: str, days: int) -> list[tuple[str, float]]:
    """Daily (date, value) points for any goal metric. A weekly metric returns
    its underlying daily series (the per-day progress toward the weekly total)."""
    if metric == SLEEP_GOAL_METRIC:
        cutoff = cutoff_str(days)
        return [(d, v) for d, v in sleep_minutes_by_night(conn, days) if d >= cutoff]
    metric = WEEKLY_METRICS.get(metric, metric)
    cutoff = cutoff_str(days)
    return [(d, v) for d, v in get_metric_series(conn, metric, days) if d >= cutoff]


# Metrics where a lower value is the better one; every other goal metric is
# higher-is-better. Progress and goal-met both follow the direction.
LOWER_IS_BETTER = {"resting_heart_rate_bpm"}


def goal_direction(metric: str) -> str:
    return "lower" if metric in LOWER_IS_BETTER else "higher"


def goal_progress(current: float, target: float, direction: str) -> tuple[float, bool]:
    """(progress in [0, 1], met). Higher-is-better: current / target.
    Lower-is-better: target / current, so being above target reads as
    partial progress and at/below target as met."""
    if direction == "lower":
        met = current <= target
        progress = 1.0 if met else (target / current if current > 0 else 0.0)
    else:
        met = current >= target
        progress = current / target
    return max(0.0, min(1.0, progress)), met


def _weekly_progress(conn, metric: str, target: float) -> dict:
    today = date.fromisoformat(today_str())
    start = week_start(today)
    series = dict(goal_series(conn, metric, 8 + today.weekday()))
    daily = [
        {"date": (start + timedelta(days=i)).isoformat(), "value": series.get((start + timedelta(days=i)).isoformat())}
        for i in range(7)
    ]
    values = [d["value"] for d in daily if d["value"] is not None]
    current = round(sum(values), 2) if values else None
    current_date = max((d["date"] for d in daily if d["value"] is not None), default=None)
    progress, met = (None, None)
    if current is not None and target:
        progress, met = goal_progress(current, target, "higher")
    return {
        "period": "week",
        "period_start": start.isoformat(),
        "daily": daily,
        "current": current,
        "current_date": current_date,
        "progress": progress,
        "met": met,
        # The week is open until Sunday ends: reaching the target settles it.
        "in_progress": not met,
    }


def _with_progress(conn, goal_id: int, metric: str, target: float, created_at: str) -> dict:
    base = {
        "id": goal_id,
        "metric": metric,
        "target": target,
        "created_at": created_at,
        "direction": goal_direction(metric),
        "period": "day",
        "period_start": None,
        "daily": None,
    }
    if metric in WEEKLY_METRICS:
        return {**base, **_weekly_progress(conn, metric, target)}
    if metric in ALL_METRICS:
        summary = metric_summary(conn, metric, 28)
    elif metric == SLEEP_GOAL_METRIC:
        points = [{"date": d, "value": v} for d, v in goal_series(conn, metric, 28)]
        summary = {"points": points, "latest": points[-1]["value"] if points else None}
    else:
        summary = None
    current = summary["latest"] if summary else None
    current_date = summary["points"][-1]["date"] if summary and summary["points"] else None
    direction = base["direction"]
    progress = None
    met = None
    if current is not None and target:
        progress, met = goal_progress(current, target, direction)
    # Daily-accumulating metrics (steps, energy, AZM) for today are still
    # filling up, so today's value isn't a final verdict. Vitals and sleep
    # are nightly readings and are final once synced.
    in_progress = (
        current_date == today_str() and metric not in VITALS_METRICS and metric != SLEEP_GOAL_METRIC
    )
    return {
        **base,
        "current": current,
        "current_date": current_date,
        "progress": progress,
        "met": met,
        "in_progress": in_progress,
    }


@router.get("/series")
def goal_metric_series(metric: str, days: int = Query(28, ge=1, le=365)) -> dict:
    """A goal metric's recent daily points plus averages, in the same shape as
    /api/trends, for the metrics /api/trends doesn't know (sleep, weekly AZM)."""
    if metric not in GOAL_METRICS:
        raise HTTPException(status_code=400, detail=f"unknown metric: {metric}")
    with get_connection() as conn:
        series = goal_series(conn, metric, max(days, 28))
    cutoff = cutoff_str(days)
    points = [{"date": d, "value": v} for d, v in series if d >= cutoff]
    return {
        "metric": metric,
        "points": points,
        "latest": points[-1]["value"] if points else None,
        "avg_7d": rolling_average(series, 7),
        "avg_28d": rolling_average(series, 28),
    }


@router.get("")
def list_goals() -> dict:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, metric, target, created_at FROM goals ORDER BY created_at DESC"
        ).fetchall()
        goals = [_with_progress(conn, goal_id, metric, target, created_at) for goal_id, metric, target, created_at in rows]
    return {"goals": goals}


@router.post("")
def create_goal(goal: GoalCreate) -> dict:
    if goal.metric not in GOAL_METRICS:
        raise HTTPException(status_code=400, detail=f"unknown metric: {goal.metric}")
    created_at = datetime.now(UTC).isoformat()
    with get_connection() as conn:
        cursor = conn.execute(
            "INSERT INTO goals (metric, target, created_at) VALUES (?, ?, ?)",
            (goal.metric, goal.target, created_at),
        )
        conn.commit()
        return _with_progress(conn, cursor.lastrowid, goal.metric, goal.target, created_at)


def _get_goal(conn, goal_id: int):
    row = conn.execute(
        "SELECT id, metric, target, created_at FROM goals WHERE id = ?", (goal_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="goal not found")
    return row


@router.patch("/{goal_id}")
def update_goal(goal_id: int, update: GoalUpdate) -> dict:
    with get_connection() as conn:
        _, metric, _, created_at = _get_goal(conn, goal_id)
        conn.execute("UPDATE goals SET target = ? WHERE id = ?", (update.target, goal_id))
        conn.commit()
        return _with_progress(conn, goal_id, metric, update.target, created_at)


@router.delete("/{goal_id}", status_code=204)
def delete_goal(goal_id: int) -> None:
    with get_connection() as conn:
        _get_goal(conn, goal_id)
        conn.execute("DELETE FROM goals WHERE id = ?", (goal_id,))
        conn.commit()
