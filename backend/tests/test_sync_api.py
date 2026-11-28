import asyncio

import pytest
from fastapi.testclient import TestClient

from app.api import sync as sync_router
from app.main import app
from app.sync import status as sync_status


@pytest.fixture(autouse=True)
def _reset_sync_status():
    sync_status.reset()
    yield
    sync_status.reset()


def test_sync_now_returns_results(monkeypatch):
    async def fake_sync_all():
        return [{"data_type": "steps", "status": "ok", "count": 5}]

    monkeypatch.setattr(sync_router, "sync_all", fake_sync_all)

    # Deliberately not using TestClient as a context manager: that would run
    # the app's lifespan (and its real scheduled sync against the live API).
    response = TestClient(app).post("/sync/now")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "results": [{"data_type": "steps", "status": "ok", "count": 5}]}


def test_sync_now_surfaces_auth_error_cleanly(monkeypatch):
    async def fake_sync_all():
        raise RuntimeError("Not authenticated — call /auth/login first.")

    monkeypatch.setattr(sync_router, "sync_all", fake_sync_all)

    response = TestClient(app).post("/sync/now")

    assert response.status_code == 409


def test_sync_status_reports_idle_and_last_result(monkeypatch):
    async def fake_sync_all():
        return [{"data_type": "steps", "status": "ok", "count": 3}]

    monkeypatch.setattr(sync_router, "sync_all", fake_sync_all)
    client = TestClient(app)

    before = client.get("/sync/status").json()
    assert before == {
        "syncing": False,
        "last_started_at": None,
        "last_finished_at": None,
        "last_result": None,
        "last_error": None,
    }

    client.post("/sync/now")

    after = client.get("/sync/status").json()
    assert after["syncing"] is False
    assert after["last_started_at"] is not None
    assert after["last_finished_at"] is not None
    assert after["last_result"] == [{"data_type": "steps", "status": "ok", "count": 3}]


async def test_concurrent_sync_now_does_not_run_twice():
    # A second /sync/now while one is in flight should report
    # "already_syncing" rather than running a second overlapping sync
    # (which would race the first one's SQLite writes).
    started = asyncio.Event()
    release = asyncio.Event()

    async def slow_sync_all():
        started.set()
        await release.wait()
        return [{"data_type": "steps", "status": "ok", "count": 1}]

    first_result: dict = {}
    second_result: dict = {}

    async def run_first():
        first_result["started"], first_result["value"] = await sync_status.run_guarded(slow_sync_all)

    first_task = asyncio.create_task(run_first())
    await started.wait()

    second_started, second_value = await sync_status.run_guarded(slow_sync_all)
    second_result["started"], second_result["value"] = second_started, second_value

    release.set()
    await first_task

    assert first_result["started"] is True
    assert second_result["started"] is False
    assert second_result["value"] is None
