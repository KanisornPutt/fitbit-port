import logging
import sqlite3
import time
from datetime import datetime, timezone

import httpx
from fastapi import APIRouter, HTTPException
from fastapi.responses import RedirectResponse

from app import app_settings
from app.app_settings import ACCOUNT_HEALTH_KEY, ACCOUNT_LEGACY_KEY
from app.auth.oauth import build_authorization_url, exchange_code_for_tokens, revoke_token
from app.auth.token_store import StoredToken, delete_token, load_token, save_token
from app.config import SYNC_DISABLED_MESSAGE, settings

logger = logging.getLogger(__name__)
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

    # Account check first (D-02): nothing is saved until we know whose account this is.
    async with httpx.AsyncClient() as client:
        response = await client.get(
            "https://health.googleapis.com/v4/users/me/identity",
            headers={"Authorization": f"Bearer {tokens['access_token']}"},
        )
    if response.status_code == 403 and "ACCOUNT_NOT_LINKED" in response.text:
        return _back_to_settings(auth_error="account_not_linked")
    if response.is_error:
        return _back_to_settings(auth_error="identity_check_failed")
    try:
        identity = response.json()
        health_id = identity.get("healthUserId")
        legacy_id = identity.get("legacyUserId")
    except (ValueError, AttributeError):
        health_id = legacy_id = None
    if not isinstance(health_id, str) or not health_id:
        return _back_to_settings(auth_error="identity_check_failed")

    saved_id = app_settings.get_setting(ACCOUNT_HEALTH_KEY)
    if saved_id and saved_id != health_id:
        # A different Google account: keep everything as it is and drop the stray grant (D-04).
        await revoke_token(tokens.get("refresh_token") or tokens["access_token"])
        logger.warning("sign-in refused: different account")
        return _back_to_settings(auth_error="different_account")

    now = time.time()
    save_token(
        StoredToken(
            access_token=tokens["access_token"],
            refresh_token=tokens.get("refresh_token", ""),
            expires_at=now + tokens.get("expires_in", 3600),
            obtained_at=now,
        )
    )
    account = {ACCOUNT_HEALTH_KEY: health_id}
    if isinstance(legacy_id, str) and legacy_id:
        account[ACCOUNT_LEGACY_KEY] = legacy_id
    app_settings.set_settings(account)
    return _back_to_settings(connected="1")


@router.post("/disconnect")
async def disconnect() -> dict:
    """Revoke and delete the token (D-05). Data and the saved account stay."""
    if not settings.sync_enabled:
        raise HTTPException(status_code=409, detail=SYNC_DISABLED_MESSAGE)
    token = load_token()
    revoked = await revoke_token(token.refresh_token or token.access_token) if token else None
    delete_token()
    logger.info("disconnected")
    return {"connected": False, "revoked": revoked}


def _account_known() -> bool:
    try:
        return bool(app_settings.get_setting(ACCOUNT_HEALTH_KEY))
    except sqlite3.Error:
        return False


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
            "account_known": True,
        }
    try:
        token = load_token()
    except Exception:
        # A token that can't be decrypted (a restored backup from another machine's key) is as
        # good as none: the Connection card then offers Reconnect.
        logger.warning("the stored sign-in can't be read; treating it as not connected")
        token = None
    if not token:
        return {"connected": False, "account_known": _account_known()}
    return {
        "connected": True,
        "expired": token.is_expired,
        "age_days": round(token.age_days, 1),
        "reconnect_recommended": token.age_days > 6,
        "obtained_at": datetime.fromtimestamp(token.obtained_at, tz=timezone.utc).isoformat(),
        "account_known": _account_known(),
    }
