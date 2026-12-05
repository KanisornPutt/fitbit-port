import gzip
import sqlite3
from datetime import datetime

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import backup
from app.api import backup as backup_api
from app.config import settings


def name(y, mo, d, h=3):
    return backup.backup_filename(datetime(y, mo, d, h, 0, 0))


def test_filename_roundtrip():
    n = name(2026, 12, 5)
    assert n == "fitbit-20261205-030000.db.gz"
    assert backup.parse_backup_time(n) == datetime(2026, 12, 5, 3, 0, 0)
    assert backup.parse_backup_time("other.db") is None


def test_retention_keeps_14_newest_and_monthlies():
    names = [name(2026, 12, d) for d in range(1, 29)]  # 28 daily in Dec
    names += [name(2026, 11, 30), name(2026, 11, 2)]
    names += [name(2026, m, 15) for m in range(1, 11)]  # Jan..Oct
    doomed = set(backup.select_to_delete(names, 14, 6))
    kept = set(names) - doomed
    assert {name(2026, 12, d) for d in range(15, 29)} <= kept
    # monthly: newest of Dec(already), Nov, Oct, Sep, Aug, Jul
    assert name(2026, 11, 30) in kept and name(2026, 11, 2) in doomed
    for m in (10, 9, 8, 7):
        assert name(2026, m, 15) in kept
    for m in (1, 2, 3, 4, 5, 6):
        assert name(2026, m, 15) in doomed
    assert name(2026, 12, 1) in doomed


def test_retention_noop_when_few_and_ignores_foreign():
    names = [name(2026, 12, d) for d in range(1, 5)] + ["notes.txt"]
    assert backup.select_to_delete(names) == []


def make_db(path):
    c = sqlite3.connect(path)
    c.execute("create table t (x)")
    c.executemany("insert into t values (?)", [(i,) for i in range(100)])
    c.commit()
    c.close()


def test_run_backup_copies_and_restores(tmp_path):
    src = tmp_path / "src.db"
    make_db(src)
    out = backup.run_backup(src, tmp_path / "b", datetime(2026, 12, 5, 3))
    assert out.name == "fitbit-20261205-030000.db.gz"
    restored = tmp_path / "restored.db"
    with gzip.open(out, "rb") as f:
        restored.write_bytes(f.read())
    assert sqlite3.connect(restored).execute("select count(*) from t").fetchone()[0] == 100
    assert not list((tmp_path / "b").glob("*.tmp"))
    assert backup.status(tmp_path / "b")["last_size_bytes"] == out.stat().st_size


def test_run_backup_prunes(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "backup_keep_daily", 2)
    monkeypatch.setattr(settings, "backup_keep_monthly", 0)
    src = tmp_path / "src.db"
    make_db(src)
    for d in range(1, 5):
        backup.run_backup(src, tmp_path / "b", datetime(2026, 12, d, 3))
    assert [p.name for p in backup.list_backups(tmp_path / "b")] == [name(2026, 12, 3), name(2026, 12, 4)]


@pytest.fixture
def api(tmp_path, monkeypatch):
    src = tmp_path / "src.db"
    make_db(src)
    monkeypatch.setattr(backup.db_session, "DB_PATH", src)
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "b")
    app = FastAPI()
    app.include_router(backup_api.router)
    return TestClient(app)


def test_api_status_empty_then_now(api, tmp_path):
    s = api.get("/api/backup/status").json()
    assert s["count"] == 0 and s["last_backup_at"] is None and s["dir"] == str(tmp_path / "b")
    r = api.post("/api/backup/now")
    assert r.status_code == 200
    body = r.json()
    assert body["count"] == 1 and body["last_size_bytes"] > 0 and body["last_backup_at"]
    assert api.get("/api/backup/status").json()["count"] == 1


def test_failed_compress_cleans_temp_files(tmp_path, monkeypatch):
    src = tmp_path / "src.db"
    make_db(src)

    def boom(*a, **k):
        raise OSError("disk full")

    monkeypatch.setattr(backup.shutil, "copyfileobj", boom)
    with pytest.raises(OSError):
        backup.run_backup(src, tmp_path / "b", datetime(2026, 12, 5, 3))
    assert list((tmp_path / "b").iterdir()) == []


def test_retention_mixed_legacy_and_gz():
    legacy = "fitbit-20261201-030000.db"
    names = [legacy] + [name(2026, 12, d) for d in range(2, 20)]
    assert backup.select_to_delete(names, 14, 0) == [legacy, name(2026, 12, 2), name(2026, 12, 3), name(2026, 12, 4), name(2026, 12, 5)]
