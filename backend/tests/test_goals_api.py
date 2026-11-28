import json

from fastapi.testclient import TestClient

from app.main import app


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
    _insert_daily_summary(tmp_db, "2026-11-20", 8000)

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
    _insert_daily_summary(tmp_db, "2026-11-20", 15000)

    TestClient(app).post("/api/goals", json={"metric": "steps", "target": 10000})

    response = TestClient(app).get("/api/goals")
    goals = response.json()["goals"]
    assert goals[0]["progress"] == 1.0
