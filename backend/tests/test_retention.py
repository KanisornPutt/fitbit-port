"""R8-07b: freeing minute-level data on request. Every test runs on the throwaway database."""

import json
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest

from app import backup as _backup_mod
from app import retention
from app.api._queries import TZ, _sedentary_by_date
from app.db import session as db_session
from app.sync import store

REAL_RUN_BACKUP = _backup_mod.run_backup
TABLES = list(retention.MINUTE_TABLES)
TODAY = datetime.now(TZ).date()


def _seed(conn, step: int = 9) -> list[date]:
    """~3 years of data: one day every `step` days, each with a night's sleep and an hour of
    minute rows in all five tables, plus a daily summary and a vital."""
    days = []
    d = TODAY - timedelta(days=3 * 365)
    while d < TODAY - timedelta(days=1):
        days.append(d)
        start = datetime(d.year, d.month, d.day, tzinfo=TZ)
        conn.execute(
            "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
            (f"s{d}", start.isoformat(), (start + timedelta(hours=7)).isoformat(), json.dumps({"stages": []})),
        )
        for i in range(60):
            t = start + timedelta(hours=9, minutes=i)
            conn.execute("INSERT INTO steps_intervals VALUES (?, ?, 'FITBIT', ?)", (t.isoformat(), (t + timedelta(minutes=1)).isoformat(), 0 if i % 3 else 40))
            conn.execute("INSERT INTO distance_intervals VALUES (?, ?, 100)", (t.isoformat(), (t + timedelta(minutes=1)).isoformat()))
            conn.execute("INSERT INTO active_energy_intervals VALUES (?, ?, 1.5)", (t.isoformat(), (t + timedelta(minutes=1)).isoformat()))
            conn.execute("INSERT INTO azm_intervals VALUES (?, ?, 'CARDIO', 1)", (t.isoformat(), (t + timedelta(minutes=1)).isoformat()))
            conn.execute(
                "INSERT INTO heart_rate_minutes VALUES (?, 60, 62, 65, 3, 186, 1, 50, NULL)", (t.isoformat()[:16],)
            )
        conn.execute(
            "INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)",
            (d.isoformat(), json.dumps({"steps": 800, "distance_mm": 6000, "active_energy_kcal": 90.0, "active_zone_minutes_by_zone": {"CARDIO": 60}})),
        )
        conn.execute("INSERT INTO vitals_daily (date, metric, value) VALUES (?, 'resting_heart_rate_bpm', 55)", (d.isoformat(),))
        d += timedelta(days=step)
    conn.commit()
    return days


def _counts(conn) -> dict[str, int]:
    return {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in TABLES}


def _other_counts(conn) -> dict[str, int]:
    return {
        t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        for t in ("daily_summary", "sleep_sessions", "vitals_daily")
    }


class Backups:
    def __init__(self, fail: bool = False):
        self.calls = 0
        self.fail = fail
        self.prefixes = []

    def __call__(self, *a, prefix="fitbit", **k):
        self.calls += 1
        self.prefixes.append(prefix)
        if self.fail:
            raise OSError("disk full")
        return Path("fitbit-test.db.gz")


@pytest.fixture(autouse=True)
def bk(monkeypatch):
    from app import backup

    b = Backups()
    monkeypatch.setattr(backup, "run_backup", b)
    return b


def test_nothing_to_free_makes_no_backup(tmp_db, bk):
    _seed(tmp_db)
    before = _counts(tmp_db)
    out = retention.free(5)  # data is ~3 years old
    assert out == {"removed": {}, "nothing_to_free": True} and bk.calls == 0
    assert _counts(tmp_db) == before and retention.stored_cutoff(tmp_db) is None


def test_one_year_removes_only_older_minute_rows(tmp_db, bk):
    _seed(tmp_db)
    before, other = _counts(tmp_db), _other_counts(tmp_db)
    cutoff = retention.cutoff_for(1).isoformat()
    out = retention.free(1)
    assert bk.calls == 1 and bk.prefixes == ["fitbit-before-freeing"] and out["cutoff"] == cutoff
    assert out["committed"] is True and out["backup"].endswith("fitbit-test.db.gz") and Path(out["backup"]).is_absolute()
    for table, col in retention.MINUTE_TABLES.items():
        assert tmp_db.execute(f"SELECT COUNT(*) FROM {table} WHERE {col} < ?", (cutoff,)).fetchone()[0] == 0
        assert out["removed"][table] > 0
        assert _counts(tmp_db)[table] == before[table] - out["removed"][table] > 0
    assert _other_counts(tmp_db) == other
    assert retention.stored_cutoff(tmp_db) == cutoff
    assert out["vacuumed"] is True


def test_sedentary_identical_before_and_after(tmp_db):
    _seed(tmp_db)
    window = (TODAY - timedelta(days=3 * 365 + 5)).isoformat()
    now = datetime.now(TZ)
    before = _sedentary_by_date(tmp_db, window, now)
    old_days = [d for d, v in before.items() if v is not None and d < retention.cutoff_for(1).isoformat()]
    assert len(old_days) > 50
    retention.free(1)
    after = _sedentary_by_date(tmp_db, window, now)
    assert {d: after[d] for d in old_days} == {d: before[d] for d in old_days}
    assert after == before  # recent days and the cutoff day too


def test_failed_backup_deletes_nothing(tmp_db, monkeypatch):
    from app import backup

    _seed(tmp_db)
    before = _counts(tmp_db)
    monkeypatch.setattr(backup, "run_backup", Backups(fail=True))
    with pytest.raises(OSError):
        retention.free(2)
    assert _counts(tmp_db) == before
    assert retention.stored_cutoff(tmp_db) is None
    assert tmp_db.execute("SELECT COUNT(*) FROM daily_derived").fetchone()[0] == 0


def test_looser_period_does_not_delete_or_back_up(tmp_db, bk):
    _seed(tmp_db)
    retention.free(1)
    after = _counts(tmp_db)
    out = retention.free(3)
    assert out["nothing_to_free"] and bk.calls == 1 and _counts(tmp_db) == after


def test_missing_daily_totals_are_saved_before_deleting(tmp_db):
    days = _seed(tmp_db)
    old = days[2].isoformat()
    tmp_db.execute("UPDATE daily_summary SET payload_json = '{}' WHERE date = ?", (old,))
    tmp_db.commit()
    retention.free(1)
    payload = json.loads(tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = ?", (old,)).fetchone()[0])
    assert payload["distance_mm"] == 6000 and payload["active_energy_kcal"] == 90.0
    assert payload["active_zone_minutes_by_zone"] == {"CARDIO": 60} and payload["steps"] > 0


def test_sync_stores_never_rewrite_removed_days(tmp_db):
    _seed(tmp_db)
    retention.free(1)
    cutoff = date.fromisoformat(retention.stored_cutoff(tmp_db))
    old = cutoff - timedelta(days=30)
    start = datetime(old.year, old.month, old.day, 10, tzinfo=TZ)
    tmp_db.execute(
        "INSERT INTO daily_summary (date, payload_json) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET payload_json = excluded.payload_json",
        (old.isoformat(), json.dumps({"steps": 4321, "distance_mm": 77})),
    )
    tmp_db.commit()
    end = start + timedelta(minutes=1)
    store.upsert_steps(tmp_db, [{"start": start, "end": end, "source": "FITBIT", "count": 5}])
    store.upsert_distance(tmp_db, [{"start": start, "end": end, "millimeters": 9}])
    store.upsert_active_energy_burned(tmp_db, [{"start": start, "end": end, "kcal": 2.0}])
    store.upsert_active_zone_minutes(tmp_db, [{"start": start, "end": end, "zone": "CARDIO", "minutes": 1}])
    store.upsert_heart_rate(tmp_db, [{"timestamp": start, "bpm": 80, "motion_context": None}])
    tmp_db.commit()
    assert _counts(tmp_db) == _counts(tmp_db) and all(
        tmp_db.execute(f"SELECT COUNT(*) FROM {t} WHERE {c} < ?", (cutoff.isoformat(), )).fetchone()[0] == 0
        for t, c in retention.MINUTE_TABLES.items()
    )
    payload = json.loads(tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = ?", (old.isoformat(),)).fetchone()[0])
    assert payload == {"steps": 4321, "distance_mm": 77}
    # A recent day still works.
    recent = TODAY - timedelta(days=1)
    t = datetime(recent.year, recent.month, recent.day, 12, tzinfo=TZ)
    store.upsert_steps(tmp_db, [{"start": t, "end": t + timedelta(minutes=1), "source": "FITBIT", "count": 7}])
    assert json.loads(tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = ?", (recent.isoformat(),)).fetchone()[0])["steps"] >= 7


def test_history_import_floor_and_earliest_respect_cutoff(tmp_db):
    from app.sync import history_import

    _seed(tmp_db)
    retention.free(1)
    cutoff = date.fromisoformat(retention.stored_cutoff(tmp_db))
    assert history_import._earliest_stored_date(tmp_db, "steps") >= cutoff
    assert history_import._earliest_stored_date(tmp_db, "heart-rate") >= cutoff
    for dt in retention.MINUTE_DATA_TYPES:
        assert retention.clamp_floor(tmp_db, date(2020, 1, 1)) == cutoff
    tmp_db.execute("DELETE FROM steps_intervals")
    tmp_db.commit()
    assert history_import._earliest_stored_date(tmp_db, "steps") == cutoff


def test_takeout_apply_skips_removed_days(tmp_db):
    from app.sync.takeout import importer

    _seed(tmp_db)
    retention.free(1)
    cutoff = date.fromisoformat(retention.stored_cutoff(tmp_db))
    old, new = cutoff - timedelta(days=5), TODAY - timedelta(days=2)

    def rec(d):
        s = datetime(d.year, d.month, d.day, 8, tzinfo=TZ)
        return {"start": s, "end": s + timedelta(minutes=1), "source": "FITBIT", "count": 3}

    st = {"skipped_existing": 0, "rows_imported": 0, "first_date": None, "last_date": None}
    importer._apply(tmp_db, "steps", {old.isoformat(): [rec(old)], new.isoformat(): [rec(new)]}, st)
    assert st["skipped_existing"] == 0 and st["rows_imported"] == 2
    assert tmp_db.execute("SELECT COUNT(*) FROM steps_intervals WHERE start_time < ?", (cutoff.isoformat(),)).fetchone()[0] == 0
    # the old day (never in the DB) kept its daily total
    payload = json.loads(tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = ?", (old.isoformat(),)).fetchone()[0])
    assert payload["steps"] == 3


def test_takeout_old_day_with_existing_total_is_skipped(tmp_db, monkeypatch):
    from app.sync.takeout import importer

    _seed(tmp_db)
    retention.free(1)
    cutoff = date.fromisoformat(retention.stored_cutoff(tmp_db))
    old = cutoff - timedelta(days=5)
    tmp_db.execute("INSERT INTO daily_summary (date, payload_json) VALUES (?, '{\"steps\": 99}') ON CONFLICT(date) DO UPDATE SET payload_json = excluded.payload_json", (old.isoformat(),))
    tmp_db.commit()
    s = datetime(old.year, old.month, old.day, 8, tzinfo=TZ)
    rec = {"start": s, "end": s + timedelta(minutes=1), "source": "FITBIT", "count": 3}
    st = {"skipped_existing": 0, "rows_imported": 0, "first_date": None, "last_date": None}
    importer._apply(tmp_db, "steps", {old.isoformat(): [rec]}, st)
    assert st["skipped_existing"] == 1
    assert json.loads(tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = ?", (old.isoformat(),)).fetchone()[0])["steps"] == 99


def test_takeout_old_day_stores_total_derived_and_no_minute_rows(tmp_db):
    from app.sync.takeout import importer

    _seed(tmp_db)
    retention.free(1)
    cutoff = date.fromisoformat(retention.stored_cutoff(tmp_db))
    old = cutoff - timedelta(days=400)
    day = datetime(old.year, old.month, old.day, tzinfo=TZ)
    tmp_db.execute("INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES ('old', ?, ?, '{}')", (day.isoformat(), (day + timedelta(hours=7)).isoformat()))
    tmp_db.commit()
    recs = [
        {"start": day + timedelta(hours=9, minutes=i), "end": day + timedelta(hours=9, minutes=i + 1), "source": "FITBIT", "count": 0 if i % 2 else 10}
        for i in range(60)
    ]
    st = {"skipped_existing": 0, "rows_imported": 0, "first_date": None, "last_date": None}
    importer._apply(tmp_db, "steps", {old.isoformat(): recs}, st)
    tmp_db.commit()
    assert st["rows_imported"] == 60 and st["skipped_existing"] == 0
    assert json.loads(tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = ?", (old.isoformat(),)).fetchone()[0])["steps"] == 300
    assert tmp_db.execute("SELECT sedentary_minutes FROM daily_derived WHERE date = ?", (old.isoformat(),)).fetchone()[0] > 0
    assert tmp_db.execute("SELECT COUNT(*) FROM steps_intervals WHERE start_time < ?", (cutoff.isoformat(),)).fetchone()[0] == 0


def test_vacuum_failure_after_commit_is_reported_not_raised(tmp_db, monkeypatch):
    import sqlite3

    _seed(tmp_db)
    real = db_session.get_connection

    class Wrap:
        def __init__(self, conn):
            self.c = conn

        def execute(self, sql, *a):
            if sql.startswith("VACUUM"):
                raise sqlite3.OperationalError("database is locked")
            return self.c.execute(sql, *a)

        def __getattr__(self, n):
            return getattr(self.c, n)

    from contextlib import contextmanager

    @contextmanager
    def patched():
        with real() as c:
            yield Wrap(c)

    monkeypatch.setattr(db_session, "get_connection", patched)
    out = retention.free(1)
    assert out["vacuumed"] is False and out["committed"] is True and sum(out["removed"].values()) > 0
    assert retention.stored_cutoff(tmp_db) == out["cutoff"]


def test_estimate_lists_each_choice(tmp_db):
    _seed(tmp_db)
    est = retention.estimate(tmp_db)
    assert est["minute_detail_since"] and est["db_bytes"] >= 0
    freed = [c["approx_bytes_freed"] for c in est["choices"]]
    assert [c["years"] for c in est["choices"]] == [1, 2, 3, 4, 5]
    assert freed == sorted(freed, reverse=True) and freed[0] > 0


def _client():
    from fastapi.testclient import TestClient

    from app.main import app

    return TestClient(app)


def test_api_get_and_free(tmp_db, tmp_path, monkeypatch):
    from app import backup
    from app.config import settings

    _seed(tmp_db)
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "bk")
    monkeypatch.setattr(backup, "run_backup", REAL_RUN_BACKUP)
    c = _client()
    got = c.get("/api/backup/minute-detail").json()
    assert got["approximate"] and len(got["choices"]) == 5 and got["kept_backups"] == [] and got["minute_detail_since"]
    assert got["backup_dir"] == str(tmp_path / "bk") and got["cutoff_applied"] is None
    assert c.post("/api/backup/minute-detail/free", json={"years": 9}).status_code == 422
    assert c.put("/api/backup/minute-detail", json={"keep_years": 1}).status_code == 405
    out = c.post("/api/backup/minute-detail/free", json={"years": 2}).json()
    assert sum(out["removed"].values()) > 0 and out["bytes_after"] <= out["bytes_before"] and out["committed"]
    assert Path(out["backup"]).name.startswith("fitbit-before-freeing-") and Path(out["backup"]).exists()
    after = c.get("/api/backup/minute-detail").json()
    assert after["cutoff_applied"] == out["cutoff"]
    assert [k["path"] for k in after["kept_backups"]] == [out["backup"]]
    assert c.post("/api/backup/minute-detail/free", json={"years": 2}).json() == {"removed": {}, "nothing_to_free": True}


def test_api_failed_backup_is_500_and_removes_nothing(tmp_db, monkeypatch):
    from app import backup

    _seed(tmp_db)
    before = _counts(tmp_db)
    monkeypatch.setattr(backup, "run_backup", Backups(fail=True))
    r = _client().post("/api/backup/minute-detail/free", json={"years": 1})
    assert r.status_code == 500 and r.json()["detail"].startswith("nothing was removed: ") and _counts(tmp_db) == before


def test_kept_backup_survives_prune_and_is_not_counted(tmp_db, tmp_path, monkeypatch):
    from datetime import datetime as dt

    from app import backup
    from app.config import settings

    monkeypatch.setattr(settings, "backup_dir", tmp_path)
    monkeypatch.setattr(settings, "backup_keep_daily", 0)
    monkeypatch.setattr(settings, "backup_keep_monthly", 0)
    monkeypatch.setattr(backup, "run_backup", REAL_RUN_BACKUP)
    kept = backup.run_backup(backup_dir=tmp_path, prefix=backup.BEFORE_FREEING_PREFIX, now=dt(2026, 1, 2, 3, 4, 5))
    assert kept.name == "fitbit-before-freeing-20260102-030405.db.gz"
    backup.run_backup(backup_dir=tmp_path, now=dt(2026, 1, 3))
    backup.run_backup(backup_dir=tmp_path, now=dt(2026, 1, 4))
    assert kept.exists()
    assert backup.status(tmp_path)["count"] == 0  # keep_daily=0: nightlies pruned, kept file not counted
    assert backup.prune(tmp_path) == [] and kept.exists()
    assert backup.select_to_delete([kept.name], 0, 0) == []
    assert [p.name for p in backup.list_kept_backups(tmp_path)] == [kept.name]


def test_reveal_uses_fixed_argv_and_mocked_popen(tmp_path, monkeypatch):
    from app.api import backup as api
    from app.config import settings

    calls = []
    monkeypatch.setattr(api.subprocess, "Popen", lambda argv, **k: calls.append(argv))
    monkeypatch.setattr(api, "_opener", lambda: "/usr/bin/xdg-open")
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "bk")
    monkeypatch.setattr(settings, "sync_enabled", True)
    r = _client().post("/api/backup/reveal")
    assert r.status_code == 200 and calls == [["/usr/bin/xdg-open", str(tmp_path / "bk")]]
    monkeypatch.setattr(api, "_opener", lambda: None)
    assert _client().post("/api/backup/reveal").status_code == 501
    monkeypatch.setattr(settings, "sync_enabled", False)
    monkeypatch.setattr(api, "_opener", lambda: "/usr/bin/xdg-open")
    assert _client().post("/api/backup/reveal").status_code == 501 and len(calls) == 1


def test_reveal_and_free_refuse_cross_site():
    c = _client()
    h = {"Origin": "https://evil.example"}
    assert c.post("/api/backup/reveal", headers=h).status_code == 403
    assert c.post("/api/backup/minute-detail/free", json={"years": 1}, headers=h).status_code == 403


def test_run_backup_never_frees(tmp_db, tmp_path, monkeypatch):
    from app import backup
    from app.config import settings

    _seed(tmp_db)
    monkeypatch.setattr(backup, "run_backup", REAL_RUN_BACKUP)
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "bk")
    tmp_db.execute("INSERT INTO app_settings (key, value) VALUES ('minute_detail_keep_years', '1')")
    tmp_db.commit()
    before = _counts(tmp_db)
    backup.run_backup()
    assert _counts(tmp_db) == before and retention.stored_cutoff(tmp_db) is None
