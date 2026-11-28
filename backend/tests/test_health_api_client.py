from datetime import UTC, datetime

import httpx
import pytest
import respx

from app.health_api.client import BASE_URL, HealthApiClient, HealthApiError
from tests.conftest import load_fixture

START = datetime(2026, 11, 15, tzinfo=UTC)
END = datetime(2026, 11, 23, tzinfo=UTC)


@respx.mock
async def test_get_steps_converts_timestamps_and_paginates(client: HealthApiClient):
    route = respx.get(f"{BASE_URL}/users/me/dataTypes/steps/dataPoints")
    route.side_effect = [
        httpx.Response(200, json=load_fixture("steps_page1")),
        httpx.Response(200, json=load_fixture("steps_page2")),
    ]

    records = await client.get_steps(START, END)

    assert route.call_count == 2
    assert [r["count"] for r in records] == [35, 12]
    # Asia/Bangkok is UTC+7 — 12:11 UTC becomes 19:11 local.
    assert records[0]["start"].isoformat() == "2026-11-22T19:11:00+07:00"
    assert records[0]["source"] == "FITBIT"


@respx.mock
async def test_get_steps_second_request_carries_page_token(client: HealthApiClient):
    route = respx.get(f"{BASE_URL}/users/me/dataTypes/steps/dataPoints")
    route.side_effect = [
        httpx.Response(200, json=load_fixture("steps_page1")),
        httpx.Response(200, json=load_fixture("steps_page2")),
    ]

    await client.get_steps(START, END)

    second_request = route.calls[1].request
    assert second_request.url.params["pageToken"] == "page2token"


@respx.mock
async def test_get_heart_rate_tolerates_missing_motion_context(client: HealthApiClient):
    respx.get(f"{BASE_URL}/users/me/dataTypes/heart-rate/dataPoints").mock(
        return_value=httpx.Response(200, json=load_fixture("heart_rate"))
    )

    records = await client.get_heart_rate(START, END)

    assert records[0]["bpm"] == 78
    assert records[0]["motion_context"] is None
    assert records[1]["motion_context"] == "ACTIVE"


@respx.mock
async def test_get_sleep_sessions_uses_reconcile_endpoint(client: HealthApiClient):
    route = respx.get(f"{BASE_URL}/users/me/dataTypes/sleep/dataPoints:reconcile").mock(
        return_value=httpx.Response(200, json=load_fixture("sleep_reconcile"))
    )

    records = await client.get_sleep_sessions(START, END)

    assert route.called
    assert records[0]["id"] == "sleep-001"
    assert len(records[0]["stages"]) == 3
    assert records[0]["stages"][0]["type"] == "AWAKE"


@respx.mock
async def test_get_daily_resting_heart_rate(client: HealthApiClient):
    respx.get(f"{BASE_URL}/users/me/dataTypes/daily-resting-heart-rate/dataPoints").mock(
        return_value=httpx.Response(200, json=load_fixture("daily_resting_heart_rate"))
    )

    records = await client.get_daily_resting_heart_rate(START, END)

    assert records == [{"date": records[0]["date"], "bpm": 58}]
    assert records[0]["date"].isoformat() == "2026-11-21"


@respx.mock
async def test_get_total_calories_uses_daily_rollup(client: HealthApiClient):
    route = respx.post(f"{BASE_URL}/users/me/dataTypes/total-calories/dataPoints:dailyRollUp").mock(
        return_value=httpx.Response(200, json=load_fixture("total_calories_daily_rollup"))
    )

    records = await client.get_total_calories(START, END)

    assert route.called
    assert records[0]["kcal"] == 2273.27
    assert records[0]["date"].isoformat() == "2026-11-21"


@respx.mock
async def test_get_active_zone_minutes_retains_zone(client: HealthApiClient):
    respx.get(f"{BASE_URL}/users/me/dataTypes/active-zone-minutes/dataPoints").mock(
        return_value=httpx.Response(200, json=load_fixture("active_zone_minutes"))
    )

    records = await client.get_active_zone_minutes(START, END)

    assert all(r["zone"] == "FAT_BURN" for r in records)
    assert sum(r["minutes"] for r in records) == 2


@respx.mock
async def test_429_retries_with_retry_after_then_succeeds(client: HealthApiClient, monkeypatch):
    sleeps = []
    monkeypatch.setattr("app.health_api.client.asyncio.sleep", _record_sleep(sleeps))

    route = respx.get(f"{BASE_URL}/users/me/dataTypes/steps/dataPoints")
    route.side_effect = [
        httpx.Response(429, headers={"Retry-After": "3"}),
        httpx.Response(200, json=load_fixture("steps_page2")),
    ]

    records = await client.get_steps(START, END)

    assert sleeps == [3]
    assert len(records) == 1


@respx.mock
async def test_429_gives_up_after_max_attempts(client: HealthApiClient, monkeypatch):
    monkeypatch.setattr("app.health_api.client.asyncio.sleep", _record_sleep([]))
    respx.get(f"{BASE_URL}/users/me/dataTypes/steps/dataPoints").mock(
        return_value=httpx.Response(429, headers={"Retry-After": "1"})
    )

    with pytest.raises(HealthApiError, match="rate limit"):
        await client.get_steps(START, END)


@respx.mock
async def test_non_retryable_error_raises_immediately(client: HealthApiClient):
    respx.get(f"{BASE_URL}/users/me/dataTypes/steps/dataPoints").mock(
        return_value=httpx.Response(404, text="not found")
    )

    with pytest.raises(HealthApiError, match="404"):
        await client.get_steps(START, END)


@respx.mock
async def test_expired_access_token_is_refreshed_before_request(expired_client: HealthApiClient, monkeypatch):
    """A full sync easily outlives the ~1h access token — confirmed live on a
    long backfill (401 UNAUTHENTICATED partway through). The client must
    refresh transparently using the still-valid refresh token, not fail."""
    monkeypatch.setattr("app.health_api.client.save_token", lambda token: None)
    token_route = respx.post("https://oauth2.googleapis.com/token").mock(
        return_value=httpx.Response(200, json={"access_token": "new-access-token", "expires_in": 3600})
    )
    data_route = respx.get(f"{BASE_URL}/users/me/dataTypes/steps/dataPoints").mock(
        return_value=httpx.Response(200, json=load_fixture("steps_page2"))
    )

    await expired_client.get_steps(START, END)

    assert token_route.called
    assert data_route.calls.last.request.headers["Authorization"] == "Bearer new-access-token"
    assert not expired_client._token.is_expired


@respx.mock
async def test_401_triggers_one_refresh_and_retry(client: HealthApiClient, monkeypatch):
    """Defensive path for clock skew: our own is_expired check said the token
    was fresh, but Google rejected it anyway."""
    monkeypatch.setattr("app.health_api.client.save_token", lambda token: None)
    token_route = respx.post("https://oauth2.googleapis.com/token").mock(
        return_value=httpx.Response(200, json={"access_token": "refreshed-token", "expires_in": 3600})
    )
    data_route = respx.get(f"{BASE_URL}/users/me/dataTypes/steps/dataPoints")
    data_route.side_effect = [
        httpx.Response(401, json={"error": {"message": "invalid credentials"}}),
        httpx.Response(200, json=load_fixture("steps_page2")),
    ]

    records = await client.get_steps(START, END)

    assert token_route.called
    assert len(records) == 1


def _record_sleep(sleeps: list):
    async def fake_sleep(seconds):
        sleeps.append(seconds)

    return fake_sleep
