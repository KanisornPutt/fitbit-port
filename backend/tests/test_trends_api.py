import json
from datetime import datetime, timedelta

from fastapi.testclient import TestClient

from app.api._queries import TZ
from app.main import app


def test_trends_rejects_unknown_metric():
    response = TestClient(app).get("/api/trends", params={"metric": "not-a-real-metric"})

    assert response.status_code == 400


def test_trends_returns_summary_scalar_field(tmp_db):
    today = datetime.now(TZ).date().isoformat()
    tmp_db.execute(
        "INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)",
        (today, json.dumps({"steps": 7000})),
    )
    tmp_db.commit()

    response = TestClient(app).get("/api/trends", params={"metric": "steps"})

    assert response.status_code == 200
    body = response.json()
    assert body["points"] == [{"date": today, "value": 7000}]
    assert body["latest"] == 7000


def test_trends_derives_sedentary_minutes_from_active_zone_minutes(tmp_db):
    today = datetime.now(TZ).date().isoformat()
    tmp_db.execute(
        "INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)",
        (today, json.dumps({"active_zone_minutes_by_zone": {"FAT_BURN": 30, "CARDIO": 10}})),
    )
    tmp_db.commit()

    response = TestClient(app).get("/api/trends", params={"metric": "sedentary_minutes"})

    body = response.json()
    assert body["points"] == [{"date": today, "value": 1440 - 40}]


def test_trends_workouts_returns_recent_workouts(tmp_db):
    now = datetime.now(TZ)
    tmp_db.execute(
        "INSERT INTO workouts (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (
            "w1",
            (now - timedelta(hours=1)).isoformat(),
            now.isoformat(),
            json.dumps({"exercise_type": "RUNNING", "display_name": "Run", "metrics_summary": {}}),
        ),
    )
    tmp_db.commit()

    response = TestClient(app).get("/api/trends/workouts")

    assert response.status_code == 200
    body = response.json()
    assert len(body["workouts"]) == 1
    assert body["workouts"][0]["exercise_type"] == "RUNNING"
