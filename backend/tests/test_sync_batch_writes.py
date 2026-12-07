"""R8-03: batched (executemany) upserts give exactly the rows the row-by-row path did."""

from datetime import date, datetime, timedelta

from app.health_api.client import LOCAL_TZ
from app.sync import store

T0 = datetime(2026, 12, 1, 8, 0, tzinfo=LOCAL_TZ)


def _dump(conn, table: str) -> list[tuple]:
    return conn.execute(f"SELECT * FROM {table} ORDER BY 1, 2").fetchall()


def _steps(n: int) -> list[dict]:
    return [
        {"start": T0 + timedelta(minutes=i), "end": T0 + timedelta(minutes=i + 1), "count": i % 7, "source": "FITBIT"}
        for i in range(n)
    ]


def test_steps_batch_equals_row_by_row(tmp_db):
    records = _steps(50) + [{**_steps(1)[0], "count": 99}]  # duplicate key in one batch: the last wins
    store.upsert_steps(tmp_db, records)
    batch = _dump(tmp_db, "steps_intervals")

    tmp_db.execute("DELETE FROM steps_intervals")
    for r in records:  # the old row-by-row statement
        tmp_db.execute(
            "INSERT INTO steps_intervals (start_time, end_time, source, count) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(start_time, source) DO UPDATE SET end_time = excluded.end_time, count = excluded.count",
            (r["start"].isoformat(), r["end"].isoformat(), r["source"], r["count"]),
        )
    assert batch == _dump(tmp_db, "steps_intervals")
    assert len(batch) == 50 and batch[0][3] == 99


def test_other_interval_tables_and_vitals_batch(tmp_db):
    d = [{"start": T0 + timedelta(minutes=i), "end": T0 + timedelta(minutes=i + 1), "millimeters": 10 + i} for i in range(5)]
    store.upsert_distance(tmp_db, d)
    store.upsert_distance(tmp_db, d)
    assert len(_dump(tmp_db, "distance_intervals")) == 5
    store.upsert_active_energy_burned(
        tmp_db, [{"start": r["start"], "end": r["end"], "kcal": 1.5} for r in d]
    )
    store.upsert_active_zone_minutes(
        tmp_db, [{"start": r["start"], "end": r["end"], "zone": "CARDIO", "minutes": 1} for r in d]
    )
    summary = tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = '2026-12-01'").fetchone()[0]
    assert '"distance_mm": 60' in summary and '"CARDIO": 5' in summary
    store.upsert_daily_resting_heart_rate(tmp_db, [{"date": date(2026, 12, 1), "bpm": 55}, {"date": date(2026, 12, 2), "bpm": 56}])
    store.upsert_daily_heart_rate_zones(
        tmp_db, [{"date": date(2026, 12, 1), "zones": [{"zone": "FAT_BURN", "min_bpm": 90, "max_bpm": 110}]}]
    )
    assert tmp_db.execute("SELECT COUNT(*) FROM vitals_daily").fetchone()[0] == 4
