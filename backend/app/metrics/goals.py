"""Goal progress (R2-16/R2-17): which metrics a goal can track and how far
along each goal is. Lives in the metrics layer so the dashboard's /api/goals
and coach_tools.get_goals report identical numbers."""

from datetime import date, timedelta

from app.api._queries import (
    ALL_METRICS,
    VITALS_METRICS,
    cutoff_str,
    get_metric_series,
    metric_summary,
    today_str,
)
from app.metrics.service import sleep_minutes_by_night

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


def weekly_progress(conn, metric: str, target: float) -> dict:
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


def with_progress(conn, goal_id: int, metric: str, target: float, created_at: str) -> dict:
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
        return {**base, **weekly_progress(conn, metric, target)}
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
