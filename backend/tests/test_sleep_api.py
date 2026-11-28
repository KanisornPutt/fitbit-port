import json
from datetime import datetime, timedelta

from fastapi.testclient import TestClient

from app.api._queries import TZ
from app.main import app


def _insert_session(tmp_db, session_id: str, start: datetime, end: datetime) -> None:
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (
            session_id,
            start.isoformat(),
            end.isoformat(),
            json.dumps(
                {
                    "type": "STAGES",
                    "stages": [
                        {"start": start.isoformat(), "end": (start + timedelta(hours=1)).isoformat(), "type": "LIGHT"},
                        {"start": (start + timedelta(hours=1)).isoformat(), "end": end.isoformat(), "type": "DEEP"},
                    ],
                    "summary": {},
                }
            ),
        ),
    )


def test_sleep_returns_sessions_newest_first_with_duration_and_stages(tmp_db):
    now = datetime.now(TZ)
    _insert_session(tmp_db, "older", now - timedelta(days=2, hours=8), now - timedelta(days=2))
    _insert_session(tmp_db, "newer", now - timedelta(hours=7), now)
    tmp_db.commit()

    response = TestClient(app).get("/api/sleep")

    assert response.status_code == 200
    body = response.json()
    assert [s["id"] for s in body["sessions"]] == ["newer", "older"]
    assert body["sessions"][0]["duration_minutes"] == 420.0
    assert body["sessions"][0]["stage_minutes"] == {"LIGHT": 60.0, "DEEP": 360.0}


def test_sleep_computes_7day_average_and_debt(tmp_db):
    now = datetime.now(TZ)
    _insert_session(tmp_db, "night-1", now - timedelta(hours=8), now)
    _insert_session(tmp_db, "night-2", now - timedelta(days=1, hours=6), now - timedelta(days=1))
    tmp_db.commit()

    response = TestClient(app).get("/api/sleep")
    body = response.json()

    assert body["avg_duration_minutes_7d"] == 420.0  # (480 + 360) / 2
    assert body["sleep_debt_minutes_7d"] == 120.0  # (480-480) + (480-360)


def test_sleep_handles_no_sessions(tmp_db):
    response = TestClient(app).get("/api/sleep")

    assert response.status_code == 200
    body = response.json()
    assert body["sessions"] == []
    assert body["avg_duration_minutes_7d"] is None
    assert body["bedtime_consistency_stddev_minutes_7d"] is None


def test_sleep_exposes_goal_minutes_from_config(tmp_db):
    from app.metrics.config import load_config

    response = TestClient(app).get("/api/sleep")

    assert response.status_code == 200
    assert response.json()["goal_minutes_per_night"] == load_config()["sleep"]["goal_minutes_per_night"]


def test_sleep_exposes_time_to_bed_and_time_in_bed(tmp_db):
    now = datetime.now(TZ)
    _insert_session(tmp_db, "night", now - timedelta(hours=8), now)
    tmp_db.commit()

    response = TestClient(app).get("/api/sleep")
    session = response.json()["sessions"][0]

    assert session["time_to_bed"] == (now - timedelta(hours=8)).isoformat()
    assert session["time_in_bed_minutes"] == 480.0


def test_sleep_counts_interruptions_excluding_final_wake(tmp_db):
    now = datetime.now(TZ)
    start = now - timedelta(hours=8)
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (
            "with-interruptions",
            start.isoformat(),
            now.isoformat(),
            json.dumps(
                {
                    "type": "STAGES",
                    "stages": [
                        {"start": start.isoformat(), "end": (start + timedelta(hours=3)).isoformat(), "type": "LIGHT"},
                        {
                            "start": (start + timedelta(hours=3)).isoformat(),
                            "end": (start + timedelta(hours=3, minutes=10)).isoformat(),
                            "type": "AWAKE",
                        },
                        {
                            "start": (start + timedelta(hours=3, minutes=10)).isoformat(),
                            "end": (now - timedelta(minutes=5)).isoformat(),
                            "type": "DEEP",
                        },
                        {
                            "start": (now - timedelta(minutes=5)).isoformat(),
                            "end": now.isoformat(),
                            "type": "AWAKE",
                        },
                    ],
                    "summary": {},
                }
            ),
        ),
    )
    tmp_db.commit()

    response = TestClient(app).get("/api/sleep")
    session = response.json()["sessions"][0]

    assert session["interruptions"] == {"count": 1, "duration_minutes": 10.0}


def test_sleep_handles_no_stages(tmp_db):
    now = datetime.now(TZ)
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (
            "no-stages",
            (now - timedelta(hours=8)).isoformat(),
            now.isoformat(),
            json.dumps({"type": "STAGES", "stages": [], "summary": {}}),
        ),
    )
    tmp_db.commit()

    response = TestClient(app).get("/api/sleep")
    session = response.json()["sessions"][0]

    assert session["time_to_bed"] is None
    assert session["time_in_bed_minutes"] is None
    assert session["interruptions"] == {"count": 0, "duration_minutes": 0.0}


def test_sleep_time_asleep_excludes_awake_so_in_bed_exceeds_asleep(tmp_db):
    # Regression (backlog C1): the 2026-11-27 night showed "409 min vs. 409
    # asleep" despite 1 interruption — "asleep" was the session span.
    start = datetime(2026, 11, 27, 0, 57, tzinfo=TZ)
    end = start + timedelta(minutes=409)
    stages = [
        {"start": start, "end": start + timedelta(minutes=4), "type": "AWAKE"},
        {"start": start + timedelta(minutes=4), "end": start + timedelta(minutes=200), "type": "LIGHT"},
        {"start": start + timedelta(minutes=200), "end": start + timedelta(minutes=205), "type": "AWAKE"},
        {"start": start + timedelta(minutes=205), "end": end - timedelta(minutes=1), "type": "DEEP"},
        {"start": end - timedelta(minutes=1), "end": end, "type": "AWAKE"},
    ]
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (
            "c1",
            start.isoformat(),
            end.isoformat(),
            json.dumps(
                {
                    "type": "STAGES",
                    "stages": [
                        {"start": s["start"].isoformat(), "end": s["end"].isoformat(), "type": s["type"]}
                        for s in stages
                    ],
                }
            ),
        ),
    )
    tmp_db.commit()

    session = TestClient(app).get("/api/sleep", params={"days": 365}).json()["sessions"][0]

    assert session["time_in_bed_minutes"] == 409.0
    assert session["asleep_minutes"] == 399.0  # 409 - (4 + 5 + 1) AWAKE
    assert session["time_in_bed_minutes"] > session["asleep_minutes"]


def test_sleep_night_is_attributed_to_wake_date(tmp_db):
    # FR-023 attribution rule: a night belongs to the morning you wake up,
    # so a 23:00 bedtime is keyed by the next day.
    wake = datetime.now(TZ).replace(hour=7, minute=0, second=0, microsecond=0)
    _insert_session(tmp_db, "pre-midnight", wake - timedelta(hours=8), wake)
    tmp_db.commit()

    session = TestClient(app).get("/api/sleep").json()["sessions"][0]

    assert session["night_date"] == wake.date().isoformat()
    assert session["start_time"][:10] != session["night_date"]
