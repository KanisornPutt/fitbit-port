"""Thin typed wrapper over the Google Health API.

One method per data type listed in docs/v.0.1/raw/requirements.md. Handles
paging, 429 backoff, and converts timestamps to `settings.timezone`.

Phase 1 only needs enough of this to call `users/me/identity` (see
app/api/auth.py). The per-data-type methods are Phase 2.
"""

import asyncio

import httpx

from app.auth.token_store import StoredToken, load_token

BASE_URL = "https://health.googleapis.com/v4"


class HealthApiClient:
    def __init__(self, token: StoredToken | None = None):
        self._token = token or load_token()
        if not self._token:
            raise RuntimeError("Not authenticated — call /auth/login first.")

    async def _get(self, path: str, params: dict | None = None) -> dict:
        async with httpx.AsyncClient(base_url=BASE_URL) as client:
            for attempt in range(5):
                response = await client.get(
                    path,
                    params=params,
                    headers={"Authorization": f"Bearer {self._token.access_token}"},
                )
                if response.status_code == 429:
                    retry_after = int(response.headers.get("Retry-After", 2**attempt))
                    await asyncio.sleep(retry_after)
                    continue
                response.raise_for_status()
                return response.json()
        raise RuntimeError("Google Health API rate limit exceeded after retries")

    # TODO (Phase 2): steps, heart_rate, hrv, spo2, respiratory_rate, skin_temp,
    # sleep_sessions, workouts, afib_notifications — one method each, per
    # requirements.md's data-types table.
