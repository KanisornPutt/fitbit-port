"""R8-02: jobs run concurrently, within a limit, without lock errors."""

import asyncio
import threading
from datetime import UTC, datetime, timedelta

from app import app_settings
from app.config import settings
from app.db import session as db_session
from app.sync import status as sync_status
from app.sync import worker

TYPES = ["steps", "distance", "active-energy-burned", "active-zone-minutes", "total-calories", "workouts"]
METHODS = {j.data_type: j.fetch_method for j in worker.JOBS if j.data_type in TYPES}


def _setup(monkeypatch, delays: dict[str, float]):
    app_settings.set_settings({worker.INTERVAL_REPAIR_FLAG: "1"})
    monkeypatch.setattr(worker, "JOBS", [j for j in worker.JOBS if j.data_type in TYPES])
    monkeypatch.setattr(worker.HealthApiClient, "__init__", lambda self: None)
    state = {"now": 0, "max": 0}

    def make(data_type):
        async def fetch(client, start, end):
            state["now"] += 1
            state["max"] = max(state["max"], state["now"])
            await asyncio.sleep(delays[data_type])
            state["now"] -= 1
            t = datetime.now(UTC)
            if data_type == "distance":
                return [{"start": t, "end": t, "millimeters": 5}]
            if data_type == "steps":
                return [{"start": t, "end": t, "count": 3, "source": "FITBIT"}]
            return []

        return fetch

    for data_type, method in METHODS.items():
        monkeypatch.setattr(worker.HealthApiClient, method, make(data_type))
    return state


async def test_concurrency_limit_is_respected_and_results_keep_job_order(tmp_db, monkeypatch):
    # The first job is the slowest, so completion order is the reverse of job order.
    delays = {t: 0.03 * (len(TYPES) - i) for i, t in enumerate(TYPES)}
    state = _setup(monkeypatch, delays)
    monkeypatch.setattr(settings, "sync_concurrency", 3)
    results = await worker.sync_all()
    assert state["max"] == 3
    assert [r["data_type"] for r in results] == [j.data_type for j in worker.JOBS]
    assert all(r["status"] == "ok" for r in results)
    assert set(results[0]) == {"data_type", "status", "count"}  # shape unchanged


async def test_concurrency_one_is_sequential_and_many_runs_all_at_once(tmp_db, monkeypatch):
    state = _setup(monkeypatch, dict.fromkeys(TYPES, 0.02))
    monkeypatch.setattr(settings, "sync_concurrency", 1)
    await worker.sync_all()
    assert state["max"] == 1
    monkeypatch.setattr(settings, "sync_concurrency", 99)
    await worker.sync_all()
    assert state["max"] == len(TYPES)


async def test_a_failing_job_does_not_stop_the_others_when_concurrent(tmp_db, monkeypatch):
    _setup(monkeypatch, dict.fromkeys(TYPES, 0.01))

    async def boom(client, start, end):
        raise RuntimeError("boom")

    monkeypatch.setattr(worker.HealthApiClient, METHODS["distance"], boom)
    by_type = {r["data_type"]: r["status"] for r in await worker.sync_all()}
    assert by_type["distance"] == "error" and by_type["steps"] == "ok"


async def test_status_last_result_is_unchanged_in_shape(tmp_db, monkeypatch):
    _setup(monkeypatch, dict.fromkeys(TYPES, 0.0))
    sync_status.reset()
    started, result = await sync_status.run_guarded(worker.sync_all)
    assert started and sync_status.status()["last_result"] == result
    assert [r["data_type"] for r in result] == [j.data_type for j in worker.JOBS]


def test_connections_use_wal_and_a_busy_timeout(tmp_db):
    with db_session.get_connection() as conn:
        assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        assert conn.execute("PRAGMA busy_timeout").fetchone()[0] == db_session.BUSY_TIMEOUT_MS


async def test_no_lock_errors_with_concurrent_writers(tmp_db, monkeypatch):
    """Sync jobs write while other threads (API requests, the HR migration) write too."""
    _setup(monkeypatch, dict.fromkeys(TYPES, 0.005))
    errors: list[Exception] = []
    stop = threading.Event()

    def hammer(n: int):
        try:
            i = 0
            while not stop.is_set():
                with db_session.get_connection() as conn:
                    conn.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)", (f"k{n}-{i % 20}", "x"))
                    conn.commit()
                i += 1
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)

    threads = [threading.Thread(target=hammer, args=(n,)) for n in range(3)]
    for t in threads:
        t.start()
    try:
        for _ in range(3):
            results = await worker.sync_all()
            assert all(r["status"] == "ok" for r in results), results
    finally:
        stop.set()
        for t in threads:
            t.join()
    assert errors == []
    assert tmp_db.execute("SELECT COUNT(*) FROM distance_intervals").fetchone()[0] >= 1
