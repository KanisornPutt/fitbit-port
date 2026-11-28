"""Goals (Dashboard Refinement phase): lets the user set a target for a
tracked metric and see progress against its current value, reusing the
existing metric-summary helper — no new computation layer, just the
previously-unused `goals` table (FR-021's sibling)."""

from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.api._queries import ALL_METRICS, VITALS_METRICS, metric_summary, today_str
from app.db.session import get_connection

router = APIRouter(prefix="/api/goals", tags=["goals"])


class GoalCreate(BaseModel):
    metric: str
    target: float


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


def _with_progress(conn, goal_id: int, metric: str, target: float, created_at: str) -> dict:
    summary = metric_summary(conn, metric, 28) if metric in ALL_METRICS else None
    current = summary["latest"] if summary else None
    current_date = summary["points"][-1]["date"] if summary and summary["points"] else None
    direction = goal_direction(metric)
    progress = None
    met = None
    if current is not None and target:
        progress, met = goal_progress(current, target, direction)
    # Daily-accumulating metrics (steps, energy, AZM) for today are still
    # filling up, so today's value isn't a final verdict. Vitals are nightly
    # readings and are final once synced.
    in_progress = current_date == today_str() and metric not in VITALS_METRICS
    return {
        "id": goal_id,
        "metric": metric,
        "target": target,
        "created_at": created_at,
        "current": current,
        "current_date": current_date,
        "direction": direction,
        "progress": progress,
        "met": met,
        "in_progress": in_progress,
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
    if goal.metric not in ALL_METRICS:
        raise HTTPException(status_code=400, detail=f"unknown metric: {goal.metric}")
    created_at = datetime.now(UTC).isoformat()
    with get_connection() as conn:
        cursor = conn.execute(
            "INSERT INTO goals (metric, target, created_at) VALUES (?, ?, ?)",
            (goal.metric, goal.target, created_at),
        )
        conn.commit()
        return _with_progress(conn, cursor.lastrowid, goal.metric, goal.target, created_at)
