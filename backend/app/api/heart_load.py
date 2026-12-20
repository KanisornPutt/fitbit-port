"""Heart load (0.13.x): weekly heart load, target and status for the Activity card, the Today tile
and the Insights weeks chart. See app/metrics/heart_load.py."""

from fastapi import APIRouter, Query

from app.db.session import get_connection
from app.metrics import heart_load

router = APIRouter(prefix="/api", tags=["heart-load"])


@router.get("/heart-load")
def get_heart_load(
    weeks: int = Query(heart_load.DEFAULT_WEEKS, ge=1, le=heart_load.MAX_WEEKS, description="Weeks to return, 1-26")
) -> dict:
    with get_connection() as conn:
        return heart_load.weeks_payload(conn, weeks)
