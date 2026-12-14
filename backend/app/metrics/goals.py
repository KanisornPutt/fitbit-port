"""Goal progress (R2-16/R2-17): which metrics a goal can track and how far
along each goal is. Lives in the metrics layer so the dashboard's /api/goals
and coach_tools.get_goals report identical numbers."""

from datetime import UTC, date, datetime, timedelta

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


PAST_WEEKS = 8


def past_weeks(conn, metric: str, target: float, weeks: int = PAST_WEEKS) -> list[dict]:
    """0.12.2 RPW-01: the last `weeks` completed Monday-to-Sunday weeks, oldest first, each
    judged against today's target: {start, end, total, days_with_data, met}. A week with no
    synced day has total and met None."""
    today = date.fromisoformat(today_str())
    this_start = week_start(today)
    first = this_start - timedelta(weeks=weeks)
    series = dict(goal_series(conn, metric, (today - first).days + 1))
    out = []
    for w in range(weeks):
        start = first + timedelta(weeks=w)
        days = [(start + timedelta(days=i)).isoformat() for i in range(7)]
        values = [series[d] for d in days if series.get(d) is not None]
        total = round(sum(values), 2) if values else None
        met = goal_progress(total, target, "higher")[1] if total is not None and target else None
        out.append(
            {"start": days[0], "end": days[-1], "total": total, "days_with_data": len(values), "met": met}
        )
    return out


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
        "past_weeks": past_weeks(conn, metric, target),
        "last_week": _week_days(conn, metric, target, start - timedelta(weeks=1)),
    }


def _week_days(conn, metric: str, target: float, start: date) -> dict:
    """0.12.2: one completed Monday-to-Sunday week with its 7 days, for the Goals card's
    "Last week" tab: {start, end, daily, total, met} (total and met None with no data)."""
    today = date.fromisoformat(today_str())
    series = dict(goal_series(conn, metric, (today - start).days + 1))
    days = [(start + timedelta(days=i)).isoformat() for i in range(7)]
    daily = [{"date": d, "value": series.get(d)} for d in days]
    values = [x["value"] for x in daily if x["value"] is not None]
    total = round(sum(values), 2) if values else None
    met = goal_progress(total, target, "higher")[1] if total is not None and target else None
    return {"start": days[0], "end": days[-1], "daily": daily, "total": total, "met": met}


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


# ---------------------------------------------------------------------------
# Writes, shared by the Goals API and the coach's set_goal tool (R4-07)
# ---------------------------------------------------------------------------


class InvalidGoalError(ValueError):
    """Unknown metric or a non-positive target."""


def validate_goal(metric: str, target: float) -> None:
    if metric not in GOAL_METRICS:
        raise InvalidGoalError(f"unknown metric: {metric}")
    if not target > 0:
        raise InvalidGoalError("target must be greater than 0")


GOAL_ORDER = "ORDER BY position IS NULL, position, id"


def reorder_goals(conn, ids: list[int]) -> None:
    """Save the goal order. `ids` must be exactly the current set of goal ids."""
    current = {row[0] for row in conn.execute("SELECT id FROM goals")}
    if len(ids) != len(set(ids)) or set(ids) != current:
        raise InvalidGoalError("ids must list every current goal exactly once")
    conn.executemany("UPDATE goals SET position = ? WHERE id = ?", [(i, goal_id) for i, goal_id in enumerate(ids)])
    conn.commit()


def insert_goal(conn, metric: str, target: float) -> dict:
    """Create a goal (at the end of the order) and return it with its progress.
    The metric must already be validated."""
    created_at = datetime.now(UTC).isoformat()
    cursor = conn.execute(
        "INSERT INTO goals (metric, target, created_at, position) "
        "VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM goals))",
        (metric, target, created_at),
    )
    conn.commit()
    return with_progress(conn, cursor.lastrowid, metric, target, created_at)


def find_active_goal(conn, metric: str) -> dict | None:
    """The metric's active goal: its newest row (the dashboard allows more than one)."""
    row = conn.execute(
        "SELECT id, metric, target, created_at FROM goals WHERE metric = ? "
        "ORDER BY created_at DESC, id DESC LIMIT 1",
        (metric,),
    ).fetchone()
    return None if row is None else with_progress(conn, *row)


def update_goal_target(conn, goal_id: int, metric: str, target: float, created_at: str) -> dict:
    conn.execute("UPDATE goals SET target = ? WHERE id = ?", (target, goal_id))
    conn.commit()
    return with_progress(conn, goal_id, metric, target, created_at)
