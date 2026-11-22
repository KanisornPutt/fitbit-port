import time

import httpx
from fastapi import APIRouter, HTTPException
from fastapi.responses import RedirectResponse

from app.auth.oauth import build_authorization_url, exchange_code_for_tokens
from app.auth.token_store import StoredToken, load_token, save_token

router = APIRouter(prefix="/auth", tags=["auth"])

_pending_state: str | None = None


@router.get("/login")
def login() -> RedirectResponse:
    global _pending_state
    url, _pending_state = build_authorization_url()
    return RedirectResponse(url)


@router.get("/callback")
async def callback(code: str, state: str) -> dict:
    if state != _pending_state:
        raise HTTPException(status_code=400, detail="invalid oauth state")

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
        raise HTTPException(
            status_code=409,
            detail="Google account not linked in the Google Health app yet. "
            "Open the Google Health mobile app, finish linking, then retry.",
        )
    response.raise_for_status()

    return {"status": "connected"}


@router.get("/status")
def status() -> dict:
    token = load_token()
    if not token:
        return {"connected": False}
    return {
        "connected": True,
        "expired": token.is_expired,
        "age_days": round(token.age_days, 1),
        "reconnect_recommended": token.age_days > 6,
    }
