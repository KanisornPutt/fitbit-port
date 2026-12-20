"""Heart rate through the day (0.13 RD-01..RD-04): the dip finder, /api/heart-rate/day and the
get_heart_rate coach tool. Every database here is the throwaway `tmp_db`."""

import json
from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.api._queries import today_str
from app.coach_tools import InvalidDateError, InvalidRangeError, get_day, get_heart_rate
from app.main import app
from app.metrics import daytime_hr as dh

H = 60


def _flat(lo: int, hi: int, base: float) -> list[tuple[int, float]]:
    return [(t, base) for t in range(lo, hi)]


def _with(series, lo, hi, value):
    """`series` with minutes lo..hi-1 set to `value`."""
    d = dict(series)
    for t in range(lo, hi):
        d[t] = value
    return sorted(d.items())


def _day_series(base: float = 76.0):
    return _flat(7 * H, 21 * H, base)  # 07:00 to 21:00


# ---------------------------------------------------------------- find_dips


def test_a_clear_dip_is_found():
    mins = _with(_day_series(), 12 * H, 12 * H + 30, 68.0)
    assert dh.find_dips(mins, [], [], 6 * H, 22 * H) == [
        {"start": "12:00", "end": "12:30", "avg": 68.0, "around": 76.0, "drop": 8.0}
    ]


def test_a_shallow_dip_is_ignored():
    # 3 bpm is under the 4 bpm floor.
    mins = _with(_day_series(), 12 * H, 12 * H + 30, 73.0)
    assert dh.find_dips(mins, [], [], 6 * H, 22 * H) == []


def test_a_drop_under_six_percent_is_ignored():
    # 4 bpm below a level of 100 is only 4%.
    mins = _with(_day_series(100.0), 12 * H, 12 * H + 30, 96.0)
    assert dh.find_dips(mins, [], [], 6 * H, 22 * H) == []


def test_sleep_and_naps_are_left_out():
    nap = (13 * H, 13 * H + 40)
    mins = _with(_day_series(), nap[0], nap[1], 55.0)
    assert dh.find_dips(mins, [nap], [], 6 * H, 22 * H) == []
    # Without telling it about the nap, the same readings are a dip.
    assert dh.find_dips(mins, [], [], 6 * H, 22 * H)


def test_workouts_are_left_out_with_their_margins():
    workout = (17 * H, 17 * H + 40)
    # Low readings during the cool-down, up to 20 minutes after the end, are not a dip.
    mins = _with(_day_series(), workout[0], workout[1] + 20, 50.0)
    assert dh.find_dips(mins, [], [workout], 6 * H, 22 * H) == []
    assert dh.find_dips(mins, [], [], 6 * H, 22 * H)


def test_the_half_hour_after_waking_is_skipped():
    mins = _with(_day_series(), 6 * H, 6 * H + 30, 60.0)  # low right after waking at 06:00
    assert dh.find_dips(mins, [], [], 6 * H, 22 * H) == []


def test_overlapping_candidates_keep_the_deepest():
    mins = _with(_day_series(), 12 * H, 12 * H + 40, 66.0)
    mins = _with(mins, 12 * H + 10, 12 * H + 30, 60.0)  # the deepest part of the same low
    out = dh.find_dips(mins, [], [], 6 * H, 22 * H)
    assert len(out) == 1
    assert "12:00" <= out[0]["start"] <= "12:10"


def test_at_most_three_dips_the_deepest_three_sorted_by_start():
    mins = _day_series()
    for start, depth in ((9 * H, 10), (11 * H + 30, 8), (14 * H, 12), (16 * H + 30, 6)):
        mins = _with(mins, start, start + 30, 76.0 - depth)
    out = dh.find_dips(mins, [], [], 6 * H, 22 * H)
    assert [d["start"] for d in out] == ["09:00", "11:30", "14:00"]  # the 6 bpm one is dropped
    assert [d["drop"] for d in out] == [10.0, 8.0, 12.0]


def test_dips_need_enough_readings():
    # Only 10 minutes of readings (a low one) in a gap of an hour.
    mins = [(t, 60.0 if 12 * H <= t < 12 * H + 10 else a) for t, a in _day_series() if not (11 * H + 40 <= t < 12 * H + 40) or 12 * H <= t < 12 * H + 10]
    assert dh.find_dips(mins, [], [], 6 * H, 22 * H) == []
    # And a day with little around it (55 readings) has no dip either.
    short = _with(_flat(12 * H - 30, 12 * H + 55, 76.0), 12 * H, 12 * H + 30, 60.0)
    assert dh.find_dips(short, [], [], 6 * H, 22 * H) == []


# ---------------------------------------------------------------- quietest_awake


def test_quietest_awake_finds_the_lowest_half_hour_ties_to_the_earlier():
    mins = _with(_day_series(), 12 * H, 12 * H + 30, 64.0)
    mins = _with(mins, 15 * H, 15 * H + 30, 64.0)  # same level later: the earlier wins
    assert dh.quietest_awake(mins, [], 6 * H, 22 * H) == {"start": "12:00", "end": "12:30", "avg": 64.0}


def test_quietest_awake_skips_sleep_and_the_hours_next_to_it():
    mins = _with(_day_series(), 6 * H + 30, 7 * H, 40.0)  # inside the first hour after waking
    nap = (13 * H, 13 * H + 30)
    mins = _with(mins, *nap, 45.0)
    out = dh.quietest_awake(mins, [nap], 6 * H, 22 * H)
    assert out["avg"] == 76.0  # neither the early low nor the nap counts


def test_quietest_awake_needs_two_hours_of_data():
    assert dh.quietest_awake(_flat(9 * H, 10 * H + 50, 70.0), [], 6 * H, 22 * H) is None


# ---------------------------------------------------------------- /api/heart-rate/day


def _client() -> TestClient:
    return TestClient(app)


def _day(offset: int = 3) -> str:
    return (date.fromisoformat(today_str()) - timedelta(days=offset)).isoformat()


def _minutes(conn, day: str, lo: int, hi: int, avg: float = 70.0, mn: int | None = None, mx: int | None = None):
    for t in range(lo, hi):
        conn.execute(
            "INSERT OR REPLACE INTO heart_rate_minutes VALUES (?, ?, ?, ?, 3, 0, 0, 0, NULL)",
            (f"{day}T{t // H:02d}:{t % H:02d}", mn if mn is not None else int(avg) - 2, avg, mx if mx is not None else int(avg) + 3),
        )


def _session(conn, sid: str, start: str, end: str) -> None:
    conn.execute("INSERT INTO sleep_sessions VALUES (?, ?, ?, ?)", (sid, start, end, json.dumps({"stages": []})))


def _prev(day: str) -> str:
    return (date.fromisoformat(day) - timedelta(days=1)).isoformat()


def _next(day: str) -> str:
    return (date.fromisoformat(day) + timedelta(days=1)).isoformat()


def test_the_day_with_its_context(tmp_db):
    day = _day()
    _minutes(tmp_db, day, 9 * H, 9 * H + 3, avg=71.26, mn=60, mx=90)
    _minutes(tmp_db, _prev(day), 23 * H, 23 * H + 5)  # another day's minutes never leak in
    _session(tmp_db, "n", f"{_prev(day)}T23:00:00.000000+07:00", f"{day}T07:00:00.400000+07:00")
    _session(tmp_db, "nap", f"{day}T14:00:00+07:00", f"{day}T14:40:00+07:00")
    _session(tmp_db, "n2", f"{day}T23:30:00+07:00", f"{_next(day)}T06:30:00+07:00")
    tmp_db.execute(
        "INSERT INTO workouts VALUES ('w', ?, ?, ?)",
        (f"{day}T18:00:00+07:00", f"{day}T18:45:00+07:00", json.dumps({"display_name": "Evening run"})),
    )
    tmp_db.execute(
        "INSERT INTO workouts VALUES ('w2', ?, ?, ?)", (f"{day}T19:00:00+07:00", f"{day}T19:10:00+07:00", json.dumps({}))
    )
    tmp_db.execute("INSERT INTO vitals_daily VALUES (?, 'resting_heart_rate_bpm', 57.0)", (day,))
    tmp_db.execute("INSERT INTO sync_state VALUES ('heart-rate', '2026-12-15T14:30:00+07:00')")
    tmp_db.commit()

    r = _client().get("/api/heart-rate/day", params={"date": day})

    assert r.status_code == 200
    body = r.json()
    assert set(body) == {
        "date", "minutes", "sleep", "workouts", "resting_hr", "waking_window", "dips",
        "quietest_awake", "minute_detail", "last_synced", "zones",
    }
    assert body["date"] == day
    assert body["minutes"] == [["09:00", 71.3, 60, 90], ["09:01", 71.3, 60, 90], ["09:02", 71.3, 60, 90]]
    assert body["sleep"] == [
        {"start": "00:00", "end": "07:00", "kind": "sleep"},  # the night that crossed midnight, clipped
        {"start": "14:00", "end": "14:40", "kind": "nap"},
        {"start": "23:30", "end": "24:00", "kind": "sleep"},  # tonight's, clipped at midnight
    ]
    no_extras = {"distance_km": None, "pace_sec_per_km": None, "calories": None,
                 "google_avg_hr": None, "google_zone_minutes": None}
    assert body["workouts"] == [
        {"id": "w", "type": None, "start": "18:00", "end": "18:45", "name": "Evening run", "hr": None, "extras": no_extras},
        {"id": "w2", "type": None, "start": "19:00", "end": "19:10", "name": "Workout", "hr": None, "extras": no_extras},
    ]
    assert body["zones"] is None  # no max heart rate known
    assert body["resting_hr"] == 57.0
    assert body["waking_window"] == {"start": "07:00", "end": "23:30"}
    assert body["dips"] == [] and body["quietest_awake"] is None
    assert body["minute_detail"] == "present"
    assert body["last_synced"] == "2026-12-15T14:30:00+07:00"


def test_a_day_with_no_sleep_record_uses_the_default_window(tmp_db):
    day = _day()
    _minutes(tmp_db, day, 9 * H, 9 * H + 1)
    tmp_db.commit()
    body = _client().get("/api/heart-rate/day", params={"date": day}).json()
    assert body["sleep"] == [] and body["resting_hr"] is None and body["last_synced"] is None
    assert body["waking_window"] == {"start": "06:00", "end": "22:00"}


def test_waking_window_with_a_wake_but_no_bedtime_ends_at_midnight(tmp_db):
    day = _day()
    _session(tmp_db, "n", f"{_prev(day)}T23:00:00+07:00", f"{day}T06:45:00+07:00")
    tmp_db.commit()
    body = _client().get("/api/heart-rate/day", params={"date": day}).json()
    assert body["waking_window"] == {"start": "06:45", "end": "24:00"}


def test_a_longer_afternoon_session_is_the_main_sleep_by_the_sleep_pages_rule(tmp_db):
    day = _day()
    _session(tmp_db, "short", f"{_prev(day)}T23:00:00+07:00", f"{day}T02:00:00+07:00")  # 3 h
    _session(tmp_db, "long", f"{day}T04:00:00+07:00", f"{day}T10:00:00+07:00")  # 6 h: this night's main sleep
    tmp_db.commit()
    body = _client().get("/api/heart-rate/day", params={"date": day}).json()
    assert body["sleep"] == [
        {"start": "00:00", "end": "02:00", "kind": "nap"},
        {"start": "04:00", "end": "10:00", "kind": "sleep"},
    ]
    assert body["waking_window"]["start"] == "10:00"


def test_dips_come_through_the_endpoint(tmp_db):
    day = _day()
    _session(tmp_db, "n", f"{_prev(day)}T23:00:00+07:00", f"{day}T06:00:00+07:00")
    _minutes(tmp_db, day, 7 * H, 21 * H, avg=76.0)
    _minutes(tmp_db, day, 12 * H, 12 * H + 30, avg=66.0)
    tmp_db.commit()
    body = _client().get("/api/heart-rate/day", params={"date": day}).json()
    assert body["dips"] == [{"start": "12:00", "end": "12:30", "avg": 66.0, "around": 76.0, "drop": 10.0}]
    assert body["quietest_awake"] == {"start": "12:00", "end": "12:30", "avg": 66.0}


def test_no_date_means_today(tmp_db):
    r = _client().get("/api/heart-rate/day")
    assert r.status_code == 200 and r.json()["date"] == today_str()


def test_a_future_date_is_refused(tmp_db):
    future = (date.fromisoformat(today_str()) + timedelta(days=1)).isoformat()
    assert _client().get("/api/heart-rate/day", params={"date": future}).status_code == 400
    assert _client().get("/api/heart-rate/day", params={"date": "yesterday"}).status_code == 422


def test_freed_and_none_states(tmp_db):
    old, newer = _day(40), _day(5)
    tmp_db.execute("INSERT INTO app_settings (key, value) VALUES ('minute_detail_cutoff', ?)", (_day(30),))
    tmp_db.commit()
    freed = _client().get("/api/heart-rate/day", params={"date": old}).json()
    none = _client().get("/api/heart-rate/day", params={"date": newer}).json()
    assert freed["minute_detail"] == "freed" and freed["minutes"] == []
    assert none["minute_detail"] == "none"
    _minutes(tmp_db, old, 9 * H, 9 * H + 1)  # rows win over the cutoff
    tmp_db.commit()
    assert _client().get("/api/heart-rate/day", params={"date": old}).json()["minute_detail"] == "present"


# ---------------------------------------------------------------- get_day


def test_get_day_has_hourly_rows_dips_and_no_minutes(tmp_db):
    day = _day()
    _session(tmp_db, "n", f"{_prev(day)}T23:00:00+07:00", f"{day}T06:00:00+07:00")
    _minutes(tmp_db, day, 7 * H, 21 * H, avg=76.0, mn=70, mx=82)
    _minutes(tmp_db, day, 12 * H, 12 * H + 30, avg=66.0, mn=60, mx=72)
    tmp_db.commit()

    out = get_day(day)

    rows = out["heart_rate_by_hour"]
    assert [r["hour"] for r in rows] == list(range(7, 21))
    noon = next(r for r in rows if r["hour"] == 12)
    assert noon == {"hour": 12, "avg": 71.0, "min": 60, "max": 82, "minutes": 60}
    assert out["dips"] == [{"start": "12:00", "end": "12:30", "avg": 66.0, "around": 76.0, "drop": 10.0}]
    assert out["quietest_awake"]["start"] == "12:00"
    assert not any(m["field"] == "heart_rate_by_hour" for m in out["missing"])
    assert "minutes" not in out  # no per-minute rows in get_day


def test_get_day_without_minute_data(tmp_db):
    out = get_day(_day())
    assert out["heart_rate_by_hour"] == [] and out["dips"] == [] and out["quietest_awake"] is None
    assert {"field": "heart_rate_by_hour", "reason": "not recorded"} in out["missing"]


# ---------------------------------------------------------------- get_heart_rate


def test_per_minute_rows_for_two_hours_or_less(tmp_db):
    day = _day()
    _minutes(tmp_db, day, 18 * H, 20 * H + 5, avg=100.5, mn=90, mx=120)
    tmp_db.commit()
    out = get_heart_rate(day, "18:00", "20:00")
    assert out["step_min"] == 1 and len(out["rows"]) == 120
    assert out["rows"][0] == {"t": "18:00", "avg": 100.5, "min": 90, "max": 120, "zone": None}
    assert out["rows"][-1]["t"] == "19:59"  # [from, to): 20:00 is out


def test_five_minute_rows_above_two_hours(tmp_db):
    day = _day()
    for t in range(9 * H, 12 * H + 1):
        _minutes(tmp_db, day, t, t + 1, avg=float(60 + t % 5), mn=50 + t % 5, mx=80 + t % 5)
    tmp_db.commit()
    out = get_heart_rate(day, "09:00", "12:00")
    assert out["step_min"] == 5 and len(out["rows"]) == 36
    # Minutes 0..4 of the bucket: avg of 60..64, lowest min 50, highest max 84.
    assert out["rows"][0] == {"t": "09:00", "avg": 62.0, "min": 50, "max": 84, "zone": None}
    default = get_heart_rate(day)  # the whole day: 5-minute rows
    assert default["from"] == "00:00" and default["to"] == "24:00" and default["step_min"] == 5


def test_a_range_with_no_readings_says_so(tmp_db):
    out = get_heart_rate(_day(), "09:00", "10:00")
    assert out["rows"] == [] and "no heart-rate" in out["note"]


def test_get_heart_rate_refuses_other_days_and_bad_ranges(tmp_db):
    future = (date.fromisoformat(today_str()) + timedelta(days=1)).isoformat()
    with pytest.raises(InvalidDateError):
        get_heart_rate(future)
    with pytest.raises(InvalidDateError):
        get_heart_rate("last tuesday")
    for bad in (("10:00", "10:00"), ("12:00", "09:00"), ("25:00", "26:00"), ("9", "10:00"), ("00:00", "24:30")):
        with pytest.raises(InvalidRangeError):
            get_heart_rate(_day(), *bad)


def test_get_heart_rate_is_read_only(tmp_db):
    day = _day()
    _minutes(tmp_db, day, 9 * H, 9 * H + 10)
    tmp_db.commit()
    before = tmp_db.total_changes
    get_heart_rate(day, "09:00", "10:00")
    assert tmp_db.total_changes == before


async def test_get_heart_rate_over_mcp(tmp_db):
    from mcp.client.session import ClientSession
    from mcp.client._memory import InMemoryTransport

    from mcp_server.server import mcp

    day = _day()
    _minutes(tmp_db, day, 9 * H, 9 * H + 3)
    tmp_db.commit()
    async with InMemoryTransport(mcp) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            ok = await session.call_tool("get_heart_rate", {"date": day, "from_time": "09:00", "to_time": "09:10"})
            bad = await session.call_tool("get_heart_rate", {"date": day, "from_time": "10:00", "to_time": "09:00"})
    assert ok.is_error is False and '"09:01"' in ok.content[0].text
    assert bad.is_error is True and "after from_time" in bad.content[0].text


# ---------------------------------------------------------------- zones and workouts on the day


def test_workout_hr_extras_and_zones_come_through_the_endpoint(tmp_db):
    day = _day()
    tmp_db.execute("INSERT INTO app_settings VALUES ('profile_max_hr', '190')")
    tmp_db.execute("INSERT INTO vitals_daily VALUES (?, 'resting_heart_rate_bpm', 60.0)", (day,))
    payload = {
        "exercise_type": "RUNNING", "display_name": "Morning run",
        "metrics_summary": {
            "distanceMillimeters": 5_432_100.0, "averagePaceSecondsPerMeter": 0.3302, "caloriesKcal": 311.4,
            "averageHeartRateBeatsPerMinute": "152",
            "heartRateZoneDurations": {"lightTime": "120s", "moderateTime": "600s", "vigorousTime": "1230s"},
        },
    }
    tmp_db.execute("INSERT INTO workouts VALUES ('r1', ?, ?, ?)",
                   (f"{day}T08:00:00+07:00", f"{day}T08:10:00+07:00", json.dumps(payload)))
    _minutes(tmp_db, day, 8 * H, 8 * H + 4, avg=100.0, mn=95, mx=110)  # below zone 1 (zone 1 starts at 125)
    _minutes(tmp_db, day, 8 * H + 4, 8 * H + 6, avg=130.0, mn=120, mx=140)  # zone 1
    _minutes(tmp_db, day, 8 * H + 6, 8 * H + 7, avg=186.0, mn=180, mx=191)  # zone 5
    tmp_db.commit()

    body = _client().get("/api/heart-rate/day", params={"date": day}).json()

    assert body["zones"] == {
        "bounds": [[125, 138], [138, 151], [151, 164], [164, 177], [177, 190]],
        "resting": 60, "resting_date": day, "max": 190, "max_source": "setting",
    }
    (w,) = body["workouts"]
    assert (w["id"], w["type"], w["start"], w["end"]) == ("r1", "RUNNING", "08:00", "08:10")
    assert w["hr"] == {"avg": 121, "max": 191, "zone_minutes": [2, 0, 0, 0, 1], "below_minutes": 4, "coverage": 0.7, "load": 6.3}
    assert w["extras"] == {
        "distance_km": 5.43, "pace_sec_per_km": 330, "calories": 311, "google_avg_hr": 152,
        "google_zone_minutes": {"light": 2, "moderate": 10, "vigorous": 20, "peak": None},
    }


def test_workout_hr_without_zones_has_null_zone_minutes(tmp_db):
    day = _day()
    tmp_db.execute("INSERT INTO workouts VALUES ('w', ?, ?, ?)",
                   (f"{day}T18:00:00+07:00", f"{day}T18:30:00+07:00", json.dumps({})))
    _minutes(tmp_db, day, 18 * H, 18 * H + 30, avg=120.0, mn=110, mx=130)
    tmp_db.commit()
    body = _client().get("/api/heart-rate/day", params={"date": day}).json()
    assert body["zones"] is None
    assert body["workouts"][0]["hr"] == {
        "avg": 120, "max": 130, "zone_minutes": None, "below_minutes": None, "coverage": 1.0, "load": None}


def test_get_heart_rate_rows_carry_their_zone(tmp_db):
    day = _day()
    tmp_db.execute("INSERT INTO app_settings VALUES ('profile_max_hr', '190')")
    tmp_db.execute("INSERT INTO vitals_daily VALUES (?, 'resting_heart_rate_bpm', 60.0)", (day,))
    _minutes(tmp_db, day, 9 * H, 9 * H + 1, avg=100.0)
    _minutes(tmp_db, day, 9 * H + 1, 9 * H + 2, avg=180.0)
    tmp_db.commit()
    rows = get_heart_rate(day, "09:00", "09:10")["rows"]
    assert [r["zone"] for r in rows] == [0, 5]
    # 5-minute buckets use the bucket's average: (100 + 180) / 2 = 140 -> zone 2.
    wide = get_heart_rate(day, "08:00", "11:00")["rows"]
    assert [r["zone"] for r in wide] == [2]


def test_get_day_has_zones_and_workout_zone_minutes(tmp_db):
    day = _day()
    tmp_db.execute("INSERT INTO app_settings VALUES ('profile_max_hr', '190')")
    tmp_db.execute("INSERT INTO vitals_daily VALUES (?, 'resting_heart_rate_bpm', 60.0)", (day,))
    tmp_db.execute("INSERT INTO workouts VALUES ('w', ?, ?, ?)", (
        f"{day}T18:00:00+07:00", f"{day}T18:04:00+07:00",
        json.dumps({"exercise_type": "RUNNING", "display_name": "Run",
                    "metrics_summary": {"averageHeartRateBeatsPerMinute": "99"}})))
    _minutes(tmp_db, day, 18 * H, 18 * H + 2, avg=100.0, mn=90, mx=105)
    _minutes(tmp_db, day, 18 * H + 2, 18 * H + 4, avg=180.0, mn=170, mx=188)
    tmp_db.commit()
    out = get_day(day)
    assert out["heart_rate_zones"] == {
        "bounds": [[125, 138], [138, 151], [151, 164], [164, 177], [177, 190]],
        "resting": 60, "max": 190, "max_source": "setting"}
    (w,) = out["workouts"]
    assert (w["avg_hr"], w["max_hr"]) == (140, 188)
    assert w["zone_minutes"] == {"Z1": 0, "Z2": 0, "Z3": 0, "Z4": 0, "Z5": 2, "below": 2}
