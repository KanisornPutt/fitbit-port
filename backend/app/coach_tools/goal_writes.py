"""set_goal (R4-07, FR-029): create or update the active goal for a metric,
through the same validation and progress maths as the Goals API
(app.metrics.goals), so the dashboard and the coach never disagree.

RG-06: bedtime / wake_time goals take a clock time ("23:30" or minutes after midnight) and
nights a week. RG-16: a goal has a kind (every_day, days_a_week, weekly_total); set_goal takes an
optional `kind` and never changes one goal into another kind."""

import re

from app.db.session import get_connection
from app.metrics import goals as goal_metrics
from app.metrics.goals import UNSET, InvalidGoalError

__all__ = ["InvalidGoalError", "UNSET", "parse_target", "plan_set_goal", "set_goal"]

_CLOCK_RE = re.compile(r"^\s*(\d{1,2}):(\d{2})\s*([AaPp][Mm])?\s*$")


def parse_target(metric: str, target):
    """A time goal's target may be "HH:MM" (24-hour, or with am/pm) or minutes after midnight;
    other goals take a number. Returns the number to store. Raises InvalidGoalError."""
    if isinstance(target, str) and metric in goal_metrics.TIME_METRICS:
        match = _CLOCK_RE.match(target)
        if match:
            hours, minutes, ampm = int(match[1]), int(match[2]), (match[3] or "").lower()
            if ampm:
                if not 1 <= hours <= 12:
                    raise InvalidGoalError(f"{target!r} is not a time of day")
                hours = hours % 12 + (12 if ampm == "pm" else 0)
            if hours > 23 or minutes > 59:
                raise InvalidGoalError(f"{target!r} is not a time of day")
            return hours * 60 + minutes
        try:
            return float(target)
        except ValueError:
            raise InvalidGoalError(f"{target!r} is not a time of day: use HH:MM, like 23:30") from None
    if isinstance(target, bool) or not isinstance(target, (int, float)):
        raise InvalidGoalError("target must be a number greater than 0")
    return target


_COACH_KINDS = (goal_metrics.EVERY_DAY, goal_metrics.DAYS_A_WEEK, goal_metrics.WEEKLY_TOTAL)


def plan_set_goal(conn, metric: str, kind, days_per_week):
    """RG-16 / D-G16: decide what set_goal does, without writing. Returns (existing goal or None,
    kind of the goal to create or keep, days_per_week it will have). Raises InvalidGoalError."""
    if days_per_week is not None and (isinstance(days_per_week, bool) or not goal_metrics._is_whole(days_per_week)):
        raise InvalidGoalError("days_per_week must be a whole number from 1 to 7")
    if kind is not None:
        allowed = (goal_metrics.EVERY_DAY, goal_metrics.NIGHTS_A_WEEK) if metric in goal_metrics.TIME_METRICS else _COACH_KINDS
        if kind not in allowed:
            raise InvalidGoalError(f"kind must be one of: {', '.join(allowed)}")
        if kind == goal_metrics.WEEKLY_TOTAL and metric not in goal_metrics.WEEKLY_METRICS:
            raise InvalidGoalError("weekly_total is only for active_zone_minutes")
    existing, create_kind = goal_metrics.resolve_goal(conn, metric, kind)
    if existing is not None:
        have = existing["kind"]
        if days_per_week is not None and have in (goal_metrics.EVERY_DAY, goal_metrics.WEEKLY_TOTAL):
            raise InvalidGoalError(
                f"Your {metric.replace('_', ' ')} goal is {have.replace('_', ' ')}: "
                "days_per_week would change its kind. Use kind="
                + ("nights_a_week" if metric in goal_metrics.TIME_METRICS else "days_a_week")
                + " to add one"
            )
        days = existing["days_per_week"] if days_per_week is None else days_per_week
        return existing, have, days
    # Creating. A given N means days a week (nights for bedtime / wake time).
    if create_kind is None:
        create_kind = goal_metrics.goal_kind(metric, days_per_week)
    if create_kind in (goal_metrics.EVERY_DAY, goal_metrics.WEEKLY_TOTAL):
        if days_per_week is not None:
            raise InvalidGoalError("days_per_week only applies to a days-a-week goal")
        if metric in goal_metrics.WEEKLY_METRICS and create_kind == goal_metrics.EVERY_DAY:
            raise InvalidGoalError("active_zone_minutes goals are weekly_total or days_a_week")
        if metric not in goal_metrics.WEEKLY_METRICS and create_kind == goal_metrics.WEEKLY_TOTAL:
            raise InvalidGoalError("weekly_total is only for active_zone_minutes")
    elif days_per_week is None:
        raise InvalidGoalError("days_per_week (1 to 7) is required for a days-a-week or nights-a-week goal")
    return None, create_kind, days_per_week


def set_goal(metric: str, target, kind: str | None = None, days_per_week: int | None = None) -> dict:
    """Return {"before": goal-or-None, "after": goal, "action": "created"|"updated"|"unchanged"}.

    Without `kind` it changes the metric's only goal, creates one (every day; weekly total for
    zone minutes; days a week if days_per_week is given) when there is none, and refuses when
    there are two. With `kind` it changes or creates that kind. It never changes a goal's kind.
    `days_per_week` (N) is for days-a-week and time goals; left out it keeps the current N."""
    target = parse_target(metric, target)
    with get_connection() as conn:
        before, _kind, days = plan_set_goal(conn, metric, kind, days_per_week)
        goal_metrics.validate_goal(metric, target, days)
        if before is None:
            return {"action": "created", "before": None, "after": goal_metrics.insert_goal(conn, metric, target, days)}
        if before["target"] == target and before["days_per_week"] == days and not before.get("follow_target"):
            return {"action": "unchanged", "before": before, "after": before}
        after = goal_metrics.update_goal(conn, before["id"], target=target, days_per_week=days)
        return {"action": "updated", "before": before, "after": after}
