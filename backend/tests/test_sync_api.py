from fastapi.testclient import TestClient

from app.api import sync as sync_router
from app.main import app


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
