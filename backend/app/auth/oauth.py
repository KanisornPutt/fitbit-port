"""Google OAuth 2.0 authorization-code flow for the Google Health API.

Testing-mode consent screens issue refresh tokens that expire after ~7 days,
so `token_store` tracks `obtained_at` to let the UI warn before that happens.
"""

import logging
import secrets
from urllib.parse import urlencode

import httpx

from app.config import settings

logger = logging.getLogger(__name__)

AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke"


def build_authorization_url(state: str | None = None) -> tuple[str, str]:
    state = state or secrets.token_urlsafe(24)
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": settings.google_oauth_redirect_uri,
        "response_type": "code",
        "scope": " ".join(settings.google_oauth_scopes),
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
    }
    return f"{AUTHORIZATION_ENDPOINT}?{urlencode(params)}", state


async def exchange_code_for_tokens(code: str) -> dict:
    data = {
        "code": code,
        "client_id": settings.google_client_id,
        "client_secret": settings.google_client_secret,
        "redirect_uri": settings.google_oauth_redirect_uri,
        "grant_type": "authorization_code",
    }
    async with httpx.AsyncClient() as client:
        response = await client.post(TOKEN_ENDPOINT, data=data)
        response.raise_for_status()
        return response.json()


async def refresh_access_token(refresh_token: str) -> dict:
    data = {
        "refresh_token": refresh_token,
        "client_id": settings.google_client_id,
        "client_secret": settings.google_client_secret,
        "grant_type": "refresh_token",
    }
    async with httpx.AsyncClient() as client:
        response = await client.post(TOKEN_ENDPOINT, data=data)
        response.raise_for_status()
        return response.json()


async def revoke_token(token: str) -> bool:
    """Revoke a token (the refresh token ends the whole grant) at Google. Best effort: never
    raises, returns whether Google confirmed it."""
    if not token:
        return False
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(REVOKE_ENDPOINT, data={"token": token})
        return response.is_success
    except Exception:
        logger.warning("token revoke failed", exc_info=False)
        return False
