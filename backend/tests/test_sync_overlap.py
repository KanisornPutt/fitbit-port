"""R8-01: each sync job has its own look-back window."""

from datetime import UTC, datetime, timedelta

from app.config import settings
from app.health_api.client import LOCAL_TZ
from app.sync import store, worker


def _only(monkeypatch, *data_types):
    from app import app_settings

    app_settings.set_settings({worker.INTERVAL_REPAIR_FLAG: "1"})  # no one-time cursor repair
    monkeypatch.setattr(worker, "JOBS", [j for j in worker.JOBS if j.data_type in data_types])


def _fake_client(monkeypatch, method: str, records=None):
    seen: list[tuple[datetime, datetime]] = []

    async def fetch(client, start, end):
        seen.append((start, end))
        return list(records or [])

    monkeypatch.setattr(worker.HealthApiClient, method, fetch)
    monkeypatch.setattr(worker.HealthApiClient, "__init__", lambda self: None)
    return seen


def _cursor(conn, data_type, when):
    worker._set_cursor(conn, data_type, when)
    conn.commit()


def _step(start: datetime, count: int) -> dict:
    return {"start": start, "end": start + timedelta(minutes=1), "count": count, "source": "FITBIT"}


async def test_intraday_window_starts_hours_before_the_cursor(tmp_db, monkeypatch):
    _only(monkeypatch, "distance")
    now = datetime.now(UTC)
    _cursor(tmp_db, "distance", now - timedelta(minutes=30))
    seen = _fake_client(monkeypatch, "get_distance_rollup")
    await worker.sync_all()
    expected = now - timedelta(minutes=30, hours=settings.sync_intraday_overlap_hours)
    assert abs((seen[0][0] - expected).total_seconds()) < 65
    assert seen[0][0].second == 0  # whole minute


async def test_intraday_window_starts_from_last_stored_reading_when_older_than_cursor(tmp_db, monkeypatch):
    _only(monkeypatch, "distance")
    now = datetime.now(UTC)
    _cursor(tmp_db, "distance", now)
    last = (now - timedelta(hours=10)).astimezone(LOCAL_TZ)
    store.upsert_distance(tmp_db, [{"start": last, "end": last + timedelta(minutes=1), "millimeters": 5}])
    tmp_db.commit()
    seen = _fake_client(monkeypatch, "get_distance_rollup")
    await worker.sync_all()
    expected = last - timedelta(hours=settings.sync_intraday_overlap_hours)
    assert abs((seen[0][0] - expected).total_seconds()) < 65


async def test_intraday_window_never_reaches_past_the_daily_overlap(tmp_db, monkeypatch):
    _only(monkeypatch, "distance")
    now = datetime.now(UTC)
    _cursor(tmp_db, "distance", now)
    old = (now - timedelta(days=9)).astimezone(LOCAL_TZ)
    store.upsert_distance(tmp_db, [{"start": old, "end": old + timedelta(minutes=1), "millimeters": 5}])
    tmp_db.commit()
    seen = _fake_client(monkeypatch, "get_distance_rollup")
    await worker.sync_all()
    expected = now - timedelta(days=settings.sync_overlap_days)
    assert abs((seen[0][0] - expected).total_seconds()) < 65


async def test_daily_types_keep_the_day_overlap(tmp_db, monkeypatch):
    _only(monkeypatch, "sleep")
    now = datetime.now(UTC)
    _cursor(tmp_db, "sleep", now - timedelta(hours=1))
    seen = _fake_client(monkeypatch, "get_sleep_sessions")
    await worker.sync_all()
    expected = now - timedelta(hours=1, days=settings.sync_overlap_days)
    assert abs((seen[0][0] - expected).total_seconds()) < 5


async def test_first_run_still_backfills_the_full_window(tmp_db, monkeypatch):
    _only(monkeypatch, "heart-rate")
    seen = _fake_client(monkeypatch, "get_heart_rate")
    await worker.sync_all()
    expected = datetime.now(UTC) - timedelta(days=settings.sync_backfill_days)
    assert abs((min(s for s, _ in seen) - expected).total_seconds()) < 5


async def test_late_intraday_data_inside_the_window_is_counted(tmp_db, monkeypatch):
    """A device uploads a minute that happened 2 h ago after the previous sync: the next
    sync (window = last reading - 3 h) picks it up and the day total is recomputed from
    every stored interval, including those outside the window."""
    _only(monkeypatch, "steps")
    now = datetime.now(UTC).astimezone(LOCAL_TZ).replace(second=0, microsecond=0)
    day_start = now.replace(hour=0, minute=0)
    early = day_start + timedelta(minutes=5)  # well outside the window
    first = now - timedelta(hours=4)
    store.upsert_steps(tmp_db, [_step(early, 100), _step(first, 10)])
    _cursor(tmp_db, "steps", now - timedelta(minutes=10))
    late = now - timedelta(hours=2)
    seen = _fake_client(monkeypatch, "get_steps_rollup", [_step(first, 10), _step(late, 25)])
    await worker.sync_all()

    assert seen[0][0] <= late
    summary = tmp_db.execute("SELECT json_extract(payload_json, '$.steps') FROM daily_summary WHERE date = ?",
                             (late.date().isoformat(),)).fetchone()[0]
    if early.date() == late.date():
        # Between 00:00 and 04:00 `first` falls on the previous local day.
        assert summary == 125 + (10 if first.date() == late.date() else 0)
    assert tmp_db.execute("SELECT COUNT(*) FROM steps_intervals").fetchone()[0] == 3


async def test_time_in_zone_window_and_chunks_are_whole_local_days(tmp_db, monkeypatch):
    _only(monkeypatch, "time-in-heart-rate-zone")
    seen = _fake_client(monkeypatch, "get_time_in_heart_rate_zone")
    await worker.sync_all()  # first run: 90-day backfill in chunks
    for start, end in seen[:-1]:
        assert end.astimezone(LOCAL_TZ).hour == 0 and end.astimezone(LOCAL_TZ).minute == 0
    seen.clear()
    _cursor(tmp_db, "time-in-heart-rate-zone", datetime.now(UTC) - timedelta(minutes=20))
    await worker.sync_all()
    s = seen[0][0].astimezone(LOCAL_TZ)
    assert (s.hour, s.minute, s.second) == (0, 0, 0)
