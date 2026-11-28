"""Insights page backing endpoint (FR-026): journal-vs-metric correlations,
plus the same recovery/anomaly/training-load/sedentary derived metrics shown
elsewhere, gathered in one place (this data also feeds the coach, FR-031)."""

from fastapi import APIRouter

from app.db.session import get_connection
from app.metrics.service import compute_insights

router = APIRouter(prefix="/api", tags=["insights"])


@router.get("/insights")
def get_insights() -> dict:
    with get_connection() as conn:
        return compute_insights(conn)
