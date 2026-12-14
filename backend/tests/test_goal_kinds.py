"""Part B (RG-13..RG-16, RG-19, RG-20): every-day and days-a-week goals side by side, zone
minutes on days a week, the reference goal, and the coach's set_goal with a kind."""

import json
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app import coach_tools
from app.api._queries import today_str
from app.chat import actions
from app.main import app
from app.metrics import goals as gm
from app.metrics.goals import InvalidGoalError
from app.metrics.service import effective_sleep_goal


def _today() -> date:
    return date.fromisoformat(today_str())


def post(client, metric, target, days_per_week=None):
    body = {"metric": metric, "target": target}
    if days_per_week is not None:
        body["days_per_week"] = days_per_week
    return client.post("/api/goals", json=body)


def add_azm(conn, day: date, minutes: int):
    conn.execute(
        "INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)",
        (day.isoformat(), json.dumps({"active_zone_minutes_by_zone": {"MODERATE": minutes}})),
    )
    conn.commit()


def add_goal_row(conn, metric, target, created_at, days_per_week=None):
    conn.execute(
        "INSERT INTO goals (metric, target, created_at, days_per_week) VALUES (?, ?, ?, ?)",
        (metric, target, created_at, days_per_week),
    )
    conn.commit()


# -- RG-13: kinds -------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("metric", "days", "kind"),
    [
        ("steps", None, "every_day"),
        ("steps", 5, "days_a_week"),
        ("sleep_minutes_per_night", None, "every_day"),
        ("active_zone_minutes", None, "weekly_total"),
        ("active_zone_minutes", 5, "days_a_week"),
        ("active_zone_minutes_total", None, "every_day"),
        ("bedtime", 5, "nights_a_week"),
        ("wake_time", 3, "nights_a_week"),
    ],
)
def test_goal_kind(metric, days, kind):
    assert gm.goal_kind(metric, days) == kind


def test_every_goal_in_the_api_carries_its_kind_and_kinds_live_side_by_side(tmp_db):
    client = TestClient(app)
    for metric, target, days in [
        ("steps", 8000, None), ("steps", 10000, 5), ("active_zone_minutes", 150, None),
        ("active_zone_minutes", 20, 5), ("bedtime", 1380, 5),
    ]:
        created = post(client, metric, target, days)
        assert created.status_code == 200, created.text
        assert created.json()["kind"] == gm.goal_kind(metric, days)
    listed = client.get("/api/goals").json()["goals"]
    assert [g["kind"] for g in listed] == ["every_day", "days_a_week", "weekly_total", "days_a_week", "nights_a_week"]


@pytest.mark.parametrize(
    ("metric", "first", "second", "message"),
    [
        ("steps", None, None, "an every-day steps goal"),
        ("steps", 5, 3, "a days-a-week steps goal"),
        ("active_zone_minutes", None, None, "a weekly-total active zone minutes goal"),
        ("active_zone_minutes", 4, 5, "a days-a-week active zone minutes goal"),
    ],
)
def test_a_second_goal_of_the_same_kind_is_refused(tmp_db, metric, first, second, message):
    client = TestClient(app)
    assert post(client, metric, 100, first).status_code == 200
    again = post(client, metric, 200, second)
    assert again.status_code == 400
    assert again.json()["detail"] == f"You already have {message}; edit it instead"
    assert tmp_db.execute("SELECT COUNT(*) FROM goals").fetchone()[0] == 1


def test_patch_changes_n_but_refuses_a_kind_change(tmp_db):
    client = TestClient(app)
    every = post(client, "steps", 8000).json()
    weekly = post(client, "steps", 10000, 5).json()
    assert client.patch(f"/api/goals/{weekly['id']}", json={"days_per_week": 4}).json()["days_per_week"] == 4
    assert client.patch(f"/api/goals/{weekly['id']}", json={"days_per_week": None}).status_code == 400
    assert client.patch(f"/api/goals/{every['id']}", json={"days_per_week": 3}).status_code == 400
    assert client.patch(f"/api/goals/{every['id']}", json={"target": 9000}).json()["kind"] == "every_day"


def test_existing_duplicates_are_left_alone(tmp_db):
    add_goal_row(tmp_db, "steps", 5000, "2026-01-01T00:00:00+00:00")
    add_goal_row(tmp_db, "steps", 6000, "2026-02-01T00:00:00+00:00")
    goals = TestClient(app).get("/api/goals").json()["goals"]
    assert [g["target"] for g in goals] == [5000, 6000] and {g["kind"] for g in goals} == {"every_day"}


# -- RG-14: zone minutes on days a week -----------------------------------------------------


def test_zone_minutes_days_a_week_is_judged_on_the_daily_total(tmp_db):
    today = _today()
    monday = gm.week_start(today)
    last_monday = monday - timedelta(days=7)
    for i, minutes in enumerate([25, 20, 19, 40]):  # hit, hit (== target), miss, hit
        add_azm(tmp_db, last_monday + timedelta(days=i), minutes)
    add_azm(tmp_db, today, 12)
    client = TestClient(app)
    goal = post(client, "active_zone_minutes", 20, 3).json()
    assert goal["kind"] == "days_a_week" and goal["period"] == "week" and goal["needed"] == 3
    assert len(goal["daily"]) == 7 and len(goal["past_weeks"]) == 8
    week = goal["past_weeks"][-1]
    assert [d["status"] for d in week["daily"]][:4] == ["hit", "hit", "miss", "hit"]
    assert (week["hits"], week["needed"], week["met"]) == (3, 3, True)
    by_date = {d["date"]: d for d in goal["daily"]}
    assert by_date[today.isoformat()]["value"] == 12 and by_date[today.isoformat()]["status"] == "to_come"
    assert goal["current"] == 12 and goal["current_date"] == today.isoformat()

    tmp_db.execute(
        "UPDATE daily_summary SET payload_json = ? WHERE date = ?",
        (json.dumps({"active_zone_minutes_by_zone": {"MODERATE": 22}}), today.isoformat()),
    )
    tmp_db.commit()
    again = next(g for g in client.get("/api/goals").json()["goals"] if g["id"] == goal["id"])
    assert {d["date"]: d["status"] for d in again["daily"]}[today.isoformat()] == "hit"


def test_weekly_total_and_days_a_week_zone_minutes_do_not_mix(tmp_db):
    add_azm(tmp_db, _today(), 30)
    client = TestClient(app)
    post(client, "active_zone_minutes", 150)
    post(client, "active_zone_minutes", 20, 5)
    total, daily = client.get("/api/goals").json()["goals"]
    assert total["current"] == 30 and "hits" not in total
    assert total["days_per_week"] is None and total["target"] == 150
    assert daily["hits"] == 1 and daily["needed"] == 5


def test_zone_minutes_daily_series_is_served(tmp_db):
    add_azm(tmp_db, _today(), 30)
    client = TestClient(app)
    for url in ("/api/goals/series", "/api/trends"):
        response = client.get(url, params={"metric": "active_zone_minutes_total", "days": 14})
        assert response.status_code == 200, (url, response.text)
    series = client.get("/api/goals/series", params={"metric": "active_zone_minutes_total", "days": 14}).json()
    assert series["points"][-1] == {"date": _today().isoformat(), "value": 30}


# -- RG-15: the reference goal --------------------------------------------------------------


def test_reference_goal_prefers_every_day_then_newest_days_a_week(tmp_db):
    assert gm.reference_goal(tmp_db, "steps") is None
    add_goal_row(tmp_db, "steps", 10000, "2026-03-01T00:00:00+00:00", 5)
    add_goal_row(tmp_db, "steps", 12000, "2026-04-01T00:00:00+00:00", 4)
    assert gm.reference_goal(tmp_db, "steps")["target"] == 12000  # newest days a week
    add_goal_row(tmp_db, "steps", 8000, "2026-01-01T00:00:00+00:00")
    ref = gm.reference_goal(tmp_db, "steps")  # an older every-day goal still comes first
    assert (ref["target"], ref["kind"]) == (8000, "every_day")
    add_goal_row(tmp_db, "steps", 9000, "2026-05-01T00:00:00+00:00")
    assert gm.reference_goal(tmp_db, "steps")["target"] == 9000  # newest every-day goal


def test_reference_goal_for_zone_minutes_is_the_weekly_total(tmp_db):
    add_goal_row(tmp_db, "active_zone_minutes", 20, "2026-05-01T00:00:00+00:00", 5)
    assert gm.reference_goal(tmp_db, "active_zone_minutes")["kind"] == "days_a_week"
    add_goal_row(tmp_db, "active_zone_minutes", 150, "2026-01-01T00:00:00+00:00")
    assert gm.reference_goal(tmp_db, "active_zone_minutes")["target"] == 150


def test_sleep_goal_and_score_ignore_a_days_a_week_goal_next_to_an_every_day_one(tmp_db):
    from app.metrics.sleep_nightly import night_qualities

    default = effective_sleep_goal(tmp_db)
    client = TestClient(app)
    post(client, "sleep_minutes_per_night", 420)
    assert effective_sleep_goal(tmp_db) == 420
    before = client.get("/api/sleep").json()["goal_minutes_per_night"]
    scores = night_qualities(tmp_db, (_today() - timedelta(days=30)).isoformat(), _today())
    post(client, "sleep_minutes_per_night", 480, 5)  # newer, but days a week
    assert effective_sleep_goal(tmp_db) == 420
    assert client.get("/api/sleep").json()["goal_minutes_per_night"] == before == 420
    assert night_qualities(tmp_db, (_today() - timedelta(days=30)).isoformat(), _today()) == scores
    # With only a days-a-week goal it is the reference; with none, the config default.
    tmp_db.execute("DELETE FROM goals WHERE days_per_week IS NULL")
    tmp_db.commit()
    assert effective_sleep_goal(tmp_db) == 480
    tmp_db.execute("DELETE FROM goals")
    tmp_db.commit()
    assert effective_sleep_goal(tmp_db) == default


# -- RG-16: the coach -----------------------------------------------------------------------


def test_get_goals_reports_each_goals_kind(tmp_db):
    for metric, target, days in [("steps", 8000, None), ("steps", 10000, 5), ("active_zone_minutes", 150, None),
                                 ("active_zone_minutes", 20, 5), ("bedtime", "23:00", 5)]:
        coach_tools.set_goal(metric, target, kind=None if days is None else ("nights_a_week" if metric == "bedtime" else "days_a_week"), days_per_week=days)
    goals = coach_tools.get_goals()["goals"]
    assert [g["kind"] for g in goals] == ["every_day", "days_a_week", "weekly_total", "days_a_week", "nights_a_week"]
    assert goals[3]["unit"] == "minutes per day" and goals[3]["this_week"]["needed"] == 5


def test_set_goal_without_kind_changes_the_only_goal_or_creates_the_default(tmp_db):
    created = coach_tools.set_goal("steps", 8000)
    assert created["action"] == "created" and created["after"]["kind"] == "every_day"
    assert coach_tools.set_goal("steps", 9000)["action"] == "updated"
    assert coach_tools.set_goal("active_zone_minutes", 150)["after"]["kind"] == "weekly_total"
    only_weekly = coach_tools.set_goal("sleep_minutes_per_night", 420, days_per_week=5)  # N means days a week
    assert only_weekly["after"]["kind"] == "days_a_week"
    assert coach_tools.set_goal("sleep_minutes_per_night", 450)["before"]["target"] == 420  # its only goal


def test_set_goal_with_two_goals_asks_which_kind(tmp_db):
    coach_tools.set_goal("steps", 8000)
    coach_tools.set_goal("steps", 10000, kind="days_a_week", days_per_week=5)
    with pytest.raises(InvalidGoalError, match="which kind"):
        coach_tools.set_goal("steps", 9000)
    with pytest.raises(InvalidGoalError, match="which kind"):
        actions._prepare_set_goal({"metric": "steps", "target": 9000})
    changed = coach_tools.set_goal("steps", 9000, kind="every_day")
    assert changed["before"]["target"] == 8000 and changed["after"]["target"] == 9000
    assert [g["target"] for g in coach_tools.get_goals()["goals"]] == [9000, 10000]


def test_set_goal_with_kind_creates_the_other_kind_and_checks_it(tmp_db):
    coach_tools.set_goal("steps", 8000)
    made = coach_tools.set_goal("steps", 10000, kind="days_a_week", days_per_week=5)
    assert made["action"] == "created" and made["before"] is None
    with pytest.raises(InvalidGoalError, match="days_per_week"):
        coach_tools.set_goal("active_zone_minutes", 20, kind="days_a_week")
    with pytest.raises(InvalidGoalError, match="kind must be"):
        coach_tools.set_goal("steps", 8000, kind="sometimes")
    with pytest.raises(InvalidGoalError, match="weekly_total"):
        coach_tools.set_goal("steps", 8000, kind="weekly_total")
    with pytest.raises(InvalidGoalError, match="changes? its kind|change its kind"):
        coach_tools.set_goal("steps", 9000, kind="every_day", days_per_week=3)
    assert tmp_db.execute("SELECT COUNT(*) FROM goals").fetchone()[0] == 2


def test_confirmation_text_names_the_kind(tmp_db):
    p = actions._prepare_set_goal({"metric": "steps", "target": 10000, "kind": "days_a_week", "days_per_week": 5})
    assert p.summary == "Set a steps goal of 10,000 on 5 days a week"
    assert p.details == {"metric": "steps", "target": 10000, "kind": "days_a_week", "days_per_week": 5}
    coach_tools.set_goal("steps", 8000)
    p = actions._prepare_set_goal({"metric": "steps", "target": 9000})
    assert p.summary == "Change your every-day steps goal from 8,000 to 9,000"
    coach_tools.set_goal("steps", 10000, kind="days_a_week", days_per_week=5)
    p = actions._prepare_set_goal({"metric": "steps", "target": 11000, "kind": "days_a_week"})
    assert p.summary == "Change your days-a-week steps goal from 10,000 to 11,000"
    result = actions.execute(p.kind, p.details)
    assert result["action"] == "updated" and result["after"]["target"] == 11000 and result["after"]["days_per_week"] == 5


# -- RG-19: the demo --------------------------------------------------------------------------


def test_demo_seed_has_both_kinds(tmp_path, monkeypatch):
    import subprocess
    import sys
    from pathlib import Path

    backend = Path(__file__).resolve().parents[1]
    out = tmp_path / "demo.db"
    subprocess.run(
        [sys.executable, str(backend / "scripts" / "seed_demo.py"), "--out", str(out)],
        check=True, cwd=backend, capture_output=True,
    )
    import sqlite3

    rows = sqlite3.connect(out).execute("SELECT metric, target, days_per_week FROM goals").fetchall()
    assert ("steps", 8000, None) in rows and ("steps", 10000, 5) in rows
    assert ("active_zone_minutes", 150, None) in rows and ("active_zone_minutes", 20, 5) in rows
    assert ("sleep_minutes_per_night", 420, None) in rows and ("bedtime", 1380, 5) in rows
