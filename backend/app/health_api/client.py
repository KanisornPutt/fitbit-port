"""Thin typed wrapper over the Google Health API.

One method per data type listed in docs/archive/raw/requirements.md. Handles
paging, 429 backoff, and converts timestamps to `settings.timezone`.

Endpoint shapes below were confirmed two ways: against
https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints
and by live calls against this account's stored token (see
backend/tests/fixtures/health_api/*.json, which are modeled on those real
responses). Two things worth knowing if this drifts from the docs later:

- `heart-rate` samples from this account/device never carry
  `metadata.motionContext` — the field is simply absent, not an error.
  `get_heart_rate` tolerates its absence (FR-005's motion_context column is
  nullable for exactly this reason).
- `daily-heart-rate-zones` is the device's zone *definitions*
  (min/max bpm per zone for that day), not time spent per zone — that's
  `time-in-heart-rate-zone` instead.
"""

import asyncio
import logging
import time
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import httpx

from app.auth.oauth import refresh_access_token
from app.auth.token_store import StoredToken, load_token, save_token
from app.config import SYNC_DISABLED_MESSAGE, settings

logger = logging.getLogger(__name__)

BASE_URL = "https://health.googleapis.com/v4"
LOCAL_TZ = ZoneInfo(settings.timezone)

MAX_RETRY_ATTEMPTS = 5
LIST_PAGE_SIZE = 1000
DAILY_ROLLUP_PAGE_SIZE = 90


# rollUp (R8.2-03): a request may span at most this many days, per data type.
ROLLUP_MAX_DAYS_DEFAULT = 90
ROLLUP_MAX_DAYS = {"heart-rate": 14, "total-calories": 14, "time-in-heart-rate-zone": 14,
                   "daily-heart-rate-zones": 14}
ROLLUP_PAGE_SIZE = 10000
EARLIEST_PROBE_MAX_DAYS = 3650


class HealthApiError(Exception):
    """A Google Health API call failed after exhausting retries, or with a
    non-retryable status (anything but 429)."""


def _parse_utc(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def _to_local(ts: str) -> datetime:
    return _parse_utc(ts).astimezone(LOCAL_TZ)


def _segments(items: list | None) -> list[dict]:
    """[{startTime, endTime, ...}] -> [{start, end}] as local datetimes (type is ignored)."""
    return [{"start": _to_local(x["startTime"]), "end": _to_local(x["endTime"])} for x in items or []]


def _civil_date(d: dict) -> date:
    return date(d["year"], d["month"], d["day"])


def _civil_date_body(d: date) -> dict:
    return {"date": {"year": d.year, "month": d.month, "day": d.day}}


def _rfc3339(dt: datetime) -> str:
    return dt.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M:%SZ")


def _interval_filter(field: str, start: datetime, end: datetime) -> str:
    return (
        f'{field}.interval.start_time >= "{_rfc3339(start)}" '
        f'AND {field}.interval.start_time < "{_rfc3339(end)}"'
    )


def _sample_filter(field: str, start: datetime, end: datetime) -> str:
    return (
        f'{field}.sample_time.physical_time >= "{_rfc3339(start)}" '
        f'AND {field}.sample_time.physical_time < "{_rfc3339(end)}"'
    )


def _civil_range(start: datetime, end: datetime) -> tuple[date, date]:
    """[first, after_last) local calendar dates covering the window. Civil
    dates are the user's wall-clock dates, so convert before `.date()`, and
    include the window's last local day (today), or anything dated today —
    last night's sleep, today's workouts and daily metrics — waits a day."""
    return start.astimezone(LOCAL_TZ).date(), end.astimezone(LOCAL_TZ).date() + timedelta(days=1)


def _daily_filter(field: str, start: datetime, end: datetime) -> str:
    first, after_last = _civil_range(start, end)
    return f'{field}.date >= "{first}" AND {field}.date < "{after_last}"'


def _sleep_filter(start: datetime, end: datetime) -> str:
    # Sleep's filter only supports AND on interval.civil_end_time (an OR, or
    # filtering on start_time, both 400 INVALID_ARGUMENT).
    first, after_last = _civil_range(start, end)
    return f'sleep.interval.civil_end_time >= "{first}" AND sleep.interval.civil_end_time < "{after_last}"'


def _session_filter(field: str, start: datetime, end: datetime) -> str:
    # Session types (exercise, i.e. "workouts") filter on civil start date,
    # not physical start_time — the latter returns 400
    # INVALID_DATA_POINT_FILTER_DATA_TYPE_MEMBER (confirmed live). Sleep is
    # the one other session type, and it has its own filter rules entirely
    # (see _sleep_filter).
    first, after_last = _civil_range(start, end)
    return (
        f'{field}.interval.civil_start_time >= "{first}" '
        f'AND {field}.interval.civil_start_time < "{after_last}"'
    )


def _date_chunks(start: date, end: date, max_days: int):
    """Split [start, end) into consecutive chunks no longer than `max_days`."""
    chunk_start = start
    while chunk_start < end:
        chunk_end = min(chunk_start + timedelta(days=max_days), end)
        yield chunk_start, chunk_end
        chunk_start = chunk_end


def _time_chunks(start: datetime, end: datetime, max_days: int):
    """Split [start, end) into consecutive windows of at most `max_days` days."""
    step = timedelta(days=max_days)
    chunk_start = start
    while chunk_start < end:
        chunk_end = min(chunk_start + step, end)
        yield chunk_start, chunk_end
        chunk_start = chunk_end


def _step_source(data_source: dict) -> str:
    """Which recorder produced a step interval. This account's `steps`
    stream mixes the Fitbit Air's 1-minute intervals (platform FITBIT) with
    irregular multi-minute intervals synced from the phone via Apple Health
    (platform HEALTH_KIT, confirmed live 2026-11-29), and the two overlap in
    time, so per-minute derivations (FR-017) must keep them apart."""
    return data_source.get("platform") or data_source.get("application", {}).get("packageName") or "UNKNOWN"


_AZM_ROLLUP_FIELDS = {
    "FAT_BURN": "sumInFatBurnHeartZone",
    "CARDIO": "sumInCardioHeartZone",
    "PEAK": "sumInPeakHeartZone",
}


class HealthApiClient:
    def __init__(self, token: StoredToken | None = None):
        if not settings.sync_enabled:
            # Checked before load_token(): demo mode must never read the keyring.
            raise RuntimeError(SYNC_DISABLED_MESSAGE)
        self._token = token or load_token()
        if not self._token:
            raise RuntimeError("Not authenticated — call /auth/login first.")
        # Several sync jobs share one client (R8-02): refresh the token once, not once each,
        # and when Google says 429 hold every request back, not just the one that got it.
        self._refresh_lock = asyncio.Lock()
        self._paused_until = 0.0

    async def _ensure_fresh_access_token(self) -> None:
        # The access token is short-lived (~1h) and a full sync (16 data
        # types, each possibly chunked over a long backfill) easily outlives
        # that — confirmed live: a 90-day backfill hit 401 UNAUTHENTICATED
        # partway through. The refresh token itself is unrelated to this and
        # still valid (NFR-007's "reconnect recommended" is about *that*
        # expiring after ~7 days in Testing mode, tracked by `obtained_at`).
        if not self._token.is_expired:
            return
        async with self._refresh_lock:
            if not self._token.is_expired:  # another job refreshed while we waited
                return
            data = await refresh_access_token(self._token.refresh_token)
            now = time.time()
            self._token = StoredToken(
                access_token=data["access_token"],
                refresh_token=data.get("refresh_token", self._token.refresh_token),
                expires_at=now + data.get("expires_in", 3600),
                obtained_at=self._token.obtained_at,
            )
            save_token(self._token)

    async def _request(
        self, method: str, path: str, *, params: dict | None = None, json_body: dict | None = None
    ) -> dict:
        await self._ensure_fresh_access_token()
        async with httpx.AsyncClient(base_url=BASE_URL, timeout=30) as client:
            backed_off = False
            for attempt in range(MAX_RETRY_ATTEMPTS):
                wait = self._paused_until - time.monotonic()
                if wait > 0 and not backed_off:  # another request was told to back off
                    await asyncio.sleep(wait)
                backed_off = False
                response = await client.request(
                    method,
                    path,
                    params=params,
                    json=json_body,
                    headers={"Authorization": f"Bearer {self._token.access_token}"},
                )
                if response.status_code == 429:
                    retry_after = int(response.headers.get("Retry-After", 2**attempt))
                    self._paused_until = max(self._paused_until, time.monotonic() + retry_after)
                    await asyncio.sleep(retry_after)
                    backed_off = True
                    continue
                if response.status_code == 401 and attempt == 0:
                    # Defensive fallback for clock skew: is_expired said fresh,
                    # Google disagreed. Force one refresh and retry.
                    self._token = StoredToken(**{**self._token.__dict__, "expires_at": 0})
                    await self._ensure_fresh_access_token()
                    continue
                if response.is_error:
                    raise HealthApiError(
                        f"{method} {path} -> {response.status_code}: {response.text[:300]}"
                    )
                return response.json()
        raise HealthApiError(f"{method} {path}: rate limit exceeded after {MAX_RETRY_ATTEMPTS} retries")

    async def _list(
        self, data_type: str, filter_expr: str | None, *, reconcile: bool = False
    ) -> list[dict]:
        suffix = ":reconcile" if reconcile else ""
        path = f"users/me/dataTypes/{data_type}/dataPoints{suffix}"
        params: dict = {"pageSize": LIST_PAGE_SIZE}
        if filter_expr:
            params["filter"] = filter_expr

        points: list[dict] = []
        while True:
            body = await self._request("GET", path, params=params)
            points.extend(body.get("dataPoints", []))
            next_token = body.get("nextPageToken")
            if not next_token:
                return points
            params["pageToken"] = next_token

    async def _daily_rollup(
        self, data_type: str, start: date, end: date, *, max_window_days: int | None = None
    ) -> list[dict]:
        points: list[dict] = []
        for chunk_start, chunk_end in _date_chunks(start, end, max_window_days or (end - start).days or 1):
            path = f"users/me/dataTypes/{data_type}/dataPoints:dailyRollUp"
            body = {
                "range": {"start": _civil_date_body(chunk_start), "end": _civil_date_body(chunk_end)},
                "windowSizeDays": 1,
                "pageSize": DAILY_ROLLUP_PAGE_SIZE,
            }
            while True:
                response = await self._request("POST", path, json_body=body)
                points.extend(response.get("rollupDataPoints", []))
                next_token = response.get("nextPageToken")
                if not next_token:
                    break
                body["pageToken"] = next_token
        return points

    async def _minute_rollup(self, data_type: str, start: datetime, end: datetime) -> list[dict]:
        """Per-minute buckets (`windowSize` 60s) of [start, end), chunked to the data type's
        day limit and paged with `pageToken`. Minutes with no data are left out by Google."""
        max_days = ROLLUP_MAX_DAYS.get(data_type, ROLLUP_MAX_DAYS_DEFAULT)
        path = f"users/me/dataTypes/{data_type}/dataPoints:rollUp"
        points: list[dict] = []
        for chunk_start, chunk_end in _time_chunks(start, end, max_days):
            body = {
                "range": {"startTime": _rfc3339(chunk_start), "endTime": _rfc3339(chunk_end)},
                "windowSize": "60s",
                "pageSize": ROLLUP_PAGE_SIZE,
            }
            while True:
                response = await self._request("POST", path, json_body=body)
                points.extend(response.get("rollupDataPoints", []))
                next_token = response.get("nextPageToken")
                if not next_token:
                    break
                body["pageToken"] = next_token
        return points

    async def get_heart_rate_rollup(self, start: datetime, end: datetime) -> list[dict]:
        """Per-minute heart-rate summaries: {start, end, min, avg, max}."""
        out = []
        for p in await self._minute_rollup("heart-rate", start, end):
            hr = p["heartRate"]
            out.append(
                {
                    "start": _to_local(p["startTime"]),
                    "end": _to_local(p["endTime"]),
                    "min": int(hr["beatsPerMinuteMin"]),
                    "avg": float(hr["beatsPerMinuteAvg"]),
                    "max": int(hr["beatsPerMinuteMax"]),
                    "samples": None,  # the API gives no reading count
                }
            )
        return out

    async def get_steps_rollup(self, start: datetime, end: datetime) -> list[dict]:
        """Same record shape as `get_steps`, one record per minute, zero minutes kept.

        Google merges sources per minute: the Fitbit's count where it recorded the minute,
        otherwise the phone's (checked live 2026-12-13). It refuses a source filter, so every
        minute is labelled FITBIT; a later raw fetch of the same minute replaces it."""
        return [
            {"start": _to_local(p["startTime"]), "end": _to_local(p["endTime"]),
             "count": int(p["steps"].get("countSum", 0)), "source": "FITBIT"}
            for p in await self._minute_rollup("steps", start, end)
            if "steps" in p
        ]

    async def get_distance_rollup(self, start: datetime, end: datetime) -> list[dict]:
        """Same record shape as `get_distance`; empty (zero) minutes are dropped."""
        return [
            {"start": _to_local(p["startTime"]), "end": _to_local(p["endTime"]),
             "millimeters": int(p["distance"]["millimetersSum"])}
            for p in await self._minute_rollup("distance", start, end)
            if int(p["distance"].get("millimetersSum", 0)) > 0
        ]

    async def get_active_energy_burned_rollup(self, start: datetime, end: datetime) -> list[dict]:
        """Same record shape as `get_active_energy_burned`; empty minutes are dropped."""
        return [
            {"start": _to_local(p["startTime"]), "end": _to_local(p["endTime"]),
             "kcal": float(p["activeEnergyBurned"]["kcalSum"])}
            for p in await self._minute_rollup("active-energy-burned", start, end)
            if float(p["activeEnergyBurned"].get("kcalSum", 0)) > 0
        ]

    async def get_active_zone_minutes_rollup(self, start: datetime, end: datetime) -> list[dict]:
        """Same record shape as `get_active_zone_minutes`: one record per zone with minutes."""
        out = []
        for p in await self._minute_rollup("active-zone-minutes", start, end):
            azm = p["activeZoneMinutes"]
            for zone, field in _AZM_ROLLUP_FIELDS.items():
                minutes = int(azm.get(field, 0))
                if minutes > 0:
                    out.append({"start": _to_local(p["startTime"]), "end": _to_local(p["endTime"]),
                                "zone": zone, "minutes": minutes})
        return out

    async def get_earliest_data_date(
        self, today: date, max_days: int = EARLIEST_PROBE_MAX_DAYS, stop_after_empty: int = 2
    ) -> date | None:
        """The earliest local date with any step data in the last `max_days` days, or None.

        Cheap probe: daily steps roll-ups in 90-day chunks, newest first, stopping after
        `stop_after_empty` empty chunks in a row once data was found (or at `max_days`). A few
        months of history costs about 3 requests instead of one per 90 days back to `max_days`.
        Data from before a gap of more than 180 days with no steps at all is not found."""
        first = today - timedelta(days=max_days)
        earliest: date | None = None
        empty_run = 0
        chunk_end = today + timedelta(days=1)
        while chunk_end > first:
            chunk_start = max(chunk_end - timedelta(days=90), first)
            points = await self._daily_rollup("steps", chunk_start, chunk_end, max_window_days=90)
            days = [
                _civil_date(p["civilStartTime"]["date"])
                for p in points
                if "steps" in p and int(p["steps"].get("countSum", 0)) > 0
            ]
            if days:
                earliest = min(days)
                empty_run = 0
            else:
                empty_run += 1
                if empty_run >= stop_after_empty:
                    break  # (nothing at all in the newest 180 days: None, "All" falls back to 10 years)
            chunk_end = chunk_start
        return earliest

    # -- Activity (24/7) --------------------------------------------------

    async def get_steps(self, start: datetime, end: datetime) -> list[dict]:
        """Raw step records, sources kept apart. Not used by the sync: Google drops records
        when this list needs more than one page (backlog item 9). Use `get_steps_rollup`."""
        raw = await self._list("steps", _interval_filter("steps", start, end))
        return [
            {
                "start": _to_local(p["steps"]["interval"]["startTime"]),
                "end": _to_local(p["steps"]["interval"]["endTime"]),
                "count": int(p["steps"]["count"]),
                "source": _step_source(p.get("dataSource", {})),
            }
            for p in raw
        ]

    async def get_active_zone_minutes(self, start: datetime, end: datetime) -> list[dict]:
        raw = await self._list(
            "active-zone-minutes", _interval_filter("active_zone_minutes", start, end)
        )
        return [
            {
                "start": _to_local(p["activeZoneMinutes"]["interval"]["startTime"]),
                "end": _to_local(p["activeZoneMinutes"]["interval"]["endTime"]),
                "zone": p["activeZoneMinutes"]["heartRateZone"],
                "minutes": int(p["activeZoneMinutes"]["activeZoneMinutes"]),
            }
            for p in raw
        ]

    async def get_time_in_heart_rate_zone(self, start: datetime, end: datetime) -> list[dict]:
        raw = await self._list(
            "time-in-heart-rate-zone", _interval_filter("time_in_heart_rate_zone", start, end)
        )
        return [
            {
                "start": _to_local(p["timeInHeartRateZone"]["interval"]["startTime"]),
                "end": _to_local(p["timeInHeartRateZone"]["interval"]["endTime"]),
                "zone": p["timeInHeartRateZone"]["heartRateZoneType"],
            }
            for p in raw
        ]

    async def get_distance(self, start: datetime, end: datetime) -> list[dict]:
        """Raw distance records. Not used by the sync: paging drops records and phone and
        Fitbit records overlap (backlog item 9). Use `get_distance_rollup`."""
        raw = await self._list("distance", _interval_filter("distance", start, end))
        return [
            {
                "start": _to_local(p["distance"]["interval"]["startTime"]),
                "end": _to_local(p["distance"]["interval"]["endTime"]),
                "millimeters": int(p["distance"]["millimeters"]),
            }
            for p in raw
        ]

    async def get_active_energy_burned(self, start: datetime, end: datetime) -> list[dict]:
        raw = await self._list(
            "active-energy-burned", _interval_filter("active_energy_burned", start, end)
        )
        return [
            {
                "start": _to_local(p["activeEnergyBurned"]["interval"]["startTime"]),
                "end": _to_local(p["activeEnergyBurned"]["interval"]["endTime"]),
                "kcal": float(p["activeEnergyBurned"]["kcal"]),
            }
            for p in raw
        ]

    async def get_total_calories(self, start: datetime, end: datetime) -> list[dict]:
        # total-calories is one of the rollup types capped at a 14-day range
        # per request (confirmed live: a wider range 400s with
        # INVALID_ROLLUP_QUERY_DURATION).
        raw = await self._daily_rollup("total-calories", start.date(), end.date(), max_window_days=14)
        return [
            {
                "date": _civil_date(p["civilStartTime"]["date"]),
                "kcal": p["totalCalories"]["kcalSum"],
            }
            for p in raw
            if "totalCalories" in p
        ]

    async def get_workouts(self, start: datetime, end: datetime) -> list[dict]:
        raw = await self._list("exercise", _session_filter("exercise", start, end))
        out = []
        for p in raw:
            exercise = p["exercise"]
            out.append(
                {
                    "id": p["name"].rsplit("/", 1)[-1],
                    "start": _to_local(exercise["interval"]["startTime"]),
                    "end": _to_local(exercise["interval"]["endTime"]),
                    "exercise_type": exercise.get("exerciseType"),
                    "display_name": exercise.get("displayName"),
                    "metrics_summary": exercise.get("metricsSummary", {}),
                }
            )
        return out

    # -- Heart --------------------------------------------------------------

    async def get_heart_rate(self, start: datetime, end: datetime) -> list[dict]:
        raw = await self._list("heart-rate", _sample_filter("heart_rate", start, end))
        out = []
        for p in raw:
            hr = p["heartRate"]
            out.append(
                {
                    "timestamp": _to_local(hr["sampleTime"]["physicalTime"]),
                    "bpm": int(hr["beatsPerMinute"]),
                    "motion_context": hr.get("metadata", {}).get("motionContext"),
                }
            )
        return out

    async def get_daily_resting_heart_rate(self, start: datetime, end: datetime) -> list[dict]:
        raw = await self._list(
            "daily-resting-heart-rate", _daily_filter("daily_resting_heart_rate", start, end)
        )
        return [
            {
                "date": _civil_date(p["dailyRestingHeartRate"]["date"]),
                "bpm": int(p["dailyRestingHeartRate"]["beatsPerMinute"]),
            }
            for p in raw
        ]

    async def get_heart_rate_variability(self, start: datetime, end: datetime) -> list[dict]:
        raw = await self._list(
            "heart-rate-variability", _sample_filter("heart_rate_variability", start, end)
        )
        return [
            {
                "timestamp": _to_local(p["heartRateVariability"]["sampleTime"]["physicalTime"]),
                "milliseconds": p["heartRateVariability"][
                    "rootMeanSquareOfSuccessiveDifferencesMilliseconds"
                ],
            }
            for p in raw
        ]

    async def get_daily_heart_rate_variability(self, start: datetime, end: datetime) -> list[dict]:
        raw = await self._list(
            "daily-heart-rate-variability",
            _daily_filter("daily_heart_rate_variability", start, end),
        )
        return [
            {
                "date": _civil_date(p["dailyHeartRateVariability"]["date"]),
                "milliseconds": p["dailyHeartRateVariability"][
                    "averageHeartRateVariabilityMilliseconds"
                ],
            }
            for p in raw
        ]

    async def get_daily_heart_rate_zones(self, start: datetime, end: datetime) -> list[dict]:
        raw = await self._list(
            "daily-heart-rate-zones", _daily_filter("daily_heart_rate_zones", start, end)
        )
        out = []
        for p in raw:
            dhz = p["dailyHeartRateZones"]
            out.append(
                {
                    "date": _civil_date(dhz["date"]),
                    "zones": [
                        {
                            "zone": z["heartRateZoneType"],
                            "min_bpm": int(z["minBeatsPerMinute"]),
                            "max_bpm": int(z["maxBeatsPerMinute"]),
                        }
                        for z in dhz.get("heartRateZones", [])
                    ],
                }
            )
        return out

    # -- Overnight vitals -----------------------------------------------------

    async def get_oxygen_saturation(self, start: datetime, end: datetime) -> list[dict]:
        raw = await self._list("oxygen-saturation", _sample_filter("oxygen_saturation", start, end))
        return [
            {
                "timestamp": _to_local(p["oxygenSaturation"]["sampleTime"]["physicalTime"]),
                "percentage": p["oxygenSaturation"]["percentage"],
            }
            for p in raw
        ]

    async def get_daily_oxygen_saturation(self, start: datetime, end: datetime) -> list[dict]:
        raw = await self._list(
            "daily-oxygen-saturation", _daily_filter("daily_oxygen_saturation", start, end)
        )
        return [
            {
                "date": _civil_date(p["dailyOxygenSaturation"]["date"]),
                "average_percentage": p["dailyOxygenSaturation"]["averagePercentage"],
            }
            for p in raw
        ]

    async def get_daily_respiratory_rate(self, start: datetime, end: datetime) -> list[dict]:
        raw = await self._list(
            "daily-respiratory-rate", _daily_filter("daily_respiratory_rate", start, end)
        )
        return [
            {
                "date": _civil_date(p["dailyRespiratoryRate"]["date"]),
                "breaths_per_minute": p["dailyRespiratoryRate"]["breathsPerMinute"],
            }
            for p in raw
        ]

    async def get_daily_sleep_temperature_derivations(
        self, start: datetime, end: datetime
    ) -> list[dict]:
        raw = await self._list(
            "daily-sleep-temperature-derivations",
            _daily_filter("daily_sleep_temperature_derivations", start, end),
        )
        return [
            {
                "date": _civil_date(p["dailySleepTemperatureDerivations"]["date"]),
                "nightly_celsius": p["dailySleepTemperatureDerivations"]["nightlyTemperatureCelsius"],
                "baseline_celsius": p["dailySleepTemperatureDerivations"]["baselineTemperatureCelsius"],
            }
            for p in raw
        ]

    # -- Sleep ----------------------------------------------------------------

    async def get_sleep_sessions(self, start: datetime, end: datetime) -> list[dict]:
        # `list` returns every overlapping source's record for sleep; Google's
        # own docs recommend `reconcile` instead to avoid double-counting.
        raw = await self._list("sleep", _sleep_filter(start, end), reconcile=True)
        out = []
        for p in raw:
            sleep = p["sleep"]
            out.append(
                {
                    "id": p["dataPointName"].rsplit("/", 1)[-1],
                    "start": _to_local(sleep["interval"]["startTime"]),
                    "end": _to_local(sleep["interval"]["endTime"]),
                    "type": sleep.get("type"),
                    "stages": [
                        {
                            "start": _to_local(s["startTime"]),
                            "end": _to_local(s["endTime"]),
                            "type": s["type"],
                        }
                        for s in sleep.get("stages", [])
                    ],
                    "summary": sleep.get("summary", {}),
                    # R11-01: brief stirs (the "restlessness" input) and the API's own main/nap
                    # flags. Only start/end are kept from a short awakening: its `type` is AWAKE
                    # on older nights and LIGHT/REM on newer ones, so it is never used.
                    "short_awakenings": _segments(sleep.get("shortAwakenings")),
                    "main_sleep": (sleep.get("metadata") or {}).get("mainSleep"),
                    "nap": (sleep.get("metadata") or {}).get("nap"),
                    **(
                        {"out_of_bed": _segments(sleep["outOfBedSegments"])}
                        if sleep.get("outOfBedSegments")
                        else {}
                    ),
                }
            )
        return out

    # -- Body measures (R11-05: shown read-only on the Health profile card) ----------------

    async def get_latest_body_measure(self, kind: str) -> dict | None:
        """Newest `height` (cm) or `weight` (kg) record as {"value", "date"}, or None.
        Both are tiny lists (a handful of records), so no date filter is needed."""
        field = {"height": "heightMillimeters", "weight": "weightGrams"}[kind]
        scale = {"height": 10.0, "weight": 1000.0}[kind]
        best: tuple[str, float] | None = None
        for p in await self._list(kind, None):
            body = p.get(kind) or {}
            if body.get(field) is None:
                continue
            when = (
                ((body.get("sampleTime") or {}).get("physicalTime"))
                or ((body.get("interval") or {}).get("startTime"))
                or ""
            )
            try:
                day = _to_local(when).date().isoformat() if when else ""
            except ValueError:
                day = ""
            value = round(float(body[field]) / scale, 1)
            if best is None or day >= best[0]:
                best = (day, value)
        if best is None:
            return None
        return {"value": best[1], "date": best[0] or None}

    # -- Rhythm -----------------------------------------------------------

    async def get_rhythm_alerts(self, start: datetime, end: datetime) -> list[dict]:
        """Every irregular-rhythm (AFib) alert: this list takes no date filter, so the
        window is ignored and the store sorts out which ones are new (RR-01)."""
        alerts = []
        for point in await self._list("irregular-rhythm-notification", None):
            try:
                body = point["irregularRhythmNotification"]
                alerts.append(
                    {
                        "start": _to_local(body["interval"]["startTime"]),
                        "end": _to_local(body["interval"]["endTime"]),
                        "payload": body,
                    }
                )
            except (KeyError, TypeError, ValueError):
                logger.error("an irregular-rhythm alert from Google couldn't be read; the others were kept")
        return alerts

    async def get_irn_profile(self) -> dict:
        """Whether irregular-rhythm alerts are set up and on, and the last data checked (RR-03)."""
        raw = await self._request("GET", "users/me/irnProfile")
        checked = raw.get("updateTime")
        return {
            "on": bool(raw.get("onboardingStatus") and raw.get("enrollmentStatus")),
            "checked_until": _to_local(checked).isoformat() if checked else None,
        }
