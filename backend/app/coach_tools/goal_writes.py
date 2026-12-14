"""set_goal (R4-07, FR-029): create or update the active goal for a metric,
through the same validation and progress maths as the Goals API
(app.metrics.goals), so the dashboard and the coach never disagree.

RG-06: bedtime / wake_time goals take a clock time ("23:30" or minutes after midnight) and
nights a week; daily goals may take days_per_week (None = leave it as it is)."""

import re

from app.db.session import get_connection
from app.metrics import goals as goal_metrics
from app.metrics.goals import UNSET, InvalidGoalError

__all__ = ["InvalidGoalError", "UNSET", "parse_target", "set_goal"]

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


def set_goal(metric: str, target, days_per_week=UNSET) -> dict:
    """Return {"before": goal-or-None, "after": goal, "action": "created"|"updated"|"unchanged"}.

    The active goal is the metric's newest one; if there is none, a goal is created.
    `days_per_week` left out keeps an existing goal's setting; 0 or None clears it."""
    target = parse_target(metric, target)
    if days_per_week is not UNSET and not days_per_week:
        days_per_week = None
    with get_connection() as conn:
        before = goal_metrics.find_active_goal(conn, metric)
        if before is None:
            days = None if days_per_week is UNSET else days_per_week
            goal_metrics.validate_goal(metric, target, days)
            return {"action": "created", "before": None, "after": goal_metrics.insert_goal(conn, metric, target, days)}
        days = before["days_per_week"] if days_per_week is UNSET else days_per_week
        goal_metrics.validate_goal(metric, target, days)
        if before["target"] == target and before["days_per_week"] == days:
            return {"action": "unchanged", "before": before, "after": before}
        after = goal_metrics.update_goal(conn, before["id"], target=target, days_per_week=days)
        return {"action": "updated", "before": before, "after": after}
