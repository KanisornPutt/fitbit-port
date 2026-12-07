"""R8-04: heart rate stored per minute, and the one-time migration from the per-reading table."""

import random
from datetime import datetime, timedelta

import pytest

from app import app_settings
from app.db import session as db_session
from app.health_api.client import LOCAL_TZ
from app.sync import migrate_hr, store

OLD_TABLE = (
    "CREATE TABLE heart_rate (timestamp TEXT NOT NULL, bpm INTEGER NOT NULL, motion_context TEXT, PRIMARY KEY (timestamp))"
)
M = datetime(2026, 12, 8, 10, 15, tzinfo=LOCAL_TZ)


def _r(minute: datetime, second: float, bpm: int, motion=None) -> dict:
    return {"timestamp": minute + timedelta(seconds=second), "bpm": bpm, "motion_context": motion}


def _rows(conn):
    return conn.execute(
        "SELECT minute, min_bpm, avg_bpm, max_bpm, samples, sum_bpm, first_s, last_s FROM heart_rate_minutes ORDER BY minute"
    ).fetchall()


# -- aggregation -------------------------------------------------------------------


def test_minute_key_is_the_local_minute_even_though_timestamps_carry_an_offset(tmp_db):
    store.upsert_heart_rate(tmp_db, [_r(M, 5, 70)])
    assert tmp_db.execute("SELECT minute FROM heart_rate_minutes").fetchone()[0] == "2026-12-08T10:15"
    assert M.isoformat().endswith("+07:00")


def test_one_batch_aggregates_exactly(tmp_db):
    readings = [_r(M, 0, 60), _r(M, 10, 71), _r(M, 20, 90), _r(M, 59.5, 61, "ACTIVE"), _r(M + timedelta(minutes=1), 0, 100)]
    assert store.upsert_heart_rate(tmp_db, readings) == 5
    first, second = _rows(tmp_db)
    assert first == ("2026-12-08T10:15", 60, 282 / 4, 90, 4, 282, 0.0, 59.5)
    assert second[0] == "2026-12-08T10:16" and second[4] == 1
    assert tmp_db.execute("SELECT motion_context FROM heart_rate_minutes").fetchone()[0] == "ACTIVE"


def test_minute_split_across_two_batches_is_exact_in_either_order(tmp_db):
    early = [_r(M, 1, 61), _r(M, 20, 88), _r(M, 29, 64)]
    late = [_r(M, 31, 57), _r(M, 45, 99), _r(M, 58, 70)]
    expected = (None, 57, (61 + 88 + 64 + 57 + 99 + 70) / 6, 99, 6, 439, 1.0, 58.0)

    store.upsert_heart_rate(tmp_db, early)
    store.upsert_heart_rate(tmp_db, late)
    forward = _rows(tmp_db)[0][1:]
    tmp_db.execute("DELETE FROM heart_rate_minutes")
    store.upsert_heart_rate(tmp_db, late)
    store.upsert_heart_rate(tmp_db, early)
    backward = _rows(tmp_db)[0][1:]

    assert forward == backward == expected[1:]


def test_redelivered_readings_are_not_counted_twice(tmp_db):
    readings = [_r(M, 1, 61), _r(M, 20, 88), _r(M, 40, 64)]
    store.upsert_heart_rate(tmp_db, readings)
    store.upsert_heart_rate(tmp_db, readings)  # an overlapping window
    store.upsert_heart_rate(tmp_db, readings[1:])  # a window that started mid-minute
    assert _rows(tmp_db)[0][4] == 3
    # The whole minute fetched later, after a partial one: the complete data wins.
    store.upsert_heart_rate(tmp_db, readings + [_r(M, 50, 70)])
    assert _rows(tmp_db)[0][1:6] == (61, (61 + 88 + 64 + 70) / 4, 88, 4, 283)


def test_revised_reading_replaces_the_stored_one(tmp_db):
    store.upsert_heart_rate(tmp_db, [_r(M, 5, 70)])
    store.upsert_heart_rate(tmp_db, [_r(M, 5, 75, "ACTIVE")])
    assert tmp_db.execute("SELECT max_bpm, samples, motion_context FROM heart_rate_minutes").fetchone() == (75, 1, "ACTIVE")


def test_fractional_seconds():
    assert store._second_of("2026-12-08T10:15:30.250000+07:00") == 30.25
    assert store._second_of("2026-12-08T10:15:07+07:00") == 7.0


# -- migration ---------------------------------------------------------------------


def _fill_old(conn, days=3, per_day=400, seed=1):
    conn.execute(OLD_TABLE)
    rng = random.Random(seed)
    base = datetime(2026, 12, 1, 6, 0, tzinfo=LOCAL_TZ)
    rows = set()
    for d in range(days):
        for _ in range(per_day):
            ts = base + timedelta(days=d, seconds=rng.randrange(0, 3 * 3600))
            rows.add((ts.isoformat(), rng.randrange(50, 150), rng.choice([None, "SEDENTARY", "ACTIVE"])))
    conn.executemany("INSERT OR IGNORE INTO heart_rate VALUES (?, ?, ?)", sorted(rows))
    conn.commit()


def _old_aggregate(conn):
    return conn.execute(
        "SELECT substr(timestamp, 1, 16), MIN(bpm), SUM(bpm) * 1.0 / COUNT(*), MAX(bpm), COUNT(*) "
        "FROM heart_rate GROUP BY 1 ORDER BY 1"
    ).fetchall()


def _new_aggregate(conn):
    return conn.execute(
        "SELECT minute, min_bpm, avg_bpm, max_bpm, samples FROM heart_rate_minutes ORDER BY minute"
    ).fetchall()


def _has_old(conn):
    return migrate_hr.old_table_exists(conn)


def test_migration_converts_verifies_drops_and_vacuums(tmp_db):
    _fill_old(tmp_db)
    expected = _old_aggregate(tmp_db)
    distinct = tmp_db.execute("SELECT COUNT(DISTINCT substr(timestamp,1,16)) FROM heart_rate").fetchone()[0]
    readings = tmp_db.execute("SELECT COUNT(*) FROM heart_rate").fetchone()[0]

    result = migrate_hr.migrate_heart_rate_to_minutes()

    assert result["status"] == "migrated" and result["old_minutes"] == distinct == result["new_rows"]
    assert result["readings"] == readings and distinct < readings
    got = _new_aggregate(tmp_db)
    assert [(a, b, round(c, 9), d, e) for a, b, c, d, e in got] == [(a, b, round(c, 9), d, e) for a, b, c, d, e in expected]
    assert not _has_old(tmp_db)
    assert app_settings.get_setting(migrate_hr.DONE_KEY) == "1"


def test_migration_is_idempotent(tmp_db):
    _fill_old(tmp_db)
    migrate_hr.migrate_heart_rate_to_minutes()
    snapshot = _new_aggregate(tmp_db)
    assert migrate_hr.migrate_heart_rate_to_minutes() == {"status": "nothing-to-do"}
    assert _new_aggregate(tmp_db) == snapshot


def test_migration_on_a_database_without_the_old_table_does_nothing(tmp_db):
    assert migrate_hr.migrate_heart_rate_to_minutes() == {"status": "nothing-to-do"}
    assert migrate_hr.start_in_background() is None


def test_migration_resumes_after_an_interruption(tmp_db):
    _fill_old(tmp_db, days=4)
    expected = _old_aggregate(tmp_db)
    seen = []

    def interrupt(day, n):
        seen.append(day)
        if len(seen) == 2:
            raise KeyboardInterrupt("simulated crash")

    with pytest.raises(KeyboardInterrupt):
        migrate_hr.migrate_heart_rate_to_minutes(interrupt)
    assert _has_old(tmp_db)  # nothing dropped yet
    assert app_settings.get_setting(migrate_hr.CURSOR_KEY) == seen[-1]
    partial = tmp_db.execute("SELECT COUNT(*) FROM heart_rate_minutes").fetchone()[0]
    assert 0 < partial < len(expected)

    resumed = []
    result = migrate_hr.migrate_heart_rate_to_minutes(lambda day, n: resumed.append(day))
    assert result["status"] == "migrated"
    assert resumed[0] > seen[-1]  # continued after the last finished day, not from the start
    assert [(a, b, d, e) for a, b, _, d, e in _new_aggregate(tmp_db)] == [(a, b, d, e) for a, b, _, d, e in expected]
    assert not _has_old(tmp_db)


def test_old_table_is_kept_when_verification_fails(tmp_db, monkeypatch):
    _fill_old(tmp_db)
    real = store.write_minutes
    calls = []

    def lossy(conn, groups):  # drops the second day entirely
        calls.append(1)
        if len(calls) != 2:
            real(conn, groups)

    monkeypatch.setattr(store, "write_minutes", lossy)
    with pytest.raises(migrate_hr.MigrationError, match="verification failed"):
        migrate_hr.migrate_heart_rate_to_minutes()
    assert _has_old(tmp_db)
    assert app_settings.get_setting(migrate_hr.DONE_KEY) is None


def test_minutes_the_live_sync_already_wrote_are_merged_not_overwritten_or_doubled(tmp_db):
    tmp_db.execute(OLD_TABLE)
    old = [(M + timedelta(seconds=s)).isoformat() for s in (0, 20, 40)]
    tmp_db.executemany("INSERT INTO heart_rate VALUES (?, ?, NULL)", [(t, b) for t, b in zip(old, (60, 70, 80))])
    tmp_db.commit()
    # After the upgrade the sync ran: it re-delivered the same minute, plus a later reading.
    store.upsert_heart_rate(tmp_db, [_r(M, 0, 60), _r(M, 20, 70), _r(M, 40, 80)])
    store.upsert_heart_rate(tmp_db, [_r(M, 50, 100)])
    tmp_db.commit()

    migrate_hr.migrate_heart_rate_to_minutes()

    assert tmp_db.execute("SELECT min_bpm, max_bpm, samples, sum_bpm FROM heart_rate_minutes").fetchone() == (60, 100, 4, 310)


def test_start_in_background_migrates_when_the_old_table_exists(tmp_db):
    _fill_old(tmp_db, days=1)
    thread = migrate_hr.start_in_background()
    assert thread is not None
    thread.join(10)
    assert not _has_old(tmp_db)
    assert tmp_db.execute("SELECT COUNT(*) FROM heart_rate_minutes").fetchone()[0] > 0


def test_cli_entry_point(tmp_db, capsys):
    _fill_old(tmp_db, days=1)
    assert migrate_hr.main() == 0
    out = capsys.readouterr().out
    assert '"status": "migrated"' in out
    assert migrate_hr.main() == 0


# -- readers -----------------------------------------------------------------------


def test_the_per_minute_max_reader_returns_what_the_old_query_did(tmp_db):
    _fill_old(tmp_db)
    lo = "2026-12-02"
    old_way = dict(tmp_db.execute(
        "SELECT substr(timestamp, 1, 16), MAX(bpm) FROM heart_rate WHERE timestamp >= ? GROUP BY 1", (lo,)
    ).fetchall())
    migrate_hr.migrate_heart_rate_to_minutes()
    new_way = dict(tmp_db.execute("SELECT minute, max_bpm FROM heart_rate_minutes WHERE minute >= ?", (lo,)).fetchall())
    assert new_way == old_way and old_way


def test_db_path_is_the_temp_database(tmp_db):
    assert "fitbit.db" not in str(db_session.DB_PATH)
