import json
import shutil
import sqlite3
import zipfile
from datetime import datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.sync import store
from app.sync import takeout
from app.sync.takeout import importer
from app.sync.takeout.parsers import LOCAL_TZ, parse_ts
from app.sync.takeout.source import classify

FIXTURE = Path(__file__).parent / "fixtures" / "takeout"


@pytest.fixture(autouse=True)
def _idle(monkeypatch):
    monkeypatch.setattr(importer, "_running", False)


@pytest.fixture
def folder(tmp_path) -> Path:
    dest = tmp_path / "export"
    shutil.copytree(FIXTURE, dest)
    return dest


@pytest.fixture
def zipped(tmp_path) -> Path:
    path = tmp_path / "takeout-001.zip"
    with zipfile.ZipFile(path, "w") as z:
        for f in FIXTURE.rglob("*"):
            if f.is_file():
                z.write(f, f.relative_to(FIXTURE).as_posix())
    return path


def q(conn, sql, *a):
    return conn.execute(sql, a).fetchall()


def by_type(conn_unused=None) -> dict:
    return {t["type"]: t for t in takeout.progress()["types"]}


def test_classify_names():
    assert classify("Takeout/Fitbit/Global Export Data/sleep-2024-03-01.json") == "sleep"
    assert classify("Takeout/Fitbit/Global Export Data/heart_rate-2024-03-01.json") is None
    assert classify("Takeout/Fitbit/Global Export Data/mystery.json") is False
    assert classify("Takeout/archive_browser.html") == ""
    assert classify("Takeout/Fitbit/Active Zone Minutes (AZM)/Active Zone Minutes - 2024-03-01.csv") == "active-zone-minutes"


def test_timestamp_conventions():
    # US-format time series are UTC; naive ISO is local; Z is converted. App tz is UTC+7.
    assert parse_ts("03/01/24 17:30:00") == datetime(2024, 3, 2, 0, 30, tzinfo=LOCAL_TZ)
    assert parse_ts("2024-03-01T23:10:00.000") == datetime(2024, 3, 1, 23, 10, tzinfo=LOCAL_TZ)
    assert parse_ts("2024-03-01T09:00:00Z") == datetime(2024, 3, 1, 16, 0, tzinfo=LOCAL_TZ)


def test_import_folder_maps_every_type(tmp_db, folder):
    takeout.run_import(folder)
    # sleep: stages payload, id prefix, summary
    row = q(tmp_db, "SELECT id, start_time, end_time, payload_json FROM sleep_sessions WHERE id = 'takeout-1001'")[0]
    payload = json.loads(row[3])
    assert row[1].startswith("2024-03-01T23:10:00+07:00") and row[2].startswith("2024-03-02T06:40")
    assert [s["type"] for s in payload["stages"]] == ["AWAKE", "LIGHT", "DEEP", "REM"]
    assert payload["summary"]["minutesAsleep"] == "420" and payload["type"] == "STAGES"
    classic = json.loads(q(tmp_db, "SELECT payload_json FROM sleep_sessions WHERE id = 'takeout-1003'")[0][0])
    assert [s["type"] for s in classic["stages"]] == ["ASLEEP", "AWAKE"] and classic["type"] == "CLASSIC"
    # steps: the 17:30Z minute lands on the next local day; zero minute not stored
    assert q(tmp_db, "SELECT date, json_extract(payload_json,'$.steps') FROM daily_summary WHERE json_extract(payload_json,'$.steps') IS NOT NULL ORDER BY date") == [
        ("2024-03-01", 30), ("2024-03-02", 5)]
    assert q(tmp_db, "SELECT COUNT(*) FROM steps_intervals")[0][0] == 3
    # distance: cm x 10 = mm
    assert q(tmp_db, "SELECT json_extract(payload_json,'$.distance_mm') FROM daily_summary WHERE date='2024-03-01'") == [(20000,)]
    # calories merged across two files for local day 03-02 (1.25 + 2.0)
    assert q(tmp_db, "SELECT date, json_extract(payload_json,'$.total_calories_kcal') FROM daily_summary WHERE json_extract(payload_json,'$.total_calories_kcal') IS NOT NULL ORDER BY date") == [
        ("2024-03-01", 1.5), ("2024-03-02", 3.25)]
    vit = dict(((d, m), v) for d, m, v in q(tmp_db, "SELECT date, metric, value FROM vitals_daily"))
    assert vit[("2024-03-01", "resting_heart_rate_bpm")] == 61.5
    assert ("2024-03-02", "resting_heart_rate_bpm") not in vit  # 0 = no reading
    assert vit[("2024-03-03", "resting_heart_rate_bpm")] == 59.0
    assert vit[("2024-03-01", "heart_rate_variability_ms")] == 42.5
    assert vit[("2024-03-02", "oxygen_saturation_avg_pct")] == 95.0
    assert vit[("2024-03-02", "respiratory_rate_breaths_per_min")] == 14.8
    assert vit[("2024-03-02", "skin_temp_nightly_celsius")] == 34.1  # keyed by sleep_end date
    # azm: Z times converted (09:00Z = 16:00 local; 18:00Z = 01:00 next day)
    azm = json.loads(q(tmp_db, "SELECT payload_json FROM daily_summary WHERE date='2024-03-01'")[0][0])["active_zone_minutes_by_zone"]
    assert azm == {"FAT_BURN": 1, "CARDIO": 2}
    assert json.loads(q(tmp_db, "SELECT payload_json FROM daily_summary WHERE date='2024-03-02'")[0][0])["active_zone_minutes_by_zone"] == {"FAT_BURN": 3}
    # workout
    w = q(tmp_db, "SELECT id, start_time, end_time, payload_json FROM workouts")[0]
    wp = json.loads(w[3])
    assert w[0] == "takeout-2001" and w[2].startswith("2024-03-03T07:30")
    assert wp["exercise_type"] == "RUN"
    assert wp["metrics_summary"]["distanceMillimeters"] == 5_000_000
    assert wp["metrics_summary"]["caloriesKcal"] == 300


def test_zip_matches_folder(tmp_db, zipped, folder):
    takeout.run_import(zipped)
    from_zip = _snapshot(tmp_db)
    assert len(from_zip["sleep_sessions"]) == 3
    for table in from_zip:
        tmp_db.execute(f"DELETE FROM {table}")
    tmp_db.execute("DELETE FROM takeout_imported_dates")
    tmp_db.commit()
    takeout.run_import(folder)  # different path: starts fresh
    assert _snapshot(tmp_db) == from_zip


def test_folder_of_zip_parts(tmp_db, zipped, tmp_path):
    parent = tmp_path / "downloads"
    parent.mkdir()
    shutil.copy(zipped, parent / "takeout-001.zip")
    takeout.run_import(parent)
    assert q(tmp_db, "SELECT COUNT(*) FROM sleep_sessions")[0][0] == 3


def test_progress_reports_per_type_and_unknown_files(tmp_db, folder):
    assert takeout.progress()["status"] == "idle"
    takeout.run_import(folder)
    p = takeout.progress()
    assert p["status"] == "done" and p["path"] == str(folder.resolve())
    assert any(f.endswith("profile.json") for f in p["unknown_files"]) and p["unknown_count"] == 1
    t = by_type()
    assert t["sleep"]["status"] == "done" and t["sleep"]["rows_imported"] == 3
    assert (t["sleep"]["first_date"], t["sleep"]["last_date"]) == ("2024-03-02", "2024-03-07")
    assert t["sleep"]["skipped_existing"] == 0
    assert t["steps"]["rows_imported"] == 3 and t["resting-heart-rate"]["rows_imported"] == 2


def test_api_data_wins_and_is_counted_as_skipped(tmp_db, folder):
    tz = LOCAL_TZ
    # API already has: a night ending 2024-03-05, steps on 03-01, HRV 03-01, a workout on 03-03.
    store.upsert_sleep_sessions(tmp_db, [{"id": "api-1", "start": datetime(2024, 3, 4, 22, 0, tzinfo=tz),
        "end": datetime(2024, 3, 5, 6, 30, tzinfo=tz), "type": "STAGES",
        "stages": [{"start": datetime(2024, 3, 4, 22, 0, tzinfo=tz), "end": datetime(2024, 3, 5, 6, 30, tzinfo=tz), "type": "LIGHT"}],
        "summary": {}}])
    store.upsert_steps(tmp_db, [{"start": datetime(2024, 3, 1, 12, 0, tzinfo=tz), "end": datetime(2024, 3, 1, 12, 1, tzinfo=tz),
                                 "source": "FITBIT", "count": 99}])
    store.upsert_daily_heart_rate_variability(tmp_db, [{"date": datetime(2024, 3, 1).date(), "milliseconds": 77.0}])
    store.upsert_workouts(tmp_db, [{"id": "api-w", "start": datetime(2024, 3, 3, 9, 0, tzinfo=tz),
        "end": datetime(2024, 3, 3, 10, 0, tzinfo=tz), "exercise_type": "WALKING", "display_name": "Walk", "metrics_summary": {}}])
    tmp_db.commit()
    takeout.run_import(folder)
    assert q(tmp_db, "SELECT COUNT(*) FROM sleep_sessions WHERE id = 'takeout-1002'")[0][0] == 0
    assert q(tmp_db, "SELECT COUNT(*) FROM sleep_sessions")[0][0] == 3  # api-1 + 1001 + 1003
    assert q(tmp_db, "SELECT value FROM vitals_daily WHERE date='2024-03-01' AND metric='heart_rate_variability_ms'") == [(77.0,)]
    assert q(tmp_db, "SELECT json_extract(payload_json,'$.steps') FROM daily_summary WHERE date='2024-03-01'") == [(99,)]
    assert q(tmp_db, "SELECT COUNT(*) FROM workouts")[0][0] == 1
    t = by_type()
    assert t["sleep"]["skipped_existing"] == 1 and t["sleep"]["rows_imported"] == 2
    assert t["heart-rate-variability"]["skipped_existing"] == 1 and t["heart-rate-variability"]["rows_imported"] == 1
    assert t["steps"]["skipped_existing"] == 2 and t["steps"]["rows_imported"] == 1
    assert t["workouts"]["skipped_existing"] == 1 and t["workouts"]["rows_imported"] == 0


def _snapshot(conn):
    out = {}
    for table in ("sleep_sessions", "workouts", "daily_summary", "vitals_daily", "steps_intervals",
                  "azm_intervals", "distance_intervals"):
        out[table] = conn.execute(f"SELECT * FROM {table} ORDER BY 1, 2").fetchall()
    return out


def test_rerun_is_idempotent_and_keeps_its_own_rows(tmp_db, folder):
    takeout.run_import(folder)
    first, prog = _snapshot(tmp_db), by_type()
    takeout.run_import(folder)  # resumes: everything already done
    assert _snapshot(tmp_db) == first and by_type() == prog
    takeout.run_import(folder, restart=True)  # full re-run: its own rows must not count as the API's
    assert _snapshot(tmp_db) == first
    t = by_type()
    assert t["steps"]["skipped_existing"] == 0 and t["sleep"]["skipped_existing"] == 0
    assert t["sleep"]["rows_imported"] == 3


def test_resume_skips_finished_files_and_retries_failed(tmp_db, folder):
    bad = folder / "Takeout/Fitbit/Global Export Data/sleep-2024-04-01.json"
    bad.write_text("{not json")
    takeout.run_import(folder)
    t = by_type()
    assert t["sleep"]["status"] == "done" and t["sleep"]["rows_imported"] == 3
    assert any("sleep-2024-04-01.json" in e for e in t["sleep"]["errors"])
    assert t["sleep"]["files_done"] == 1 and t["sleep"]["files_total"] == 2
    # fix the file: the next run imports only it
    bad.write_text(json.dumps([{"logId": 3001, "startTime": "2024-04-01T23:00:00.000", "endTime": "2024-04-02T06:00:00.000",
        "levels": {"data": [{"dateTime": "2024-04-01T23:00:00.000", "level": "light", "seconds": 600}]}}]))
    takeout.run_import(folder)
    t = by_type()
    assert t["sleep"]["rows_imported"] == 4 and t["sleep"]["files_done"] == 2


def test_interrupted_run_reads_as_failed_then_resumes(tmp_db, folder, monkeypatch):
    real = importer._import_type

    def boom(source, kind, entries):
        if kind == "resting-heart-rate":
            raise RuntimeError("disk on fire")
        return real(source, kind, entries)

    monkeypatch.setattr(importer, "_import_type", boom)
    takeout.run_import(folder)
    t = by_type()
    assert t["resting-heart-rate"]["status"] == "failed" and t["sleep"]["status"] == "done"
    assert takeout.progress()["status"] == "failed"
    monkeypatch.setattr(importer, "_import_type", real)
    takeout.run_import(folder)
    assert by_type()["resting-heart-rate"]["status"] == "done"
    assert takeout.progress()["status"] == "done"


def test_unreadable_rows_are_counted_not_fatal(tmp_db, folder):
    f = folder / "Takeout/Fitbit/Heart Rate Variability/Daily Heart Rate Variability Summary - 2024-03-01.csv"
    f.write_text("timestamp,rmssd\n2024-03-01T00:00:00,42.5\nnot-a-date,12\n2024-03-02T00:00:00,abc\n")
    takeout.run_import(folder)
    t = by_type()["heart-rate-variability"]
    assert t["status"] == "done" and t["rows_imported"] == 1
    assert any("2 entries could not be read" in e for e in t["errors"])


def test_validate_path(tmp_path, folder, zipped):
    with pytest.raises(takeout.TakeoutError, match="Enter the path"):
        takeout.validate_path("  ")
    with pytest.raises(takeout.TakeoutError, match="full path"):
        takeout.validate_path("relative/dir")
    with pytest.raises(takeout.TakeoutError, match="Nothing was found"):
        takeout.validate_path(str(tmp_path / "nope.zip"))
    txt = tmp_path / "x.txt"
    txt.write_text("hi")
    with pytest.raises(takeout.TakeoutError, match="not a .zip"):
        takeout.validate_path(str(txt))
    assert takeout.validate_path(str(folder)) == folder.resolve()
    assert takeout.validate_path(str(zipped)) == zipped.resolve()


def test_non_fitbit_export_is_refused(tmp_db, tmp_path):
    other = tmp_path / "photos"
    other.mkdir()
    (other / "cat.json").write_text("{}")
    with pytest.raises(takeout.TakeoutError, match="does not look like a Fitbit export"):
        takeout.run_import(other)


def test_zip_with_path_traversal_entries_ignored(tmp_db, tmp_path):
    z = tmp_path / "evil.zip"
    with zipfile.ZipFile(z, "w") as zf:
        zf.writestr("../sleep-2024-03-01.json", "[]")
        zf.writestr("Takeout/Fitbit/Global Export Data/steps-2024-03-01.json", "[]")
    takeout.run_import(z)
    assert by_type()["sleep"]["status"] == "absent"


# --- API -------------------------------------------------------------------------------


def test_api_endpoints(tmp_db, folder):
    client = TestClient(app)
    assert client.get("/api/takeout/import").json()["status"] == "idle"
    r = client.post("/api/takeout/import", json={"path": "/definitely/not/here"})
    assert r.status_code == 400 and "Nothing was found" in r.json()["detail"]
    assert client.post("/api/takeout/import", json={"path": ""}).status_code == 400
    r = client.post("/api/takeout/import", json={"path": str(folder)})
    assert r.status_code == 202
    # TestClient runs the app's loop only per request; finish the work deterministically.
    importer._running = False
    takeout.run_import(folder)
    body = client.get("/api/takeout/import").json()
    assert body["status"] == "done" and len(body["types"]) == 11
    assert {"type", "status", "rows_imported", "skipped_existing", "first_date", "last_date", "errors"} <= set(body["types"][0])


def test_api_refuses_second_start_while_running(tmp_db, folder, monkeypatch):
    monkeypatch.setattr(importer, "_running", True)
    r = TestClient(app).post("/api/takeout/import", json={"path": str(folder)})
    assert r.status_code == 409


def test_takeout_endpoints_are_off_in_demo_mode(monkeypatch):
    from fastapi.testclient import TestClient

    from app.config import settings
    from app.main import app

    monkeypatch.setattr(settings, "sync_enabled", False)
    client = TestClient(app)
    assert client.get("/api/takeout/import").status_code == 404
    assert client.post("/api/takeout/import", json={"path": "/tmp/x"}).status_code == 404
