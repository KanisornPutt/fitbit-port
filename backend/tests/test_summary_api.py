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
    assert body["recovery"]["scale"]["centre"] == 70  # the UI reads the bands from here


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


def _insert_ended(tmp_db, sid: str, end: datetime, hours: float = 7) -> None:
    start = end - timedelta(hours=hours)
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (sid, start.isoformat(), end.isoformat(), json.dumps({"type": "STAGES", "stages": []})),
    )
    tmp_db.commit()


def test_summary_stale_session_is_offered_as_latest_not_last_night(tmp_db):
    # Regression (backlog C5): Today said "No sleep data synced yet." even
    # though a recent completed night was synced. It must still not be
    # called last night (see the stale-session test above), but it is
    # returned, dated, as the latest night.
    end = datetime.now(TZ) - timedelta(hours=42)
    _insert_ended(tmp_db, "two-nights-ago", end)

    body = TestClient(app).get("/api/summary").json()

    assert body["last_night_sleep"] is None
    assert body["latest_sleep"]["id"] == "two-nights-ago"
    assert body["latest_sleep"]["night_date"] == end.date().isoformat()


def test_summary_early_morning_counts_yesterday_mornings_wake_as_last_night(tmp_db):
    # At 1:30 AM tonight's sleep hasn't happened yet; the session that ended
    # ~18h ago is still "last night".
    _insert_ended(tmp_db, "recent", datetime.now(TZ) - timedelta(hours=18))

    body = TestClient(app).get("/api/summary").json()

    assert body["last_night_sleep"]["id"] == "recent"


def test_summary_no_recent_sleep_returns_neither(tmp_db):
    _insert_ended(tmp_db, "old", datetime.now(TZ) - timedelta(days=10))

    body = TestClient(app).get("/api/summary").json()

    assert body["last_night_sleep"] is None
    assert body["latest_sleep"] is None


def test_summary_exposes_the_same_anomaly_flags_as_vitals(tmp_db):
    # Regression (backlog C4): Today hard-coded a green "in range" dot for
    # RHR while Vitals flagged it. Both now read FR-013's flags.
    today = datetime.now(TZ).date()
    for i, value in enumerate([55.0, 56.0, 54.0, 55.0, 56.0, 54.0, 55.0]):
        tmp_db.execute(
            "INSERT INTO vitals_daily (date, metric, value) VALUES (?, 'resting_heart_rate_bpm', ?)",
            ((today - timedelta(days=20 - i)).isoformat(), value),
        )
    for offset, value in ((1, 70.0), (0, 71.0)):
        tmp_db.execute(
            "INSERT INTO vitals_daily (date, metric, value) VALUES (?, 'resting_heart_rate_bpm', ?)",
            ((today - timedelta(days=offset)).isoformat(), value),
        )
    tmp_db.commit()

    summary_flags = TestClient(app).get("/api/summary").json()["anomaly_flags"]
    vitals_flags = TestClient(app).get("/api/vitals").json()["anomaly_flags"]

    assert set(summary_flags) == {"resting_heart_rate_bpm", "heart_rate_variability_ms"}
    assert summary_flags["resting_heart_rate_bpm"]["flagged"] is True
    for metric, flag in summary_flags.items():
        assert flag == vitals_flags[metric]


def test_summary_sleep_entry_has_asleep_minutes_and_time_to_bed_like_api_sleep(tmp_db):
    today = today_str()
    yesterday = (datetime.now(TZ).date() - timedelta(days=1)).isoformat()
    start, mid, end = f"{yesterday}T22:00:00+07:00", f"{yesterday}T23:00:00+07:00", f"{today}T06:00:00+07:00"
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (
            "sleep-1",
            start,
            end,
            json.dumps(
                {
                    "type": "STAGES",
                    "stages": [
                        {"start": start, "end": mid, "type": "AWAKE"},
                        {"start": mid, "end": end, "type": "DEEP"},
                    ],
                }
            ),
        ),
    )
    tmp_db.commit()

    client = TestClient(app)
    night = client.get("/api/summary").json()["latest_sleep"]
    detail = next(s for s in client.get("/api/sleep").json()["sessions"] if s["id"] == "sleep-1")

    assert night["asleep_minutes"] == 420
    assert night["time_to_bed"] == start
    for key in ("asleep_minutes", "time_to_bed", "time_in_bed_minutes"):
        assert night[key] == detail[key]


def test_summary_sleep_entry_segments_match_api_sleep(tmp_db):
    today = today_str()
    yesterday = (datetime.now(TZ).date() - timedelta(days=1)).isoformat()
    a, b, c, d = (f"{yesterday}T22:00:00+07:00", f"{yesterday}T23:00:00+07:00", f"{yesterday}T23:30:00+07:00", f"{today}T06:00:00+07:00")
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (
            "sleep-seg",
            a,
            d,
            json.dumps(
                {
                    "type": "STAGES",
                    "stages": [
                        {"start": a, "end": b, "type": "LIGHT"},
                        {"start": b, "end": c, "type": "LIGHT"},
                        {"start": c, "end": d, "type": "DEEP"},
                    ],
                }
            ),
        ),
    )
    tmp_db.commit()

    client = TestClient(app)
    night = client.get("/api/summary").json()["latest_sleep"]
    detail = next(s for s in client.get("/api/sleep").json()["sessions"] if s["id"] == "sleep-seg")

    assert night["segments"] == [{"start": a, "end": c, "stage": "LIGHT"}, {"start": c, "end": d, "stage": "DEEP"}]
    assert night["segments"] == detail["segments"]


def _insert_span(tmp_db, sid: str, start: datetime, end: datetime, **flags) -> None:
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (sid, start.isoformat(), end.isoformat(), json.dumps({"type": "STAGES", "stages": [], **flags})),
    )
    tmp_db.commit()


def test_summary_an_afternoon_nap_is_not_last_night(tmp_db):
    # Regression: a 5 PM nap ended after the night's sleep, so "newest session" made the
    # Today card call a 22-minute nap last night. The night's longest session wins.
    day = (datetime.now(TZ) - timedelta(days=1)).replace(second=0, microsecond=0)
    at = lambda h, m: day.replace(hour=h, minute=m)
    _insert_span(tmp_db, "night", at(2, 28), at(8, 14), main_sleep=True)
    _insert_span(tmp_db, "nap", at(17, 4), at(17, 36))  # unflagged: still shorter

    body = TestClient(app).get("/api/summary").json()

    assert body["latest_sleep"]["id"] == "night"


def test_summary_a_flagged_nap_past_midnight_is_not_last_night(tmp_db):
    # A nap the API flags, ending on a later wake date than the last main sleep, is skipped.
    now = datetime.now(TZ)
    _insert_span(tmp_db, "night", now - timedelta(hours=17), now - timedelta(hours=10), main_sleep=True)
    _insert_span(tmp_db, "nap", now - timedelta(hours=1.5), now - timedelta(hours=1), nap=True)

    body = TestClient(app).get("/api/summary").json()

    assert body["last_night_sleep"]["id"] == "night"
