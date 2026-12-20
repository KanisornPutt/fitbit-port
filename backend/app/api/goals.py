"""Goals (Dashboard Refinement phase): lets the user set a target for a
tracked metric and see progress against its current value, reusing the
existing metric-summary helper — no new computation layer, just the
previously-unused `goals` table (FR-021's sibling)."""

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, model_validator

from app.api._queries import cutoff_str, rolling_average
from app.db.session import get_connection
from app.metrics.goals import (  # noqa: F401  (week_start re-exported)
    GOAL_METRICS,
    SLEEP_GOAL_METRIC,
    TIME_METRICS,
    UNSET,
    InvalidGoalError,
    goal_rows,
    goal_series,
    insert_goal,
    reorder_goals,
    results_block,
    sleep_in_bed_by_night,
    update_goal,
    validate_goal,
    week_start,
)

router = APIRouter(prefix="/api/goals", tags=["goals"])


class GoalCreate(BaseModel):
    metric: str
    target: float | None = None  # a number; left out only with follow_target
    days_per_week: int | None = None  # RG-02: required for bedtime / wake_time, optional for daily goals
    follow_target: bool = False  # heart_load only: follow the weekly target instead of a number

    @model_validator(mode="after")
    def _needs_a_target(self):
        if self.target is None and not self.follow_target:
            raise ValueError("target is required (or follow_target for a heart load goal)")
        return self


class GoalOrder(BaseModel):
    ids: list[int]


class GoalUpdate(BaseModel):
    target: float | None = None
    days_per_week: int | None = None  # N only: null <-> number would change the kind (refused)
    follow_target: bool | None = None  # heart_load only: true = follow the weekly target (a number turns it off)


@router.get("/series")
def goal_metric_series(metric: str, days: int = Query(28, ge=1, le=365)) -> dict:
    """A goal metric's recent daily points plus averages, in the same shape as
    /api/trends, for the metrics /api/trends doesn't know (sleep, weekly AZM)."""
    if metric not in GOAL_METRICS:
        raise HTTPException(status_code=400, detail=f"unknown metric: {metric}")
    if metric in TIME_METRICS:
        raise HTTPException(status_code=400, detail=f"{metric} has no daily series; read it from /api/goals")
    with get_connection() as conn:
        series = goal_series(conn, metric, max(days, 28))
        in_bed = sleep_in_bed_by_night(conn, max(days, 28)) if metric == SLEEP_GOAL_METRIC else None
    cutoff = cutoff_str(days)
    points = [{"date": d, "value": v} for d, v in series if d >= cutoff]
    if in_bed is not None:  # RG-05b: time in bed next to time asleep
        for point in points:
            point["in_bed_minutes"] = in_bed.get(point["date"])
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
        goals = goal_rows(conn)
        results = results_block(conn)  # RG-05
    return {"goals": goals, "results": results}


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
        validate_goal(goal.metric, goal.target, goal.days_per_week, goal.follow_target)
    except InvalidGoalError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    with get_connection() as conn:
        try:
            return insert_goal(conn, goal.metric, None if goal.follow_target else goal.target, goal.days_per_week)
        except InvalidGoalError as exc:  # RG-13: a second goal of the same kind
            raise HTTPException(status_code=400, detail=str(exc)) from exc


def _get_goal(conn, goal_id: int):
    row = conn.execute(
        "SELECT id, metric, target, created_at FROM goals WHERE id = ?", (goal_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="goal not found")
    return row


@router.patch("/{goal_id}")
def update_goal_route(goal_id: int, update: GoalUpdate) -> dict:
    with get_connection() as conn:
        _get_goal(conn, goal_id)
        days = update.days_per_week if "days_per_week" in update.model_fields_set else UNSET
        try:
            return update_goal(conn, goal_id, target=update.target, days_per_week=days, follow_target=update.follow_target)
        except InvalidGoalError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/{goal_id}", status_code=204)
def delete_goal(goal_id: int) -> None:
    with get_connection() as conn:
        _get_goal(conn, goal_id)
        conn.execute("DELETE FROM goals WHERE id = ?", (goal_id,))
        conn.commit()
