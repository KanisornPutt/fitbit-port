import sqlite3

import pytest

from datetime import date, timedelta

from app.api._queries import today_str
from app.coach_tools import (
    InvalidGoalError,
    InvalidNoteError,
    NoteNotFoundError,
    delete_coach_note,
    list_coach_notes,
    save_coach_note,
    set_goal,
    update_coach_note,
)
from app.coach_tools.reads import InvalidDateError
from app.db import session as db_session
from app.db.session import get_connection


def test_save_trims_and_defaults(tmp_db):
    saved = save_coach_note("  Keep the evening walk.  ")
    assert saved["note"] == "Keep the evening walk."
    assert saved["source"] == "desktop"
    assert saved["for_date"] == today_str()
    assert list_coach_notes()["notes"][0] == saved


def test_save_for_given_date(tmp_db):
    assert save_coach_note("x", "2026-12-01")["for_date"] == "2026-12-01"


@pytest.mark.parametrize("bad", ["", "   ", None])
def test_save_rejects_empty(tmp_db, bad):
    with pytest.raises(InvalidNoteError):
        save_coach_note(bad)


def test_save_length_limit(tmp_db):
    assert save_coach_note("x" * 600)
    with pytest.raises(InvalidNoteError, match="601"):
        save_coach_note("x" * 601)


def test_save_rejects_bad_date_and_source(tmp_db):
    with pytest.raises(InvalidDateError):
        save_coach_note("x", "2999-01-01")
    with pytest.raises(InvalidNoteError):
        save_coach_note("x", source="robot")
    assert list_coach_notes()["notes"] == []


def test_list_newest_first_and_limit(tmp_db):
    ids = [save_coach_note(f"n{i}")["id"] for i in range(5)]
    assert [n["id"] for n in list_coach_notes(3)["notes"]] == ids[::-1][:3]
    for bad in (0, 101, "5", True):
        with pytest.raises(InvalidNoteError):
            list_coach_notes(bad)


def test_old_rows_without_source_still_list(tmp_db):
    with get_connection() as conn:
        conn.execute("INSERT INTO coach_notes (created_at, note) VALUES ('2026-12-05T20:00:00+00:00', 'old')")
        conn.commit()
    note = list_coach_notes()["notes"][0]
    assert note["source"] is None
    assert note["for_date"].startswith("2026-12-0")


def test_delete(tmp_db):
    saved = save_coach_note("bye")
    assert delete_coach_note(saved["id"])["deleted"]["note"] == "bye"
    with pytest.raises(NoteNotFoundError):
        delete_coach_note(saved["id"])


def test_migration_adds_columns_to_old_table_idempotently(tmp_path, monkeypatch):
    path = tmp_path / "old.db"
    monkeypatch.setattr(db_session, "DB_PATH", path)
    conn = sqlite3.connect(path)
    conn.executescript(
        "CREATE TABLE coach_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, note TEXT NOT NULL);"
        "INSERT INTO coach_notes (created_at, note) VALUES ('2026-12-01T10:00:00+00:00', 'kept');"
    )
    conn.close()
    db_session.init_db()
    db_session.init_db()
    with get_connection() as c:
        cols = [r[1] for r in c.execute("PRAGMA table_info(coach_notes)")]
        assert cols.count("source") == 1 and cols.count("for_date") == 1
        assert c.execute("SELECT note FROM coach_notes").fetchone()[0] == "kept"


def test_set_goal_create_update_unchanged(tmp_db):
    first = set_goal("steps", 8000)
    assert first["action"] == "created" and first["before"] is None and first["after"]["target"] == 8000
    second = set_goal("steps", 9000)
    assert second["action"] == "updated"
    assert second["before"]["target"] == 8000 and second["after"]["target"] == 9000
    assert set_goal("steps", 9000)["action"] == "unchanged"
    with get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM goals").fetchone()[0] == 1


def test_set_goal_with_legacy_duplicates_needs_a_kind_then_updates_newest(tmp_db):
    with get_connection() as conn:
        conn.execute("INSERT INTO goals (metric, target, created_at) VALUES ('steps', 5000, '2026-01-01T00:00:00+00:00')")
        conn.execute("INSERT INTO goals (metric, target, created_at) VALUES ('steps', 6000, '2026-02-01T00:00:00+00:00')")
        conn.commit()
    with pytest.raises(InvalidGoalError, match="which kind"):
        set_goal("steps", 7000)
    assert set_goal("steps", 7000, kind="every_day")["before"]["target"] == 6000
    with get_connection() as conn:
        assert sorted(r[0] for r in conn.execute("SELECT target FROM goals")) == [5000, 7000]


@pytest.mark.parametrize("metric,target", [("nope", 5), ("steps", 0), ("steps", -1), ("steps", "9"), ("steps", True)])
def test_set_goal_validation(tmp_db, metric, target):
    with pytest.raises(InvalidGoalError):
        set_goal(metric, target)


def _days_ago(n: int) -> str:
    return (date.fromisoformat(today_str()) - timedelta(days=n)).isoformat()


def test_default_kind_is_note_without_status(tmp_db):
    saved = save_coach_note("obs")
    assert (saved["kind"], saved["status"], saved["status_at"], saved["expired"]) == ("note", None, None, False)


def test_try_starts_open(tmp_db):
    saved = save_coach_note("Lights out by 12:30.", kind="try")
    assert (saved["kind"], saved["status"], saved["expired"]) == ("try", "open", False)
    assert saved["status_at"]
    assert list_coach_notes()["notes"][0] == saved


def test_unknown_kind_rejected(tmp_db):
    with pytest.raises(InvalidNoteError, match="kind"):
        save_coach_note("x", kind="todo")


def test_old_rows_read_as_note(tmp_db):
    with get_connection() as conn:
        conn.execute("INSERT INTO coach_notes (created_at, note) VALUES ('2026-12-05T20:00:00+00:00', 'old')")
        conn.commit()
    note = list_coach_notes()["notes"][0]
    assert (note["kind"], note["status"], note["expired"]) == ("note", None, False)


def test_expiry_boundary_is_more_than_seven_days(tmp_db):
    seven = save_coach_note("seven", _days_ago(7), kind="try")
    eight = save_coach_note("eight", _days_ago(8), kind="try")
    flags = {n["id"]: n["expired"] for n in list_coach_notes()["notes"]}
    assert flags[seven["id"]] is False
    assert flags[eight["id"]] is True
    assert eight["expired"] is True and eight["status"] == "open"  # stored status untouched


def test_answered_try_never_expires_and_nothing_is_deleted(tmp_db):
    old = save_coach_note("old", _days_ago(30), kind="try")
    update_coach_note(old["id"], "skipped")
    assert list_coach_notes()["notes"][0]["expired"] is False
    save_coach_note("older open", _days_ago(30), kind="try")
    assert len(list_coach_notes()["notes"]) == 2


def test_update_status_and_validation(tmp_db):
    t = save_coach_note("try it", kind="try")
    done = update_coach_note(t["id"], "done")
    assert done["status"] == "done" and done["status_at"]
    assert update_coach_note(t["id"], "skipped")["status"] == "skipped"
    with pytest.raises(InvalidNoteError):
        update_coach_note(t["id"], "open")  # the coach can't reopen
    with pytest.raises(InvalidNoteError):
        update_coach_note(t["id"], "bogus", allow_open=True)
    back = update_coach_note(t["id"], "open", allow_open=True)
    assert back["status"] == "open" and back["status_at"] is None
    with pytest.raises(NoteNotFoundError):
        update_coach_note(999, "done")


def test_update_rejects_observations(tmp_db):
    n = save_coach_note("obs")
    with pytest.raises(InvalidNoteError, match="not a try"):
        update_coach_note(n["id"], "done")


def test_migration_adds_try_columns_once(tmp_path, monkeypatch):
    monkeypatch.setattr(db_session, "DB_PATH", tmp_path / "old2.db")
    conn = sqlite3.connect(tmp_path / "old2.db")
    conn.executescript(
        "CREATE TABLE coach_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, note TEXT NOT NULL, source TEXT, for_date TEXT);"
        "INSERT INTO coach_notes (created_at, note) VALUES ('2026-12-01T10:00:00+00:00', 'kept');"
    )
    conn.close()
    db_session.init_db()
    db_session.init_db()
    with get_connection() as c:
        cols = [r[1] for r in c.execute("PRAGMA table_info(coach_notes)")]
    assert [cols.count(x) for x in ("kind", "status", "status_at")] == [1, 1, 1]
    assert list_coach_notes()["notes"][0]["kind"] == "note"


def test_insight_kind_has_no_status(tmp_db):
    saved = save_coach_note("HRV runs higher in weeks with 3+ workouts.", _days_ago(30), kind="insight")
    assert (saved["kind"], saved["status"], saved["status_at"], saved["expired"]) == ("insight", None, None, False)
    with pytest.raises(InvalidNoteError, match="not a try"):
        update_coach_note(saved["id"], "done")
