import json
from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.api._queries import today_str
from app.main import app


def _recent_day():
    # A settled past day inside the 28-day lookback, so these tests don't age out.
    return (date.fromisoformat(today_str()) - timedelta(days=2)).isoformat()


def _insert_daily_summary(conn, date, steps):
    conn.execute(
        "INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)",
        (date, json.dumps({"steps": steps})),
    )
    conn.commit()


def test_create_goal_rejects_unknown_metric(tmp_db):
    response = TestClient(app).post("/api/goals", json={"metric": "not_a_metric", "target": 10000})
    assert response.status_code == 400


def test_create_and_list_goal_computes_progress(tmp_db):
    _insert_daily_summary(tmp_db, _recent_day(), 8000)

    response = TestClient(app).post("/api/goals", json={"metric": "steps", "target": 10000})
    assert response.status_code == 200
    created = response.json()
    assert created["metric"] == "steps"
    assert created["current"] == 8000
    assert created["progress"] == 0.8

    response = TestClient(app).get("/api/goals")
    assert response.status_code == 200
    goals = response.json()["goals"]
    assert len(goals) == 1
    assert goals[0]["current"] == 8000
    assert goals[0]["progress"] == 0.8


def test_goal_with_no_synced_data_has_null_current_and_progress(tmp_db):
    TestClient(app).post("/api/goals", json={"metric": "heart_rate_variability_ms", "target": 50})

    response = TestClient(app).get("/api/goals")
    goals = response.json()["goals"]
    assert goals[0]["current"] is None
    assert goals[0]["progress"] is None


def test_progress_is_capped_at_one(tmp_db):
    _insert_daily_summary(tmp_db, _recent_day(), 15000)

    TestClient(app).post("/api/goals", json={"metric": "steps", "target": 10000})

    response = TestClient(app).get("/api/goals")
    goals = response.json()["goals"]
    assert goals[0]["progress"] == 1.0


def _insert_rhr(conn, date, bpm):
    conn.execute(
        "INSERT INTO vitals_daily (date, metric, value) VALUES (?, 'resting_heart_rate_bpm', ?)",
        (date, bpm),
    )
    conn.commit()


def test_lower_is_better_goal_above_target_is_partial_and_not_met(tmp_db):
    # Regression (backlog C7): progress was current / target, so an RHR of
    # 66 against a 60 target read as 110% -> capped "met".
    _insert_rhr(tmp_db, _recent_day(), 66)

    goal = TestClient(app).post("/api/goals", json={"metric": "resting_heart_rate_bpm", "target": 60}).json()

    assert goal["direction"] == "lower"
    assert goal["met"] is False
    assert abs(goal["progress"] - 60 / 66) < 1e-9


def test_lower_is_better_goal_at_or_below_target_is_met(tmp_db):
    _insert_rhr(tmp_db, _recent_day(), 55)

    goal = TestClient(app).post("/api/goals", json={"metric": "resting_heart_rate_bpm", "target": 60}).json()

    assert goal["met"] is True
    assert goal["progress"] == 1.0
    assert goal["in_progress"] is False


def test_higher_is_better_goal_reports_direction_and_met(tmp_db):
    _insert_daily_summary(tmp_db, _recent_day(), 12000)

    goal = TestClient(app).post("/api/goals", json={"metric": "steps", "target": 10000}).json()

    assert goal["direction"] == "higher"
    assert goal["met"] is True


def test_todays_accumulating_value_is_flagged_in_progress(tmp_db):
    # Regression (backlog C3): at 1:30 AM today's 467 steps read as a final
    # 6% rather than a day still in progress.
    _insert_daily_summary(tmp_db, today_str(), 467)

    goal = TestClient(app).post("/api/goals", json={"metric": "steps", "target": 8000}).json()

    assert goal["in_progress"] is True
    assert goal["met"] is False
    assert goal["current_date"] == today_str()


def test_patch_goal_updates_target_and_progress(tmp_db):
    _insert_daily_summary(tmp_db, _recent_day(), 8000)
    client = TestClient(app)
    goal = client.post("/api/goals", json={"metric": "steps", "target": 10000}).json()

    response = client.patch(f"/api/goals/{goal['id']}", json={"target": 8000})
    assert response.status_code == 200
    assert response.json()["target"] == 8000
    assert response.json()["met"] is True
    assert client.get("/api/goals").json()["goals"][0]["target"] == 8000


def test_patch_goal_validates_and_404s(tmp_db):
    client = TestClient(app)
    goal = client.post("/api/goals", json={"metric": "steps", "target": 10000}).json()
    assert client.patch(f"/api/goals/{goal['id']}", json={"target": 0}).status_code == 422
    assert client.patch("/api/goals/999", json={"target": 5}).status_code == 404


def test_delete_goal(tmp_db):
    client = TestClient(app)
    goal = client.post("/api/goals", json={"metric": "steps", "target": 10000}).json()
    assert client.delete(f"/api/goals/{goal['id']}").status_code == 204
    assert client.get("/api/goals").json()["goals"] == []
    assert client.delete(f"/api/goals/{goal['id']}").status_code == 404


def test_sleep_goal_metric_progress_uses_latest_night(tmp_db):
    from datetime import datetime

    from app.api._queries import TZ

    wake = datetime.now(TZ).replace(hour=7, minute=0, second=0, microsecond=0) - timedelta(days=1)
    start = wake - timedelta(hours=7)
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        ("s1", start.isoformat(), wake.isoformat(), json.dumps({"stages": []})),
    )
    tmp_db.commit()

    goal = TestClient(app).post("/api/goals", json={"metric": "sleep_minutes_per_night", "target": 480}).json()
    assert goal["current"] == 420.0
    assert goal["met"] is False
    assert goal["direction"] == "higher"
    assert goal["in_progress"] is False


def test_weekly_active_zone_minutes_goal_sums_the_week(tmp_db):
    from app.api.goals import week_start

    today = date.fromisoformat(today_str())
    monday = week_start(today)
    for offset, minutes in ((0, 60), (1, 30)):
        day = monday + timedelta(days=offset)
        if day > today:
            continue
        tmp_db.execute(
            "INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)",
            (day.isoformat(), json.dumps({"active_zone_minutes_by_zone": {"MODERATE": minutes}})),
        )
    tmp_db.commit()
    expected = sum(m for o, m in ((0, 60), (1, 30)) if monday + timedelta(days=o) <= today)

    client = TestClient(app)
    goal = client.post("/api/goals", json={"metric": "active_zone_minutes", "target": 150}).json()
    assert goal["period"] == "week"
    assert goal["period_start"] == monday.isoformat()
    assert goal["current"] == expected
    assert len(goal["daily"]) == 7
    assert goal["met"] is False and goal["in_progress"] is True

    series = client.get("/api/goals/series", params={"metric": "active_zone_minutes", "days": 14}).json()
    assert series["metric"] == "active_zone_minutes"
    assert client.get("/api/goals/series", params={"metric": "nope"}).status_code == 400
