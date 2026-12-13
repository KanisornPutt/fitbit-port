"""R8.2-03: per-minute rollUp fetches (chunking, paging), summary rows in heart_rate_minutes and
their merge rule, and that summaries give the same sitting time and chart data as raw readings."""

import json
from datetime import UTC, date, datetime, timedelta

import httpx
import respx

from app.api import _queries
from app.health_api.client import BASE_URL, LOCAL_TZ, HealthApiClient
from app.sync import store

START = datetime(2026, 1, 1, tzinfo=UTC)


def _bucket(i: int, **extra) -> dict:
    t = START + timedelta(minutes=i)
    return {"startTime": t.strftime("%Y-%m-%dT%H:%M:%SZ"), "endTime": (t + timedelta(minutes=1)).strftime("%Y-%m-%dT%H:%M:%SZ"), **extra}


def _hr(i, lo=60, avg=65.5, hi=71) -> dict:
    return _bucket(i, heartRate={"beatsPerMinuteMin": lo, "beatsPerMinuteAvg": avg, "beatsPerMinuteMax": hi})


def _ranges(route):
    return [json.loads(c.request.content)["range"] for c in route.calls]


# -- client: chunking and paging ---------------------------------------------------------------


@respx.mock
async def test_heart_rate_rollup_is_chunked_to_14_days_and_paged(client: HealthApiClient):
    route = respx.post(f"{BASE_URL}/users/me/dataTypes/heart-rate/dataPoints:rollUp")
    route.side_effect = [
        httpx.Response(200, json={"rollupDataPoints": [_hr(0)], "nextPageToken": "p2"}),
        httpx.Response(200, json={"rollupDataPoints": [_hr(1)]}),
        httpx.Response(200, json={"rollupDataPoints": [_hr(2)]}),
    ]
    records = await client.get_heart_rate_rollup(START, START + timedelta(days=20))

    assert route.call_count == 3  # 14 days (2 pages) + 6 days
    first, second = json.loads(route.calls[0].request.content), json.loads(route.calls[2].request.content)
    assert first["windowSize"] == "60s" and first["pageSize"] == 10000
    assert json.loads(route.calls[1].request.content)["pageToken"] == "p2"
    assert "pageToken" not in second
    r = _ranges(route)
    assert r[0] == {"startTime": "2026-01-01T00:00:00Z", "endTime": "2026-01-15T00:00:00Z"}
    assert r[2] == {"startTime": "2026-01-15T00:00:00Z", "endTime": "2026-01-21T00:00:00Z"}
    assert [x["min"] for x in records] == [60, 60, 60]
    assert records[0]["start"].isoformat() == "2026-01-01T07:00:00+07:00"


@respx.mock
async def test_other_minute_types_are_chunked_to_90_days(client: HealthApiClient):
    route = respx.post(f"{BASE_URL}/users/me/dataTypes/distance/dataPoints:rollUp").mock(
        return_value=httpx.Response(200, json={"rollupDataPoints": [
            _bucket(0, distance={"millimetersSum": "1500"}), _bucket(1, distance={"millimetersSum": "0"})]})
    )
    out = await client.get_distance_rollup(START, START + timedelta(days=200))
    assert route.call_count == 3  # 90 + 90 + 20
    assert [(r["startTime"][:10], r["endTime"][:10]) for r in _ranges(route)][1] == ("2026-04-01", "2026-06-30")
    assert {o["millimeters"] for o in out} == {1500}  # empty minutes dropped


@respx.mock
async def test_azm_and_energy_rollup_shapes(client: HealthApiClient):
    respx.post(f"{BASE_URL}/users/me/dataTypes/active-zone-minutes/dataPoints:rollUp").mock(
        return_value=httpx.Response(200, json={"rollupDataPoints": [_bucket(0, activeZoneMinutes={
            "sumInCardioHeartZone": "2", "sumInPeakHeartZone": "0", "sumInFatBurnHeartZone": "1"})]}))
    respx.post(f"{BASE_URL}/users/me/dataTypes/active-energy-burned/dataPoints:rollUp").mock(
        return_value=httpx.Response(200, json={"rollupDataPoints": [_bucket(0, activeEnergyBurned={"kcalSum": 3})]}))
    azm = await client.get_active_zone_minutes_rollup(START, START + timedelta(days=1))
    assert {(a["zone"], a["minutes"]) for a in azm} == {("CARDIO", 2), ("FAT_BURN", 1)}
    assert (await client.get_active_energy_burned_rollup(START, START + timedelta(days=1)))[0]["kcal"] == 3.0


def _probe_route(has_data):
    route = respx.post(f"{BASE_URL}/users/me/dataTypes/steps/dataPoints:dailyRollUp")

    def handler(request):
        body = json.loads(request.content)
        s, e = body["range"]["start"]["date"], body["range"]["end"]["date"]
        first, end = date(s["year"], s["month"], s["day"]), date(e["year"], e["month"], e["day"])
        pts = []
        d = first
        while d < end:
            n = 5 if has_data(d) else 0
            pts.append({"civilStartTime": {"date": {"year": d.year, "month": d.month, "day": d.day}},
                        "steps": {"countSum": str(n)}})
            d += timedelta(days=1)
        return httpx.Response(200, json={"rollupDataPoints": pts})

    route.side_effect = handler
    return route


@respx.mock
async def test_earliest_data_probe_scans_newest_first_and_stops_after_two_empty_chunks(client: HealthApiClient):
    today = date(2026, 12, 10)
    start = date(2026, 9, 19)
    route = _probe_route(lambda d: d >= start)
    assert await client.get_earliest_data_date(today) == start
    assert route.call_count == 3  # the chunk with data, then two empty ones


@respx.mock
async def test_earliest_data_probe_bridges_a_short_gap(client: HealthApiClient):
    today = date(2026, 12, 10)
    old = today - timedelta(days=400)
    # Data, then a ~100-day gap (one empty chunk), then older data: still found.
    route = _probe_route(lambda d: d >= today - timedelta(days=60) or old <= d < today - timedelta(days=160))
    assert await client.get_earliest_data_date(today) == old
    assert route.call_count < 10


@respx.mock
async def test_earliest_data_probe_empty_account(client: HealthApiClient):
    route = _probe_route(lambda d: False)
    assert await client.get_earliest_data_date(date(2026, 12, 10)) is None
    assert route.call_count == 2


# -- heart-rate summary rows and the merge rule -------------------------------------------------

M = datetime(2026, 12, 8, 10, 15, tzinfo=LOCAL_TZ)


def _raw(sec, bpm):
    return {"timestamp": M + timedelta(seconds=sec), "bpm": bpm, "motion_context": None}


def _summary(lo=55, avg=70.4, hi=99, samples=None):
    return {"start": M, "end": M + timedelta(minutes=1), "min": lo, "avg": avg, "max": hi, "samples": samples}


def _rows(conn):
    return conn.execute(
        "SELECT min_bpm, avg_bpm, max_bpm, samples, sum_bpm, first_s, last_s FROM heart_rate_minutes").fetchall()


def test_summary_row_layout(tmp_db):
    store.upsert_heart_rate_summaries(tmp_db, [_summary()])
    assert _rows(tmp_db) == [(55, 70.4, 99, 1, 70, 0.0, 60.0)]
    store.upsert_heart_rate_summaries(tmp_db, [_summary(samples=20)])
    assert _rows(tmp_db) == [(55, 70.4, 99, 20, 1408, 0.0, 60.0)]


def test_raw_replaces_a_stored_summary(tmp_db):
    store.upsert_heart_rate_summaries(tmp_db, [_summary()])
    store.upsert_heart_rate(tmp_db, [_raw(5, 61), _raw(30, 65)])
    assert _rows(tmp_db) == [(61, 63.0, 65, 2, 126, 5.0, 30.0)]


def test_summary_never_replaces_raw(tmp_db):
    store.upsert_heart_rate(tmp_db, [_raw(5, 61), _raw(30, 65)])
    store.upsert_heart_rate_summaries(tmp_db, [_summary()])
    assert _rows(tmp_db) == [(61, 63.0, 65, 2, 126, 5.0, 30.0)]


def test_summary_replaces_summary(tmp_db):
    store.upsert_heart_rate_summaries(tmp_db, [_summary()])
    store.upsert_heart_rate_summaries(tmp_db, [_summary(lo=50, avg=60.0, hi=80)])
    assert _rows(tmp_db) == [(50, 60.0, 80, 1, 60, 0.0, 60.0)]


# -- same sitting time and charts from summaries as from raw readings ---------------------------


def _fixture_day(d: date):
    """One synthetic day: worn 08:00-20:00, readings every 10 s, steps while walking 12:00-12:30."""
    readings, steps = [], []
    t = datetime(d.year, d.month, d.day, 8, 0, tzinfo=LOCAL_TZ)
    for m in range(12 * 60):
        minute = t + timedelta(minutes=m)
        walking = 12 * 60 - 8 * 60 <= m < 12 * 60 - 8 * 60 + 30
        for s in range(0, 60, 10):
            readings.append((minute + timedelta(seconds=s), 70 + (m % 7) + (40 if walking else 0) + s // 10))
        steps.append({"start": minute, "end": minute + timedelta(minutes=1), "count": 90 if walking else 0, "source": "FITBIT"})
    sleep = [{"id": f"s-{d}", "start": datetime(d.year, d.month, d.day, 0, 0, tzinfo=LOCAL_TZ),
              "end": datetime(d.year, d.month, d.day, 7, 0, tzinfo=LOCAL_TZ), "type": "STAGES", "stages": [], "summary": {}}]
    return readings, steps, sleep


def test_rollup_summaries_give_same_sitting_time_and_chart_data_as_raw(tmp_db):
    raw_day, summary_day = date(2026, 11, 10), date(2026, 11, 11)
    for d, as_summary in ((raw_day, False), (summary_day, True)):
        readings, steps, sleep = _fixture_day(d)
        store.upsert_steps(tmp_db, steps)  # steps are always raw (rollUp cannot keep sources apart)
        store.upsert_sleep_sessions(tmp_db, sleep)
        if as_summary:
            # What Google's per-minute rollUp reports: min / avg / max of the minute's readings.
            minutes = store.aggregate_minutes((ts.isoformat(), bpm, None) for ts, bpm in readings)
            store.upsert_heart_rate_summaries(tmp_db, [
                {"start": datetime.fromisoformat(k + ":00+07:00"), "end": None, "min": r[1], "avg": r[2], "max": r[3], "samples": None}
                for k, r in minutes.items()])
        else:
            store.upsert_heart_rate(tmp_db, [{"timestamp": ts, "bpm": b, "motion_context": None} for ts, b in readings])
    tmp_db.commit()

    now = datetime(2026, 12, 1, 12, 0, tzinfo=_queries.TZ)
    values = _queries.compute_sedentary_by_date(tmp_db, "2026-11-10", now, "2026-11-11")
    assert values["2026-11-10"] is not None and values["2026-11-10"] > 0
    assert values["2026-11-10"] == values["2026-11-11"]

    def chart(d: str):
        return [(m[11:], lo, round(avg, 6), hi) for m, lo, avg, hi in tmp_db.execute(
            "SELECT minute, min_bpm, avg_bpm, max_bpm FROM heart_rate_minutes WHERE substr(minute, 1, 10) = ? ORDER BY minute", (d,))]

    assert chart("2026-11-10") == chart("2026-11-11") and len(chart("2026-11-10")) == 720
    totals = {r[0]: json.loads(r[1])["steps"] for r in tmp_db.execute("SELECT date, payload_json FROM daily_summary")}
    assert totals["2026-11-10"] == totals["2026-11-11"] == 30 * 90


def test_types_with_a_known_start_ignore_the_steps_earliest_date(tmp_db):
    """Workouts/calories start before the steps-based earliest date: their floor is their own."""
    from datetime import date

    from app.db.session import get_connection
    from app.sync import history_import as hi
    from app.sync.worker import JOBS

    by_type = {j.data_type: j for j in JOBS}
    target = date(2025, 1, 1)
    steps_start = date(2026, 9, 19)
    with get_connection() as conn:
        assert hi._plan(conn, by_type["workouts"], target, steps_start).floor == hi.EARLIEST_AVAILABLE["workouts"]
        assert hi._plan(conn, by_type["heart-rate"], target, steps_start).floor == steps_start
        conn.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)",
                     (hi.EARLIEST_KEY, steps_start.isoformat()))
        assert hi.account_earliest(conn) == min(hi.EARLIEST_AVAILABLE.values())


# -- steps (backlog item 4): Google merges sources per minute, rows stored as FITBIT -------------


def _steps(i: int, n) -> dict:
    return _bucket(i, steps={"countSum": str(n)})


@respx.mock
async def test_steps_rollup_keeps_zero_minutes_as_fitbit(client: HealthApiClient):
    route = respx.post(f"{BASE_URL}/users/me/dataTypes/steps/dataPoints:rollUp").mock(
        return_value=httpx.Response(200, json={"rollupDataPoints": [_steps(0, 12), _steps(1, 0), _steps(2, 7)]}))
    out = await client.get_steps_rollup(START, START + timedelta(days=100))
    assert route.call_count == 2  # 90-day chunks
    assert [(o["count"], o["source"]) for o in out[:3]] == [(12, "FITBIT"), (0, "FITBIT"), (7, "FITBIT")]
    assert out[0]["end"] - out[0]["start"] == timedelta(minutes=1)
    assert out[0]["start"].isoformat() == "2026-01-01T07:00:00+07:00"


def _minute(m: int, n: int) -> dict:
    t = datetime(2026, 1, 1, 9, m, tzinfo=LOCAL_TZ)
    return {"start": t, "end": t + timedelta(minutes=1), "count": n, "source": "FITBIT"}


def test_steps_summary_rows_total_and_are_replaced_by_raw(tmp_db):
    store.upsert_steps(tmp_db, [_minute(0, 30), _minute(1, 0), _minute(2, 15)], respect_cutoff=False)
    total = lambda: json.loads(tmp_db.execute(
        "SELECT payload_json FROM daily_summary WHERE date = '2026-01-01'").fetchone()[0])["steps"]
    assert total() == 45
    # A later raw fetch of the same minute overwrites the summary row: no double count.
    store.upsert_steps(tmp_db, [_minute(0, 25)], respect_cutoff=False)
    assert tmp_db.execute("SELECT COUNT(*) FROM steps_intervals").fetchone()[0] == 3
    assert total() == 40
