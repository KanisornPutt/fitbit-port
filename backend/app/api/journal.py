"""Daily journal log (FR-011): lifestyle entries plus a required 1-5 "felt"
rating, so lifestyle data accumulates before the tuning phase needs it.
FR-011a adds optional named mood tags validated against a fixed preset list."""

import json
from datetime import date as date_cls

from fastapi import APIRouter, HTTPException, Query

from app.api._queries import cutoff_str
from app.coach_tools.journal import (
    InvalidFactorError,
    InvalidMoodTagError,
    JournalEntry,
    factors_for_dates,
    journal_options,
    log_journal,
    mood_tags_for_dates,
)
from app.db.session import get_connection

router = APIRouter(prefix="/api/journal", tags=["journal"])


@router.get("/options")
def get_journal_options() -> dict:
    """Journal vocabulary (moods, mood tags, factors, habits). The server is
    the single source of truth; the frontend renders from this."""
    return journal_options()


@router.get("")
def list_journal(
    days: int = Query(30, ge=1, le=365),
    start: date_cls | None = Query(None),
    end: date_cls | None = Query(None),
) -> dict:
    """List journal entries. Defaults to a `days`-back lookback from today
    (original behaviour); pass `start`/`end` (both required together) to
    fetch an explicit date range instead — used by the Journal history
    calendar to page through arbitrary months."""
    if (start is None) != (end is None):
        raise HTTPException(status_code=400, detail="start and end must both be provided")

    with get_connection() as conn:
        if start is not None and end is not None:
            rows = conn.execute(
                "SELECT entry_json, logged_at, updated_at FROM journal "
                "WHERE date >= ? AND date <= ? ORDER BY date",
                (start.isoformat(), end.isoformat()),
            ).fetchall()
        else:
            cutoff = cutoff_str(days)
            rows = conn.execute(
                "SELECT entry_json, logged_at, updated_at FROM journal "
                "WHERE date >= ? ORDER BY date DESC",
                (cutoff,),
            ).fetchall()

    entries = []
    for entry_json, logged_at, updated_at in rows:
        entry = json.loads(entry_json)
        entry["logged_at"] = logged_at
        entry["updated_at"] = updated_at
        entries.append(entry)
    dates = [entry["date"] for entry in entries]
    tags_by_date = mood_tags_for_dates(dates)
    factors_by_date = factors_for_dates(dates)
    for entry in entries:
        entry["mood_tags"] = tags_by_date.get(entry["date"], [])
        entry["factors"] = factors_by_date.get(entry["date"], [])
    return {"entries": entries}


@router.post("")
def upsert_journal(entry: JournalEntry) -> dict:
    """Upsert by date. An omitted `mood_tags` / `factors` KEEPS that date's
    existing set; an explicit `[]` clears it. The dashboard sends both."""
    try:
        return log_journal(
            date=entry.date,
            felt_rating=entry.felt_rating,
            caffeine=entry.caffeine,
            alcohol=entry.alcohol,
            late_meal=entry.late_meal,
            stress=entry.stress,
            gym=entry.gym,
            note=entry.note,
            mood_tags=entry.mood_tags,
            factors=entry.factors,
        )
    except (InvalidMoodTagError, InvalidFactorError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
