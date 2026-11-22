"""Daily journal log (FR-011): lifestyle entries plus a required 1-5 "felt"
rating, so lifestyle data accumulates before the tuning phase needs it."""

import json

from fastapi import APIRouter, Query

from app.api._queries import cutoff_str
from app.coach_tools.journal import JournalEntry, log_journal
from app.db.session import get_connection

router = APIRouter(prefix="/api/journal", tags=["journal"])


@router.get("")
def list_journal(days: int = Query(30, ge=1, le=365)) -> dict:
    cutoff = cutoff_str(days)
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT entry_json FROM journal WHERE date >= ? ORDER BY date DESC",
            (cutoff,),
        ).fetchall()
    return {"entries": [json.loads(entry_json) for (entry_json,) in rows]}


@router.post("")
def upsert_journal(entry: JournalEntry) -> dict:
    return log_journal(
        date=entry.date,
        felt_rating=entry.felt_rating,
        caffeine=entry.caffeine,
        alcohol=entry.alcohol,
        late_meal=entry.late_meal,
        stress=entry.stress,
        gym=entry.gym,
        note=entry.note,
    )
