"""Habit goals (RG-01..RG-06, RG-12): bedtime / wake time goals, days a week on daily goals,
results next to the goals, and the coach's set_goal / get_goals for them."""

import json
from datetime import date, datetime, time, timedelta

import pytest
from fastapi.testclient import TestClient

from app import coach_tools
from app.api._queries import TZ, today_str
from app.chat import actions
from app.db import session
from app.main import app
from app.metrics import goals as gm
from app.metrics.goals import InvalidGoalError


def _today() -> date:
    return date.fromisoformat(today_str())


def _last_monday() -> date:
    return gm.week_start(_today()) - timedelta(days=7)


def _at(day: date, hhmm: str) -> datetime:
    hours, minutes = map(int, hhmm.split(":"))
    return datetime.combine(day, time(hours, minutes), tzinfo=TZ)


def add_session(conn, sid, start: datetime, end: datetime, stages=None):
    payload = {"type": "STAGES", "stages": stages or []}
    conn.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (sid, start.isoformat(), end.isoformat(), json.dumps(payload)),
    )
    conn.commit()


def add_night(conn, sid, wake_day: date, bed: str, wake: str = "07:00", *, bed_same_day=False, asleep_after=15):
    """A night keyed to `wake_day`: bed at `bed` the evening before (or after midnight when
    `bed_same_day`), a short AWAKE stage first, then sleep until `wake`."""
    start = _at(wake_day if bed_same_day else wake_day - timedelta(days=1), bed)
    end = _at(wake_day, wake)
    asleep = start + timedelta(minutes=asleep_after)
    stages = [
        {"start": start.isoformat(), "end": asleep.isoformat(), "type": "AWAKE"},
        {"start": asleep.isoformat(), "end": end.isoformat(), "type": "LIGHT"},
    ]
    add_session(conn, sid, start, end, stages)


def create_goal(client, metric, target, days_per_week=None):
    body = {"metric": metric, "target": target}
    if days_per_week is not None:
        body["days_per_week"] = days_per_week
    return client.post("/api/goals", json=body)


def goal_by_id(client, goal_id):
    return next(g for g in client.get("/api/goals").json()["goals"] if g["id"] == goal_id)


def last_week(goal):
    return goal["past_weeks"][-1]


# -- noon-to-noon clock (D-G6) ------------------------------------------------------------


def test_bedtime_compares_on_a_noon_to_noon_clock():
    assert gm.time_is_hit(gm.BEDTIME, 23 * 60 + 59, 0)  # 23:59 is before "by 00:00"
    assert gm.time_is_hit(gm.BEDTIME, 0, 0)
    assert not gm.time_is_hit(gm.BEDTIME, 1, 0)  # 00:01 is after it
    assert not gm.time_is_hit(gm.BEDTIME, 30, 23 * 60)  # 00:30 is later than 23:00
    assert gm.time_is_hit(gm.BEDTIME, 22 * 60 + 58, 23 * 60)


def test_wake_time_uses_the_plain_clock():
    assert gm.time_is_hit(gm.WAKE_TIME, 6 * 60 + 59, 7 * 60)
    assert gm.time_is_hit(gm.WAKE_TIME, 7 * 60, 7 * 60)
    assert not gm.time_is_hit(gm.WAKE_TIME, 7 * 60 + 1, 7 * 60)


# -- bedtime goal: nights, hits, past weeks ------------------------------------------------


def test_bedtime_goal_nights_hits_and_week_shape(tmp_db):
    monday = _last_monday()
    add_night(tmp_db, "mon", monday, "22:50")  # hit
    add_night(tmp_db, "tue", monday + timedelta(days=1), "23:05")  # miss
    add_night(tmp_db, "wed", monday + timedelta(days=2), "00:30", bed_same_day=True)  # after midnight: miss
    add_night(tmp_db, "fri", monday + timedelta(days=4), "23:00")  # exactly on target: hit
    # Thursday has no night at all, Saturday and Sunday neither.
    client = TestClient(app)
    goal = create_goal(client, "bedtime", 23 * 60, 5).json()

    assert goal["period"] == "week" and goal["needed"] == 5 and goal["direction"] == "lower"
    assert goal["daily"] is None and len(goal["nights"]) == 7 and len(goal["recent"]) == 14
    assert len(goal["past_weeks"]) == 8
    week = last_week(goal)
    assert week["start"] == monday.isoformat() and week["end"] == (monday + timedelta(days=6)).isoformat()
    statuses = [n["status"] for n in week["nights"]]
    assert statuses == ["hit", "miss", "miss", "no_data", "hit", "no_data", "no_data"]
    assert (week["hits"], week["needed"], week["met"]) == (2, 5, False)
    assert week["nights"][0]["time"] == "22:50" and week["nights"][2]["time"] == "00:30"


def test_bedtime_is_the_settle_time_and_asleep_time_is_the_first_non_awake_stage(tmp_db):
    day = _last_monday()
    add_night(tmp_db, "n", day, "22:40", asleep_after=18)
    goal = create_goal(TestClient(app), "bedtime", 23 * 60, 5).json()
    night = last_week(goal)["nights"][0]
    assert (night["time"], night["asleep_time"]) == ("22:40", "22:58")


def test_night_without_stages_has_no_asleep_time(tmp_db):
    day = _last_monday()
    add_session(tmp_db, "n", _at(day - timedelta(days=1), "23:10"), _at(day, "07:00"))
    night = last_week(create_goal(TestClient(app), "bedtime", 23 * 60, 5).json())["nights"][0]
    assert (night["time"], night["asleep_time"], night["status"]) == ("23:10", None, "miss")


def test_nights_belong_to_the_wake_date_and_naps_are_ignored(tmp_db):
    day = _last_monday() + timedelta(days=2)
    add_night(tmp_db, "main", day, "23:30")  # wake date `day`
    add_session(tmp_db, "nap", _at(day, "13:00"), _at(day, "14:00"))  # a nap that same day
    client = TestClient(app)
    bed = last_week(create_goal(client, "bedtime", 23 * 60 + 45, 5).json())["nights"]
    assert bed[2]["time"] == "23:30" and bed[2]["status"] == "hit"  # the nap is not a bedtime
    assert bed[1]["status"] == "no_data"  # nothing is filed under the evening it began
    wake = last_week(create_goal(client, "wake_time", 7 * 60, 5).json())["nights"]
    assert wake[2]["time"] == "07:00"  # the main sleep's end, not the nap's 14:00


def test_wake_time_goal_uses_the_session_end(tmp_db):
    monday = _last_monday()
    add_night(tmp_db, "a", monday, "23:00", "06:55")
    add_night(tmp_db, "b", monday + timedelta(days=1), "23:00", "07:20")
    goal = create_goal(TestClient(app), "wake_time", 7 * 60, 2).json()
    week = last_week(goal)
    assert [n["status"] for n in week["nights"][:2]] == ["hit", "miss"]
    assert week["nights"][0]["time"] == "06:55" and week["nights"][0]["asleep_time"] is None
    assert (week["hits"], week["needed"], week["met"]) == (1, 2, False)


def test_a_met_week_and_an_empty_week(tmp_db):
    monday = _last_monday()
    for i in range(3):
        add_night(tmp_db, f"n{i}", monday + timedelta(days=i), "22:30")
    goal = create_goal(TestClient(app), "bedtime", 23 * 60, 3).json()
    assert (last_week(goal)["hits"], last_week(goal)["met"]) == (3, True)
    empty = goal["past_weeks"][0]  # eight weeks back: no nights synced
    assert empty["met"] is None and empty["hits"] == 0


def test_today_is_to_come_without_a_night_and_future_days_are_to_come(tmp_db):
    goal = create_goal(TestClient(app), "bedtime", 23 * 60, 5).json()
    today = _today().isoformat()
    by_date = {n["date"]: n["status"] for n in goal["recent"]}
    assert by_date[today] == "to_come"
    assert goal["recent"][-1]["date"] == today
    assert [n["status"] for n in goal["nights"] if n["date"] > today] == ["to_come"] * (6 - _today().weekday())
    yesterday = (_today() - timedelta(days=1)).isoformat()
    if yesterday >= goal["period_start"]:
        assert by_date[yesterday] == "no_data"
    assert goal["current"] is None and goal["hits"] == 0 and goal["progress"] == 0.0 and goal["in_progress"] is True


def test_current_progress_and_met_this_week(tmp_db):
    today = _today()
    add_night(tmp_db, "today", today, "22:30")
    goal = create_goal(TestClient(app), "bedtime", 23 * 60, 1).json()
    assert goal["current"] == 22 * 60 + 30 and goal["current_date"] == today.isoformat()
    assert goal["hits"] == 1 and goal["met"] is True and goal["progress"] == 1.0 and goal["in_progress"] is False
    assert goal["recent"][-1]["status"] == "hit"


# -- validation (RG-02) ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("body", "fragment"),
    [
        ({"metric": "bedtime", "target": 1440, "days_per_week": 5}, "0 to 1439"),
        ({"metric": "bedtime", "target": -1, "days_per_week": 5}, "0 to 1439"),
        ({"metric": "bedtime", "target": 1380.5, "days_per_week": 5}, "0 to 1439"),
        ({"metric": "wake_time", "target": 420, "days_per_week": 0}, "1 to 7"),
        ({"metric": "wake_time", "target": 420, "days_per_week": 8}, "1 to 7"),
                ({"metric": "steps", "target": 0, "days_per_week": 3}, "greater than 0"),
        ({"metric": "steps", "target": 8000, "days_per_week": 9}, "1 to 7"),
    ],
)
def test_validation_is_a_400_with_a_reason(tmp_db, body, fragment):
    response = TestClient(app).post("/api/goals", json=body)
    assert response.status_code == 400 and fragment in response.json()["detail"]
    assert tmp_db.execute("SELECT COUNT(*) FROM goals").fetchone()[0] == 0


def test_midnight_is_a_valid_time_goal_target(tmp_db):
    response = create_goal(TestClient(app), "bedtime", 0, 5)
    assert response.status_code == 200 and response.json()["target"] == 0
    assert response.json()["days_per_week"] == 5


@pytest.mark.parametrize(
    ("metric", "name"),
    [("resting_heart_rate_bpm", "Resting heart rate"), ("heart_rate_variability_ms", "HRV")],
)
def test_results_are_refused_as_goals(tmp_db, metric, name):
    response = create_goal(TestClient(app), metric, 50)
    assert response.status_code == 400
    assert response.json()["detail"] == f"{name} is a result, not a habit, so it can't be a goal"
    assert metric not in gm.GOAL_METRICS


def test_migration_removes_result_goals_once_and_keeps_the_rest(tmp_db):
    for metric in ("resting_heart_rate_bpm", "heart_rate_variability_ms", "steps"):
        tmp_db.execute("INSERT INTO goals (metric, target, created_at) VALUES (?, 1, '2026-01-01')", (metric,))
    tmp_db.commit()
    session._migrate(tmp_db)
    session._migrate(tmp_db)  # idempotent
    assert tmp_db.execute("SELECT metric FROM goals").fetchall() == [("steps",)]
    columns = {row[1] for row in tmp_db.execute("PRAGMA table_info(goals)")}
    assert "days_per_week" in columns


# -- days a week on daily goals (D-G9, RG-03b) -----------------------------------------------


def add_steps(conn, day: date, steps: int):
    conn.execute("INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)", (day.isoformat(), json.dumps({"steps": steps})))
    conn.commit()


def test_existing_daily_goal_is_unchanged_and_reports_no_days_per_week(tmp_db):
    add_steps(tmp_db, _today() - timedelta(days=2), 9000)
    goal = create_goal(TestClient(app), "steps", 8000).json()
    assert goal["days_per_week"] is None and goal["period"] == "day" and goal["daily"] is None
    assert goal["current"] == 9000 and goal["met"] is True and "nights" not in goal and "hits" not in goal


def test_days_per_week_goal_statuses_hits_and_past_weeks(tmp_db):
    monday = _last_monday()
    for i, steps in enumerate([9000, 8000, 7999, 12000]):  # hit, hit (== target), miss, hit; rest no data
        add_steps(tmp_db, monday + timedelta(days=i), steps)
    goal = create_goal(TestClient(app), "steps", 8000, 3).json()
    assert goal["period"] == "week" and goal["days_per_week"] == 3 and len(goal["daily"]) == 7
    week = last_week(goal)
    assert [d["status"] for d in week["daily"]] == ["hit", "hit", "miss", "hit", "no_data", "no_data", "no_data"]
    assert (week["hits"], week["needed"], week["met"]) == (3, 3, True)
    assert week["daily"][2]["value"] == 7999
    assert goal["past_weeks"][0]["met"] is None


def test_today_is_to_come_until_it_is_a_hit(tmp_db):
    today = _today()
    add_steps(tmp_db, today, 2875)
    client = TestClient(app)
    goal = create_goal(client, "steps", 8000, 5).json()
    by_date = {d["date"]: d for d in goal["daily"]}
    assert by_date[today.isoformat()]["status"] == "to_come" and by_date[today.isoformat()]["value"] == 2875
    assert goal["current"] == 2875 and goal["current_date"] == today.isoformat()
    assert goal["hits"] == 0 and goal["met"] is False and goal["in_progress"] is True

    tmp_db.execute("UPDATE daily_summary SET payload_json = ? WHERE date = ?", (json.dumps({"steps": 8500}), today.isoformat()))
    tmp_db.commit()
    goal = goal_by_id(client, goal["id"])
    assert {d["date"]: d["status"] for d in goal["daily"]}[today.isoformat()] == "hit"
    assert goal["hits"] == 1


def test_patch_changes_n_but_never_the_kind(tmp_db):
    client = TestClient(app)
    goal = create_goal(client, "steps", 8000, 5).json()
    moved = client.patch(f"/api/goals/{goal['id']}", json={"days_per_week": 3}).json()
    assert moved["days_per_week"] == 3 and moved["target"] == 8000 and moved["kind"] == "days_a_week"
    only_target = client.patch(f"/api/goals/{goal['id']}", json={"target": 9000}).json()
    assert only_target["days_per_week"] == 3 and only_target["target"] == 9000  # omitted = unchanged
    assert client.patch(f"/api/goals/{goal['id']}", json={"days_per_week": 8}).status_code == 400
    off = client.patch(f"/api/goals/{goal['id']}", json={"days_per_week": None})
    assert off.status_code == 400 and "kind" in off.json()["detail"]
    every = create_goal(client, "sleep_minutes_per_night", 420).json()
    assert client.patch(f"/api/goals/{every['id']}", json={"days_per_week": 5}).status_code == 400


def test_patch_rules_for_time_goals_and_the_weekly_goal(tmp_db):
    client = TestClient(app)
    bed = create_goal(client, "bedtime", 1380, 5).json()
    assert client.patch(f"/api/goals/{bed['id']}", json={"days_per_week": None}).status_code == 400
    updated = client.patch(f"/api/goals/{bed['id']}", json={"target": 0, "days_per_week": 3}).json()
    assert (updated["target"], updated["days_per_week"], updated["needed"]) == (0, 3, 3)
    azm = create_goal(client, "active_zone_minutes", 150).json()
    assert client.patch(f"/api/goals/{azm['id']}", json={"days_per_week": 3}).status_code == 400  # kind change
    assert azm["days_per_week"] is None and azm["period"] == "week"


# -- sleep: time in bed next to time asleep (RG-05b) ------------------------------------------


def test_sleep_series_and_days_per_week_entries_carry_in_bed_minutes(tmp_db):
    day = _today() - timedelta(days=1)
    start, end = _at(day - timedelta(days=1), "23:00"), _at(day, "07:00")  # 8 h in bed
    stages = [
        {"start": start.isoformat(), "end": (start + timedelta(hours=1)).isoformat(), "type": "AWAKE"},
        {"start": (start + timedelta(hours=1)).isoformat(), "end": end.isoformat(), "type": "LIGHT"},
    ]
    add_session(tmp_db, "s", start, end, stages)
    client = TestClient(app)
    points = client.get("/api/goals/series", params={"metric": "sleep_minutes_per_night"}).json()["points"]
    assert points[-1] == {"date": day.isoformat(), "value": 420.0, "in_bed_minutes": 480.0}
    steps = client.get("/api/goals/series", params={"metric": "steps"}).json()["points"]
    assert all("in_bed_minutes" not in p for p in steps)

    goal = create_goal(client, "sleep_minutes_per_night", 420, 4).json()
    entry = next(d for d in goal["daily"] + last_week(goal)["daily"] if d["date"] == day.isoformat())
    assert (entry["value"], entry["in_bed_minutes"], entry["status"]) == (420.0, 480.0, "hit")
    assert goal["current"] == 420.0


def test_time_goals_have_no_daily_series(tmp_db):
    assert TestClient(app).get("/api/goals/series", params={"metric": "bedtime"}).status_code == 400


# -- results block (RG-05) ----------------------------------------------------------------------


def test_result_words_follow_relative_change_and_direction():
    assert gm.result_word(100, 100, "higher") == "steady"
    assert gm.result_word(102.9, 100, "higher") == "steady"
    assert gm.result_word(103, 100, "higher") == "better"
    assert gm.result_word(97, 100, "higher") == "worse"
    assert gm.result_word(97, 100, "lower") == "better"
    assert gm.result_word(103, 100, "lower") == "worse"
    assert gm.result_word(None, 100, "higher") is None
    assert gm.result_word(100, None, "lower") is None
    assert gm.result_word(0, 0, "higher") == "steady"


def test_results_block_with_no_data_is_all_nulls(tmp_db):
    results = TestClient(app).get("/api/goals").json()["results"]
    assert [r["key"] for r in results] == ["sleep_score", "resting_heart_rate", "hrv"]
    assert [r["unit"] for r in results] == ["", "bpm", "ms"]
    assert [r["better"] for r in results] == ["higher", "lower", "higher"]
    for r in results:
        assert r["this_week"] is None and r["last_week"] is None and r["word"] is None
        assert r["usual_low"] is None and r["usual_high"] is None


def test_results_block_averages_this_week_and_last_week(tmp_db):
    today = _today()
    for day, bpm in ((today, 54), (_last_monday(), 60), (_last_monday() + timedelta(days=1), 62)):
        tmp_db.execute("INSERT INTO vitals_daily (date, metric, value) VALUES (?, 'resting_heart_rate_bpm', ?)", (day.isoformat(), bpm))
    tmp_db.commit()
    rhr = TestClient(app).get("/api/goals").json()["results"][1]
    assert rhr["this_week"] == 54.0 and rhr["last_week"] == 61.0
    assert rhr["word"] == "better"  # lower is better and it fell by 11%
    hrv = TestClient(app).get("/api/goals").json()["results"][2]
    assert hrv["this_week"] is None and hrv["word"] is None


def test_sleep_score_result_reads_night_qualities_and_derives_a_usual_range(tmp_db, monkeypatch):
    from app.metrics import sleep_nightly

    today = _today()
    scores = {}
    for back in range(0, 50):
        scores[(today - timedelta(days=back)).isoformat()] = {"quality": {"score": 70 + (back % 5)}}
    scores[(today - timedelta(days=1)).isoformat()] = {"quality": {"score": None}}  # an unscored night is skipped
    monkeypatch.setattr(sleep_nightly, "night_qualities", lambda conn, from_night, today=None: scores)
    score = TestClient(app).get("/api/goals").json()["results"][0]
    assert score["this_week"] is not None and score["last_week"] is not None
    assert 70 <= score["usual_low"] < score["usual_high"] <= 74
    assert score["word"] in ("steady", "better", "worse")


# -- the coach: set_goal and get_goals (RG-06) -----------------------------------------------------


def test_set_goal_parses_clock_times_and_minutes(tmp_db):
    created = coach_tools.set_goal("bedtime", "23:30", days_per_week=5)
    assert created["action"] == "created"
    assert (created["after"]["target"], created["after"]["days_per_week"]) == (1410, 5)
    assert coach_tools.set_goal("bedtime", 1410, days_per_week=5)["action"] == "unchanged"
    moved = coach_tools.set_goal("bedtime", "1:30 AM", days_per_week=4)
    assert moved["action"] == "updated" and (moved["after"]["target"], moved["after"]["days_per_week"]) == (90, 4)
    assert coach_tools.set_goal("wake_time", "07:00", days_per_week=5)["after"]["target"] == 420
    assert coach_tools.set_goal("bedtime", "00:00", days_per_week=5)["after"]["target"] == 0  # midnight


@pytest.mark.parametrize("target", ["25:00", "7:75", "later", True, 1440])
def test_set_goal_refuses_bad_times(tmp_db, target):
    with pytest.raises(InvalidGoalError):
        coach_tools.set_goal("bedtime", target, days_per_week=5)


def test_set_goal_without_nights_makes_an_every_day_time_goal(tmp_db):
    """RD-01: a time goal without a number of nights is judged every night."""
    result = coach_tools.set_goal("bedtime", "23:00")
    assert result["after"]["kind"] == "every_day"
    assert result["after"]["days_per_week"] is None
    with pytest.raises(InvalidGoalError, match="days_per_week"):
        coach_tools.set_goal("wake_time", "07:00", kind="nights_a_week")
    p = actions._prepare_set_goal({"metric": "bedtime", "target": "23:30"})
    assert p.summary == "Change your every-day bedtime goal from 11:00 PM to 11:30 PM"


@pytest.mark.parametrize("metric", ["resting_heart_rate_bpm", "heart_rate_variability_ms"])
def test_set_goal_refuses_results_with_the_reason(tmp_db, metric):
    with pytest.raises(InvalidGoalError, match="a result, not a habit"):
        coach_tools.set_goal(metric, 50)
    with pytest.raises(InvalidGoalError, match="a result, not a habit"):
        actions._prepare_set_goal({"metric": metric, "target": 50})


def test_set_goal_days_a_week_creates_keeps_n_and_never_switches_kind(tmp_db):
    coach_tools.set_goal("steps", 8000)
    with pytest.raises(InvalidGoalError, match="kind"):  # N on an every-day goal would change its kind
        coach_tools.set_goal("steps", 8000, days_per_week=5)
    made = coach_tools.set_goal("steps", 10000, kind="days_a_week", days_per_week=5)
    assert made["action"] == "created" and made["after"]["kind"] == "days_a_week"
    kept = coach_tools.set_goal("steps", 11000, kind="days_a_week")  # N left out: kept
    assert kept["after"]["days_per_week"] == 5 and kept["after"]["target"] == 11000
    assert coach_tools.set_goal("steps", 11000, kind="days_a_week", days_per_week=4)["after"]["days_per_week"] == 4


def test_confirmation_text_for_time_and_days_per_week_goals(tmp_db):
    p = actions._prepare_set_goal({"metric": "bedtime", "target": "01:30", "days_per_week": 5})
    assert p.summary == "Set a bedtime goal of 1:30 AM, 5 nights a week"
    assert p.details == {"metric": "bedtime", "target": 90, "days_per_week": 5}
    p = actions._prepare_set_goal({"metric": "wake_time", "target": 420, "days_per_week": 1})
    assert p.summary == "Set a wake time goal of 7:00 AM, 1 night a week"
    p = actions._prepare_set_goal({"metric": "steps", "target": 10000, "days_per_week": 5})
    assert p.summary == "Set a steps goal of 10,000 on 5 days a week"

    coach_tools.set_goal("bedtime", "23:00", days_per_week=5)
    p = actions._prepare_set_goal({"metric": "bedtime", "target": "23:30", "days_per_week": 4})
    assert p.summary == "Change your bedtime goal from 11:00 PM, 5 nights a week to 11:30 PM, 4 nights a week"
    assert p.before["target"] == 1380 and p.after["target"] == 1410

    result = actions.execute(p.kind, p.details)
    assert result["action"] == "updated" and result["after"]["target"] == 1410 and result["after"]["days_per_week"] == 4


def test_get_goals_reports_time_goals_with_this_weeks_nights_and_past_weeks(tmp_db):
    today = _today()
    add_night(tmp_db, "t", today, "22:45")
    coach_tools.set_goal("bedtime", "23:00", days_per_week=5)
    goal = coach_tools.get_goals()["goals"][0]
    assert goal["metric"] == "bedtime" and goal["target"] == "23:00" and goal["days_per_week"] == 5
    assert goal["period"] == "week" and len(goal["this_week"]["nights"]) == 7 and len(goal["past_weeks"]) == 8
    todays = next(n for n in goal["this_week"]["nights"] if n["date"] == today.isoformat())
    assert (todays["time"], todays["asleep_time"], todays["status"]) == ("22:45", "23:00", "hit")
    assert goal["this_week"]["hits"] == 1 and goal["this_week"]["needed"] == 5
    assert set(goal["past_weeks"][0]) == {"start", "hits", "needed", "met"}


def test_get_goals_reports_days_per_week_goals_and_sleep_in_bed(tmp_db):
    coach_tools.set_goal("steps", 8000, days_per_week=5)
    steps = coach_tools.get_goals()["goals"][0]
    assert steps["days_per_week"] == 5 and steps["period"] == "week"
    assert len(steps["this_week"]["days"]) == 7 and steps["this_week"]["needed"] == 5 and len(steps["past_weeks"]) == 8

    day = _today() - timedelta(days=1)
    add_session(tmp_db, "s", _at(day - timedelta(days=1), "23:00"), _at(day, "07:00"))
    coach_tools.set_goal("sleep_minutes_per_night", 420)
    sleep = coach_tools.get_goals()["goals"][1]
    assert sleep["period"] == "day"
    assert sleep["this_week"]["in_bed_minutes"][day.isoformat()] == 480.0 if day >= gm.week_start(_today()) else True


# ---------------------------------------------------------------------------
# Part D (RD-01): every-day bedtime / wake time goals
# ---------------------------------------------------------------------------


def test_every_day_bedtime_goal_judges_the_last_14_nights(tmp_db):
    today = _today()
    add_night(tmp_db, "n1", today - timedelta(days=3), "22:40")  # hit
    add_night(tmp_db, "n2", today - timedelta(days=2), "23:20")  # miss
    add_night(tmp_db, "n3", today - timedelta(days=1), "22:55", asleep_after=20)  # hit
    client = TestClient(app)
    goal = create_goal(client, "bedtime", 23 * 60).json()

    assert goal["kind"] == "every_day" and goal["days_per_week"] is None
    assert goal["period"] == "day" and goal.get("needed") is None
    assert len(goal["recent"]) == 14 and goal["recent"][-1]["date"] == today.isoformat()
    assert (goal["hits"], goal["judged"]) == (2, 3)
    # Latest judged night: yesterday's wake date, settled 22:55, a hit.
    assert goal["current"] == 22 * 60 + 55 and goal["current_date"] == (today - timedelta(days=1)).isoformat()
    assert goal["met"] is True and goal["in_progress"] is False
    assert goal["recent"][-2]["asleep_time"] == "23:15"
    assert goal["recent"][-1]["status"] == "to_come"  # no night yet for today


def test_every_day_and_nights_a_week_time_goals_live_side_by_side(tmp_db):
    client = TestClient(app)
    assert create_goal(client, "wake_time", 7 * 60).status_code == 200
    assert create_goal(client, "wake_time", 7 * 60 + 30, 4).status_code == 200
    dup = create_goal(client, "wake_time", 6 * 60)
    assert dup.status_code == 400 and "every-day" in dup.json()["detail"]
    kinds = sorted(g["kind"] for g in client.get("/api/goals").json()["goals"])
    assert kinds == ["every_day", "nights_a_week"]
    every_day = next(g for g in client.get("/api/goals").json()["goals"] if g["kind"] == "every_day")
    # A kind change is refused.
    r = client.patch(f"/api/goals/{every_day['id']}", json={"days_per_week": 5})
    assert r.status_code == 400
    # The reference goal (levers line) is the every-day one.
    assert gm.reference_goal(tmp_db, "wake_time")["kind"] == "every_day"


def test_coach_kind_every_day_for_a_time_goal(tmp_db):
    coach_tools.set_goal("bedtime", "23:00", days_per_week=5)
    created = coach_tools.set_goal("bedtime", "22:30", kind="every_day")
    assert created["action"] == "created" and created["after"]["kind"] == "every_day"
    with pytest.raises(InvalidGoalError, match="kind"):
        coach_tools.set_goal("bedtime", "22:45")  # two goals: asks which
    summary = actions._prepare_set_goal({"metric": "bedtime", "target": "23:30", "kind": "nights_a_week"}).summary
    assert summary == "Change your bedtime goal from 11:00 PM, 5 nights a week to 11:30 PM, 5 nights a week"
