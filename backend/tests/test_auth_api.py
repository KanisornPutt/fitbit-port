import time

import httpx
from fastapi.testclient import TestClient

from app.api import auth as auth_api
from app.auth.token_store import StoredToken
from app.main import app


class _FakeIdentityClient:
    def __init__(self, status_code: int, text: str = "{}"):
        self._response = httpx.Response(status_code, text=text, request=httpx.Request("GET", "https://x"))

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def get(self, *args, **kwargs):
        return self._response


def _patch_callback(monkeypatch, identity_status: int, identity_text: str = "{}"):
    saved: list[StoredToken] = []
    monkeypatch.setattr(auth_api, "_pending_state", "good-state")

    async def fake_exchange(code: str) -> dict:
        return {"access_token": "a", "refresh_token": "r", "expires_in": 3600}

    monkeypatch.setattr(auth_api, "exchange_code_for_tokens", fake_exchange)
    monkeypatch.setattr(auth_api, "save_token", saved.append)
    monkeypatch.setattr(auth_api.httpx, "AsyncClient", lambda: _FakeIdentityClient(identity_status, identity_text))
    return saved


def _callback(state: str = "good-state"):
    return TestClient(app).get(f"/auth/callback?code=c&state={state}", follow_redirects=False)


def test_successful_callback_redirects_to_the_settings_page(monkeypatch):
    saved = _patch_callback(monkeypatch, 200)
    response = _callback()
    assert response.status_code == 303
    assert response.headers["location"] == "http://localhost:5173/settings?connected=1"
    assert saved and saved[0].refresh_token == "r"


def test_unlinked_account_redirects_to_settings_with_an_error(monkeypatch):
    _patch_callback(monkeypatch, 403, '{"error": {"status": "ACCOUNT_NOT_LINKED"}}')
    response = _callback()
    assert response.status_code == 303
    assert response.headers["location"].endswith("/settings?auth_error=account_not_linked")


def test_state_mismatch_redirects_with_an_error_and_saves_nothing(monkeypatch):
    saved = _patch_callback(monkeypatch, 200)
    response = _callback(state="forged")
    assert response.headers["location"].endswith("/settings?auth_error=invalid_state")
    assert saved == []


def test_status_reports_when_the_current_sign_in_was_obtained(monkeypatch):
    now = time.time()
    monkeypatch.setattr(
        auth_api,
        "load_token",
        lambda: StoredToken(access_token="a", refresh_token="r", expires_at=now + 3600, obtained_at=now),
    )
    body = TestClient(app).get("/auth/status").json()
    assert body["connected"] is True
    assert body["age_days"] == 0.0
    assert body["obtained_at"].endswith("+00:00")
