import json
import time

import httpx
import pytest
from fastapi.testclient import TestClient

from app import app_settings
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


IDENTITY = json.dumps({"name": "users/me/identity", "healthUserId": "1000000000000000001", "legacyUserId": "AAA111"})
OTHER_IDENTITY = json.dumps({"healthUserId": "2000000000000000002", "legacyUserId": "BBB222"})


@pytest.fixture(autouse=True)
def _db(tmp_db):
    """The callback reads and writes the saved account: a throwaway database for every test."""


class _Saved(list):
    revoked: list


def _patch_callback(monkeypatch, identity_status: int, identity_text: str = IDENTITY):
    saved = _Saved()
    revoked: list[str] = []

    async def fake_revoke(token: str) -> bool:
        revoked.append(token)
        return True

    monkeypatch.setattr(auth_api, "revoke_token", fake_revoke)
    saved.revoked = revoked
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


def _saved_account():
    return app_settings.get_setting(app_settings.ACCOUNT_HEALTH_KEY), app_settings.get_setting(app_settings.ACCOUNT_LEGACY_KEY)


def test_first_sign_in_adopts_the_account(monkeypatch):
    saved = _patch_callback(monkeypatch, 200)
    assert _callback().headers["location"].endswith("/settings?connected=1")
    assert _saved_account() == ("1000000000000000001", "AAA111")
    assert len(saved) == 1


def test_same_account_saves_the_new_token(monkeypatch):
    app_settings.set_settings({app_settings.ACCOUNT_HEALTH_KEY: "1000000000000000001"})
    saved = _patch_callback(monkeypatch, 200)
    assert _callback().headers["location"].endswith("/settings?connected=1")
    assert len(saved) == 1 and saved.revoked == []
    assert _saved_account() == ("1000000000000000001", "AAA111")


def test_different_account_is_refused_and_revoked(monkeypatch):
    app_settings.set_settings({app_settings.ACCOUNT_HEALTH_KEY: "1000000000000000001", app_settings.ACCOUNT_LEGACY_KEY: "AAA111"})
    saved = _patch_callback(monkeypatch, 200, OTHER_IDENTITY)
    response = _callback()
    assert response.headers["location"].endswith("/settings?auth_error=different_account")
    assert saved == []  # the stored token is untouched
    assert saved.revoked == ["r"]
    assert _saved_account() == ("1000000000000000001", "AAA111")


def test_refusal_log_line_carries_no_ids(monkeypatch, caplog):
    app_settings.set_settings({app_settings.ACCOUNT_HEALTH_KEY: "1000000000000000001"})
    _patch_callback(monkeypatch, 200, OTHER_IDENTITY)
    with caplog.at_level("INFO"):
        _callback()
    text = caplog.text
    assert "different account" in text
    assert "1000000000000000001" not in text and "2000000000000000002" not in text and "BBB222" not in text


def test_failed_identity_check_saves_nothing(monkeypatch):
    saved = _patch_callback(monkeypatch, 500, "boom")
    assert _callback().headers["location"].endswith("/settings?auth_error=identity_check_failed")
    assert saved == [] and _saved_account() == (None, None)


@pytest.mark.parametrize("text", ["{}", "not json", '{"healthUserId": ""}', "[]"])
def test_identity_without_health_user_id_saves_nothing(monkeypatch, text):
    saved = _patch_callback(monkeypatch, 200, text)
    assert _callback().headers["location"].endswith("/settings?auth_error=identity_check_failed")
    assert saved == [] and _saved_account() == (None, None)


def test_account_without_legacy_id_is_adopted(monkeypatch):
    _patch_callback(monkeypatch, 200, '{"healthUserId": "1000000000000000001"}')
    assert _callback().headers["location"].endswith("/settings?connected=1")
    assert _saved_account() == ("1000000000000000001", None)


def test_disconnect_revokes_deletes_the_token_and_keeps_the_account(monkeypatch):
    app_settings.set_settings({app_settings.ACCOUNT_HEALTH_KEY: "1000000000000000001"})
    revoked, deleted = [], []

    async def fake_revoke(token):
        revoked.append(token)
        return False  # Google unreachable: still disconnected locally

    monkeypatch.setattr(auth_api, "revoke_token", fake_revoke)
    monkeypatch.setattr(auth_api, "delete_token", lambda: deleted.append(1))
    monkeypatch.setattr(
        auth_api, "load_token", lambda: StoredToken(access_token="a", refresh_token="r", expires_at=1, obtained_at=1)
    )
    body = TestClient(app).post("/auth/disconnect").json()
    assert body == {"connected": False, "revoked": False}
    assert revoked == ["r"] and deleted == [1]
    assert _saved_account()[0] == "1000000000000000001"


def test_status_after_disconnect_says_whether_an_account_is_known(monkeypatch):
    monkeypatch.setattr(auth_api, "load_token", lambda: None)
    assert TestClient(app).get("/auth/status").json() == {"connected": False, "account_known": False}
    app_settings.set_settings({app_settings.ACCOUNT_HEALTH_KEY: "1000000000000000001"})
    assert TestClient(app).get("/auth/status").json() == {"connected": False, "account_known": True}


def test_disconnect_is_off_in_demo_mode(monkeypatch):
    monkeypatch.setattr(auth_api.settings, "sync_enabled", False)
    assert TestClient(app).post("/auth/disconnect").status_code == 409


def test_delete_token_clears_keyring_and_database(monkeypatch):
    from app.auth import token_store

    deleted = []
    monkeypatch.setattr(token_store.keyring, "delete_password", lambda s, u: deleted.append((s, u)))
    from app.db import session as db_session

    with db_session.get_connection() as conn:
        conn.execute("INSERT INTO tokens (id, encrypted_payload) VALUES (1, ?)", (b"x",))
        conn.commit()
    token_store.delete_token()
    assert deleted
    with db_session.get_connection() as conn:
        assert conn.execute("SELECT COUNT(*) FROM tokens").fetchone()[0] == 0


@pytest.mark.parametrize("ok", [True, False])
async def test_revoke_token_never_raises(monkeypatch, ok):
    from app.auth import oauth

    class _Client:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def post(self, url, data=None):
            if not ok:
                raise httpx.ConnectError("down")
            return httpx.Response(200, request=httpx.Request("POST", url))

    monkeypatch.setattr(oauth.httpx, "AsyncClient", lambda **kw: _Client())
    assert await oauth.revoke_token("r") is ok
    assert await oauth.revoke_token("") is False
