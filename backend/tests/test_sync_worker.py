from datetime import UTC, datetime, timedelta

from app.config import settings
from app.sync import worker


def _patch_jobs(monkeypatch, data_types):
    """Run the worker over a small subset of jobs instead of all 16, keeping
    these tests fast and focused."""
    jobs = [j for j in worker.JOBS if j.data_type in data_types]
    monkeypatch.setattr(worker, "JOBS", jobs)
    return jobs


async def test_first_sync_backfills_from_configured_window(tmp_db, monkeypatch):
    _patch_jobs(monkeypatch, {"steps"})
    seen_ranges = []

    async def fake_fetch(client, start, end):
        seen_ranges.append((start, end))
        return []

    monkeypatch.setattr(worker.HealthApiClient, "get_steps_rollup", fake_fetch)
    monkeypatch.setattr(worker.HealthApiClient, "__init__", lambda self: None)

    await worker.sync_all()

    # The window is fetched in sync_chunk_days-sized pieces, not as one big
    # call — assert on the union of chunks rather than a single fetch.
    overall_start = min(s for s, _ in seen_ranges)
    overall_end = max(e for _, e in seen_ranges)
    expected_span = timedelta(days=settings.sync_backfill_days)
    assert (overall_end - overall_start) - expected_span < timedelta(seconds=5)
    assert len(seen_ranges) > 1
    for chunk_start, chunk_end in seen_ranges:
        assert chunk_end - chunk_start <= timedelta(days=settings.sync_chunk_days)


async def test_incremental_sync_uses_cursor_with_overlap(tmp_db, monkeypatch):
    _patch_jobs(monkeypatch, {"steps"})

    # Seed an existing cursor directly (plus one intraday row, so the
    # empty-table backfill below doesn't kick in).
    cursor_time = datetime.now(UTC) - timedelta(days=10)
    worker._set_cursor(tmp_db, "steps", cursor_time)
    tmp_db.execute(
        "INSERT INTO steps_intervals (start_time, end_time, source, count) VALUES ('x', 'x', 'FITBIT', 0)"
    )
    tmp_db.commit()

    seen_ranges = []

    async def fake_fetch(client, start, end):
        seen_ranges.append((start, end))
        return []

    monkeypatch.setattr(worker.HealthApiClient, "get_steps_rollup", fake_fetch)
    monkeypatch.setattr(worker.HealthApiClient, "__init__", lambda self: None)

    await worker.sync_all()

    # Steps is an intraday type (R8-01): the look-back is hours, not days.
    start, _end = seen_ranges[0]
    expected_start = cursor_time - timedelta(hours=settings.sync_intraday_overlap_hours)
    assert abs((start - expected_start).total_seconds()) < 65


async def test_steps_rebackfills_when_intraday_table_is_empty(tmp_db, monkeypatch):
    """Upgrading a DB that already has a steps cursor (synced before
    steps_intervals existed) must repopulate the full backfill window, not
    just the overlap, so FR-017 has per-minute history for past days."""
    _patch_jobs(monkeypatch, {"steps"})
    worker._set_cursor(tmp_db, "steps", datetime.now(UTC) - timedelta(hours=1))
    tmp_db.commit()

    seen_ranges = []

    async def fake_fetch(client, start, end):
        seen_ranges.append((start, end))
        return []

    monkeypatch.setattr(worker.HealthApiClient, "get_steps_rollup", fake_fetch)
    monkeypatch.setattr(worker.HealthApiClient, "__init__", lambda self: None)

    await worker.sync_all()

    overall_start = min(s for s, _ in seen_ranges)
    expected_start = datetime.now(UTC) - timedelta(days=settings.sync_backfill_days)
    assert abs((overall_start - expected_start).total_seconds()) < 5


async def test_one_data_type_failing_does_not_block_others(tmp_db, monkeypatch):
    _patch_jobs(monkeypatch, {"steps", "distance"})

    async def failing_fetch(client, start, end):
        raise RuntimeError("404 unsupported for this account")

    async def ok_fetch(client, start, end):
        return [{"start": datetime.now(UTC), "end": datetime.now(UTC), "millimeters": 100}]

    monkeypatch.setattr(worker.HealthApiClient, "get_steps_rollup", failing_fetch)
    monkeypatch.setattr(worker.HealthApiClient, "get_distance_rollup", ok_fetch)
    monkeypatch.setattr(worker.HealthApiClient, "__init__", lambda self: None)

    results = await worker.sync_all()

    by_type = {r["data_type"]: r for r in results}
    assert by_type["steps"]["status"] == "error"
    assert by_type["distance"]["status"] == "ok"
    assert by_type["distance"]["count"] >= 1


async def test_failed_data_type_does_not_advance_its_cursor(tmp_db, monkeypatch):
    _patch_jobs(monkeypatch, {"steps"})

    async def failing_fetch(client, start, end):
        raise RuntimeError("boom")

    monkeypatch.setattr(worker.HealthApiClient, "get_steps_rollup", failing_fetch)
    monkeypatch.setattr(worker.HealthApiClient, "__init__", lambda self: None)

    await worker.sync_all()

    assert worker._get_cursor(tmp_db, "steps") is None


async def test_rerunning_sync_now_gives_same_row_count(tmp_db, monkeypatch):
    """FR-007: running /sync/now twice in succession for the same window
    results in the same row count as running it once."""
    _patch_jobs(monkeypatch, {"steps"})

    async def fake_fetch(client, start, end):
        day = datetime(2026, 11, 22, 1, 0, tzinfo=UTC)
        return [{"start": day, "end": day, "count": 42}]

    monkeypatch.setattr(worker.HealthApiClient, "get_steps_rollup", fake_fetch)
    monkeypatch.setattr(worker.HealthApiClient, "__init__", lambda self: None)

    await worker.sync_all()
    await worker.sync_all()

    import json

    row = tmp_db.execute("SELECT payload_json FROM daily_summary WHERE date = '2026-11-22'").fetchone()
    assert json.loads(row[0])["steps"] == 42
