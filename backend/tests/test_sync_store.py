import json
from datetime import UTC, datetime, timedelta

from app.sync import store

TZ = UTC


def test_heart_rate_upsert_is_idempotent(tmp_db):
    records = [{"timestamp": datetime(2026, 11, 22, 12, 0, tzinfo=TZ), "bpm": 70, "motion_context": None}]

    store.upsert_heart_rate(tmp_db, records)
    store.upsert_heart_rate(tmp_db, records)
    tmp_db.commit()

    rows = tmp_db.execute("SELECT max_bpm, samples FROM heart_rate_minutes").fetchall()
    assert rows == [(70, 1)]


def test_heart_rate_upsert_updates_existing_row(tmp_db):
    ts = datetime(2026, 11, 22, 12, 0, tzinfo=TZ)
    store.upsert_heart_rate(tmp_db, [{"timestamp": ts, "bpm": 70, "motion_context": None}])
    store.upsert_heart_rate(tmp_db, [{"timestamp": ts, "bpm": 75, "motion_context": "ACTIVE"}])
    tmp_db.commit()

    row = tmp_db.execute("SELECT max_bpm, samples, motion_context FROM heart_rate_minutes").fetchone()
    assert row == (75, 1, "ACTIVE")


def test_steps_aggregates_per_day_into_daily_summary(tmp_db):
    day = datetime(2026, 11, 22, 1, 0, tzinfo=TZ)
    records = [
        {"start": day, "end": day, "count": 10},
        {"start": day.replace(hour=2), "end": day.replace(hour=2), "count": 5},
    ]

    store.upsert_steps(tmp_db, records)
    tmp_db.commit()

    row = tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = '2026-11-22'").fetchone()
    assert json.loads(row[0])["steps"] == 15


def test_daily_summary_rerun_with_same_window_does_not_double_count(tmp_db):
    """FR-007: re-running a sync for the same window must not duplicate data."""
    day = datetime(2026, 11, 22, 1, 0, tzinfo=TZ)
    records = [{"start": day, "end": day, "count": 10}]

    store.upsert_steps(tmp_db, records)
    store.upsert_steps(tmp_db, records)
    tmp_db.commit()

    row = tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = '2026-11-22'").fetchone()
    assert json.loads(row[0])["steps"] == 10


def test_steps_also_stored_as_intraday_intervals_idempotently(tmp_db):
    """FR-017 needs per-minute steps; re-syncing the same window must
    overwrite, not duplicate, the stored intervals (FR-007)."""
    start = datetime(2026, 11, 22, 9, 0, tzinfo=TZ)
    records = [
        {"start": start, "end": start.replace(minute=1), "count": 35, "source": "FITBIT"},
        {"start": start, "end": start.replace(minute=5), "count": 200, "source": "HEALTH_KIT"},
    ]

    store.upsert_steps(tmp_db, records)
    records[0] = {**records[0], "count": 36}
    store.upsert_steps(tmp_db, records)
    tmp_db.commit()

    rows = tmp_db.execute(
        "SELECT source, count FROM steps_intervals ORDER BY source"
    ).fetchall()
    assert rows == [("FITBIT", 36), ("HEALTH_KIT", 200)]


def test_daily_summary_preserves_other_data_types_keys(tmp_db):
    day = datetime(2026, 11, 22, 1, 0, tzinfo=TZ)
    store.upsert_steps(tmp_db, [{"start": day, "end": day, "count": 10}])
    store.upsert_distance(tmp_db, [{"start": day, "end": day, "millimeters": 500}])
    tmp_db.commit()

    row = tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = '2026-11-22'").fetchone()
    payload = json.loads(row[0])
    assert payload["steps"] == 10
    assert payload["distance_mm"] == 500


def test_sleep_session_upsert_idempotent(tmp_db):
    record = {
        "id": "sleep-1",
        "start": datetime(2026, 11, 20, 19, 24, tzinfo=TZ),
        "end": datetime(2026, 11, 21, 6, 0, tzinfo=TZ),
        "type": "STAGES",
        "stages": [{"start": datetime(2026, 11, 20, 19, 24, tzinfo=TZ), "end": datetime(2026, 11, 20, 19, 26, tzinfo=TZ), "type": "AWAKE"}],
        "summary": {"minutesAsleep": "600"},
    }

    store.upsert_sleep_sessions(tmp_db, [record])
    store.upsert_sleep_sessions(tmp_db, [record])
    tmp_db.commit()

    rows = tmp_db.execute("SELECT id FROM sleep_sessions").fetchall()
    assert len(rows) == 1


def test_daily_heart_rate_zones_expands_to_vitals_rows(tmp_db):
    record = {
        "date": datetime(2026, 11, 21).date(),
        "zones": [
            {"zone": "LIGHT", "min_bpm": 30, "max_bpm": 113},
            {"zone": "PEAK", "min_bpm": 177, "max_bpm": 220},
        ],
    }

    store.upsert_daily_heart_rate_zones(tmp_db, [record])
    tmp_db.commit()

    rows = dict(tmp_db.execute("SELECT metric, value FROM vitals_daily WHERE date = '2026-11-21'").fetchall())
    assert rows["heart_rate_zone_light_min_bpm"] == 30
    assert rows["heart_rate_zone_peak_max_bpm"] == 220


def test_afib_notifications_dedup_across_runs(tmp_db):
    record = [{"detected": "something"}]

    store.upsert_afib_notifications(tmp_db, record)
    store.upsert_afib_notifications(tmp_db, record)
    tmp_db.commit()

    import datetime as dt

    today = dt.date.today().isoformat()
    row = tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = ?", (today,)).fetchone()
    assert len(json.loads(row[0])["afib_notifications"]) == 1


def test_daily_steps_count_each_minute_once_across_sources(tmp_db):
    """Regression: the Fitbit's 1-minute buckets and overlapping phone
    (HEALTH_KIT) intervals used to be summed, double counting every minute
    both devices saw (2026-11-27 read ~18k instead of ~10k)."""
    t0 = datetime(2026, 11, 27, 9, 0, tzinfo=TZ)
    records = [
        # Watch: 100 steps in each of 09:00-09:04.
        *(
            {"start": t0 + timedelta(minutes=i), "end": t0 + timedelta(minutes=i + 1), "count": 100, "source": "FITBIT"}
            for i in range(5)
        ),
        # Phone: the same walk, 720 steps over 09:00-09:06 (120/min, more
        # than the watch, and spilling a minute past it). Watch wins where it
        # has a record; the phone's 09:05 share (120) fills the gap.
        {"start": t0, "end": t0 + timedelta(minutes=6), "count": 720, "source": "HEALTH_KIT"},
        # Phone only (watch off) at 18:00: still counted.
        {"start": t0.replace(hour=18), "end": t0.replace(hour=18, minute=2), "count": 60, "source": "HEALTH_KIT"},
    ]

    store.upsert_steps(tmp_db, records)
    tmp_db.commit()

    row = tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = '2026-11-27'").fetchone()
    assert json.loads(row[0])["steps"] == 500 + 120 + 60  # not summed (1280) nor max-per-minute (780)


def test_steps_sync_of_one_source_keeps_the_other_sources_minutes(tmp_db):
    """A later sync that only returns some records for a day must not
    shrink the day total to that batch: totals come from the stored table."""
    t0 = datetime(2026, 11, 27, 9, 0, tzinfo=TZ)
    store.upsert_steps(tmp_db, [{"start": t0, "end": t0 + timedelta(minutes=1), "count": 80, "source": "FITBIT"}])
    store.upsert_steps(
        tmp_db,
        [{"start": t0.replace(hour=12), "end": t0.replace(hour=12, minute=1), "count": 30, "source": "HEALTH_KIT"}],
    )
    tmp_db.commit()

    row = tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = '2026-11-27'").fetchone()
    assert json.loads(row[0])["steps"] == 110


def test_recompute_daily_steps_fixes_previously_summed_days(tmp_db):
    t0 = datetime(2026, 11, 27, 9, 0, tzinfo=TZ)
    tmp_db.executemany(
        "INSERT INTO steps_intervals (start_time, end_time, source, count) VALUES (?, ?, ?, ?)",
        [
            (t0.isoformat(), (t0 + timedelta(minutes=1)).isoformat(), "FITBIT", 50),
            (t0.isoformat(), (t0 + timedelta(minutes=1)).isoformat(), "HEALTH_KIT", 45),
        ],
    )
    tmp_db.execute(
        "INSERT INTO daily_summary (date, payload_json) VALUES ('2026-11-27', ?)",
        (json.dumps({"steps": 95, "distance_mm": 700}),),
    )

    store.recompute_daily_steps(tmp_db)
    tmp_db.commit()

    payload = json.loads(
        tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = '2026-11-27'").fetchone()[0]
    )
    assert payload == {"steps": 50, "distance_mm": 700}
