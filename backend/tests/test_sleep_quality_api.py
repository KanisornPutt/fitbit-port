"""R11-01/03/05/06: sync keeps short awakenings, sleep_nightly, /api/sleep quality, profile. Synthetic data only."""

import json
from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app import app_settings, retention
from app.api._queries import TZ
from app.health_api.client import HealthApiClient
from app.main import app
from app.metrics import sleep_nightly
from app.sync import body_measures, sleep_refetch, store

PARTS = [("AWAKE", 10), ("LIGHT", 150), ("DEEP", 80), ("REM", 100), ("AWAKE", 12), ("LIGHT", 60), ("REM", 40), ("AWAKE", 6)]
TODAY = datetime.now(TZ).date()


def put_night(conn, sid, days_ago, parts=PARTS, *, short=None, start_hour=23, hr=True):
    """A night waking `days_ago` days before today at ~07:00; optional overnight HR rows."""
    total = sum(m for _, m in parts)
    end = datetime(TODAY.year, TODAY.month, TODAY.day, 7, 0, tzinfo=TZ) - timedelta(days=days_ago)
    start = end - timedelta(minutes=total)
    t, stages = start, []
    for kind, mins in parts:
        stages.append({"start": t.isoformat(), "end": (t + timedelta(minutes=mins)).isoformat(), "type": kind})
        t += timedelta(minutes=mins)
    payload = {"type": "STAGES", "stages": stages, "summary": {}}
    if short is not None:
        payload["short_awakenings"] = short
    conn.execute("INSERT INTO sleep_sessions VALUES (?, ?, ?, ?)", (sid, start.isoformat(), end.isoformat(), json.dumps(payload)))
    if hr:
        for i in range(total):
            m = (start + timedelta(minutes=i)).strftime("%Y-%m-%dT%H:%M")
            conn.execute("INSERT OR REPLACE INTO heart_rate_minutes VALUES (?, 50, ?, 60, 3, 150, 1, 50, NULL)", (m, 70.0 if i < 40 else 52.0))
    return start, end


def seed_history(conn, n=14):
    for i in range(n):
        put_night(conn, f"n{i}", i, short=[])
        conn.execute("INSERT OR REPLACE INTO vitals_daily VALUES (?, 'heart_rate_variability_ms', ?)",
                     ((TODAY - timedelta(days=i)).isoformat(), 40.0 + i % 3))
    conn.commit()


def test_sleep_api_has_quality_on_main_nights_and_aliases(tmp_db):
    seed_history(tmp_db)
    # a nap the same morning, shorter than the main sleep
    nap_end = datetime(TODAY.year, TODAY.month, TODAY.day, 7, 0, tzinfo=TZ)
    nap_start = nap_end - timedelta(minutes=30)
    tmp_db.execute("INSERT INTO sleep_sessions VALUES ('nap', ?, ?, ?)", (nap_start.isoformat(), nap_end.isoformat(),
                   json.dumps({"type": "STAGES", "stages": [{"start": nap_start.isoformat(), "end": nap_end.isoformat(), "type": "LIGHT"}]})))
    tmp_db.commit()

    body = TestClient(app).get("/api/sleep").json()
    by_id = {s["id"]: s for s in body["sessions"]}
    q = by_id["n0"]["quality"]
    assert q["score"] is not None and q["band"] in ("Great", "Good", "Fair", "Low")
    assert len(q["parts"]) == 5 and len(q["measures"]) == 14
    assert by_id["nap"]["quality"] is None
    # latency 10 is not an awakening; one 12-min wake counts; interruptions alias keeps the old rule
    assert by_id["n0"]["full_awakenings"] == {"count": 1, "duration_minutes": 12.0}
    assert by_id["n0"]["interruptions"] == {"count": 2, "duration_minutes": 22.0}
    qs = body["quality_7d"]
    assert qs["nights_scored"] == 7 and qs["avg_score"] is not None
    assert qs["best"]["score"] >= qs["avg_score"] and set(qs["part_pct"]) == {"duration", "continuity", "restoration", "depth", "regularity"}
    assert qs["weakest_part"] in qs["part_pct"]
    sleeping_hr = next(m for m in q["measures"] if m["key"] == "sleeping_hr")
    assert sleeping_hr["value"] is not None and sleeping_hr["verdict"] in ("Good", "Fair", "Low")


def test_sleep_api_empty_week_has_empty_quality_7d(tmp_db):
    body = TestClient(app).get("/api/sleep").json()
    assert body["quality_7d"]["avg_score"] is None and body["quality_7d"]["nights_scored"] == 0


def test_summary_last_night_has_quality(tmp_db):
    seed_history(tmp_db)
    body = TestClient(app).get("/api/summary").json()
    assert body["last_night_sleep"]["quality"]["score"] is not None


def test_birth_date_changes_the_standards_used(tmp_db):
    seed_history(tmp_db, 3)
    c = TestClient(app)
    assert c.get("/api/sleep").json()["sessions"][0]["quality"]["age_group_source"] == "default"
    c.put("/api/profile", json={"birth_date": (TODAY.replace(year=TODAY.year - 70)).isoformat()})
    q = c.get("/api/sleep").json()["sessions"][0]["quality"]
    assert q["age_group"] == "older_adult" and q["age_group_source"] == "birth_date"


def test_sleep_nightly_filled_and_survives_freed_minutes(tmp_db):
    seed_history(tmp_db, 3)
    sessions = sleep_nightly.load_sessions(tmp_db)
    assert sleep_nightly.ensure_sleep_nightly(tmp_db, sessions) == 3
    assert sleep_nightly.ensure_sleep_nightly(tmp_db, sessions) == 0  # idempotent
    row = tmp_db.execute("SELECT sleep_hr, low5_bpm, sound_minutes, session_id FROM sleep_nightly WHERE session_id = 'n0'").fetchone()
    assert row[0] is not None and row[1] == 52.0 and row[2] > 0

    tmp_db.execute("DELETE FROM heart_rate_minutes")
    tmp_db.commit()
    q = TestClient(app).get("/api/sleep").json()["sessions"][0]["quality"]
    assert next(m for m in q["measures"] if m["key"] == "sleeping_hr")["value"] == pytest.approx(row[0])
    assert next(m for m in q["measures"] if m["key"] == "lowest_hr")["value"] == 52.0


def test_sleep_nightly_redone_when_the_session_changes(tmp_db):
    seed_history(tmp_db, 1)
    sleep_nightly.ensure_sleep_nightly(tmp_db, sleep_nightly.load_sessions(tmp_db))
    tmp_db.execute("UPDATE sleep_sessions SET id = 'replacement' WHERE id = 'n0'")
    tmp_db.commit()
    assert sleep_nightly.ensure_sleep_nightly(tmp_db, sleep_nightly.load_sessions(tmp_db)) == 1
    assert tmp_db.execute("SELECT session_id FROM sleep_nightly").fetchall() == [("replacement",)]


def test_retention_derive_saves_sleep_nightly_before_minutes_are_freed(tmp_db):
    seed_history(tmp_db, 5)
    assert tmp_db.execute("SELECT COUNT(*) FROM sleep_nightly").fetchone()[0] == 0
    retention.derive(tmp_db, TODAY.isoformat())
    tmp_db.commit()
    assert tmp_db.execute("SELECT COUNT(*) FROM sleep_nightly").fetchone()[0] == 5


def test_profile_get_put_and_validation(tmp_db):
    c = TestClient(app)
    p = c.get("/api/profile").json()
    assert p == {"birth_date": None, "age": None, "age_group": "adult", "age_group_source": "default", "height": None, "weight": None, "max_hr": None, "max_hr_estimate": None, "sex": None}
    app_settings.set_settings({"profile_height": json.dumps({"value": 178.0, "date": "2026-10-01"})})
    born = date(TODAY.year - 30, 1, 1)
    p = c.put("/api/profile", json={"birth_date": born.isoformat()}).json()
    assert p["birth_date"] == born.isoformat() and p["age"] in (29, 30) and p["age_group"] == "adult"
    assert p["age_group_source"] == "birth_date" and p["height"] == {"value": 178.0, "date": "2026-10-01"}
    assert c.get("/api/profile").json()["birth_date"] == born.isoformat()
    assert c.put("/api/profile", json={"birth_date": (TODAY + timedelta(days=1)).isoformat()}).status_code == 422
    assert c.put("/api/profile", json={"birth_date": "1800-01-01"}).status_code == 422
    assert c.put("/api/profile", json={"birth_date": "not a date"}).status_code == 422
    assert c.put("/api/profile", json={"birth_date": None}).json()["age_group_source"] == "default"


# -- sync ------------------------------------------------------------------------------------


def _api_point(short):
    return {
        "dataPointName": "users/me/dataTypes/sleep/dataPoints/abc",
        "sleep": {
            "interval": {"startTime": "2026-12-01T16:00:00Z", "endTime": "2026-12-01T23:00:00Z"},
            "type": "STAGES",
            "stages": [{"startTime": "2026-12-01T16:00:00Z", "endTime": "2026-12-01T23:00:00Z", "type": "LIGHT"}],
            "summary": {},
            "shortAwakenings": short,
            "metadata": {"mainSleep": True, "nap": False},
        },
    }


async def test_client_keeps_short_awakenings_and_metadata(client, monkeypatch):
    short = [{"startTime": "2026-12-01T18:00:00Z", "endTime": "2026-12-01T18:01:00Z", "type": "LIGHT"}]

    async def fake_list(self, data_type, filter_expr, *, reconcile=False):
        return [_api_point(short)]

    monkeypatch.setattr(HealthApiClient, "_list", fake_list)
    [rec] = await client.get_sleep_sessions(datetime(2026, 12, 1, tzinfo=TZ), datetime(2026, 12, 3, tzinfo=TZ))
    assert len(rec["short_awakenings"]) == 1 and set(rec["short_awakenings"][0]) == {"start", "end"}
    assert rec["main_sleep"] is True and rec["nap"] is False and "out_of_bed" not in rec


async def test_client_keeps_out_of_bed_only_when_present(client, monkeypatch):
    point = _api_point([])
    point["sleep"]["outOfBedSegments"] = [{"startTime": "2026-12-01T18:00:00Z", "endTime": "2026-12-01T18:05:00Z"}]

    async def fake_list(self, *a, **k):
        return [point]

    monkeypatch.setattr(HealthApiClient, "_list", fake_list)
    [rec] = await client.get_sleep_sessions(datetime(2026, 12, 1, tzinfo=TZ), datetime(2026, 12, 3, tzinfo=TZ))
    assert rec["short_awakenings"] == [] and len(rec["out_of_bed"]) == 1


def test_upsert_stores_the_new_payload_keys_only_when_given(tmp_db):
    base = {"id": "x", "start": datetime(2026, 12, 1, 23, tzinfo=TZ), "end": datetime(2026, 12, 2, 7, tzinfo=TZ), "type": "STAGES", "stages": [], "summary": {}}
    store.upsert_sleep_sessions(tmp_db, [base])
    assert "short_awakenings" not in json.loads(tmp_db.execute("SELECT payload_json FROM sleep_sessions").fetchone()[0])
    rec = dict(base, short_awakenings=[{"start": base["start"], "end": base["start"] + timedelta(minutes=1)}], main_sleep=True, nap=False)
    store.upsert_sleep_sessions(tmp_db, [rec])
    p = json.loads(tmp_db.execute("SELECT payload_json FROM sleep_sessions").fetchone()[0])
    assert len(p["short_awakenings"]) == 1 and p["main_sleep"] is True and p["nap"] is False


class FakeClient:
    def __init__(self):
        self.calls = []

    async def get_sleep_sessions(self, start, end):
        self.calls.append((start, end))
        return [{"id": "n0", "start": datetime(2026, 12, 1, 23, tzinfo=TZ), "end": datetime(2026, 12, 2, 7, tzinfo=TZ),
                 "type": "STAGES", "stages": [], "summary": {}, "short_awakenings": [], "main_sleep": True, "nap": False}]


async def test_refetch_runs_once_and_sets_the_flag(tmp_db):
    tmp_db.execute("INSERT INTO sleep_sessions VALUES ('n0', ?, ?, ?)", (datetime(2026, 12, 1, 23, tzinfo=TZ).isoformat(), datetime(2026, 12, 2, 7, tzinfo=TZ).isoformat(), json.dumps({"type": "STAGES", "stages": []})))
    tmp_db.commit()
    fake = FakeClient()
    assert await sleep_refetch.run_if_needed(fake) == 1
    assert app_settings.get_setting("sleep_refetch_done") == "1"
    assert "short_awakenings" in json.loads(tmp_db.execute("SELECT payload_json FROM sleep_sessions").fetchone()[0])
    n = len(fake.calls)
    assert await sleep_refetch.run_if_needed(fake) is None and len(fake.calls) == n


async def test_refetch_failure_leaves_the_flag_unset(tmp_db):
    tmp_db.execute("INSERT INTO sleep_sessions VALUES ('n0', ?, ?, '{}')", (datetime(2026, 12, 1, 23, tzinfo=TZ).isoformat(), datetime(2026, 12, 2, 7, tzinfo=TZ).isoformat()))
    tmp_db.commit()

    class Boom:
        async def get_sleep_sessions(self, *a):
            raise RuntimeError("api down")

    assert await sleep_refetch.run_if_needed(Boom()) is None
    assert app_settings.get_setting("sleep_refetch_done") is None


async def test_refetch_with_nothing_stored_just_sets_the_flag(tmp_db):
    assert await sleep_refetch.refetch(FakeClient()) == 0
    assert app_settings.get_setting("sleep_refetch_done") == "1"


async def test_body_measures_stored_once_a_day(tmp_db):
    class C:
        n = 0

        async def get_latest_body_measure(self, kind):
            C.n += 1
            return {"value": 178.0 if kind == "height" else 80.5, "date": "2026-10-01"}

    await body_measures.sync_body_measures(C(), today="2026-12-12")
    assert json.loads(app_settings.get_setting("profile_height")) == {"value": 178.0, "date": "2026-10-01"}
    assert json.loads(app_settings.get_setting("profile_weight"))["value"] == 80.5
    await body_measures.sync_body_measures(C(), today="2026-12-12")
    assert C.n == 2  # not asked again the same day
    await body_measures.sync_body_measures(C(), today="2026-12-13")
    assert C.n == 4


async def test_client_latest_body_measure_picks_newest(client, monkeypatch):
    async def fake_list(self, data_type, filter_expr, **k):
        return [
            {"weight": {"weightGrams": 81000, "sampleTime": {"physicalTime": "2026-10-01T08:00:00Z"}}},
            {"weight": {"weightGrams": 80500, "sampleTime": {"physicalTime": "2026-11-01T08:00:00Z"}}},
        ]

    monkeypatch.setattr(HealthApiClient, "_list", fake_list)
    assert await client.get_latest_body_measure("weight") == {"value": 80.5, "date": "2026-11-01"}


def test_profile_max_hr_validation_estimate_and_partial_update(tmp_db):
    c = TestClient(app)
    born = TODAY.replace(year=TODAY.year - 40)
    c.put("/api/profile", json={"birth_date": born.isoformat()})
    p = c.get("/api/profile").json()
    assert p["max_hr"] is None and p["max_hr_estimate"] == 180  # 208 - 0.7 x 40
    for bad in (119, 231, 0, "abc", 150.5):
        assert c.put("/api/profile", json={"birth_date": born.isoformat(), "max_hr": bad}).status_code == 422
    p = c.put("/api/profile", json={"birth_date": born.isoformat(), "max_hr": 195}).json()
    assert p["max_hr"] == 195 and p["max_hr_estimate"] == 180
    assert c.put("/api/profile", json={"birth_date": born.isoformat(), "max_hr": 120}).json()["max_hr"] == 120
    # A body without max_hr leaves it alone; with null it clears it.
    c.put("/api/profile", json={"birth_date": born.isoformat(), "max_hr": 195})
    assert c.put("/api/profile", json={"birth_date": born.isoformat()}).json()["max_hr"] == 195
    assert c.put("/api/profile", json={"birth_date": born.isoformat(), "max_hr": None}).json()["max_hr"] is None
