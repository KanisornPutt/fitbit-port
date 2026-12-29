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
    assert stored == {k: v for k, v in result.items() if k not in ("mood_tags", "factors", "logged_at", "updated_at")}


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


def test_log_journal_empty_arrays_clear_sets(tmp_db):
    log_journal(date="2026-11-20", felt_rating=4, mood_tags=["calm"], factors=["work"])
    result = log_journal(date="2026-11-20", felt_rating=3, mood_tags=[], factors=[])

    assert result["mood_tags"] == []
    assert result["factors"] == []
    with get_connection() as conn:
        n_tags = conn.execute("SELECT COUNT(*) FROM journal_mood_tags").fetchone()[0]
        n_facs = conn.execute("SELECT COUNT(*) FROM journal_factors").fetchone()[0]
    assert (n_tags, n_facs) == (0, 0)


def test_log_journal_omitted_arrays_keep_existing_sets(tmp_db):
    log_journal(date="2026-11-20", felt_rating=4, mood_tags=["calm"], factors=["work"])
    result = log_journal(date="2026-11-20", felt_rating=2)

    assert result["felt_rating"] == 2
    assert result["mood_tags"] == ["calm"]
    assert result["factors"] == ["work"]
    # Each array is independent: clearing one keeps the other.
    result = log_journal(date="2026-11-20", felt_rating=2, mood_tags=[])
    assert result["mood_tags"] == []
    assert result["factors"] == ["work"]


def test_log_journal_values_replace_sets(tmp_db):
    log_journal(date="2026-11-20", felt_rating=4, mood_tags=["calm"], factors=["work"])
    result = log_journal(date="2026-11-20", felt_rating=4, mood_tags=["sad"], factors=["sleep"])

    assert result["mood_tags"] == ["sad"]
    assert result["factors"] == ["sleep"]


def test_log_journal_dedupes_repeated_tags(tmp_db):
    result = log_journal(date="2026-11-20", felt_rating=4, mood_tags=["calm", "calm"])

    assert result["mood_tags"] == ["calm"]


def test_mcp_and_coach_tools_and_rest_store_the_same_row(tmp_db):
    """REST, coach_tools and the MCP wrapper share one validator/writer."""
    from fastapi.testclient import TestClient

    from app.main import app
    from mcp_server.server import log_journal as mcp_log_journal

    kwargs = dict(
        felt_rating=4, caffeine=True, gym=True, note="n",
        mood_tags=["calm", "drained"], factors=["work", "social_life"],
    )
    direct = log_journal(date="2026-11-01", **kwargs)
    via_mcp = mcp_log_journal(date="2026-11-02", **kwargs)
    rest = TestClient(app).post("/api/journal", json=dict(kwargs, date="2026-11-03")).json()
    strip = lambda d: {k: v for k, v in d.items() if k != "date"}  # noqa: E731
    assert strip(direct) == strip(via_mcp) == strip(rest)
    got = {e["date"]: e for e in TestClient(app).get("/api/journal?days=365").json()["entries"]}
    assert strip(got["2026-11-01"]) == strip(got["2026-11-02"]) == strip(got["2026-11-03"])


def test_invalid_factor_raises_naming_value(tmp_db):
    from app.coach_tools.journal import InvalidFactorError

    with pytest.raises(InvalidFactorError, match="astrology"):
        log_journal(date="2026-11-20", felt_rating=3, factors=["astrology"])


def test_mcp_invalid_factor_is_clean_tool_error(tmp_db):
    from mcp.server.mcpserver.exceptions import ToolError

    from mcp_server.server import log_journal as mcp_log_journal

    with pytest.raises(ToolError, match="astrology"):
        mcp_log_journal(date="2026-11-20", felt_rating=3, factors=["astrology"])


def test_habits_and_felt_rating_blob_unchanged_and_correlations_unaffected(tmp_db):
    """JSON blob keeps only the original fields, so FR-018/FR-019 readers
    (compute_journal_correlations reads entry_json) see identical data."""
    log_journal(date="2026-11-20", felt_rating=2, alcohol=True, mood_tags=["sad"], factors=["work"])
    assert _entry_row("2026-11-20") == {
        "date": "2026-11-20", "caffeine": False, "alcohol": True, "late_meal": False,
        "stress": False, "gym": False, "note": "", "felt_rating": 2,
    }
    from app.metrics.service import compute_journal_correlations

    with get_connection() as conn:
        results = compute_journal_correlations(conn)
    assert all(r["n"] == 0 or r["sufficient"] is False for r in results)


FULL_DAY = dict(
    date="2026-11-20", felt_rating=4, caffeine=True, alcohol=True, late_meal=True,
    stress=True, gym=True, note="felt good",
)


def test_log_journal_omitted_habits_and_note_keep_saved_values(tmp_db):
    log_journal(**FULL_DAY)
    result = log_journal(date="2026-11-20", felt_rating=2)

    assert _entry_row("2026-11-20") == {**FULL_DAY, "felt_rating": 2}
    assert {k: result[k] for k in FULL_DAY} == {**FULL_DAY, "felt_rating": 2}


def test_log_journal_explicit_false_and_empty_note_clear(tmp_db):
    log_journal(**FULL_DAY)
    log_journal(date="2026-11-20", felt_rating=4, alcohol=False, note="")

    assert _entry_row("2026-11-20") == {**FULL_DAY, "alcohol": False, "note": ""}


def test_log_journal_new_day_defaults_omitted_habits_and_note(tmp_db):
    log_journal(**FULL_DAY)
    log_journal(date="2026-11-21", felt_rating=3, gym=True)

    assert _entry_row("2026-11-21") == {
        "date": "2026-11-21", "caffeine": False, "alcohol": False, "late_meal": False,
        "stress": False, "gym": True, "note": "", "felt_rating": 3,
    }
