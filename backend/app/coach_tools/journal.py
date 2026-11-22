"""log_journal (FR-011/FR-029): upsert one day's journal entry.

Canonical home of the journal entry shape (caffeine, alcohol, late_meal,
stress, gym, note, and a required 1-5 "felt" rating); app.api.journal reuses
JournalEntry from here so the dashboard form and this tool stay consistent.
"""

import json
from datetime import date as date_cls

from pydantic import BaseModel, Field

from app.db.session import get_connection


class JournalEntry(BaseModel):
    date: date_cls
    caffeine: bool = False
    alcohol: bool = False
    late_meal: bool = False
    stress: bool = False
    gym: bool = False
    note: str = ""
    felt_rating: int = Field(..., ge=1, le=5)


def log_journal(
    date: date_cls | str,
    felt_rating: int,
    caffeine: bool = False,
    alcohol: bool = False,
    late_meal: bool = False,
    stress: bool = False,
    gym: bool = False,
    note: str = "",
) -> dict:
    """Upsert a journal entry for `date`. One entry per calendar date;
    re-calling for the same date updates it rather than creating a duplicate.
    """
    entry = JournalEntry(
        date=date,
        caffeine=caffeine,
        alcohol=alcohol,
        late_meal=late_meal,
        stress=stress,
        gym=gym,
        note=note,
        felt_rating=felt_rating,
    )
    date_str = entry.date.isoformat()
    payload = entry.model_dump(mode="json")
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO journal (date, entry_json) VALUES (?, ?)
            ON CONFLICT(date) DO UPDATE SET entry_json = excluded.entry_json
            """,
            (date_str, json.dumps(payload)),
        )
        conn.commit()
    return payload
