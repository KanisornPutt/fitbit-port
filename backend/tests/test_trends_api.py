import json
from datetime import datetime, time, timedelta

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


def _insert_sleep(conn, sid: str, start: datetime, end: datetime) -> None:
    conn.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (sid, start.isoformat(), end.isoformat(), json.dumps({"type": "STAGES", "stages": []})),
    )


def test_trends_sedentary_minutes_exclude_sleep_and_active_zone_minutes(tmp_db):
    # Regression (backlog C2): sedentary was 1440 - AZM, so sleep counted as
    # sedentary (~1,375 min/day) and the FR-017 alert never turned off.
    day = datetime.now(TZ).date() - timedelta(days=2)
    tmp_db.execute(
        "INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)",
        (day.isoformat(), json.dumps({"active_zone_minutes_by_zone": {"FAT_BURN": 30, "CARDIO": 10}})),
    )
    # 23:00 the night before -> 07:00: only the 7h after midnight is this day's.
    wake = datetime.combine(day, time(7, 0), tzinfo=TZ)
    _insert_sleep(tmp_db, "night", wake - timedelta(hours=8), wake)
    # An afternoon nap counts as sleep too.
    nap = datetime.combine(day, time(14, 0), tzinfo=TZ)
    _insert_sleep(tmp_db, "nap", nap, nap + timedelta(minutes=30))
    tmp_db.commit()

    body = TestClient(app).get("/api/trends", params={"metric": "sedentary_minutes"}).json()

    assert body["points"] == [{"date": day.isoformat(), "value": 1440 - 7 * 60 - 30 - 40}]


def test_trends_sedentary_minutes_unknown_without_sleep_data(tmp_db):
    # A day with no synced sleep can't separate sleep out, so it's omitted
    # rather than reported as ~24h sedentary.
    day = (datetime.now(TZ).date() - timedelta(days=1)).isoformat()
    tmp_db.execute(
        "INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)",
        (day, json.dumps({"steps": 5000})),
    )
    tmp_db.commit()

    body = TestClient(app).get("/api/trends", params={"metric": "sedentary_minutes"}).json()

    assert body["points"] == []


def test_sedentary_minutes_today_counts_only_elapsed_minutes():
    from app.api._queries import _sedentary_minutes

    now = datetime(2026, 11, 29, 13, 30, tzinfo=TZ)  # 810 min into the day
    sleep = {"2026-11-29": 420.0}

    assert _sedentary_minutes("2026-11-29", {"active_zone_minutes_by_zone": {"CARDIO": 10}}, sleep, now) == 380.0
    # A finished day still counts all 1440 minutes.
    assert _sedentary_minutes("2026-11-29", {}, sleep, datetime(2026, 11, 30, 9, 0, tzinfo=TZ)) == 1020.0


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
