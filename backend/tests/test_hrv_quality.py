"""RH-05 (0.11.1): overnight HRV readings, a night's coverage, and low-quality nights left
out of everything built on nightly HRV. Generic numbers only."""

from datetime import datetime, timedelta

from app.api import _queries
from app.api.sleep import get_sleep
from app.api.summary import get_summary
from app.api.vitals import get_vitals
from app.coach_tools import reads
from app.health_api.client import LOCAL_TZ
from app.sync import store, worker

TODAY = datetime.now(LOCAL_TZ).replace(hour=0, minute=0, second=0, microsecond=0)


def _night(conn, wake_day_offset: int, readings: int, *, sid: str, outside: int = 0):
    """A main sleep of 8 h ending at 07:00 `wake_day_offset` days ago, with `readings`
    5-minute HRV readings inside it and `outside` more after waking."""
    end = TODAY - timedelta(days=wake_day_offset) + timedelta(hours=7)
    start = end - timedelta(hours=8)
    store.upsert_sleep_sessions(conn, [{
        "id": sid, "start": start, "end": end, "type": "STAGES", "summary": {}, "main_sleep": True,
        "stages": [{"start": start, "end": end, "type": "LIGHT"}],
    }])
    samples = [{"timestamp": start + timedelta(minutes=5 * i), "milliseconds": 50.0} for i in range(readings)]
    samples += [{"timestamp": end + timedelta(minutes=5 * (i + 1)), "milliseconds": 50.0} for i in range(outside)]
    store.upsert_hrv_samples(conn, samples)
    store.upsert_daily_heart_rate_variability(conn, [{"date": end.date(), "milliseconds": 60.0}])
    conn.commit()
    return end.date().isoformat()


def test_sync_job_and_store():
    job = next(j for j in worker.JOBS if j.data_type == "heart-rate-variability")
    assert job.fetch_method == "get_heart_rate_variability" and job.backfill_if_empty == "hrv_samples"


def test_store_is_idempotent(tmp_db):
    t = TODAY - timedelta(hours=3)
    store.upsert_hrv_samples(tmp_db, [{"timestamp": t, "milliseconds": 40}])
    store.upsert_hrv_samples(tmp_db, [{"timestamp": t, "milliseconds": 45}, {"timestamp": t, "milliseconds": None}])
    assert tmp_db.execute("SELECT rmssd_ms FROM hrv_samples").fetchall() == [(45.0,)]


def test_coverage_full_partial_none_and_outside_readings_ignored(tmp_db):
    full = _night(tmp_db, 1, 110, sid="a", outside=10)  # more than fits: capped at 1
    low = _night(tmp_db, 2, 20, sid="b")  # 100 min of 480
    none = _night(tmp_db, 3, 0, sid="c")
    cov = _queries.hrv_coverage_by_night(tmp_db, _queries.cutoff_str(10))
    assert cov[full] == 1.0
    assert round(cov[low], 3) == round(100 / 480, 3)
    assert cov[none] is None
    assert _queries.low_quality_hrv_nights(tmp_db, _queries.cutoff_str(10)) == {low}


def test_low_quality_night_is_left_out_of_the_series(tmp_db):
    full = _night(tmp_db, 1, 96, sid="a")
    low = _night(tmp_db, 2, 20, sid="b")
    none = _night(tmp_db, 3, 0, sid="c")
    dates = {d for d, _ in _queries.get_metric_series(tmp_db, "heart_rate_variability_ms", 10)}
    assert full in dates and none in dates and low not in dates


def test_api_fields(tmp_db):
    _night(tmp_db, 2, 96, sid="a")
    last = _night(tmp_db, 1, 20, sid="b")
    assert get_summary()["hrv_quality"] == {"night": last, "coverage": round(100 / 480, 3), "low_quality": True}
    assert get_vitals(28)["hrv_quality"]["low_quality"] is True
    night = next(s for s in get_sleep(7)["sessions"] if s["night_date"] == last)
    assert night["hrv"]["low_quality"] is True and len(night["hrv"]["samples"]) == 20
    assert night["hrv"]["samples"][0][1] == 50.0
    assert night["hrv"]["nightly_ms"] == 60.0 and "range" in night["hrv"]


def test_coach_get_day_marks_a_low_quality_reading(tmp_db):
    day = _night(tmp_db, 1, 20, sid="b")
    out = reads.get_day(day)
    assert out["vitals"]["hrv"]["low_quality"] is True and out["vitals"]["hrv"]["value"] is None
    assert any(m["field"] == "hrv" and "low-quality" in m["reason"] for m in out["missing"])


def test_coach_get_day_good_night(tmp_db):
    day = _night(tmp_db, 1, 96, sid="a")
    out = reads.get_day(day)
    assert out["vitals"]["hrv"]["low_quality"] is False and out["vitals"]["hrv"]["value"] == 60.0
    assert out["vitals"]["hrv"]["coverage"] == 1.0
