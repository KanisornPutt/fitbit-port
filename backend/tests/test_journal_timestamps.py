"""journal.logged_at / updated_at: migration, upsert semantics, API shape."""

import json
import sqlite3
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from app.coach_tools import journal as journal_mod
from app.coach_tools.journal import log_journal
from app.db import session as db_session
from app.main import app

ENTRY = {"date": "2026-11-20", "felt_rating": 4}


def _columns(path) -> list[str]:
    conn = sqlite3.connect(path)
    try:
        return [r[1] for r in conn.execute("PRAGMA table_info(journal)")]
    finally:
        conn.close()


def test_migration_adds_columns_idempotently_and_keeps_old_rows(tmp_path, monkeypatch):
    path = tmp_path / "legacy.db"
    legacy = sqlite3.connect(path)
    legacy.execute("CREATE TABLE journal (date TEXT PRIMARY KEY, entry_json TEXT NOT NULL)")
    legacy.execute("INSERT INTO journal VALUES ('2026-11-01', ?)", (json.dumps({"date": "2026-11-01"}),))
    legacy.commit()
    legacy.close()
    monkeypatch.setattr(db_session, "DB_PATH", path)

    db_session.init_db()
    assert _columns(path)[-2:] == ["logged_at", "updated_at"]
    db_session.init_db()  # second run: no error, no duplicate columns
    cols = _columns(path)
    assert cols.count("logged_at") == 1 and cols.count("updated_at") == 1

    conn = sqlite3.connect(path)
    row = conn.execute("SELECT date, entry_json, logged_at, updated_at FROM journal").fetchall()
    conn.close()
    assert row == [("2026-11-01", json.dumps({"date": "2026-11-01"}), None, None)]


def test_logged_at_kept_and_updated_at_changes(tmp_db, monkeypatch):
    times = iter([datetime(2026, 11, 20, 13, 45, tzinfo=UTC), datetime(2026, 11, 20, 14, 10, tzinfo=UTC)])

    class FakeDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return next(times)

    monkeypatch.setattr(journal_mod, "datetime", FakeDatetime)

    first = log_journal(**ENTRY)
    second = log_journal(date="2026-11-20", felt_rating=2)

    assert first["logged_at"] == "2026-11-20T13:45:00Z" == first["updated_at"]
    assert second["logged_at"] == "2026-11-20T13:45:00Z"
    assert second["updated_at"] == "2026-11-20T14:10:00Z"


def test_timestamps_not_stored_in_entry_json(tmp_db):
    log_journal(**ENTRY)
    (blob,) = tmp_db.execute("SELECT entry_json FROM journal").fetchone()
    assert "logged_at" not in json.loads(blob) and "updated_at" not in json.loads(blob)


def test_get_shape_post_response_and_old_rows_null(tmp_db):
    tmp_db.execute(
        "INSERT INTO journal (date, entry_json) VALUES (?, ?)",
        ("2026-11-19", json.dumps({"date": "2026-11-19", "felt_rating": 3, "note": ""})),
    )
    tmp_db.commit()
    client = TestClient(app)
    posted = client.post("/api/journal", json={**ENTRY, "date": "2026-11-20"}).json()
    assert posted["logged_at"] and posted["updated_at"]
    for key in ("logged_at", "updated_at"):
        assert datetime.fromisoformat(posted[key].replace("Z", "+00:00")) > datetime.now(UTC) - timedelta(minutes=1)

    entries = {
        e["date"]: e
        for e in client.get("/api/journal", params={"start": "2026-11-01", "end": "2026-11-30"}).json()["entries"]
    }
    assert entries["2026-11-19"]["logged_at"] is None and entries["2026-11-19"]["updated_at"] is None
    assert entries["2026-11-20"]["logged_at"] == posted["logged_at"]
    assert entries["2026-11-20"]["updated_at"] == posted["updated_at"]


def test_resaving_an_old_row_gives_it_a_logged_time(tmp_db):
    # Regression: rows from before the columns existed kept logged_at NULL forever,
    # so re-saving them never showed "Logged at …" on Today.
    tmp_db.execute("INSERT INTO journal (date, entry_json) VALUES ('2026-11-19', '{}')")
    tmp_db.commit()
    result = log_journal(date="2026-11-19", felt_rating=3)
    assert result["logged_at"] is not None
    assert result["logged_at"] == result["updated_at"]
    again = log_journal(date="2026-11-19", felt_rating=4)
    assert again["logged_at"] == result["logged_at"]


def test_init_db_repairs_rows_resaved_before_the_fix(tmp_db):
    from app.db.session import init_db

    tmp_db.execute(
        "INSERT INTO journal (date, entry_json, logged_at, updated_at) VALUES "
        "('2026-11-18', '{}', NULL, '2026-12-05T14:24:06Z'), ('2026-11-17', '{}', NULL, NULL)"
    )
    tmp_db.commit()
    init_db()
    rows = dict(tmp_db.execute("SELECT date, logged_at FROM journal WHERE date IN ('2026-11-17','2026-11-18')").fetchall())
    assert rows["2026-11-18"] == "2026-12-05T14:24:06Z"
    assert rows["2026-11-17"] is None
