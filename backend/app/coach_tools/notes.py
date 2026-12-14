"""Coach notes (R4-07, FR-034): short memory lines the coach saves after the
user agrees, kept in the existing `coach_notes` table and shown as plain data
on the dashboard's Today page (R4-08).

`source` records who wrote the note: `desktop` (Claude Desktop / Claude Code via
MCP), `chat` (the in-dashboard chat) or `digest` (the opt-in morning note).
`for_date` is the local day the note is about (default today).

R4-22: a third kind, `insight`, is a pattern-level observation (e.g. "HRV runs higher in
weeks with 3+ workouts") written by the weekly review; like `note` it has no status.

R4-17: a note has a `kind`: `note` (an observation, no status) or `try` (a
suggestion). A try carries a light `status` (`open`, `done`, `skipped`) and
`status_at`. It is not a to-do list: no due dates or reminders. An `open` try
whose `for_date` is more than 7 days before today is reported as
`expired: true` ("no answer"); that is computed on read and nothing is stored
or deleted.
"""

from datetime import UTC, date, datetime, timedelta

from app.api._queries import TZ, today_str
from app.coach_tools.reads import InvalidDateError, _parse_day
from app.db.session import get_connection

NOTE_MAX_CHARS = 600
# Morning digest notes are a short recap plus up to six data bullets, so they get more room.
DIGEST_NOTE_MAX_CHARS = 1600  # recap 420 + 6 bullets up to the 180-char safety cap (0.12.2)
SOURCES = ("desktop", "chat", "digest")
KINDS = ("note", "try", "insight")
# 0.12.2 RWR-03: the automatic weekly review is stored as a coach note too, but only
# app/chat/weekly.py writes it (never the coach's save tool), and it stays out of the
# normal notes list (Today's card, get_coach_notes); list_weekly_reviews() reads it.
REVIEW_KIND = "review"
REVIEW_SOURCE = "weekly"
# Above the longest review format_review can make (recap 640 + 7 lines of up to 242 + breaks,
# about 2,340), so a saved review is never cut here; this is only a guard against runaway text.
REVIEW_MAX_CHARS = 2600
STATUSES = ("open", "done", "skipped")
TRY_EXPIRY_DAYS = 7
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


_COLUMNS = "id, created_at, note, source, for_date, kind, status, status_at"


def _row(row) -> dict:
    note_id, created_at, note, source, for_date, kind, status, status_at = row
    kind = kind or "note"
    for_date = for_date or _local_day(created_at)
    if kind == "try":
        status = status or "open"
        expired = status == "open" and (_today() - _date(for_date)).days > TRY_EXPIRY_DAYS
    else:
        status, status_at, expired = None, None, False
    return {
        "id": note_id,
        "created_at": created_at,
        "note": note,
        "source": source,
        "for_date": for_date,
        "kind": kind,
        "status": status,
        "status_at": status_at,
        "expired": expired,
    }


def _today():
    return _date(today_str())


def _date(day: str):
    return datetime.strptime(day[:10], "%Y-%m-%d").date()


def save_coach_note(note: str, date: str | None = None, source: str = "desktop", kind: str = "note") -> dict:
    """Save one note. `date` is YYYY-MM-DD, "today" or "yesterday" (default today).
    `kind` is "note" (observation), "try" (a suggestion; starts `open`) or
    "insight" (a longer-term pattern; no status)."""
    text = (note or "").strip()
    if not text:
        raise InvalidNoteError("The note is empty: give one short sentence to save.")
    limit = DIGEST_NOTE_MAX_CHARS if source == "digest" else NOTE_MAX_CHARS
    if len(text) > limit:
        raise InvalidNoteError(
            f"The note is {len(text)} characters; the limit is {limit}. Shorten it to one or two sentences."
        )
    if source not in SOURCES:
        raise InvalidNoteError(f"Unknown source {source!r}. Valid sources: {', '.join(SOURCES)}")
    if kind not in KINDS:
        raise InvalidNoteError(f"Unknown kind {kind!r}. Valid kinds: {', '.join(KINDS)}")
    for_date = _parse_day(date).isoformat() if date else today_str()
    created_at = datetime.now(UTC).isoformat()
    status = "open" if kind == "try" else None
    status_at = created_at if kind == "try" else None
    with get_connection() as conn:
        cursor = conn.execute(
            "INSERT INTO coach_notes (created_at, note, source, for_date, kind, status, status_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (created_at, text, source, for_date, kind, status, status_at),
        )
        conn.commit()
        row = conn.execute(f"SELECT {_COLUMNS} FROM coach_notes WHERE id = ?", (cursor.lastrowid,)).fetchone()
    return _row(row)


def list_coach_notes(limit: int = DEFAULT_LIST_LIMIT) -> dict:
    """Newest first (by when it was saved)."""
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= MAX_LIST_LIMIT:
        raise InvalidNoteError(f"limit must be a whole number from 1 to {MAX_LIST_LIMIT}")
    with get_connection() as conn:
        rows = conn.execute(
            f"SELECT {_COLUMNS} FROM coach_notes WHERE COALESCE(kind, 'note') != ? "
            "ORDER BY created_at DESC, id DESC LIMIT ?",
            (REVIEW_KIND, limit),
        ).fetchall()
    return {"notes": [_row(r) for r in rows]}


def save_weekly_review(text: str, end: str) -> dict:
    """Save the weekly review of the 7 days ending `end` (YYYY-MM-DD), replacing any earlier
    review of the same 7 days. Reviews of other periods are kept."""
    text = (text or "").strip()
    if not text:
        raise InvalidNoteError("The review is empty.")
    text = text[:REVIEW_MAX_CHARS]
    created_at = datetime.now(UTC).isoformat()
    with get_connection() as conn:
        conn.execute("DELETE FROM coach_notes WHERE kind = ? AND for_date = ?", (REVIEW_KIND, end))
        cursor = conn.execute(
            "INSERT INTO coach_notes (created_at, note, source, for_date, kind, status, status_at) "
            "VALUES (?, ?, ?, ?, ?, NULL, NULL)",
            (created_at, text, REVIEW_SOURCE, end, REVIEW_KIND),
        )
        conn.commit()
        row = conn.execute(f"SELECT {_COLUMNS} FROM coach_notes WHERE id = ?", (cursor.lastrowid,)).fetchone()
    return _row(row)


def list_weekly_reviews(limit: int = 9) -> list[dict]:
    """Newest period first."""
    with get_connection() as conn:
        rows = conn.execute(
            f"SELECT {_COLUMNS} FROM coach_notes WHERE kind = ? ORDER BY for_date DESC, id DESC LIMIT ?",
            (REVIEW_KIND, limit),
        ).fetchall()
    return [_row(r) for r in rows]


def get_weekly_reviews(limit: int = 4) -> dict:
    """The coach's read of past automatic weekly reviews (0.12.2), newest period first:
    {"reviews": [{"start", "end", "written_at", "text"}]}. limit is 1-12."""
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 12:
        raise InvalidNoteError("limit must be a whole number from 1 to 12.")
    out = []
    for r in list_weekly_reviews(limit):
        end = date.fromisoformat(r["for_date"])
        out.append(
            {
                "start": (end - timedelta(days=6)).isoformat(),
                "end": r["for_date"],
                "written_at": r["created_at"],
                "text": r["note"],
            }
        )
    return {"reviews": out}


def get_coach_note(note_id: int) -> dict:
    with get_connection() as conn:
        row = conn.execute(f"SELECT {_COLUMNS} FROM coach_notes WHERE id = ?", (note_id,)).fetchone()
    if row is None:
        raise NoteNotFoundError(f"No coach note with id {note_id}")
    return _row(row)


def delete_coach_note(note_id: int) -> dict:
    with get_connection() as conn:
        row = conn.execute(f"SELECT {_COLUMNS} FROM coach_notes WHERE id = ?", (note_id,)).fetchone()
        if row is None:
            raise NoteNotFoundError(f"No coach note with id {note_id}")
        conn.execute("DELETE FROM coach_notes WHERE id = ?", (note_id,))
        conn.commit()
    return {"deleted": _row(row)}


def update_coach_note(note_id: int, status: str, allow_open: bool = False) -> dict:
    """Mark a try `done` or `skipped`. Only tries have a status. `allow_open`
    lets the dashboard undo an answer (back to `open`); the coach tool doesn't."""
    allowed = STATUSES if allow_open else ("done", "skipped")
    if status not in allowed:
        raise InvalidNoteError(f"Unknown status {status!r}. Valid statuses: {', '.join(allowed)}")
    with get_connection() as conn:
        row = conn.execute(f"SELECT {_COLUMNS} FROM coach_notes WHERE id = ?", (note_id,)).fetchone()
        if row is None:
            raise NoteNotFoundError(f"No coach note with id {note_id}")
        if (row[5] or "note") != "try":
            raise InvalidNoteError(f"Coach note {note_id} is an observation, not a try: only tries have a status.")
        status_at = None if status == "open" else datetime.now(UTC).isoformat()
        conn.execute("UPDATE coach_notes SET status = ?, status_at = ? WHERE id = ?", (status, status_at, note_id))
        conn.commit()
        row = conn.execute(f"SELECT {_COLUMNS} FROM coach_notes WHERE id = ?", (note_id,)).fetchone()
    return _row(row)


__all__ = [
    "DIGEST_NOTE_MAX_CHARS",
    "get_weekly_reviews",
    "KINDS",
    "list_weekly_reviews",
    "save_weekly_review",
    "NOTE_MAX_CHARS",
    "STATUSES",
    "TRY_EXPIRY_DAYS",
    "InvalidDateError",
    "InvalidNoteError",
    "NoteNotFoundError",
    "delete_coach_note",
    "get_coach_note",
    "list_coach_notes",
    "save_coach_note",
    "update_coach_note",
]
