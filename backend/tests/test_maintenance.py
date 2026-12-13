"""The shared maintenance pause (RB-01)."""

import asyncio
import threading

import pytest
from fastapi.testclient import TestClient

from app import maintenance, retention
from app.chat import warm
from app.main import app
from app.sync import history_import
from app.sync import status as sync_status
from app.sync import worker


def test_flag_is_set_inside_and_cleared_after():
    async def go():
        assert not maintenance.is_busy()
        async with maintenance.paused("testing"):
            assert maintenance.is_busy()
            assert sync_status.is_syncing()  # no sync can start
        assert not maintenance.is_busy() and not sync_status.is_syncing()

    asyncio.run(go())


def test_resumes_after_an_error():
    async def go():
        with pytest.raises(ValueError):
            async with maintenance.paused("testing"):
                raise ValueError("boom")
        assert not maintenance.is_busy() and not sync_status.is_syncing()

    asyncio.run(go())


def test_writes_get_503_and_reads_pass_while_paused():
    client = TestClient(app)

    async def go():
        async with maintenance.paused("restoring a backup"):
            return client.post("/auth/disconnect"), client.get("/health")

    write, read = asyncio.run(go())
    assert write.status_code == 503 and write.json()["detail"].startswith("Busy: restoring a backup")
    assert read.status_code == 200
    assert client.get("/health").status_code == 200


def test_a_second_pause_is_refused_without_ending_the_first():
    async def go():
        async with maintenance.paused("one"):
            with pytest.raises(maintenance.MaintenanceBusy):
                async with maintenance.paused("two"):
                    pass
            assert maintenance.is_busy()
        assert not maintenance.is_busy()

    asyncio.run(go())


def test_waits_for_the_write_lock_and_the_retention_lock():
    async def go():
        for lock in (worker._WRITE_LOCK, retention._LOCK):
            lock.acquire()
            threading.Timer(0.3, lock.release).start()
            loop = asyncio.get_running_loop()
            start = loop.time()
            async with maintenance.paused("testing"):
                assert loop.time() - start >= 0.25
                assert not lock.locked()

    asyncio.run(go())


def test_gives_up_with_the_pause_undone_when_a_write_never_finishes():
    async def go():
        worker._WRITE_LOCK.acquire()
        try:
            with pytest.raises(maintenance.MaintenanceBusy):
                async with maintenance.paused("testing", wait_seconds=0.2):
                    pass
        finally:
            worker._WRITE_LOCK.release()
        assert not maintenance.is_busy() and not sync_status.is_syncing()

    asyncio.run(go())


def test_waits_for_a_running_sync_and_blocks_new_ones():
    async def go():
        started, release = asyncio.Event(), asyncio.Event()

        async def slow_sync():
            started.set()
            await release.wait()
            return []

        task = asyncio.create_task(sync_status.run_guarded(slow_sync))
        await started.wait()
        asyncio.get_running_loop().call_later(0.2, release.set)
        async with maintenance.paused("testing"):
            assert task.done()
            assert await sync_status.run_guarded(slow_sync) == (False, None)

    asyncio.run(go())


def test_stops_the_history_fetch_and_closes_warm_coaches(monkeypatch):
    calls = []
    monkeypatch.setattr(history_import, "stop", lambda: calls.append("stop") or "idle")
    closed = []

    async def fake_close_all():
        closed.append(1)

    monkeypatch.setattr(warm.pool, "close_all", fake_close_all)

    async def go():
        async with maintenance.paused("testing"):
            pass

    asyncio.run(go())
    assert calls == ["stop"] and closed == [1]
