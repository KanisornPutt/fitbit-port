import json
from datetime import datetime, timedelta

from fastapi.testclient import TestClient

from app.api._queries import TZ, today_str
from app.main import app


def test_summary_returns_last_night_sleep_and_today_activity(tmp_db):
    today = today_str()
    yesterday = (datetime.now(TZ).date() - timedelta(days=1)).isoformat()
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (
            "sleep-1",
            f"{yesterday}T22:00:00+07:00",
            f"{today}T06:00:00+07:00",
            json.dumps(
                {
                    "type": "STAGES",
                    "stages": [
                        {"start": f"{yesterday}T22:00:00+07:00", "end": f"{yesterday}T23:00:00+07:00", "type": "LIGHT"},
                        {"start": f"{yesterday}T23:00:00+07:00", "end": f"{today}T06:00:00+07:00", "type": "DEEP"},
                    ],
                    "summary": {},
                }
            ),
        ),
    )
    tmp_db.execute(
        "INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)",
        (today, json.dumps({"steps": 4200, "active_energy_kcal": 150.5})),
    )
    tmp_db.execute(
        "INSERT INTO vitals_daily (date, metric, value) VALUES (?, 'resting_heart_rate_bpm', 58)",
        (today,),
    )
    tmp_db.commit()

    response = TestClient(app).get("/api/summary")

    assert response.status_code == 200
    body = response.json()
    assert body["date"] == today
    assert body["last_night_sleep"]["id"] == "sleep-1"
    assert body["last_night_sleep"]["duration_minutes"] == 480
    assert body["last_night_sleep"]["stage_minutes"] == {"LIGHT": 60, "DEEP": 420}
    assert body["today_activity"] == {"steps": 4200, "active_energy_kcal": 150.5}
    assert body["vitals"]["resting_heart_rate_bpm"]["latest"] == 58
    # Only one vitals reading exists, well below the baseline minimum, so the
    # recovery score (FR-014/FR-022) should honestly report insufficient data.
    assert body["recovery"]["status"] == "insufficient_data"
    assert body["recovery"]["score"] is None


def test_summary_handles_no_data_yet(tmp_db):
    response = TestClient(app).get("/api/summary")

    assert response.status_code == 200
    body = response.json()
    assert body["last_night_sleep"] is None
    assert body["today_activity"] == {"steps": None, "active_energy_kcal": None}
    assert body["recovery"]["status"] == "insufficient_data"


def test_summary_does_not_mislabel_a_stale_sleep_session_as_last_night(tmp_db):
    # Regression test: if last night's session hasn't synced from Google
    # Health yet, the most recent one on file might be from two (or more)
    # nights ago. Silently showing it as "last night's sleep" is misleading,
    # not just incomplete — it should report no data instead.
    two_nights_ago = (datetime.now(TZ).date() - timedelta(days=2)).isoformat()
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (
            "sleep-stale",
            f"{two_nights_ago}T02:00:00+07:00",
            f"{two_nights_ago}T10:00:00+07:00",
            json.dumps({"type": "STAGES", "stages": [], "summary": {}}),
        ),
    )
    tmp_db.commit()

    response = TestClient(app).get("/api/summary")

    assert response.status_code == 200
    assert response.json()["last_night_sleep"] is None
