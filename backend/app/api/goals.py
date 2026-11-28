"""Goals (Dashboard Refinement phase): lets the user set a target for a
tracked metric and see progress against its current value, reusing the
existing metric-summary helper — no new computation layer, just the
previously-unused `goals` table (FR-021's sibling)."""

from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.api._queries import ALL_METRICS, metric_summary
from app.db.session import get_connection

router = APIRouter(prefix="/api/goals", tags=["goals"])


class GoalCreate(BaseModel):
    metric: str
    target: float


def _with_progress(conn, goal_id: int, metric: str, target: float, created_at: str) -> dict:
    current = metric_summary(conn, metric, 28)["latest"] if metric in ALL_METRICS else None
    progress = None
    if current is not None and target:
        progress = max(0.0, min(1.0, current / target))
    return {
        "id": goal_id,
        "metric": metric,
        "target": target,
        "created_at": created_at,
        "current": current,
        "progress": progress,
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
