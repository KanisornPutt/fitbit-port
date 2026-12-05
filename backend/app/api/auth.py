import time
from datetime import datetime, timezone

import httpx
from fastapi import APIRouter, HTTPException
from fastapi.responses import RedirectResponse

from app.auth.oauth import build_authorization_url, exchange_code_for_tokens
from app.auth.token_store import StoredToken, load_token, save_token
from app.config import SYNC_DISABLED_MESSAGE, settings

router = APIRouter(prefix="/auth", tags=["auth"])

_pending_state: str | None = None


def _back_to_settings(**params: str) -> RedirectResponse:
    query = "&".join(f"{key}={value}" for key, value in params.items())
    return RedirectResponse(f"{settings.frontend_url}/settings?{query}", status_code=303)


@router.get("/login")
def login() -> RedirectResponse:
    if not settings.sync_enabled:
        raise HTTPException(status_code=409, detail=SYNC_DISABLED_MESSAGE)
    global _pending_state
    url, _pending_state = build_authorization_url()
    return RedirectResponse(url)


@router.get("/callback")
async def callback(code: str, state: str) -> RedirectResponse:
    if not settings.sync_enabled:
        raise HTTPException(status_code=409, detail=SYNC_DISABLED_MESSAGE)
    if state != _pending_state:
        return _back_to_settings(auth_error="invalid_state")

    tokens = await exchange_code_for_tokens(code)
    now = time.time()
    save_token(
        StoredToken(
            access_token=tokens["access_token"],
            refresh_token=tokens.get("refresh_token", ""),
            expires_at=now + tokens.get("expires_in", 3600),
            obtained_at=now,
        )
    )

    # Confirm the Google account is linked in the Google Health app.
    async with httpx.AsyncClient() as client:
        response = await client.get(
            "https://health.googleapis.com/v4/users/me/identity",
            headers={"Authorization": f"Bearer {tokens['access_token']}"},
        )
    if response.status_code == 403 and "ACCOUNT_NOT_LINKED" in response.text:
        return _back_to_settings(auth_error="account_not_linked")
    if response.is_error:
        return _back_to_settings(auth_error="identity_check_failed")

    return _back_to_settings(connected="1")


@router.get("/status")
def status() -> dict:
    if not settings.sync_enabled:
        # Demo mode never touches the keyring, so the demo shows no real sign-in state.
        now = time.time()
        return {
            "connected": True,
            "expired": False,
            "age_days": 1.0,
            "reconnect_recommended": False,
            "obtained_at": datetime.fromtimestamp(now - 86400, tz=timezone.utc).isoformat(),
            "demo": True,
        }
    token = load_token()
    if not token:
        return {"connected": False}
    return {
        "connected": True,
        "expired": token.is_expired,
        "age_days": round(token.age_days, 1),
        "reconnect_recommended": token.age_days > 6,
        "obtained_at": datetime.fromtimestamp(token.obtained_at, tz=timezone.utc).isoformat(),
    }
