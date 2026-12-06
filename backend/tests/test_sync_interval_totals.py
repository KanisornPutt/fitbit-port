"""Totals for active zone minutes, distance and active energy are rebuilt from
stored intervals, so a day split across fetches/chunks still totals correctly."""

import json
from datetime import datetime, timedelta, timezone

import pytest

from app import app_settings
from app.sync import store, worker

TZ = timezone(timedelta(hours=7))


def _summary(conn, day="2026-12-06"):
    row = conn.execute("SELECT payload_json FROM daily_summary WHERE date = ?", (day,)).fetchone()
    return json.loads(row[0]) if row else {}


def _azm(hour, zone, minutes):
    s = datetime(2026, 12, 6, hour, 0, tzinfo=TZ)
    return {"start": s, "end": s + timedelta(minutes=1), "zone": zone, "minutes": minutes}


def _dist(hour, mm):
    s = datetime(2026, 12, 6, hour, 0, tzinfo=TZ)
    return {"start": s, "end": s + timedelta(minutes=1), "millimeters": mm}


def _energy(hour, kcal):
    s = datetime(2026, 12, 6, hour, 0, tzinfo=TZ)
    return {"start": s, "end": s + timedelta(minutes=1), "kcal": kcal}


def test_azm_day_split_across_batches_sums_per_zone(tmp_db):
    store.upsert_active_zone_minutes(tmp_db, [_azm(8, "CARDIO", 10), _azm(9, "PEAK", 2)])
    store.upsert_active_zone_minutes(tmp_db, [_azm(15, "CARDIO", 5), _azm(16, "FAT_BURN", 7)])
    tmp_db.commit()
    assert _summary(tmp_db)["active_zone_minutes_by_zone"] == {"CARDIO": 15, "PEAK": 2, "FAT_BURN": 7}


def test_azm_rerun_is_idempotent_and_corrects_values(tmp_db):
    batch = [_azm(8, "CARDIO", 10)]
    store.upsert_active_zone_minutes(tmp_db, batch)
    store.upsert_active_zone_minutes(tmp_db, batch)
    assert _summary(tmp_db)["active_zone_minutes_by_zone"] == {"CARDIO": 10}
    store.upsert_active_zone_minutes(tmp_db, [_azm(8, "CARDIO", 12)])
    assert _summary(tmp_db)["active_zone_minutes_by_zone"] == {"CARDIO": 12}
    assert tmp_db.execute("SELECT COUNT(*) FROM azm_intervals").fetchone()[0] == 1


def test_same_start_different_zones_kept_apart(tmp_db):
    store.upsert_active_zone_minutes(tmp_db, [_azm(8, "CARDIO", 3), _azm(8, "PEAK", 4)])
    assert _summary(tmp_db)["active_zone_minutes_by_zone"] == {"CARDIO": 3, "PEAK": 4}


def test_distance_and_energy_split_across_batches(tmp_db):
    store.upsert_distance(tmp_db, [_dist(8, 1000), _dist(9, 500)])
    store.upsert_distance(tmp_db, [_dist(20, 250), _dist(9, 500)])
    store.upsert_active_energy_burned(tmp_db, [_energy(8, 10.25)])
    store.upsert_active_energy_burned(tmp_db, [_energy(20, 5.5), _energy(8, 10.25)])
    s = _summary(tmp_db)
    assert s["distance_mm"] == 1750
    assert s["active_energy_kcal"] == 15.75


def test_other_days_and_keys_untouched(tmp_db):
    store.upsert_steps(tmp_db, [{"start": datetime(2026, 12, 6, 1, tzinfo=TZ),
                                 "end": datetime(2026, 12, 6, 1, 1, tzinfo=TZ), "count": 9}])
    store.upsert_distance(tmp_db, [_dist(8, 1000)])
    next_day = {"start": datetime(2026, 12, 7, 8, tzinfo=TZ), "end": datetime(2026, 12, 7, 8, 1, tzinfo=TZ),
                "millimeters": 7}
    store.upsert_distance(tmp_db, [next_day])
    assert _summary(tmp_db)["steps"] == 9
    assert _summary(tmp_db)["distance_mm"] == 1000
    assert _summary(tmp_db, "2026-12-07")["distance_mm"] == 7


@pytest.mark.asyncio
async def test_worker_chunk_boundary_mid_day(tmp_db, monkeypatch):
    """A fetch chunk edge at noon must not lose the morning half of the day."""
    job = next(j for j in worker.JOBS if j.data_type == "distance")

    class Client:
        async def get_distance(self, start, end):
            return [_dist(8, 1000)] if start.day == 5 else [_dist(15, 400)]

    chunks = [(datetime(2026, 12, 5, 12, tzinfo=TZ), datetime(2026, 12, 6, 12, tzinfo=TZ)),
              (datetime(2026, 12, 6, 12, tzinfo=TZ), datetime(2026, 12, 7, 12, tzinfo=TZ))]
    for start, end in chunks:
        records = await Client().get_distance(start, end)
        job.store(tmp_db, records)
    assert _summary(tmp_db)["distance_mm"] == 1400


def test_history_import_jobs_use_interval_storage(tmp_db):
    """history_import calls job.store from JOBS, same as the sync."""
    jobs = {j.data_type: j for j in worker.JOBS}
    jobs["active-zone-minutes"].store(tmp_db, [_azm(8, "CARDIO", 4)])
    jobs["active-zone-minutes"].store(tmp_db, [_azm(18, "CARDIO", 6)])
    jobs["distance"].store(tmp_db, [_dist(8, 10)])
    jobs["active-energy-burned"].store(tmp_db, [_energy(8, 1.0)])
    for table in ("azm_intervals", "distance_intervals", "active_energy_intervals"):
        assert tmp_db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] >= 1
    assert _summary(tmp_db)["active_zone_minutes_by_zone"] == {"CARDIO": 10}


def _cursors(conn):
    return {r[0] for r in conn.execute("SELECT data_type FROM sync_state")}


def test_repair_resets_only_three_cursors_once(tmp_db):
    now = datetime.now(timezone.utc)
    for t in ("active-zone-minutes", "distance", "active-energy-burned", "steps", "heart-rate", "total-calories"):
        worker._set_cursor(tmp_db, t, now)
    tmp_db.commit()

    assert worker.repair_interval_cursors() is True
    assert _cursors(tmp_db) == {"steps", "heart-rate", "total-calories"}
    assert app_settings.get_setting(worker.INTERVAL_REPAIR_FLAG) == "1"

    # Later syncs set the cursors again; the repair must not run a second time.
    for t in worker.INTERVAL_REPAIR_TYPES:
        worker._set_cursor(tmp_db, t, now)
    tmp_db.commit()
    assert worker.repair_interval_cursors() is False
    assert set(worker.INTERVAL_REPAIR_TYPES) <= _cursors(tmp_db)


def test_repair_skipped_when_intervals_already_exist(tmp_db):
    store.upsert_distance(tmp_db, [_dist(8, 1)])
    worker._set_cursor(tmp_db, "distance", datetime.now(timezone.utc))
    tmp_db.commit()
    worker.repair_interval_cursors()
    assert "distance" in _cursors(tmp_db)
    assert app_settings.get_setting(worker.INTERVAL_REPAIR_FLAG) == "1"
