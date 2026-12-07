import json
from datetime import datetime, time, timedelta

from fastapi.testclient import TestClient

from app.api._queries import TZ
from app.main import app
from app.sync import store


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


def _insert_steps(conn, start: datetime, count: int, source: str = "FITBIT", minutes: int = 1) -> None:
    conn.execute(
        "INSERT INTO steps_intervals (start_time, end_time, source, count) VALUES (?, ?, ?, ?)",
        (start.isoformat(), (start + timedelta(minutes=minutes)).isoformat(), source, count),
    )


def _insert_hr(conn, ts: datetime, bpm: int) -> None:
    store.upsert_heart_rate(conn, [{"timestamp": ts, "bpm": bpm, "motion_context": None}])


def test_trends_sedentary_minutes_count_only_worn_still_awake_minutes(tmp_db):
    # Regression (backlog C2): sedentary used to be "every awake minute not in
    # an active zone", so a 19k-step day still scored ~980 minutes.
    day = datetime.now(TZ).date() - timedelta(days=2)
    tmp_db.execute(
        "INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)",
        (day.isoformat(), json.dumps({"steps": 1000})),
    )
    tmp_db.execute(
        "INSERT INTO vitals_daily (date, metric, value) VALUES (?, 'heart_rate_zone_moderate_min_bpm', 115)",
        (day.isoformat(),),
    )
    wake = datetime.combine(day, time(7, 0), tzinfo=TZ)
    _insert_sleep(tmp_db, "night", wake - timedelta(hours=8), wake)
    # 06:00-06:59 asleep but worn: never sedentary.
    for i in range(60):
        _insert_hr(tmp_db, wake - timedelta(minutes=60 - i), 55)
    # 09:00-09:59 desk hour: 0-5 steps/min, HR present -> 60 sedentary.
    nine = datetime.combine(day, time(9, 0), tzinfo=TZ)
    for i in range(60):
        _insert_steps(tmp_db, nine + timedelta(minutes=i), i % 6)
        _insert_hr(tmp_db, nine + timedelta(minutes=i), 70)
    # 10:00-10:29 walk: 100 steps/min -> moving.
    ten = nine + timedelta(hours=1)
    for i in range(30):
        _insert_steps(tmp_db, ten + timedelta(minutes=i), 100)
    # 11:00-11:19 stationary bike: zero steps but HR in the moderate zone.
    eleven = nine + timedelta(hours=2)
    for i in range(20):
        _insert_steps(tmp_db, eleven + timedelta(minutes=i), 0)
        _insert_hr(tmp_db, eleven + timedelta(minutes=i), 130)
    # Everything else has no data at all (not worn) -> not counted.
    tmp_db.commit()

    body = TestClient(app).get("/api/trends", params={"metric": "sedentary_minutes"}).json()

    assert body["points"] == [{"date": day.isoformat(), "value": 60}]


def test_trends_sedentary_minutes_unknown_without_intraday_steps_or_sleep(tmp_db):
    # No intraday steps (synced before steps_intervals existed) or no sleep
    # session: omitted rather than guessed.
    no_steps = datetime.now(TZ).date() - timedelta(days=1)
    no_sleep = datetime.now(TZ).date() - timedelta(days=3)
    for d in (no_steps, no_sleep):
        tmp_db.execute(
            "INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)",
            (d.isoformat(), json.dumps({"steps": 5000})),
        )
    wake = datetime.combine(no_steps, time(7, 0), tzinfo=TZ)
    _insert_sleep(tmp_db, "night", wake - timedelta(hours=8), wake)
    _insert_steps(tmp_db, datetime.combine(no_sleep, time(9, 0), tzinfo=TZ), 0)
    tmp_db.commit()

    body = TestClient(app).get("/api/trends", params={"metric": "sedentary_minutes"}).json()

    assert body["points"] == []


def test_sedentary_today_counts_only_elapsed_minutes(tmp_db):
    from app.api._queries import _sedentary_by_date

    day = datetime(2026, 11, 29, tzinfo=TZ).date()
    _insert_sleep(tmp_db, "night", datetime(2026, 11, 29, 0, 0, tzinfo=TZ), datetime(2026, 11, 29, 7, 0, tzinfo=TZ))
    start = datetime(2026, 11, 29, 9, 0, tzinfo=TZ)
    for i in range(120):  # 09:00-10:59, all still
        _insert_steps(tmp_db, start + timedelta(minutes=i), 0)
    tmp_db.commit()

    now = datetime(2026, 11, 29, 10, 0, tzinfo=TZ)
    assert _sedentary_by_date(tmp_db, day.isoformat(), now)["2026-11-29"] == 60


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
