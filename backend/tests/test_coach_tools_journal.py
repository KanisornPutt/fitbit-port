import json

import pytest
from pydantic import ValidationError

from app.coach_tools.journal import InvalidMoodTagError, log_journal
from app.db.session import get_connection


def _entry_row(date_str: str) -> dict:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT entry_json FROM journal WHERE date = ?", (date_str,)
        ).fetchone()
    assert row is not None
    return json.loads(row[0])


def test_log_journal_requires_felt_rating(tmp_db):
    with pytest.raises(ValidationError):
        log_journal(date="2026-11-20", felt_rating=None)


@pytest.mark.parametrize("felt_rating", [0, 6, -1])
def test_log_journal_rejects_out_of_range_felt_rating(tmp_db, felt_rating):
    with pytest.raises(ValidationError):
        log_journal(date="2026-11-20", felt_rating=felt_rating)


def test_log_journal_writes_the_journal_table(tmp_db):
    result = log_journal(
        date="2026-11-20",
        felt_rating=4,
        caffeine=True,
        gym=True,
        note="felt good",
    )

    assert result["felt_rating"] == 4
    assert result["note"] == "felt good"
    assert result["caffeine"] is True
    assert result["alcohol"] is False
    assert result["mood_tags"] == []

    stored = _entry_row("2026-11-20")
    assert stored == {k: v for k, v in result.items() if k != "mood_tags"}


def test_log_journal_resubmitting_same_date_updates_instead_of_duplicating(tmp_db):
    log_journal(date="2026-11-20", felt_rating=4, note="felt good")
    log_journal(date="2026-11-20", felt_rating=2, note="rough day")

    with get_connection() as conn:
        count = conn.execute(
            "SELECT COUNT(*) FROM journal WHERE date = ?", ("2026-11-20",)
        ).fetchone()[0]
    assert count == 1

    stored = _entry_row("2026-11-20")
    assert stored["felt_rating"] == 2
    assert stored["note"] == "rough day"


def test_log_journal_different_dates_create_separate_entries(tmp_db):
    log_journal(date="2026-11-20", felt_rating=3)
    log_journal(date="2026-11-21", felt_rating=5)

    with get_connection() as conn:
        count = conn.execute("SELECT COUNT(*) FROM journal").fetchone()[0]
    assert count == 2


def test_log_journal_stores_mood_tags(tmp_db):
    result = log_journal(date="2026-11-20", felt_rating=4, mood_tags=["calm", "grateful"])

    assert sorted(result["mood_tags"]) == ["calm", "grateful"]
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT tag FROM journal_mood_tags WHERE journal_date = ? ORDER BY tag",
            ("2026-11-20",),
        ).fetchall()
    assert [tag for (tag,) in rows] == ["calm", "grateful"]


def test_log_journal_rejects_unknown_mood_tag(tmp_db):
    with pytest.raises(InvalidMoodTagError):
        log_journal(date="2026-11-20", felt_rating=4, mood_tags=["euphoric"])


def test_log_journal_resubmitting_replaces_full_mood_tag_set(tmp_db):
    log_journal(date="2026-11-20", felt_rating=4, mood_tags=["calm", "grateful"])
    result = log_journal(date="2026-11-20", felt_rating=2, mood_tags=["anxious"])

    assert result["mood_tags"] == ["anxious"]
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT tag FROM journal_mood_tags WHERE journal_date = ?", ("2026-11-20",)
        ).fetchall()
    assert [tag for (tag,) in rows] == ["anxious"]


def test_log_journal_resubmitting_with_no_tags_clears_them(tmp_db):
    log_journal(date="2026-11-20", felt_rating=4, mood_tags=["calm"])
    result = log_journal(date="2026-11-20", felt_rating=3)

    assert result["mood_tags"] == []
    with get_connection() as conn:
        count = conn.execute(
            "SELECT COUNT(*) FROM journal_mood_tags WHERE journal_date = ?", ("2026-11-20",)
        ).fetchone()[0]
    assert count == 0


def test_log_journal_dedupes_repeated_tags(tmp_db):
    result = log_journal(date="2026-11-20", felt_rating=4, mood_tags=["calm", "calm"])

    assert result["mood_tags"] == ["calm"]
