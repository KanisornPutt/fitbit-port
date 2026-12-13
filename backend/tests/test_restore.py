"""Restore a backup (requirements-backup-restore.md): temp databases and invented IDs only."""

import gzip
import hashlib
import shutil
import sqlite3
from datetime import datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import backup, maintenance, restore
from app.app_settings import ACCOUNT_HEALTH_KEY, ACCOUNT_LEGACY_KEY
from app.auth import token_store
from app.config import settings
from app.db import session as db_session
from app.main import app


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(db_session, "DB_PATH", tmp_path / "live.db")
    db_session.init_db()
    bk = tmp_path / "bk"
    bk.mkdir()
    monkeypatch.setattr(settings, "backup_dir", bk)
    monkeypatch.setattr(settings, "sync_enabled", True)
    stored: dict = {}
    monkeypatch.setattr(token_store.keyring, "set_password", lambda s, u, p: stored.update(p=p))
    monkeypatch.setattr(token_store.keyring, "get_password", lambda s, u: stored.get("p"))
    monkeypatch.setattr(token_store.keyring, "delete_password", lambda s, u: stored.pop("p", None))
    monkeypatch.setattr(restore, "sync_after_restore", _noop)
    return tmp_path


async def _noop():
    return None


def _sql(sql, params=()):
    conn = sqlite3.connect(db_session.DB_PATH)
    try:
        rows = conn.execute(sql, params).fetchall()
        conn.commit()
        return rows
    finally:
        conn.close()


def _set(key, value):
    _sql("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)", (key, value))


def _fill(account="acct-A", days=("2026-12-01", "2026-12-02")):
    for d in days:
        _sql("INSERT OR REPLACE INTO daily_summary (date, payload_json) VALUES (?, '{}')", (d,))
    _sql("INSERT INTO goals (metric, target, created_at, position) VALUES ('steps', 8000, '2026-12-01', 0)")
    _sql("INSERT OR REPLACE INTO journal (date, entry_json) VALUES ('2026-12-01', '{}')")
    _sql("INSERT INTO coach_notes (created_at, note) VALUES ('2026-12-01', 'one')")
    _set("sync_lookback_days", "90")
    if account:
        _set(ACCOUNT_HEALTH_KEY, account)
        _set(ACCOUNT_LEGACY_KEY, "legacy-A")


def _dump() -> dict:
    conn = sqlite3.connect(db_session.DB_PATH)
    try:
        names = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
        return {n: sorted(map(repr, conn.execute(f"SELECT * FROM {n}").fetchall())) for n in names}
    finally:
        conn.close()


def _sha() -> str:
    conn = sqlite3.connect(db_session.DB_PATH)
    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    conn.close()
    return hashlib.sha256(db_session.DB_PATH.read_bytes()).hexdigest()


def _snapshot(env, name="fitbit-20261201-030000.db.gz") -> Path:
    """Back up the live database as `name` in the backup folder."""
    dest = backup.run_backup(backup_dir=env / "bk", now=datetime(2026, 12, 1, 3, 0, 0))
    if dest.name != name:
        dest = dest.rename(dest.with_name(name))
    return dest


def _run(path, accept=False):
    import asyncio

    return asyncio.run(restore.restore(path, accept))


def test_round_trip_replaces_data_keeps_machine_settings_and_token(env):
    _fill()
    _set("backup_dir", str(env / "bk"))
    _set("backup_time", "01:00")
    token_store.save_token(token_store.StoredToken("a", "r", 9e9, 1.0))
    _sql("INSERT OR REPLACE INTO tokens (id, encrypted_payload) VALUES (1, x'0101')")
    snap = _snapshot(env)
    expected = _dump()
    # the live database moves on: new data, another folder and schedule, a fresher sign-in
    _sql("INSERT INTO goals (metric, target, created_at, position) VALUES ('sleep', 8, '2026-12-05', 1)")
    _sql("INSERT OR REPLACE INTO daily_summary (date, payload_json) VALUES ('2026-12-05', '{}')")
    _set("backup_time", "05:30")
    _set("backup_auto", "0")
    _sql("INSERT OR REPLACE INTO tokens (id, encrypted_payload) VALUES (1, x'0202')")
    res = _run(snap)
    assert res["backup"].startswith("fitbit-before-restore-") and (env / "bk" / res["backup"]).is_file()
    got = _dump()
    for table in expected:
        if table in ("app_settings", "tokens"):
            continue
        assert got[table] == expected[table], table
    settings_now = dict(_sql("SELECT key, value FROM app_settings"))
    assert settings_now["backup_time"] == "05:30" and settings_now["backup_auto"] == "0"
    assert settings_now["sync_lookback_days"] == "90" and settings_now[ACCOUNT_HEALTH_KEY] == "acct-A"
    assert _sql("SELECT encrypted_payload FROM tokens") == [(b"\x02\x02",)]
    assert not maintenance.is_busy()


def test_the_safety_backup_can_undo_a_restore(env):
    _fill()
    snap = _snapshot(env)
    _sql("INSERT INTO goals (metric, target, created_at, position) VALUES ('sleep', 8, '2026-12-05', 1)")
    before = _dump()
    res = _run(snap)
    assert _dump() != before
    _run(env / "bk" / res["backup"])
    assert _dump()["goals"] == before["goals"]


@pytest.mark.parametrize("kind", ["damaged", "not_a_backup", "newer", "different_account"])
def test_refusals_leave_the_live_file_unchanged(env, kind):
    _fill()
    bad = env / "bk" / "fitbit-20261201-030000.db.gz"
    if kind == "damaged":
        bad.write_bytes(b"not gzip at all")
    elif kind == "not_a_backup":
        raw = env / "x.db"
        c = sqlite3.connect(raw)
        c.execute("CREATE TABLE t (a)")
        c.commit()
        c.close()
        bad.write_bytes(gzip.compress(raw.read_bytes()))
    else:
        snap = _snapshot(env, "fitbit-20261201-040000.db.gz")
        raw = env / "x.db"
        raw.write_bytes(gzip.open(snap).read())
        c = sqlite3.connect(raw)
        if kind == "newer":
            c.execute("CREATE TABLE shiny_new_table (a)")
        else:
            c.execute("UPDATE app_settings SET value = 'acct-B' WHERE key = ?", (ACCOUNT_HEALTH_KEY,))
        c.commit()
        c.close()
        bad.write_bytes(gzip.compress(raw.read_bytes()))
    before = _sha()
    info = restore.inspect(bad)
    assert info["ok"] is False and info["refusal"]
    if kind == "newer":
        assert info["refusal_kind"] == "newer"
    if kind == "different_account":
        assert info["refusal_kind"] == "different_account" and "Wipe data first" in info["refusal"]
    with pytest.raises(restore.RestoreError):
        _run(bad, accept=True)
    assert _sha() == before
    assert not list((env / "bk").glob("fitbit-before-restore-*"))  # refused before any safety backup
    assert not maintenance.is_busy()


def test_dropped_takeout_tables_are_not_a_newer_backup(env):
    _fill()
    snap = _snapshot(env)
    raw = env / "x.db"
    raw.write_bytes(gzip.open(snap).read())
    c = sqlite3.connect(raw)
    c.execute("CREATE TABLE takeout_import_state (a)")
    c.commit()
    c.close()
    snap.write_bytes(gzip.compress(raw.read_bytes()))
    assert restore.inspect(snap)["ok"] is True


def test_takeout_export_is_pointed_to_the_importer(env, tmp_path):
    z = tmp_path / "takeout-2026.zip"
    z.write_bytes(b"PK")
    info = restore.inspect(z)
    assert info["ok"] is False and info["refusal_kind"] == "takeout" and "Takeout" in info["refusal"]
    folder = tmp_path / "export"
    (folder / "Takeout").mkdir(parents=True)
    assert restore.inspect(folder)["refusal_kind"] == "takeout"


def test_a_backup_without_an_account_needs_the_warning_accepted(env):
    _fill(account=None)
    snap = _snapshot(env)
    _set(ACCOUNT_HEALTH_KEY, "acct-A")
    info = restore.inspect(snap)
    assert info["ok"] and "before FitBit Port recorded whose data" in info["warning"]
    before = _sha()
    with pytest.raises(restore.RestoreError):
        _run(snap)
    assert _sha() == before
    _run(snap, accept=True)
    # the current account stays after the restore
    assert dict(_sql("SELECT key, value FROM app_settings"))[ACCOUNT_HEALTH_KEY] == "acct-A"


def test_after_a_wipe_the_backups_token_and_account_come_along(env):
    _fill()
    _sql("INSERT OR REPLACE INTO tokens (id, encrypted_payload) VALUES (1, x'0303')")
    snap = _snapshot(env)
    for t in ("tokens", "daily_summary", "goals", "journal", "coach_notes"):
        _sql(f"DELETE FROM {t}")
    _sql("DELETE FROM app_settings WHERE key IN (?, ?)", (ACCOUNT_HEALTH_KEY, ACCOUNT_LEGACY_KEY))
    assert restore.inspect(snap)["warning"] is None
    _run(snap)
    assert dict(_sql("SELECT key, value FROM app_settings"))[ACCOUNT_HEALTH_KEY] == "acct-A"
    assert _sql("SELECT encrypted_payload FROM tokens") == [(b"\x03\x03",)]
    assert len(_sql("SELECT * FROM daily_summary")) == 2


def test_inspect_summarises_the_backup_and_what_would_be_lost(env):
    _fill()
    snap = _snapshot(env)
    _sql("INSERT INTO goals (metric, target, created_at, position) VALUES ('sleep', 8, '2026-12-05', 1)")
    _sql("INSERT INTO coach_notes (created_at, note) VALUES ('2026-12-05', 'two')")
    _sql("INSERT OR REPLACE INTO daily_summary (date, payload_json) VALUES ('2026-12-09', '{}')")
    info = restore.inspect(snap)
    assert info["ok"] and info["first_day"] == "2026-12-01" and info["last_day"] == "2026-12-02"
    assert info["would_lose"]["goals"] == 1 and info["would_lose"]["coach_notes"] == 1
    assert info["would_lose"]["journal"] == 0
    assert info["health_data_after"] == "2026-12-09"
    assert info["taken_at"].startswith("2026-12-01T03:00:00")
    assert not list((env / "bk").glob(".restore-*"))  # temp files cleaned up


def test_a_failed_safety_backup_restores_nothing(env, monkeypatch):
    _fill()
    snap = _snapshot(env)
    _sql("INSERT INTO goals (metric, target, created_at, position) VALUES ('sleep', 8, '2026-12-05', 1)")
    before = _sha()

    def boom(**kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(restore.backup, "run_backup", lambda **kw: boom())
    with pytest.raises(restore.RestoreError, match="nothing was restored"):
        _run(snap)
    assert _sha() == before
    assert not maintenance.is_busy()


def test_a_failure_after_the_rename_puts_the_safety_backup_back(env, monkeypatch):
    _fill()
    snap = _snapshot(env)
    _sql("INSERT INTO goals (metric, target, created_at, position) VALUES ('sleep', 8, '2026-12-05', 1)")
    before = _dump()

    def boom():
        raise RuntimeError("init failed")

    monkeypatch.setattr(restore, "_verify_live", boom)
    with pytest.raises(restore.RestoreError, match="nothing was changed"):
        _run(snap)
    assert _dump() == before
    assert not maintenance.is_busy()


def test_an_older_backup_is_upgraded_by_init_db(env):
    _fill()
    snap = _snapshot(env)
    raw = env / "x.db"
    raw.write_bytes(gzip.open(snap).read())
    c = sqlite3.connect(raw)
    c.execute("ALTER TABLE goals DROP COLUMN position")
    c.commit()
    c.close()
    snap.write_bytes(gzip.compress(raw.read_bytes()))
    _run(snap)
    cols = {r[1] for r in _sql("PRAGMA table_info(goals)")}
    assert "position" in cols
    assert len(_sql("SELECT * FROM goals")) == 1


# -- API ---------------------------------------------------------------------------------------


def test_api_check_restore_and_list(env):
    _fill()
    snap = _snapshot(env)
    client = TestClient(app)
    listed = client.get("/api/backup/restorable").json()["backups"]
    assert [b["kind"] for b in listed] == ["nightly"] and listed[0]["name"] == snap.name
    checked = client.post("/api/backup/restore/check", json={"path": str(snap)}).json()
    assert checked["ok"] is True
    res = client.post("/api/backup/restore", json={"path": str(snap)})
    assert res.status_code == 200 and res.json()["backup"].startswith("fitbit-before-restore-")
    kinds = {b["kind"] for b in client.get("/api/backup/restorable").json()["backups"]}
    assert kinds == {"nightly", "before-restore"}


def test_api_refusal_is_an_error_and_demo_is_refused(env, monkeypatch):
    _fill()
    client = TestClient(app)
    bad = env / "nope.db.gz"
    bad.write_bytes(b"x")
    res = client.post("/api/backup/restore", json={"path": str(bad)})
    assert res.status_code == 500 and res.json()["detail"]
    monkeypatch.setattr(settings, "sync_enabled", False)
    for url, body in (
        ("/api/backup/restore/check", {"path": "x"}),
        ("/api/backup/restore", {"path": "x"}),
        ("/api/backup/restore/pick-file", None),
    ):
        assert client.post(url, json=body).status_code in (409, 501), url
    assert client.post("/api/backup/restore", json={"path": "x"}).status_code == 409


def test_writes_during_the_pause_get_503(env, monkeypatch):
    monkeypatch.setattr(maintenance, "_reason", "restoring a backup")
    res = TestClient(app).post("/api/backup/restore", json={"path": "x"})
    assert res.status_code == 503 and "Busy: restoring a backup" in res.json()["detail"]


def test_a_token_that_cant_be_decrypted_reads_as_not_connected(env, monkeypatch):
    monkeypatch.setattr(token_store.keyring, "get_password", lambda s, u: None)
    monkeypatch.setattr(settings, "token_encryption_key", "")
    _sql("INSERT OR REPLACE INTO tokens (id, encrypted_payload) VALUES (1, x'0404')")
    res = TestClient(app).get("/auth/status")
    assert res.status_code == 200 and res.json()["connected"] is False


def test_the_kept_names_are_never_pruned(tmp_path):
    kept = [f"fitbit-before-{k}-20200101-000000.db.gz" for k in ("freeing", "wipe", "restore", "import")]
    for n in kept:
        (tmp_path / n).write_bytes(b"x")
        assert backup._KEPT_RE.match(n) and backup.parse_backup_time(n) is None
    assert backup.prune(tmp_path) == []
    assert sorted(p.name for p in backup.list_kept_backups(tmp_path)) == sorted(kept)
    assert backup.BEFORE_IMPORT_PREFIX == "fitbit-before-import" and backup.BEFORE_RESTORE_PREFIX == "fitbit-before-restore"
