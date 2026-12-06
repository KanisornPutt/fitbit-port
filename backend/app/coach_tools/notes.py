"""Coach notes (R4-07, FR-034): short memory lines the coach saves after the
user agrees, kept in the existing `coach_notes` table and shown as plain data
on the dashboard's Today page (R4-08).

`source` records who wrote the note: `desktop` (Claude Desktop / Claude Code via
MCP), `chat` (the in-dashboard chat) or `digest` (the opt-in morning note).
`for_date` is the local day the note is about (default today).
"""

from datetime import UTC, datetime

from app.api._queries import TZ, today_str
from app.coach_tools.reads import InvalidDateError, _parse_day
from app.db.session import get_connection

NOTE_MAX_CHARS = 600
SOURCES = ("desktop", "chat", "digest")
DEFAULT_LIST_LIMIT = 30
MAX_LIST_LIMIT = 100


class InvalidNoteError(ValueError):
    """An empty or over-long note, an unknown source, or a bad limit."""


class NoteNotFoundError(LookupError):
    pass


def _local_day(created_at: str) -> str:
    try:
        return datetime.fromisoformat(created_at).astimezone(TZ).date().isoformat()
    except ValueError:
        return created_at[:10]


def _row(row) -> dict:
    note_id, created_at, note, source, for_date = row
    return {
        "id": note_id,
        "created_at": created_at,
        "note": note,
        "source": source,
        "for_date": for_date or _local_day(created_at),
    }


def save_coach_note(note: str, date: str | None = None, source: str = "desktop") -> dict:
    """Save one note. `date` is YYYY-MM-DD, "today" or "yesterday" (default today)."""
    text = (note or "").strip()
    if not text:
        raise InvalidNoteError("The note is empty: give one short sentence to save.")
    if len(text) > NOTE_MAX_CHARS:
        raise InvalidNoteError(
            f"The note is {len(text)} characters; the limit is {NOTE_MAX_CHARS}. Shorten it to one or two sentences."
        )
    if source not in SOURCES:
        raise InvalidNoteError(f"Unknown source {source!r}. Valid sources: {', '.join(SOURCES)}")
    for_date = _parse_day(date).isoformat() if date else today_str()
    created_at = datetime.now(UTC).isoformat()
    with get_connection() as conn:
        cursor = conn.execute(
            "INSERT INTO coach_notes (created_at, note, source, for_date) VALUES (?, ?, ?, ?)",
            (created_at, text, source, for_date),
        )
        conn.commit()
        return {"id": cursor.lastrowid, "created_at": created_at, "note": text, "source": source, "for_date": for_date}


def list_coach_notes(limit: int = DEFAULT_LIST_LIMIT) -> dict:
    """Newest first (by when it was saved)."""
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= MAX_LIST_LIMIT:
        raise InvalidNoteError(f"limit must be a whole number from 1 to {MAX_LIST_LIMIT}")
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, created_at, note, source, for_date FROM coach_notes ORDER BY created_at DESC, id DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return {"notes": [_row(r) for r in rows]}


def delete_coach_note(note_id: int) -> dict:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT id, created_at, note, source, for_date FROM coach_notes WHERE id = ?", (note_id,)
        ).fetchone()
        if row is None:
            raise NoteNotFoundError(f"No coach note with id {note_id}")
        conn.execute("DELETE FROM coach_notes WHERE id = ?", (note_id,))
        conn.commit()
    return {"deleted": _row(row)}


__all__ = [
    "NOTE_MAX_CHARS",
    "InvalidDateError",
    "InvalidNoteError",
    "NoteNotFoundError",
    "delete_coach_note",
    "list_coach_notes",
    "save_coach_note",
]
