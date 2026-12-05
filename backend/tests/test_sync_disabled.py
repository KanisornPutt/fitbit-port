"""SYNC_ENABLED=false (demo mode): the app must never contact Google or read a token."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.main as main_module
from app.api import auth as auth_api
from app.config import BACKEND_DIR, SYNC_DISABLED_MESSAGE, Settings, database_path, settings
from app.health_api import client as client_module
from app.health_api.client import HealthApiClient
from app.main import app
from app.sync import history_import, worker


@pytest.fixture
def sync_off(monkeypatch):
    monkeypatch.setattr(settings, "sync_enabled", False)

    def boom(*args, **kwargs):
        raise AssertionError("a token was read while sync is disabled")

    monkeypatch.setattr(client_module, "load_token", boom)
    monkeypatch.setattr(auth_api, "load_token", boom)


def test_sync_enabled_defaults_true_and_reads_env(monkeypatch):
    assert Settings(_env_file=None).sync_enabled is True
    monkeypatch.setenv("SYNC_ENABLED", "false")
    assert Settings(_env_file=None).sync_enabled is False


def test_database_path_from_url():
    assert database_path("sqlite:////tmp/x/demo.db") == Path("/tmp/x/demo.db")
    assert database_path("sqlite:///data/demo.db") == (BACKEND_DIR / "data" / "demo.db").resolve()
    with pytest.raises(ValueError):
        database_path("postgresql://nope")


def test_default_database_is_the_real_db_file():
    assert database_path(Settings(_env_file=None).database_url).name == "fitbit.db"


def test_sync_now_reports_disabled(sync_off):
    response = TestClient(app).post("/sync/now")
    assert response.status_code == 200
    assert response.json() == {"status": "disabled", "message": SYNC_DISABLED_MESSAGE, "results": None}
    assert "demo mode" in SYNC_DISABLED_MESSAGE


def test_history_import_refuses(sync_off):
    response = TestClient(app).post("/sync/history-import")
    assert response.status_code == 409
    assert response.json()["detail"] == SYNC_DISABLED_MESSAGE
    with pytest.raises(RuntimeError, match="demo mode"):
        history_import.start()


async def test_sync_all_refuses_without_touching_the_client(sync_off, monkeypatch):
    def no_client(*args, **kwargs):
        raise AssertionError("client constructed")

    monkeypatch.setattr(worker, "HealthApiClient", no_client)
    with pytest.raises(RuntimeError, match="demo mode"):
        await worker.sync_all()


def test_client_never_reads_a_token(sync_off):
    with pytest.raises(RuntimeError, match="demo mode"):
        HealthApiClient()


def test_auth_endpoints_do_not_touch_keyring_or_google(sync_off):
    client = TestClient(app)
    assert client.get("/auth/login", follow_redirects=False).status_code == 409
    assert client.get("/auth/callback?code=c&state=s", follow_redirects=False).status_code == 409
    body = client.get("/auth/status").json()
    assert body["connected"] is True and body["demo"] is True


async def test_scheduled_sync_is_a_noop_when_disabled(sync_off, monkeypatch):
    async def boom():
        raise AssertionError("sync ran")

    monkeypatch.setattr(main_module, "sync_all", boom)
    await main_module._scheduled_sync()


def test_lifespan_starts_no_scheduler_or_startup_sync_when_disabled(sync_off, tmp_db, monkeypatch):
    def no_scheduler(*args, **kwargs):
        raise AssertionError("scheduler created")

    async def boom():
        raise AssertionError("sync ran")

    monkeypatch.setattr(main_module, "AsyncIOScheduler", no_scheduler)
    monkeypatch.setattr(main_module, "sync_all", boom)
    with TestClient(app) as client:  # runs the lifespan
        assert client.get("/health").json() == {"status": "ok"}


def test_lifespan_still_schedules_when_enabled(tmp_db, monkeypatch):
    created = []

    class FakeScheduler:
        def __init__(self, *a, **k):
            created.append(self)
            self.jobs = []

        def add_job(self, fn, *a, **k):
            self.jobs.append(fn.__name__)

        def start(self):
            pass

        def shutdown(self, **k):
            pass

    async def no_sync():
        return []

    monkeypatch.setattr(main_module, "AsyncIOScheduler", FakeScheduler)
    monkeypatch.setattr(main_module, "sync_all", no_sync)
    with TestClient(app):
        pass
    assert created and created[0].jobs == ["_scheduled_sync", "_scheduled_backup"]
