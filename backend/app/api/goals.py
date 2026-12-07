"""Goals (Dashboard Refinement phase): lets the user set a target for a
tracked metric and see progress against its current value, reusing the
existing metric-summary helper — no new computation layer, just the
previously-unused `goals` table (FR-021's sibling)."""

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.api._queries import cutoff_str, rolling_average
from app.db.session import get_connection
from app.metrics.goals import (  # noqa: F401  (week_start re-exported)
    GOAL_METRICS,
    GOAL_ORDER,
    InvalidGoalError,
    goal_series,
    insert_goal,
    reorder_goals,
    update_goal_target,
    validate_goal,
    week_start,
    with_progress as _with_progress,
)

router = APIRouter(prefix="/api/goals", tags=["goals"])


class GoalCreate(BaseModel):
    metric: str
    target: float = Field(gt=0)


class GoalOrder(BaseModel):
    ids: list[int]


class GoalUpdate(BaseModel):
    target: float = Field(gt=0)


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
            f"SELECT id, metric, target, created_at FROM goals {GOAL_ORDER}"
        ).fetchall()
        goals = [_with_progress(conn, goal_id, metric, target, created_at) for goal_id, metric, target, created_at in rows]
    return {"goals": goals}


@router.put("/order")
def set_goal_order(order: GoalOrder) -> dict:
    """Save the order of all goals (the full list of ids, first to last)."""
    with get_connection() as conn:
        try:
            reorder_goals(conn, order.ids)
        except InvalidGoalError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    return list_goals()


@router.post("")
def create_goal(goal: GoalCreate) -> dict:
    try:
        validate_goal(goal.metric, goal.target)
    except InvalidGoalError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    with get_connection() as conn:
        return insert_goal(conn, goal.metric, goal.target)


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
        return update_goal_target(conn, goal_id, metric, update.target, created_at)


@router.delete("/{goal_id}", status_code=204)
def delete_goal(goal_id: int) -> None:
    with get_connection() as conn:
        _get_goal(conn, goal_id)
        conn.execute("DELETE FROM goals WHERE id = ?", (goal_id,))
        conn.commit()
