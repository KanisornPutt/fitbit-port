"""R8-09: bring minute detail back from a backup. Synthetic data, throwaway database, tmp dirs."""

import gzip
import shutil
import sqlite3
from datetime import datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import app_settings, backup, retention
from app.api import backup as backup_api
from app.api._queries import TZ, _sedentary_by_date
from app.config import settings
from app.db import session as db_session
from tests.test_retention import TABLES, TODAY, _counts, _seed

REAL_RUN_BACKUP = backup.run_backup
ACCOUNT = "1000000000000000001"


@pytest.fixture
def env(tmp_path, monkeypatch):
    (tmp_path / "db").mkdir()
    monkeypatch.setattr(db_session, "DB_PATH", tmp_path / "db" / "live.db")
    db_session.init_db()
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "bk")
    monkeypatch.setattr(settings, "sync_enabled", True)
    app_settings.set_settings({app_settings.ACCOUNT_HEALTH_KEY: ACCOUNT})  # D-08: bring-back needs a saved account
    return tmp_path


def _rows(conn):
    return {t: conn.execute(f"SELECT * FROM {t} ORDER BY 1, 2").fetchall() for t in TABLES}


def _free_and_keep(env, years=1):
    """Seed, free, return (original rows, kept backup path)."""
    with db_session.get_connection() as conn:
        _seed(conn, step=30)
        original = _rows(conn)
    out = retention.free(years)
    return original, out["backup"]


def test_free_then_bring_back_reproduces_rows(env):
    original, kept = _free_and_keep(env)
    with db_session.get_connection() as conn:
        assert _counts(conn) != {t: len(r) for t, r in original.items()}
        derived = conn.execute("SELECT * FROM daily_derived ORDER BY 1").fetchall()
        summaries = conn.execute("SELECT * FROM daily_summary ORDER BY 1").fetchall()
    res = retention.bring_back(kept)
    assert not res["nothing_to_bring_back"] and sum(res["added"].values()) > 0
    assert res["new_cutoff"] is None and res["backup"].endswith(".db.gz") and "fitbit-before-freeing" not in res["backup"]
    with db_session.get_connection() as conn:
        assert _rows(conn) == original
        assert retention.stored_cutoff(conn) is None
        assert conn.execute("SELECT * FROM daily_derived ORDER BY 1").fetchall() == derived
        assert conn.execute("SELECT * FROM daily_summary ORDER BY 1").fetchall() == summaries
    assert not [p for p in (env / "bk").iterdir() if p.name.startswith(".bring-back")]


def test_idempotent_and_journal_survives(env):
    _, kept = _free_and_keep(env)
    with db_session.get_connection() as conn:
        conn.execute("INSERT INTO journal (date, entry_json) VALUES ('2030-01-01', '{\"note\": \"new\"}')")
        conn.commit()
    retention.bring_back(kept)
    with db_session.get_connection() as conn:
        after = _rows(conn)
        assert conn.execute("SELECT entry_json FROM journal WHERE date = '2030-01-01'").fetchone()[0] == '{"note": "new"}'
    second = retention.bring_back(kept)  # cutoff is gone now
    assert second == {"added": {}, "nothing_to_bring_back": True}
    with db_session.get_connection() as conn:
        assert _rows(conn) == after


def test_second_run_with_cutoff_adds_zero(env):
    _, kept = _free_and_keep(env)
    # a backup that itself has a (lower) cutoff keeps the cutoff set; re-running adds nothing new
    with db_session.get_connection() as conn:
        retention._set(conn, retention.CUTOFF_KEY, "2999-01-01")
        conn.commit()
    first = retention.bring_back(kept)
    assert sum(first["added"].values()) > 0
    with db_session.get_connection() as conn:
        retention._set(conn, retention.CUTOFF_KEY, "2999-01-01")
        conn.commit()
    assert sum(retention.bring_back(kept)["added"].values()) == 0


def test_cutoff_lowered_to_backups_own(env):
    with db_session.get_connection() as conn:
        _seed(conn, step=30)
    retention.free(2)
    low_backup = backup.run_backup(prefix="fitbit-before-freeing")  # taken now: has the 2-year cutoff
    retention.free(1)
    with db_session.get_connection() as conn:
        current = retention.stored_cutoff(conn)
    assert current and current > retention.cutoff_for(2).isoformat()
    res = retention.bring_back(low_backup)
    assert res["new_cutoff"] == retention.cutoff_for(2).isoformat()
    with db_session.get_connection() as conn:
        assert retention.stored_cutoff(conn) == res["new_cutoff"]


def test_guards_reopen_and_sedentary_uses_live_minutes(env):
    original, kept = _free_and_keep(env)
    window = (TODAY - timedelta(days=3 * 365 + 5)).isoformat()
    with db_session.get_connection() as conn:
        before = _sedentary_by_date(conn, window, datetime.now(TZ))
        cutoff = retention.stored_cutoff(conn)
        day = (datetime.fromisoformat(cutoff) - timedelta(days=60)).date().isoformat()
        assert retention.keep_dates(conn, [day]) == set()
    retention.bring_back(kept)
    with db_session.get_connection() as conn:
        assert retention.keep_dates(conn, [day]) == {day}
        after = _sedentary_by_date(conn, window, datetime.now(TZ))
    assert after == before


def test_nightly_backup_accepted_and_plain_db_accepted(env):
    with db_session.get_connection() as conn:
        _seed(conn, step=30)
        original = _rows(conn)
    nightly = backup.run_backup()
    plain = env / "plain.db"
    with gzip.open(nightly, "rb") as f, open(plain, "wb") as out:
        shutil.copyfileobj(f, out)
    retention.free(1)
    assert sum(retention.bring_back(nightly)["added"].values()) > 0
    with db_session.get_connection() as conn:
        assert _rows(conn) == original
    retention.free(1)
    assert sum(retention.bring_back(plain)["added"].values()) > 0
    assert plain.exists()  # the chosen file is never touched


def test_corrupt_and_foreign_files_refused_nothing_changed(env, monkeypatch):
    original, kept = _free_and_keep(env)
    with db_session.get_connection() as conn:
        snapshot = _rows(conn)
        cutoff = retention.stored_cutoff(conn)
    calls = []
    monkeypatch.setattr(backup, "run_backup", lambda *a, **k: calls.append(1))
    bad_gz = env / "bad-20260101-000000.db.gz"
    bad_gz.write_bytes(b"not gzip at all")
    foreign = env / "foreign.db"
    c = sqlite3.connect(foreign)
    c.execute("CREATE TABLE other (x)")
    c.commit()
    c.close()
    junk = env / "junk.db"
    junk.write_bytes(b"this is not sqlite" * 100)
    notdb = env / "readme.txt"
    notdb.write_text("hi")
    for path in (bad_gz, foreign, junk, notdb, env / "missing.db.gz"):
        with pytest.raises(retention.BringBackError):
            retention.bring_back(path)
    assert not calls
    with db_session.get_connection() as conn:
        assert _rows(conn) == snapshot and retention.stored_cutoff(conn) == cutoff
    assert not [p for p in (env / "bk").iterdir() if p.name.startswith(".bring-back")]


def test_safety_backup_failure_changes_nothing(env, monkeypatch):
    _, kept = _free_and_keep(env)
    with db_session.get_connection() as conn:
        snapshot = _rows(conn)

    def boom(*a, **k):
        raise OSError("disk full")

    monkeypatch.setattr(backup, "run_backup", boom)
    with pytest.raises(OSError):
        retention.bring_back(kept)
    with db_session.get_connection() as conn:
        assert _rows(conn) == snapshot and retention.stored_cutoff(conn)
    assert not [p for p in (env / "bk").iterdir() if p.name.startswith(".bring-back")]


def test_merge_error_rolls_back_and_removes_temp(env, monkeypatch):
    _, kept = _free_and_keep(env)
    with db_session.get_connection() as conn:
        snapshot = _rows(conn)
        cutoff = retention.stored_cutoff(conn)
    real = retention._set

    def boom(*a, **k):
        raise sqlite3.OperationalError("boom")

    monkeypatch.setattr(retention, "_set", boom)
    # make the source look like it has a lower cutoff so _set runs after the inserts
    monkeypatch.setattr(retention, "_check_backup_file", lambda tmp: "2000-01-01")
    with pytest.raises(sqlite3.OperationalError):
        retention.bring_back(kept)
    monkeypatch.setattr(retention, "_set", real)
    with db_session.get_connection() as conn:
        assert _rows(conn) == snapshot and retention.stored_cutoff(conn) == cutoff
    assert not [p for p in (env / "bk").iterdir() if p.name.startswith(".bring-back")]


def test_not_enough_disk_space(env, monkeypatch):
    _, kept = _free_and_keep(env)
    monkeypatch.setattr(retention.shutil, "disk_usage", lambda p: shutil._ntuple_diskusage(100, 99, 1))
    with pytest.raises(retention.BringBackError, match="disk space"):
        retention.bring_back(kept)


def test_api_restorable_list_and_bring_back(env):
    app = FastAPI()
    app.include_router(backup_api.router)
    api = TestClient(app)
    original, kept = _free_and_keep(env)
    other = env / "usb"
    app_settings.set_settings({"backup_dir": str(other)})
    other.mkdir()
    shutil.copy(kept, other / "fitbit-before-freeing-20250101-000000.db.gz")
    names = [b["name"] for b in api.get("/api/backup/minute-detail").json()["restorable_backups"]]
    assert len(names) == 2 and len(set(names)) == 2  # one in each folder
    r = api.post("/api/backup/minute-detail/bring-back", json={"path": kept})
    assert r.status_code == 200 and sum(r.json()["added"].values()) > 0
    bad = api.post("/api/backup/minute-detail/bring-back", json={"path": str(env / "nope.db.gz")})
    assert bad.status_code == 500 and bad.json()["detail"].startswith("Nothing was changed:")


def _set_backup_account(path, value):
    """Rewrite the account in a backup made by `free` (None removes it)."""
    raw = path.with_suffix("")
    with gzip.open(path, "rb") as f, open(raw, "wb") as out:
        shutil.copyfileobj(f, out)
    conn = sqlite3.connect(raw)
    if value is None:
        conn.execute("DELETE FROM app_settings WHERE key = ?", (app_settings.ACCOUNT_HEALTH_KEY,))
    else:
        conn.execute("UPDATE app_settings SET value = ? WHERE key = ?", (value, app_settings.ACCOUNT_HEALTH_KEY))
    conn.commit()
    conn.close()
    return raw


def test_backup_from_the_same_account_has_no_warning(env):
    _, kept = _free_and_keep(env)
    assert retention.bring_back(kept)["warning"] is None


def test_backup_from_a_different_account_is_refused(env):
    from pathlib import Path

    _, kept = _free_and_keep(env)
    other = _set_backup_account(Path(kept), "2000000000000000002")
    with db_session.get_connection() as conn:
        before = _counts(conn)
    with pytest.raises(retention.BringBackError, match="different Google account"):
        retention.bring_back(other)
    with db_session.get_connection() as conn:
        assert _counts(conn) == before
        assert retention.stored_cutoff(conn) is not None


def test_backup_without_an_account_merges_with_a_warning(env):
    from pathlib import Path

    _, kept = _free_and_keep(env)
    plain = _set_backup_account(Path(kept), None)
    res = retention.bring_back(plain)
    assert sum(res["added"].values()) > 0
    assert "doesn't record which account" in res["warning"]


def test_existing_data_without_a_saved_account_merges_with_a_warning(env):
    # An install from before 0.12.0 has data but no account until its first reconnect.
    _, kept = _free_and_keep(env)
    with db_session.get_connection() as conn:
        conn.execute("DELETE FROM app_settings WHERE key = ?", (app_settings.ACCOUNT_HEALTH_KEY,))
        conn.commit()
    res = retention.bring_back(kept)
    assert sum(res["added"].values()) > 0
    assert "doesn't record its Google account" in res["warning"]


def test_no_data_and_no_saved_account_refuses_bring_back(env):
    _, kept = _free_and_keep(env)
    with db_session.get_connection() as conn:
        conn.execute("DELETE FROM app_settings WHERE key = ?", (app_settings.ACCOUNT_HEALTH_KEY,))
        conn.execute("DELETE FROM daily_summary")
        conn.commit()
    with pytest.raises(retention.BringBackError, match="no data here to merge"):
        retention.bring_back(kept)
