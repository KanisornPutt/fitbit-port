from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import backup, backup_schedule as bs
from app.api import backup as backup_api
from app.config import settings

TZ = "Asia/Bangkok"
Z = ZoneInfo(TZ)
AUTO = {"auto": True, "time": "00:00", "catch_up": True, "warn_stale": True}


def at(d, h, m=0):
    return datetime(2026, 12, d, h, m, tzinfo=Z)


def test_defaults(tmp_db):
    assert bs.get_schedule() == AUTO


def test_default_time_follows_backup_hour(tmp_db, monkeypatch):
    monkeypatch.setattr(settings, "backup_hour", 3)
    assert bs.get_schedule()["time"] == "03:00"
    bs.set_schedule({"time": "07:30"})
    assert bs.get_schedule()["time"] == "07:30"


def test_occurrence_before_and_after_todays_time_and_midnight():
    assert bs.most_recent_occurrence(at(10, 8), "00:00", TZ) == at(10, 0)
    assert bs.most_recent_occurrence(at(10, 0, 0), "00:00", TZ) == at(10, 0)
    assert bs.most_recent_occurrence(at(10, 2), "03:00", TZ) == at(9, 3)
    assert bs.most_recent_occurrence(at(10, 3, 1), "03:00", TZ) == at(10, 3)
    assert bs.most_recent_occurrence(at(10, 23, 59), "23:59", TZ) == at(10, 23, 59)
    assert bs.next_occurrence(at(10, 8), "00:00", TZ) == at(11, 0)


def test_occurrence_uses_the_app_timezone():
    utc_now = datetime(2026, 12, 9, 17, 30, tzinfo=ZoneInfo("UTC"))  # 00:30 Dec 10 in Bangkok
    assert bs.most_recent_occurrence(utc_now, "00:00", TZ) == at(10, 0)


def test_is_due_matrix():
    interval = 300
    last_old = at(9, 0, 1)
    assert not bs.is_due(at(10, 0, 3), last_old, {**AUTO, "auto": False}, interval, TZ)
    assert not bs.is_due(at(10, 8), at(10, 0, 1), AUTO, interval, TZ)  # already backed up after occ
    assert bs.is_due(at(10, 8), last_old, AUTO, interval, TZ)  # slept through 00:00, wakes at 08:00
    assert bs.is_due(at(10, 8), None, AUTO, interval, TZ)
    off = {**AUTO, "catch_up": False}
    assert not bs.is_due(at(10, 8), last_old, off, interval, TZ)
    assert bs.is_due(at(10, 0, 3), last_old, off, interval, TZ)
    assert bs.is_due(at(10, 0, 6), last_old, off, interval, TZ)  # within interval + 60 s grace
    assert not bs.is_due(at(10, 0, 7), last_old, off, interval, TZ)


def test_manual_backup_counts_for_the_day():
    assert not bs.is_due(at(10, 9), at(10, 0, 30), AUTO, 300, TZ)  # a "Back up now" after the time


def test_stale_rules():
    now = at(10, 12)
    assert not bs.stale(now, now - timedelta(days=2), AUTO)
    assert bs.stale(now, now - timedelta(days=2, minutes=1), AUTO)
    assert bs.stale(now, None, AUTO)
    assert not bs.stale(now, None, {**AUTO, "warn_stale": False})
    assert not bs.stale(now, None, {**AUTO, "auto": False})


def test_last_backup_time_counts_kept_and_manual(tmp_path, tmp_db, monkeypatch):
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "b")
    assert bs.last_backup_time() is None
    d = tmp_path / "b"
    d.mkdir()
    (d / "fitbit-20261205-030000.db.gz").write_bytes(b"x")
    (d / "fitbit-20261207-101500.db.gz").write_bytes(b"x")  # manual: same name pattern
    (d / "fitbit-before-freeing-20261209-120000.db.gz").write_bytes(b"x")
    assert bs.last_backup_time() == datetime(2026, 12, 9, 12, 0, 0).astimezone()


@pytest.fixture
def api(tmp_db, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "b")
    app = FastAPI()
    app.include_router(backup_api.router)
    return TestClient(app)


def test_api_round_trip_and_validation(api):
    assert api.get("/api/backup/schedule").json() == AUTO
    r = api.put("/api/backup/schedule", json={"auto": False, "time": "07:45"})
    assert r.status_code == 200 and r.json() == {**AUTO, "auto": False, "time": "07:45"}
    assert api.get("/api/backup/schedule").json()["time"] == "07:45"
    r = api.put("/api/backup/schedule", json={"catch_up": False})  # partial update keeps the rest
    assert r.json() == {**AUTO, "auto": False, "time": "07:45", "catch_up": False}
    for bad in ("24:00", "7:5", "12:60", "noon", ""):
        assert api.put("/api/backup/schedule", json={"time": bad}).status_code == 422
    assert api.put("/api/backup/schedule", json={"auto": "yes"}).status_code == 422
    assert api.get("/api/backup/schedule").json()["time"] == "07:45"


def test_api_demo_mode_is_501(api, monkeypatch):
    monkeypatch.setattr(settings, "sync_enabled", False)
    assert api.put("/api/backup/schedule", json={"auto": False}).status_code == 501
    assert api.get("/api/backup/schedule").status_code == 200


def test_status_carries_schedule_and_stale(api):
    s = api.get("/api/backup/status").json()
    assert s["schedule"] == AUTO and s["stale"] is True and s["next_due_at"]  # no backups yet
    api.put("/api/backup/schedule", json={"auto": False})
    s = api.get("/api/backup/status").json()
    assert s["stale"] is False and s["next_due_at"] is None


def test_check_and_run_only_when_due(tmp_db, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "b")
    calls = []
    monkeypatch.setattr(backup, "run_backup", lambda *a, **k: calls.append(1) or tmp_path / "x")
    assert bs.check_and_run(at(10, 8)) is not None and calls == [1]  # nothing yet: due
    calls.clear()
    # a backup newer than the 00:00 occurrence (system-local naive name) -> not due
    monkeypatch.setattr(bs, "last_backup_time", lambda: at(10, 1))
    assert bs.check_and_run(at(10, 8)) is None and calls == []
    bs.set_schedule({"auto": False})
    monkeypatch.setattr(bs, "last_backup_time", lambda: None)
    assert bs.check_and_run(at(10, 8)) is None and calls == []


@pytest.mark.parametrize("sync_result", ["ok", "skipped", "unauthenticated", "boom"])
def test_sync_tick_always_runs_the_backup_check(monkeypatch, sync_result):
    import asyncio

    import app.main as main_module
    from app.sync import status as sync_status

    checks = []
    monkeypatch.setattr(bs, "check_and_run", lambda *a, **k: checks.append(1))
    monkeypatch.setattr(main_module.digest, "maybe_run_digest", lambda: None)

    async def fake_guarded(fn):
        if sync_result == "unauthenticated":
            raise RuntimeError("not authenticated")
        if sync_result == "boom":
            raise ValueError("sync exploded")
        return (sync_result == "ok"), None

    monkeypatch.setattr(sync_status, "run_guarded", fake_guarded)
    if sync_result == "boom":
        with pytest.raises(ValueError):
            asyncio.run(main_module._scheduled_sync())
    else:
        asyncio.run(main_module._scheduled_sync())
    assert checks == [1]


def test_check_interval_is_the_sync_interval(tmp_db, monkeypatch):
    seen = []
    monkeypatch.setattr(bs, "is_due", lambda now, last, sched, interval_s, tz=None: seen.append(interval_s) or False)
    monkeypatch.setattr(settings, "sync_interval_minutes", 30)
    bs.check_and_run(at(10, 8))
    assert seen == [1800]


def test_check_and_run_does_nothing_in_demo_mode(tmp_db, tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(backup, "run_backup", lambda *a, **k: calls.append(1))
    monkeypatch.setattr(settings, "sync_enabled", False)
    assert bs.check_and_run(at(10, 8)) is None and calls == []
