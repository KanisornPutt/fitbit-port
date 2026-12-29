"""Irregular-rhythm alerts: "Got it" on Today (RR-04). They are read with /api/summary and /api/vitals."""

from fastapi import APIRouter
from pydantic import BaseModel

from app import rhythm
from app.db.session import get_connection

router = APIRouter(prefix="/api/rhythm-alerts", tags=["rhythm"])


class Seen(BaseModel):
    ids: list[str]


@router.post("/seen")
def mark_seen(body: Seen) -> dict:
    """Only the alerts the page showed: one that synced in the meantime stays unread."""
    with get_connection() as conn:
        rhythm.mark_seen(conn, body.ids)
        conn.commit()
        return {"unseen": rhythm.alerts(conn, unseen_only=True)}
