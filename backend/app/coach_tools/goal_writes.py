"""set_goal (R4-07, FR-029): create or update the active goal for a metric,
through the same validation and progress maths as the Goals API
(app.metrics.goals), so the dashboard and the coach never disagree."""

from app.db.session import get_connection
from app.metrics import goals as goal_metrics
from app.metrics.goals import InvalidGoalError

__all__ = ["InvalidGoalError", "set_goal"]


def set_goal(metric: str, target: float) -> dict:
    """Return {"before": goal-or-None, "after": goal, "action": "created"|"updated"|"unchanged"}.

    The active goal is the metric's newest one; if there is none, a goal is created.
    """
    if isinstance(target, bool) or not isinstance(target, (int, float)):
        raise InvalidGoalError("target must be a number greater than 0")
    goal_metrics.validate_goal(metric, target)
    with get_connection() as conn:
        before = goal_metrics.find_active_goal(conn, metric)
        if before is None:
            return {"action": "created", "before": None, "after": goal_metrics.insert_goal(conn, metric, target)}
        if before["target"] == target:
            return {"action": "unchanged", "before": before, "after": before}
        after = goal_metrics.update_goal_target(conn, before["id"], metric, target, before["created_at"])
        return {"action": "updated", "before": before, "after": after}
