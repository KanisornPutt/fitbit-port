"""Read-only coach tools (R4-01..R4-03): get_day, get_metric_trend, get_goals.
Everything runs against the temp `tmp_db` fixture, never a real database."""

import json
from datetime import date, datetime, timedelta

import pytest

from app.api._queries import today_str
from app.coach_tools import (
    TREND_METRICS,
    InvalidDateError,
    InvalidMetricError,
    get_day,
    get_goals,
    get_metric_trend,
    log_journal,
)

VITAL_METRICS = {
    "resting_heart_rate_bpm": 56.0,
    "heart_rate_variability_ms": 50.0,
    "oxygen_saturation_avg_pct": 96.0,
    "respiratory_rate_breaths_per_min": 14.5,
    "skin_temp_nightly_celsius": 33.9,
}


def _day(offset: int) -> str:
    return (date.fromisoformat(today_str()) - timedelta(days=offset)).isoformat()


def _vitals(conn, day: str, wobble: float = 0.0, **overrides) -> None:
    for metric, base in VITAL_METRICS.items():
        value = overrides.get(metric, base + wobble)
        if value is not None:
            conn.execute("INSERT OR REPLACE INTO vitals_daily VALUES (?, ?, ?)", (day, metric, value))


def _summary(conn, day: str, **payload) -> None:
    conn.execute("INSERT OR REPLACE INTO daily_summary VALUES (?, ?)", (day, json.dumps(payload)))


def _sleep(conn, wake_day: str, hours: float = 8.0, awake_min: int = 20, sid: str | None = None) -> None:
    """A night ending 07:00 on `wake_day`: `awake_min` AWAKE then LIGHT to the end."""
    wake = datetime.fromisoformat(f"{wake_day}T07:00:00+07:00")
    start = wake - timedelta(minutes=round(hours * 60))
    mid = start + timedelta(minutes=awake_min)
    stages = [
        {"start": start.isoformat(), "end": mid.isoformat(), "type": "AWAKE"},
        {"start": mid.isoformat(), "end": wake.isoformat(), "type": "LIGHT"},
    ]
    conn.execute(
        "INSERT INTO sleep_sessions VALUES (?, ?, ?, ?)",
        (sid or f"sleep-{wake_day}", start.isoformat(), wake.isoformat(), json.dumps({"type": "STAGES", "stages": stages})),
    )


def _typical_day(conn, target: str) -> None:
    """Fixture day with every field present, plus 30 prior days: the usual
    range is built from history older than the 14-day anomaly lookback."""
    for i in range(1, 31):
        d = (date.fromisoformat(target) - timedelta(days=i)).isoformat()
        _vitals(conn, d, wobble=(i % 3) - 1)
        _summary(conn, d, steps=8000 + i * 100, active_zone_minutes_by_zone={"FAT_BURN": 30})
        _sleep(conn, d, hours=7.5 + (i % 3) * 0.25)
    _vitals(conn, target)
    _summary(conn, target, steps=9123, active_zone_minutes_by_zone={"FAT_BURN": 25, "CARDIO": 12})
    _sleep(conn, target, hours=7.5, awake_min=25)
    conn.execute(
        "INSERT INTO workouts VALUES (?, ?, ?, ?)",
        (
            f"w-{target}",
            f"{target}T18:00:00+07:00",
            f"{target}T18:40:00+07:00",
            json.dumps({"exercise_type": "RUNNING", "display_name": "Run", "metrics_summary": {"averageHeartRateBeatsPerMinute": 150}}),
        ),
    )
    for t in range(10 * 60, 11 * 60):  # an hour of heart rate: get_day carries it as one hourly row
        conn.execute(
            "INSERT INTO heart_rate_minutes VALUES (?, 68, 72.5, 80, 3, 0, 0, 0, NULL)",
            (f"{target}T{t // 60:02d}:{t % 60:02d}",),
        )
    conn.commit()
    log_journal(
        date=target,
        felt_rating=4,
        caffeine=True,
        gym=True,
        note="Good day",
        mood_tags=["calm", "focused"],
        factors=["work", "fitness"],
    )


# ---------------------------------------------------------------- get_day


def test_get_day_full_snapshot(tmp_db):
    target = _day(3)
    _typical_day(tmp_db, target)

    day = get_day(target)

    assert day["date"] == target
    assert day["missing"] == []
    assert day["steps"] == 9123
    assert day["azm_min"] == 37
    assert day["sleep"]["asleep_min"] == 450 - 25
    assert day["sleep"]["in_bed_min"] == 450
    assert day["sleep"]["stages_min"] == {"awake": 25, "light": 425}
    assert day["sleep"]["bed"] == "23:30" and day["sleep"]["wake"] == "07:00"
    assert day["vitals"]["rhr"]["value"] == 56.0
    low, high = day["vitals"]["rhr"]["usual"]
    assert low < 56.0 < high
    assert day["workouts"] == [{"type": "RUNNING", "name": "Run", "start": "18:00", "minutes": 40, "avg_hr": 150,
                                  "max_hr": None, "zone_minutes": None}]
    assert day["journal"]["mood"] == 4 and day["journal"]["mood_label"] == "Mildly pleasant"
    assert day["journal"]["feelings"] == ["calm", "focused"]
    assert day["journal"]["factors"] == ["fitness", "work"]
    assert day["journal"]["habits"] == ["caffeine", "gym"]
    assert day["journal"]["note"] == "Good day"
    assert isinstance(day["recovery"], float)
    assert day["flags"] == []
    assert day["heart_rate_by_hour"] == [{"hour": 10, "avg": 72.5, "min": 68, "max": 80, "minutes": 60}]
    assert day["dips"] == [] and day["quietest_awake"] is None
    assert day["heart_rate_zones"] is None
    assert "in_progress" not in day


def test_get_day_json_is_compact(tmp_db):
    target = _day(3)
    _typical_day(tmp_db, target)

    size = len(json.dumps(get_day(target), separators=(",", ":"), ensure_ascii=False).encode())

    assert size < 2048


def test_get_day_missing_values_are_null_with_reason_never_zero(tmp_db):
    target = _day(10)
    _summary(tmp_db, target, steps=5000)  # steps only: no sleep, vitals, azm, journal
    tmp_db.commit()

    day = get_day(target)

    assert day["steps"] == 5000
    assert day["sleep"] is None
    assert day["azm_min"] is None
    assert day["journal"] is None
    assert day["recovery"] is None
    assert all(v["value"] is None for v in day["vitals"].values())
    reasons = {m["field"]: m["reason"] for m in day["missing"]}
    assert reasons["sleep"] == "not recorded"
    assert reasons["rhr"] == "not recorded"
    assert reasons["azm"] == "not recorded"
    assert reasons["journal"] == "not logged"
    assert "steps" not in reasons
    assert 0 not in [day["steps"], day["azm_min"], day["recovery"]]


def test_get_day_today_in_progress_says_not_synced_yet(tmp_db):
    day = get_day("today")

    assert day["date"] == today_str()
    assert day["in_progress"] is True
    reasons = {m["field"]: m["reason"] for m in day["missing"]}
    assert reasons["sleep"] == "not synced yet"
    assert reasons["steps"] == "not synced yet"
    assert day["steps"] is None


def test_get_day_reports_last_synced_for_recent_days_only(tmp_db):
    from app.db.session import get_connection

    assert get_day("today")["last_synced"] is None  # never synced
    with get_connection() as conn:
        conn.execute("INSERT OR REPLACE INTO sync_state VALUES ('sleep', '2026-12-05T15:27:20+00:00')")
        conn.execute("INSERT OR REPLACE INTO sync_state VALUES ('steps', '2026-12-05T15:25:04+00:00')")
        conn.commit()
    synced = get_day("yesterday")["last_synced"]
    assert synced is not None and len(synced) == len("2026-12-05 22:27")
    assert "last_synced" not in get_day(_day(5))


def test_get_day_accepts_yesterday_and_rejects_bad_or_future_dates(tmp_db):
    assert get_day("yesterday")["date"] == _day(1)
    with pytest.raises(InvalidDateError):
        get_day("next tuesday")
    with pytest.raises(InvalidDateError):
        get_day(_day(-1))


def test_get_day_uses_main_sleep_not_nap(tmp_db):
    target = _day(2)
    _sleep(tmp_db, target, hours=7.0)
    nap_end = f"{target}T15:00:00+07:00"
    nap_start = f"{target}T14:00:00+07:00"
    tmp_db.execute(
        "INSERT INTO sleep_sessions VALUES (?, ?, ?, ?)",
        ("nap", nap_start, nap_end, json.dumps({"stages": [{"start": nap_start, "end": nap_end, "type": "LIGHT"}]})),
    )
    tmp_db.commit()

    assert get_day(target)["sleep"]["in_bed_min"] == 420


def test_get_day_lists_the_days_naps_staged_and_classic(tmp_db):
    """RN-02 (naps): `naps` holds each nap's clock times, time asleep and minutes per stage."""
    target = _day(2)
    _sleep(tmp_db, target, hours=7.0)
    a0, a1, a2 = (f"{target}T{t}:00+07:00" for t in ("14:10", "14:15", "14:32"))
    b0, b1, b2 = (f"{target}T{t}:00+07:00" for t in ("17:00", "17:20", "17:30"))
    tmp_db.execute(
        "INSERT INTO sleep_sessions VALUES (?, ?, ?, ?)",
        ("nap-a", a0, a2, json.dumps({"type": "STAGES", "stages": [
            {"start": a0, "end": a1, "type": "AWAKE"}, {"start": a1, "end": a2, "type": "LIGHT"}]})),
    )
    tmp_db.execute(
        "INSERT INTO sleep_sessions VALUES (?, ?, ?, ?)",
        ("nap-b", b0, b2, json.dumps({"type": "CLASSIC", "stages": [
            {"start": b0, "end": b1, "type": "ASLEEP"}, {"start": b1, "end": b2, "type": "RESTLESS"}]})),
    )
    tmp_db.commit()

    day = get_day(target)

    assert day["naps"] == [
        {"start": "14:10", "end": "14:32", "asleep_min": 17, "stages_min": {"awake": 5, "light": 17}},
        {"start": "17:00", "end": "17:30", "asleep_min": 30, "stages_min": {"asleep": 20, "restless": 10}},
    ]
    assert day["sleep"]["in_bed_min"] == 420  # naps stay out of the night's figures (D-N4)


def test_get_day_naps_is_empty_without_a_nap(tmp_db):
    target = _day(2)
    _sleep(tmp_db, target, hours=7.0)
    tmp_db.commit()

    assert get_day(target)["naps"] == []


def test_get_day_flags_a_vital_outside_its_usual_range(tmp_db):
    target = _day(2)
    _typical_day(tmp_db, target)
    _vitals(tmp_db, target, resting_heart_rate_bpm=80.0)
    tmp_db.commit()

    flags = get_day(target)["flags"]

    assert [f["metric"] for f in flags] == ["rhr"]
    assert flags[0]["side"] == "high"


# ------------------------------------------------------- get_metric_trend


def test_trend_returns_one_value_per_day_with_gaps_as_null(tmp_db):
    for offset in (1, 2, 4):  # day 3 missing
        _summary(tmp_db, _day(offset), steps=1000 * offset)
    tmp_db.commit()

    trend = get_metric_trend("steps", 5)

    assert trend["days"] == 5
    assert list(trend["values"]) == [_day(i) for i in (4, 3, 2, 1, 0)]
    assert trend["values"][_day(3)] is None
    assert trend["values"][_day(0)] is None
    assert trend["values"][_day(4)] == 4000
    assert trend["days_with_data"] == 3


def test_trend_baseline_and_flagged_days(tmp_db):
    for i in range(1, 21):
        _vitals(tmp_db, _day(i), resting_heart_rate_bpm=55.0 + (i % 2))
    _vitals(tmp_db, _day(0), resting_heart_rate_bpm=75.0)
    tmp_db.commit()

    trend = get_metric_trend("rhr", 7)

    assert trend["baseline"]["valid"] is True
    assert 55 < trend["baseline"]["mean"] < 57.5
    assert trend["baseline"]["sd"] is not None
    assert trend["flagged_days"] == [_day(0)]


def test_trend_with_too_little_history_has_no_valid_baseline(tmp_db):
    _vitals(tmp_db, _day(1))
    tmp_db.commit()

    trend = get_metric_trend("hrv", 7)

    assert trend["baseline"]["valid"] is False
    assert trend["flagged_days"] == []


def test_trend_steps_exclude_partial_today_from_baseline(tmp_db):
    for i in range(1, 10):
        _summary(tmp_db, _day(i), steps=10000)
    _summary(tmp_db, _day(0), steps=100)
    tmp_db.commit()

    trend = get_metric_trend("steps", 3)

    assert trend["baseline"]["mean"] == 10000
    assert trend["values"][_day(0)] == 100
    assert "note_today" in trend


def test_trend_sleep_is_hours_asleep_main_sleep_only(tmp_db):
    _sleep(tmp_db, _day(1), hours=8.0, awake_min=30)
    tmp_db.commit()

    trend = get_metric_trend("sleep", 3)

    assert trend["unit"] == "hours"
    assert trend["values"][_day(1)] == 7.5
    assert trend["values"][_day(2)] is None


def test_trend_recovery_and_felt_rating(tmp_db):
    target = _day(1)
    _typical_day(tmp_db, target)

    recovery = get_metric_trend("recovery", 3)
    felt = get_metric_trend("felt_rating", 3)

    assert isinstance(recovery["values"][target], float)
    assert felt["values"][target] == 4
    assert felt["values"][_day(2)] is None


@pytest.mark.parametrize("metric", list(TREND_METRICS))
def test_every_documented_metric_works(tmp_db, metric):
    trend = get_metric_trend(metric, 3)

    assert trend["metric"] == metric
    assert len(trend["values"]) == 3


def test_trend_rejects_unknown_metric_and_lists_valid_ones(tmp_db):
    with pytest.raises(InvalidMetricError) as err:
        get_metric_trend("blood_sugar", 7)

    for name in TREND_METRICS:
        assert name in str(err.value)


def test_trend_days_are_clamped_to_1_through_90(tmp_db):
    big = get_metric_trend("steps", 500)
    small = get_metric_trend("steps", 0)

    assert big["days"] == 90 and len(big["values"]) == 90
    assert "note" in big
    assert small["days"] == 1 and list(small["values"]) == [today_str()]


# -------------------------------------------------------------- get_goals


def test_goals_empty(tmp_db):
    assert get_goals() == {"as_of": today_str(), "goals": []}


def test_daily_goal_reports_today_and_week_progress(tmp_db):
    today = date.fromisoformat(today_str())
    monday = today - timedelta(days=today.weekday())
    for offset in range((today - monday).days + 1):
        _summary(tmp_db, (monday + timedelta(days=offset)).isoformat(), steps=12000 if offset % 2 == 0 else 4000)
    tmp_db.execute("INSERT INTO goals (metric, target, created_at) VALUES ('steps', 10000, '2026-01-01T00:00:00+00:00')")
    tmp_db.commit()

    goal = get_goals()["goals"][0]

    n_days = (today - monday).days + 1
    assert goal["metric"] == "steps" and goal["period"] == "day" and goal["target"] == 10000
    assert goal["this_week"]["start"] == monday.isoformat()
    assert len(goal["this_week"]["daily"]) == n_days
    assert goal["this_week"]["days_with_data"] == n_days
    assert goal["this_week"]["days_met"] == len([o for o in range(n_days) if o % 2 == 0])
    today_value = 12000 if (today - monday).days % 2 == 0 else 4000
    assert goal["today"]["value"] == today_value
    assert goal["today"]["met"] is (today_value >= 10000)
    assert goal["today"]["in_progress"] is True


def test_goal_with_no_data_today_is_null_not_zero(tmp_db):
    tmp_db.execute("INSERT INTO goals (metric, target, created_at) VALUES ('steps', 10000, '2026-01-01T00:00:00+00:00')")
    tmp_db.commit()

    goal = get_goals()["goals"][0]

    assert goal["today"]["value"] is None
    assert goal["today"]["missing"] == "not synced yet"
    assert "progress" not in goal["today"]
    assert goal["this_week"]["days_met"] == 0


def test_weekly_azm_goal_reports_week_to_date_total(tmp_db):
    today = date.fromisoformat(today_str())
    monday = today - timedelta(days=today.weekday())
    _summary(tmp_db, monday.isoformat(), active_zone_minutes_by_zone={"CARDIO": 60})
    tmp_db.execute(
        "INSERT INTO goals (metric, target, created_at) VALUES ('active_zone_minutes', 150, '2026-01-01T00:00:00+00:00')"
    )
    tmp_db.commit()

    goal = get_goals()["goals"][0]

    assert goal["period"] == "week"
    assert goal["this_week"]["total"] == 60
    assert goal["this_week"]["progress"] == 0.4
    assert goal["this_week"]["met"] is False
    assert len(goal["past_weeks"]) == 8 and set(goal["past_weeks"][0]) == {"start", "total", "met"}


def test_recovery_by_day_matches_the_dashboard_score_when_the_latest_day_is_today(tmp_db):
    from app.metrics.service import compute_recovery

    target = _day(0)
    _typical_day(tmp_db, target)

    assert get_day(target)["recovery"] == compute_recovery(tmp_db)["score"]


# -- sleep score (R11-08) ---------------------------------------------------------------


def _scored_nights(conn, n: int = 12) -> None:
    """n synthetic staged nights ending 07:00, with a deep/REM mix so the score computes."""
    for i in range(n):
        wake = datetime.fromisoformat(f"{_day(i)}T07:00:00+07:00")
        t = wake - timedelta(minutes=480)
        stages = []
        for kind, mins in [("AWAKE", 10), ("LIGHT", 200), ("DEEP", 80), ("REM", 100), ("LIGHT", 90)]:
            stages.append({"start": t.isoformat(), "end": (t + timedelta(minutes=mins)).isoformat(), "type": kind})
            t += timedelta(minutes=mins)
        start = wake - timedelta(minutes=480)
        conn.execute(
            "INSERT INTO sleep_sessions VALUES (?, ?, ?, ?)",
            (f"s{i}", start.isoformat(), wake.isoformat(), json.dumps({"type": "STAGES", "stages": stages, "short_awakenings": []})),
        )
    conn.commit()


def test_get_day_sleep_block_has_score_and_breakdown(tmp_db):
    _scored_nights(tmp_db)

    sleep = get_day(_day(0))["sleep"]

    assert 0 <= sleep["score"] <= 100 and sleep["band"] in ("Great", "Good", "Fair", "Low")
    assert set(sleep["parts"]) == {"duration", "continuity", "restoration", "depth", "regularity"}
    assert all(v is None or "/" in v for v in sleep["parts"].values())
    assert {"most_lost", "bedtime_offset_min", "bedtime_note", "worst_measures"} <= set(sleep)
    assert sleep["full_awakenings"] == sleep["interruptions"] == {"count": 0, "min": 0}
    assert len(sleep["worst_measures"]) <= 3


def test_get_day_matches_the_api_score(tmp_db):
    from fastapi.testclient import TestClient

    from app.main import app

    _scored_nights(tmp_db)
    api = TestClient(app).get("/api/sleep").json()["sessions"][0]["quality"]
    assert get_day(_day(0))["sleep"]["score"] == api["score"]


def test_trend_sleep_score_is_per_night_with_gaps_null(tmp_db):
    _scored_nights(tmp_db)

    trend = get_metric_trend("sleep_score", 14)

    assert trend["unit"] == "score 0-100" and len(trend["values"]) == 14
    assert trend["values"][_day(0)] is not None
    assert trend["values"][_day(13)] is None
    assert trend["days_with_data"] == 12
