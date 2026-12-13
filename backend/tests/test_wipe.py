"""Wipe data (account switch): temp databases and invented IDs only."""

import gzip
import sqlite3

import pytest
from fastapi.testclient import TestClient

from app import app_settings, backup, wipe
from app.auth import token_store
from app.config import settings
from app.db import session as db_session
from app.main import app


def _table_names(conn) -> set[str]:
    return {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")}


def _fill_every_column(conn, table: str) -> None:
    cols = conn.execute(f"PRAGMA table_info({table})").fetchall()
    kinds = {"INTEGER": 1, "REAL": 1.0, "BLOB": b"x"}
    values = [kinds.get((c[2] or "").split()[0].upper(), "x") for c in cols]
    conn.execute(f"INSERT INTO {table} VALUES ({','.join('?' * len(cols))})", values)


PREFERENCES = {
    "sync_lookback_days": "120", "backup_time": "02:30", "backup_auto": "0",
    "coach_digest_enabled": "0", "coach_digest_model": "m", "coach_page_notes_enabled": "0",
}


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(db_session, "DB_PATH", tmp_path / "live.db")
    db_session.init_db()
    (tmp_path / "bk").mkdir()
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "bk")
    monkeypatch.setattr(settings, "sync_enabled", True)
    PREFERENCES["backup_dir"] = str(tmp_path / "bk")  # a chosen folder that exists
    stored = {}
    monkeypatch.setattr(token_store.keyring, "set_password", lambda s, u, p: stored.update(p=p))
    monkeypatch.setattr(token_store.keyring, "get_password", lambda s, u: stored.get("p"))
    monkeypatch.setattr(token_store.keyring, "delete_password", lambda s, u: stored.pop("p", None))
    return tmp_path, stored


def _seed(conn):
    for table in wipe.PERSON_TABLES:
        _fill_every_column(conn, table)
    conn.executemany(
        "INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)",
        [(k, "v") for k in wipe.PERSON_SETTING_KEYS] + list(PREFERENCES.items()),
    )
    conn.commit()


def test_every_table_in_the_schema_is_classed_person_or_app(tmp_db):
    classed = set(wipe.PERSON_TABLES) | set(wipe.APP_TABLES)
    assert not set(wipe.PERSON_TABLES) & set(wipe.APP_TABLES)
    assert _table_names(tmp_db) == classed, "a new table must be added to PERSON_TABLES or APP_TABLES in app/wipe.py"


def test_clear_data_empties_person_tables_and_keeps_preferences(tmp_db):
    _seed(tmp_db)
    expected = {k: v for k, v in tmp_db.execute("SELECT key, value FROM app_settings") if k not in wipe.PERSON_SETTING_KEYS}
    assert "sync_lookback_days" in expected
    wipe.clear_data(tmp_db)
    for table in wipe.PERSON_TABLES:
        assert tmp_db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0, table
    rows = dict(tmp_db.execute("SELECT key, value FROM app_settings").fetchall())
    assert rows == expected


def test_wipe_endpoint_backs_up_first_then_wipes(env, monkeypatch):
    tmp_path, stored = env
    with db_session.get_connection() as conn:
        _seed(conn)
    token_store.save_token(token_store.StoredToken("a", "r", 9e9, 1.0))
    revoked = []

    async def fake_revoke(token):
        revoked.append(token)
        return True

    monkeypatch.setattr(wipe.oauth, "revoke_token", fake_revoke)
    res = TestClient(app).post("/data/wipe", json={"confirm": "WIPE"})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["backup"].startswith("fitbit-before-wipe-") and body["backup"].endswith(".db.gz")
    assert revoked == ["r"]
    # the backup holds the data as it was
    raw = tmp_path / "check.db"
    raw.write_bytes(gzip.open(tmp_path / "bk" / body["backup"]).read())
    old = sqlite3.connect(raw)
    assert old.execute("SELECT COUNT(*) FROM daily_summary").fetchone()[0] == 1
    assert old.execute("SELECT value FROM app_settings WHERE key = ?", (app_settings.ACCOUNT_HEALTH_KEY,)).fetchone()
    old.close()
    # the live database is empty of person data, preferences stay, the token and account are gone
    with db_session.get_connection() as conn:
        assert all(conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] == 0 for t in wipe.PERSON_TABLES)
        assert dict(conn.execute("SELECT key, value FROM app_settings").fetchall()) == PREFERENCES
    assert token_store.load_token() is None and "p" not in stored
    assert TestClient(app).get("/auth/status").json() == {"connected": False, "account_known": False}


def test_a_failed_backup_wipes_nothing(env, monkeypatch):
    with db_session.get_connection() as conn:
        _seed(conn)

    def boom(**kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(wipe.backup, "run_backup", boom)
    res = TestClient(app).post("/data/wipe", json={"confirm": "WIPE"})
    assert res.status_code == 500 and "nothing was wiped" in res.json()["detail"]
    with db_session.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM daily_summary").fetchone()[0] == 1
        assert app_settings.get_setting(app_settings.ACCOUNT_HEALTH_KEY) == "v"
    from app import maintenance

    assert not maintenance.is_busy()  # the pause ended after the error


def test_wrong_confirm_text_is_refused(env):
    with db_session.get_connection() as conn:
        _seed(conn)
    for text in ("wipe", "", "WIPE "):
        assert TestClient(app).post("/data/wipe", json={"confirm": text}).status_code == 400
    with db_session.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM daily_summary").fetchone()[0] == 1


def test_wipe_is_off_in_demo_mode(env, monkeypatch):
    monkeypatch.setattr(settings, "sync_enabled", False)
    assert TestClient(app).post("/data/wipe", json={"confirm": "WIPE"}).status_code == 409


def test_missing_backup_folder_refuses_before_anything_runs(env, monkeypatch):
    with db_session.get_connection() as conn:
        _seed(conn)
    app_settings.set_settings({backup.BACKUP_DIR_KEY: "/nonexistent/unplugged"})  # drive unplugged
    res = TestClient(app).post("/data/wipe", json={"confirm": "WIPE"})
    assert res.status_code == 500
    with db_session.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM daily_summary").fetchone()[0] == 1


def test_before_wipe_backups_are_kept_forever(tmp_path):
    kept = tmp_path / "fitbit-before-wipe-20261201-000000.db.gz"
    kept.write_bytes(b"x")
    nightly = [tmp_path / f"fitbit-202612{d:02d}-030000.db.gz" for d in range(1, 29)]
    for p in nightly:
        p.write_bytes(b"x")
    assert backup.list_kept_backups(tmp_path) == [kept]
    assert kept not in backup.list_backups(tmp_path)
    backup.prune(tmp_path)
    assert kept.exists()


def test_a_second_wipe_while_one_runs_is_refused(env):
    import asyncio

    from app import maintenance

    async def go():
        async with maintenance.paused("wiping the data"):
            return TestClient(app).post("/data/wipe", json={"confirm": "WIPE"})

    # TestClient runs its own loop in another thread, so the flag set here is what it sees
    res = asyncio.run(go())
    assert res.status_code == 503 and "Busy" in res.json()["detail"]
