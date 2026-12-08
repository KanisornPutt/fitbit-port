"""R8-07: optional shrinking of minute-level data. Every test runs on the throwaway database."""

import json
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest

from app import retention
from app.api._queries import TZ, _sedentary_by_date
from app.db import session as db_session
from app.sync import store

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

    def __call__(self):
        self.calls += 1
        if self.fail:
            raise OSError("disk full")
        return Path("fitbit-test.db.gz")


def test_keep_everything_deletes_nothing(tmp_db):
    _seed(tmp_db)
    before, other = _counts(tmp_db), _other_counts(tmp_db)
    b = Backups()
    out = retention.apply(0, backup_fn=b)
    assert out["removed"] == {} and b.calls == 0
    assert _counts(tmp_db) == before and _other_counts(tmp_db) == other
    assert retention.stored_cutoff(tmp_db) is None


def test_one_year_removes_only_older_minute_rows(tmp_db):
    _seed(tmp_db)
    before, other = _counts(tmp_db), _other_counts(tmp_db)
    cutoff = retention.cutoff_for(1).isoformat()
    b = Backups()
    out = retention.apply(1, backup_fn=b)
    assert b.calls == 1 and out["cutoff"] == cutoff
    for table, col in retention.MINUTE_TABLES.items():
        assert tmp_db.execute(f"SELECT COUNT(*) FROM {table} WHERE {col} < ?", (cutoff,)).fetchone()[0] == 0
        assert out["removed"][table] > 0
        assert _counts(tmp_db)[table] == before[table] - out["removed"][table] > 0
    assert _other_counts(tmp_db) == other
    assert retention.stored_cutoff(tmp_db) == cutoff
    assert retention.keep_years(tmp_db) == 1


def test_sedentary_identical_before_and_after(tmp_db):
    _seed(tmp_db)
    window = (TODAY - timedelta(days=3 * 365 + 5)).isoformat()
    now = datetime.now(TZ)
    before = _sedentary_by_date(tmp_db, window, now)
    old_days = [d for d, v in before.items() if v is not None and d < retention.cutoff_for(1).isoformat()]
    assert len(old_days) > 50
    retention.apply(1, backup_fn=Backups())
    after = _sedentary_by_date(tmp_db, window, now)
    assert {d: after[d] for d in old_days} == {d: before[d] for d in old_days}
    assert after == before  # recent days and the cutoff day too


def test_failed_backup_deletes_nothing(tmp_db):
    _seed(tmp_db)
    before = _counts(tmp_db)
    with pytest.raises(OSError):
        retention.apply(2, backup_fn=Backups(fail=True))
    assert _counts(tmp_db) == before
    assert retention.stored_cutoff(tmp_db) is None and retention.keep_years(tmp_db) == 0
    assert tmp_db.execute("SELECT COUNT(*) FROM daily_derived").fetchone()[0] == 0


def test_looser_limit_does_not_delete_or_back_up(tmp_db):
    _seed(tmp_db)
    retention.apply(1, backup_fn=Backups())
    after = _counts(tmp_db)
    b = Backups()
    out = retention.apply(3, backup_fn=b)
    assert out["removed"] == {} and b.calls == 0 and _counts(tmp_db) == after


def test_missing_daily_totals_are_saved_before_deleting(tmp_db):
    days = _seed(tmp_db)
    old = days[2].isoformat()
    tmp_db.execute("UPDATE daily_summary SET payload_json = '{}' WHERE date = ?", (old,))
    tmp_db.commit()
    retention.apply(1, backup_fn=Backups())
    payload = json.loads(tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = ?", (old,)).fetchone()[0])
    assert payload["distance_mm"] == 6000 and payload["active_energy_kcal"] == 90.0
    assert payload["active_zone_minutes_by_zone"] == {"CARDIO": 60} and payload["steps"] > 0


def test_sync_stores_never_rewrite_removed_days(tmp_db):
    _seed(tmp_db)
    retention.apply(1, backup_fn=Backups())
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
    retention.apply(1, backup_fn=Backups())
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
    retention.apply(1, backup_fn=Backups())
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
    retention.apply(1, backup_fn=Backups())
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
    retention.apply(1, backup_fn=Backups())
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
    out = retention.apply(1, backup_fn=Backups())
    assert out["vacuumed"] is False and sum(out["removed"].values()) > 0
    assert retention.stored_cutoff(tmp_db) == out["cutoff"]


def test_estimate_lists_each_choice(tmp_db):
    _seed(tmp_db)
    est = retention.estimate(tmp_db)
    assert est["keep_years"] == 0 and est["db_bytes"] >= 0
    freed = [c["approx_bytes_freed"] for c in est["choices"]]
    assert [c["years"] for c in est["choices"]] == [1, 2, 3, 4, 5]
    assert freed == sorted(freed, reverse=True) and freed[0] > 0


def test_api_put_and_get(tmp_db, monkeypatch):
    from fastapi.testclient import TestClient

    from app import backup
    from app.main import app

    _seed(tmp_db)
    monkeypatch.setattr(backup, "run_backup", lambda *a, **k: Path("b.db.gz"))
    c = TestClient(app)
    got = c.get("/api/backup/minute-detail").json()
    assert got["keep_years"] == 0 and got["approximate"] and len(got["choices"]) == 5
    assert c.put("/api/backup/minute-detail", json={"keep_years": 9}).status_code == 422
    out = c.put("/api/backup/minute-detail", json={"keep_years": 2}).json()
    assert out["keep_years"] == 2 and sum(out["removed"].values()) > 0 and out["bytes_after"] <= out["bytes_before"]
    assert c.get("/api/backup/minute-detail").json()["cutoff_applied"] == out["cutoff"]


def test_api_failed_backup_is_500_and_removes_nothing(tmp_db, monkeypatch):
    from fastapi.testclient import TestClient

    from app import backup
    from app.main import app

    _seed(tmp_db)
    before = _counts(tmp_db)

    def boom(*a, **k):
        raise OSError("no space")

    monkeypatch.setattr(backup, "run_backup", boom)
    r = TestClient(app).put("/api/backup/minute-detail", json={"keep_years": 1})
    assert r.status_code == 500 and _counts(tmp_db) == before


def test_run_backup_on_live_db_reapplies_saved_limit(tmp_db, tmp_path, monkeypatch):
    from app import backup
    from app.config import settings

    _seed(tmp_db)
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "bk")
    retention.apply(5, backup_fn=Backups())  # nothing older than 5 years: just stores the setting
    assert retention.stored_cutoff(tmp_db) is None
    tmp_db.execute("INSERT INTO app_settings (key, value) VALUES ('minute_detail_keep_years', '1') ON CONFLICT(key) DO UPDATE SET value = '1'")
    tmp_db.commit()
    backup.run_backup()
    assert retention.stored_cutoff(tmp_db) == retention.cutoff_for(1).isoformat()
    assert db_session.DB_PATH.exists()
