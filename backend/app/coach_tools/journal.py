"""log_journal (FR-011/FR-029): upsert one day's journal entry.

Canonical home of the journal entry shape (caffeine, alcohol, late_meal,
stress, gym, note, and a required 1-5 "felt" rating); app.api.journal reuses
JournalEntry from here so the dashboard form and this tool stay consistent.

FR-011a adds optional named mood tags from a fixed 10-tag preset list,
stored in their own `journal_mood_tags` table (not the `journal` row's JSON
blob) so tag frequency/correlation stays queryable with plain SQL.
"""

import json
from datetime import date as date_cls

from pydantic import BaseModel, Field

from app.db.session import get_connection

PLEASANT_MOOD_TAGS = ("content", "calm", "grateful", "energized", "happy")
UNPLEASANT_MOOD_TAGS = ("anxious", "stressed", "tired", "irritable", "overwhelmed")
MOOD_TAGS = PLEASANT_MOOD_TAGS + UNPLEASANT_MOOD_TAGS
_MOOD_TAG_SET = set(MOOD_TAGS)


class InvalidMoodTagError(ValueError):
    """Raised when a submitted mood tag is outside the fixed preset list."""

    def __init__(self, tag: str):
        super().__init__(f"Invalid mood tag {tag!r} — must be one of {sorted(_MOOD_TAG_SET)}")
        self.tag = tag


class JournalEntry(BaseModel):
    date: date_cls
    caffeine: bool = False
    alcohol: bool = False
    late_meal: bool = False
    stress: bool = False
    gym: bool = False
    note: str = ""
    felt_rating: int = Field(..., ge=1, le=5)
    mood_tags: list[str] = Field(default_factory=list)


def _mood_tags_for_date(conn, date_str: str) -> list[str]:
    rows = conn.execute(
        "SELECT tag FROM journal_mood_tags WHERE journal_date = ? ORDER BY tag", (date_str,)
    ).fetchall()
    return [tag for (tag,) in rows]


def mood_tags_for_dates(dates: list[str]) -> dict[str, list[str]]:
    """Bulk-fetch mood tags for a list of dates, for merging into GET responses."""
    if not dates:
        return {}
    with get_connection() as conn:
        placeholders = ",".join("?" * len(dates))
        rows = conn.execute(
            f"SELECT journal_date, tag FROM journal_mood_tags "
            f"WHERE journal_date IN ({placeholders}) ORDER BY journal_date, tag",
            dates,
        ).fetchall()
    result: dict[str, list[str]] = {d: [] for d in dates}
    for journal_date, tag in rows:
        result.setdefault(journal_date, []).append(tag)
    return result


def log_journal(
    date: date_cls | str,
    felt_rating: int,
    caffeine: bool = False,
    alcohol: bool = False,
    late_meal: bool = False,
    stress: bool = False,
    gym: bool = False,
    note: str = "",
    mood_tags: list[str] | None = None,
) -> dict:
    """Upsert a journal entry for `date`. One entry per calendar date;
    re-calling for the same date updates it rather than creating a duplicate.

    `mood_tags` (FR-011a), if given, must be a subset of the fixed preset
    list (see `MOOD_TAGS`) or `InvalidMoodTagError` is raised. The full tag
    set for that date is replaced, matching the upsert semantics of the
    other fields.
    """
    tags = list(dict.fromkeys(mood_tags or []))  # de-dupe, keep order
    for tag in tags:
        if tag not in _MOOD_TAG_SET:
            raise InvalidMoodTagError(tag)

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
    payload = entry.model_dump(mode="json", exclude={"mood_tags"})
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO journal (date, entry_json) VALUES (?, ?)
            ON CONFLICT(date) DO UPDATE SET entry_json = excluded.entry_json
            """,
            (date_str, json.dumps(payload)),
        )
        conn.execute("DELETE FROM journal_mood_tags WHERE journal_date = ?", (date_str,))
        if tags:
            conn.executemany(
                "INSERT INTO journal_mood_tags (journal_date, tag) VALUES (?, ?)",
                [(date_str, tag) for tag in tags],
            )
        conn.commit()
    payload["mood_tags"] = tags
    return payload
