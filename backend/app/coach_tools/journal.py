"""log_journal (FR-011/FR-029): upsert one day's journal entry.

Canonical home of the journal entry shape (caffeine, alcohol, late_meal,
stress, gym, note, and a required 1-5 "felt" rating); app.api.journal reuses
JournalEntry from here so the dashboard form and this tool stay consistent.

FR-011a adds optional named mood tags from a fixed 24-tag preset list
(Release 0.2, R2-03), and R2-04 adds a 14-id "factors" preset. Both are stored
in their own tables (`journal_mood_tags`, `journal_factors`), not the
`journal` row's JSON blob, so frequency/correlation stays queryable with
plain SQL. The habit booleans and `felt_rating` stay in the JSON blob.

Omitted-array semantics (mood_tags AND factors alike, R3-06): an omitted
(None) array KEEPS that date's existing set; an explicit [] CLEARS it; a list
of values REPLACES it. The dashboard always sends both arrays explicitly.

The habits and the note follow the same rule in `log_journal`: omitted (None)
KEEPS the saved value (False / "" on a new day), an explicit False or "" clears
it. `POST /api/journal` takes the whole form instead: `JournalEntry` fills a
habit or note left out of the request with False / "".
"""

import json
from datetime import UTC, datetime
from datetime import date as date_cls

from pydantic import BaseModel, Field

from app.db.session import get_connection

MOODS = (
    (1, "Unpleasant"),
    (2, "Mildly unpleasant"),
    (3, "Neutral"),
    (4, "Mildly pleasant"),
    (5, "Pleasant"),
)
PLEASANT_MOOD_TAGS = (
    "content", "calm", "grateful", "energized", "happy", "relaxed",
    "hopeful", "proud", "confident", "focused", "motivated", "peaceful",
)  # fmt: skip
UNPLEASANT_MOOD_TAGS = (
    "anxious", "stressed", "tired", "irritable", "overwhelmed", "sad",
    "lonely", "frustrated", "worried", "restless", "bored", "drained",
)  # fmt: skip
MOOD_TAGS = PLEASANT_MOOD_TAGS + UNPLEASANT_MOOD_TAGS
_MOOD_TAG_SET = set(MOOD_TAGS)

FACTORS = (
    ("health", "Health"),
    ("sleep", "Sleep"),
    ("fitness", "Fitness"),
    ("food_drink", "Food & drink"),
    ("work", "Work"),
    ("money", "Money"),
    ("partner", "Partner"),
    ("family", "Family"),
    ("friends", "Friends"),
    ("social_life", "Social life"),
    ("self_care", "Self-care"),
    ("hobbies", "Hobbies"),
    ("weather", "Weather"),
    ("travel", "Travel"),
)
FACTOR_IDS = tuple(fid for fid, _ in FACTORS)
_FACTOR_SET = set(FACTOR_IDS)

HABITS = (
    ("caffeine", "Caffeine"),
    ("alcohol", "Alcohol"),
    ("late_meal", "Late meal"),
    ("stress", "Stress"),
    ("gym", "Gym"),
)


def journal_options() -> dict:
    """Vocabulary served by GET /api/journal/options (server = source of truth)."""
    return {
        "moods": [{"value": v, "label": label} for v, label in MOODS],
        "mood_tags": {
            "pleasant": list(PLEASANT_MOOD_TAGS),
            "unpleasant": list(UNPLEASANT_MOOD_TAGS),
        },
        "factors": [{"id": i, "label": label} for i, label in FACTORS],
        "habits": [{"id": i, "label": label} for i, label in HABITS],
    }


class InvalidMoodTagError(ValueError):
    """Raised when a submitted mood tag is outside the fixed preset list."""

    def __init__(self, tag: str):
        super().__init__(f"Invalid mood tag {tag!r} — must be one of {sorted(_MOOD_TAG_SET)}")
        self.tag = tag


class InvalidFactorError(ValueError):
    """Raised when a submitted factor is outside the fixed preset list."""

    def __init__(self, factor: str):
        super().__init__(f"Invalid factor {factor!r} — must be one of {sorted(_FACTOR_SET)}")
        self.factor = factor


def validate_journal_vocabulary(
    mood_tags: list[str] | None, factors: list[str] | None
) -> tuple[list[str], list[str]]:
    """The ONE validation function shared by REST and MCP. De-dupes (keeping
    order); None validates as empty (callers decide keep vs clear). Raises InvalidMoodTagError / InvalidFactorError
    naming the first offending value."""
    tags = list(dict.fromkeys(mood_tags or []))
    for tag in tags:
        if tag not in _MOOD_TAG_SET:
            raise InvalidMoodTagError(tag)
    facs = list(dict.fromkeys(factors or []))
    for factor in facs:
        if factor not in _FACTOR_SET:
            raise InvalidFactorError(factor)
    return tags, facs


class JournalEntry(BaseModel):
    date: date_cls
    caffeine: bool = False
    alcohol: bool = False
    late_meal: bool = False
    stress: bool = False
    gym: bool = False
    note: str = ""
    felt_rating: int = Field(..., ge=1, le=5)
    mood_tags: list[str] | None = None  # None = keep existing, [] = clear
    factors: list[str] | None = None  # None = keep existing, [] = clear


def keep_saved_fields(entry: JournalEntry, saved: dict | None) -> JournalEntry:
    """`entry` with every habit and the note it wasn't given taken from `saved`
    (that date's stored entry, or None for a new day)."""
    kept = {
        key: saved[key]
        for key in (*(habit for habit, _ in HABITS), "note")
        if key not in entry.model_fields_set and (saved or {}).get(key) is not None
    }
    return entry.model_copy(update=kept)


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


def _factors_for_date(conn, date_str: str) -> list[str]:
    rows = conn.execute(
        "SELECT factor FROM journal_factors WHERE journal_date = ? ORDER BY factor", (date_str,)
    ).fetchall()
    return [f for (f,) in rows]


def factors_for_dates(dates: list[str]) -> dict[str, list[str]]:
    """Bulk-fetch factors for a list of dates, for merging into GET responses."""
    if not dates:
        return {}
    with get_connection() as conn:
        placeholders = ",".join("?" * len(dates))
        rows = conn.execute(
            f"SELECT journal_date, factor FROM journal_factors "
            f"WHERE journal_date IN ({placeholders}) ORDER BY journal_date, factor",
            dates,
        ).fetchall()
    result: dict[str, list[str]] = {d: [] for d in dates}
    for journal_date, factor in rows:
        result.setdefault(journal_date, []).append(factor)
    return result


def log_journal(
    date: date_cls | str,
    felt_rating: int,
    caffeine: bool | None = None,
    alcohol: bool | None = None,
    late_meal: bool | None = None,
    stress: bool | None = None,
    gym: bool | None = None,
    note: str | None = None,
    mood_tags: list[str] | None = None,
    factors: list[str] | None = None,
) -> dict:
    """Upsert a journal entry for `date`. One entry per calendar date;
    re-calling for the same date updates it rather than creating a duplicate.

    An omitted (None) habit or `note` KEEPS the saved value (False / "" on a new
    day); an explicit False or "" clears it.

    `mood_tags` / `factors`, if given, must be subsets of the fixed presets
    (`MOOD_TAGS`, `FACTOR_IDS`) or InvalidMoodTagError / InvalidFactorError is
    raised. A list REPLACES that date's full set, an explicit [] clears it, and
    an omitted (None) array KEEPS the existing set (R3-06).
    """
    tags, facs = validate_journal_vocabulary(mood_tags, factors)

    optional = {
        "caffeine": caffeine,
        "alcohol": alcohol,
        "late_meal": late_meal,
        "stress": stress,
        "gym": gym,
        "note": note,
    }
    entry = JournalEntry(
        date=date,
        felt_rating=felt_rating,
        **{key: value for key, value in optional.items() if value is not None},
    )
    date_str = entry.date.isoformat()
    now = datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
    with get_connection() as conn:
        row = conn.execute(
            "SELECT entry_json FROM journal WHERE date = ?", (date_str,)
        ).fetchone()
        entry = keep_saved_fields(entry, json.loads(row[0]) if row else None)
        payload = entry.model_dump(mode="json", exclude={"mood_tags", "factors"})
        conn.execute(
            """
            INSERT INTO journal (date, entry_json, logged_at, updated_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(date) DO UPDATE SET
                entry_json = excluded.entry_json,
                logged_at = COALESCE(journal.logged_at, excluded.logged_at),
                updated_at = excluded.updated_at
            """,
            (date_str, json.dumps(payload), now, now),
        )
        # logged_at is kept once set. A row that predates the column (NULL) takes
        # the time of its first save after it — its true original time is unknown.
        if mood_tags is not None:
            conn.execute("DELETE FROM journal_mood_tags WHERE journal_date = ?", (date_str,))
            if tags:
                conn.executemany(
                    "INSERT INTO journal_mood_tags (journal_date, tag) VALUES (?, ?)",
                    [(date_str, tag) for tag in tags],
                )
        else:
            tags = _mood_tags_for_date(conn, date_str)
        if factors is not None:
            conn.execute("DELETE FROM journal_factors WHERE journal_date = ?", (date_str,))
            if facs:
                conn.executemany(
                    "INSERT INTO journal_factors (journal_date, factor) VALUES (?, ?)",
                    [(date_str, f) for f in facs],
                )
        else:
            facs = _factors_for_date(conn, date_str)
        logged_at, updated_at = conn.execute(
            "SELECT logged_at, updated_at FROM journal WHERE date = ?", (date_str,)
        ).fetchone()
        conn.commit()
    payload["mood_tags"] = tags
    payload["factors"] = facs
    payload["logged_at"] = logged_at
    payload["updated_at"] = updated_at
    return payload
