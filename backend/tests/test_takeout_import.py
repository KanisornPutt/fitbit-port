"""Takeout import (RT-02..RT-04, RT-07): account check, mapping and cleaning, database wins,
minute cutoff, re-run, stop and resume, safety backup. Temp databases and invented values only."""

import json

import pytest

from app import app_settings, maintenance
from app.config import settings
from app.sync.takeout import account, job, plan
from app.sync.takeout import mapping as m
from app.sync.takeout.reader import Export
from tests.test_takeout_reader import FIXTURE, make_zip

NIGHT_OLD = "1000000000000000001"  # superseded version of the night below
NIGHT_NEW = "1000000000000000002"
NIGHT_2 = "1000000000000000003"
WALK = "2000000000000000001"
GYM = "2000000000000000002"


@pytest.fixture
def zip_path(tmp_path):
    return str(make_zip(tmp_path / "takeout.zip"))


@pytest.fixture
def conn(tmp_db):
    return tmp_db


def run_import(paths):
    job._stop.clear()
    return job._import_blocking(paths if isinstance(paths, list) else [paths])


def one(conn, sql, *args):
    return conn.execute(sql, args).fetchone()


def summary(conn, day):
    row = one(conn, "SELECT payload_json FROM daily_summary WHERE date = ?", day)
    return json.loads(row[0]) if row else None


def snapshot(conn) -> dict:
    tables = ("daily_summary", "steps_intervals", "distance_intervals", "active_energy_intervals", "azm_intervals",
              "heart_rate_minutes", "hrv_samples", "vitals_daily", "sleep_sessions", "workouts", "sleep_nightly",
              "daily_derived", "app_settings")
    return {t: sorted(map(tuple, conn.execute(f"SELECT * FROM {t}"))) for t in tables}


# -- mapping and cleaning ---------------------------------------------------------------------


def test_import_into_an_empty_database(conn, zip_path):
    run_import(zip_path)
    # steps: watch only (phone minutes ignored); a 23:30 UTC row counts on the next local day
    assert [summary(conn, d)["steps"] for d in ("2026-11-10", "2026-11-11", "2026-11-12")] == [150, 40, 70]
    assert one(conn, "SELECT start_time, end_time, source, count FROM steps_intervals WHERE count = 40") == (
        "2026-11-11T06:30:00+07:00", "2026-11-11T06:30:59+07:00", "FITBIT", 40)
    s10 = summary(conn, "2026-11-10")
    assert s10["distance_mm"] == 12500  # metres -> mm, phone distance skipped
    assert s10["active_energy_kcal"] == 3.5  # phone energy skipped
    assert s10["total_calories_kcal"] == 2.5  # another app's calories skipped
    assert s10["active_zone_minutes_by_zone"] == {"FAT_BURN": 1, "CARDIO": 2}
    assert s10["time_in_heart_rate_zone_minutes"] == {"LIGHT": 3.0, "MODERATE": 1.0}
    # heart rate: two readings in one minute are averaged; the phone reading is ignored
    assert one(conn, "SELECT min_bpm, avg_bpm, max_bpm, samples FROM heart_rate_minutes WHERE minute = ?",
               "2026-11-10T10:00") == (60, 65.0, 70, 2)
    assert one(conn, "SELECT avg_bpm FROM heart_rate_minutes WHERE minute = ?", "2026-11-10T10:01") == (80.0,)
    assert one(conn, "SELECT COUNT(*) FROM heart_rate_minutes")[0] == 2
    assert one(conn, "SELECT time, rmssd_ms FROM hrv_samples") == ("2026-11-11T03:00:00+07:00", 45.5)
    vitals = dict(conn.execute("SELECT metric, value FROM vitals_daily WHERE date = '2026-11-10'").fetchall())
    assert vitals == {
        "resting_heart_rate_bpm": 58, "heart_rate_variability_ms": 40.5, "oxygen_saturation_avg_pct": 96.5,
        "respiratory_rate_breaths_per_min": 14.5, "skin_temp_nightly_celsius": 33.1, "skin_temp_baseline_celsius": 33.0,
    }


def test_superseded_sleep_versions_keep_only_the_newest(conn, zip_path):
    run_import(zip_path)
    ids = {r[0] for r in conn.execute("SELECT id FROM sleep_sessions")}
    assert ids == {NIGHT_NEW, NIGHT_2}
    start, end, payload = one(conn, "SELECT start_time, end_time, payload_json FROM sleep_sessions WHERE id = ?", NIGHT_NEW)
    assert (start, end) == ("2026-11-09T22:50:00+07:00", "2026-11-10T07:10:00+07:00")
    p = json.loads(payload)
    assert set(p) == {"type", "stages", "summary", "main_sleep", "nap"}  # as the API's payload, minus fields the export lacks
    assert p["main_sleep"] is True and p["nap"] is False
    assert p["type"] == "STAGES"
    assert [s["type"] for s in p["stages"]] == ["LIGHT", "DEEP", "REM"]
    assert p["stages"][0] == {"start": "2026-11-09T22:50:00+07:00", "end": "2026-11-10T01:00:00+07:00", "type": "LIGHT"}
    assert p["summary"] == {"minutesInSleepPeriod": "500", "minutesAsleep": "450", "minutesAwake": "50",
                            "minutesToFallAsleep": "5", "minutesAfterWakeup": "0"}


def test_workouts_have_the_api_shape(conn, zip_path):
    run_import(zip_path)
    start, end, payload = one(conn, "SELECT start_time, end_time, payload_json FROM workouts WHERE id = ?", WALK)
    assert (start, end) == ("2026-11-10T17:00:00+07:00", "2026-11-10T17:30:00+07:00")
    assert json.loads(payload) == {
        "exercise_type": "WALKING", "display_name": "Outdoor Walk",
        "metrics_summary": {"caloriesKcal": 120.0, "distanceMillimeters": 2500000.0, "steps": "3000"},
    }
    assert json.loads(one(conn, "SELECT payload_json FROM workouts WHERE id = ?", GYM)[0])["exercise_type"] == "STRENGTH_TRAINING"


def test_the_pages_can_read_what_was_imported(conn, zip_path):
    from fastapi.testclient import TestClient

    from app.main import app

    run_import(zip_path)
    client = TestClient(app)
    sleep = client.get("/api/sleep?days=365").json()
    assert {s["id"] for s in sleep["sessions"]} == {NIGHT_NEW, NIGHT_2}
    assert len(client.get("/api/trends/workouts?days=365").json()["workouts"]) == 2


# -- database wins ------------------------------------------------------------------------------


def test_the_database_wins(conn, zip_path):
    stored_sleep = json.dumps({"type": "STAGES", "stages": [], "summary": {"minutesAsleep": "1"}})
    conn.execute("INSERT INTO daily_summary (date, payload_json) VALUES ('2026-11-10', ?)",
                 (json.dumps({"steps": 999, "distance_mm": 1, "total_calories_kcal": 5.0}),))
    conn.execute("INSERT INTO vitals_daily (date, metric, value) VALUES ('2026-11-10', 'resting_heart_rate_bpm', 50)")
    conn.execute("INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
                 (NIGHT_2, "2026-11-10T23:00:00+07:00", "2026-11-11T06:00:00+07:00", stored_sleep))
    conn.execute("INSERT INTO workouts (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
                 (GYM, "2026-11-11T17:00:00+07:00", "2026-11-11T18:00:00+07:00", json.dumps({"exercise_type": "X"})))
    conn.execute("INSERT INTO heart_rate_minutes VALUES ('2026-11-10T10:00', 1, 2.0, 3, 1, 2, 0, 60, NULL)")
    conn.commit()
    run_import(zip_path)
    s10 = summary(conn, "2026-11-10")
    assert (s10["steps"], s10["distance_mm"], s10["total_calories_kcal"]) == (999, 1, 5.0)
    assert one(conn, "SELECT COUNT(*) FROM steps_intervals WHERE start_time < '2026-11-11'")[0] == 0  # day left whole
    assert summary(conn, "2026-11-11")["steps"] == 40  # a day with no total is filled
    assert one(conn, "SELECT value FROM vitals_daily WHERE metric = 'resting_heart_rate_bpm'")[0] == 50
    assert one(conn, "SELECT payload_json FROM sleep_sessions WHERE id = ?", NIGHT_2)[0] == stored_sleep
    assert one(conn, "SELECT payload_json FROM workouts WHERE id = ?", GYM)[0] == json.dumps({"exercise_type": "X"})
    assert one(conn, "SELECT avg_bpm FROM heart_rate_minutes WHERE minute = '2026-11-10T10:00'")[0] == 2.0
    assert one(conn, "SELECT avg_bpm FROM heart_rate_minutes WHERE minute = '2026-11-10T10:01'")[0] == 80.0  # a missing minute is added
    assert {r[0] for r in conn.execute("SELECT id FROM workouts")} == {WALK, GYM}


def test_a_stored_sleep_wins_over_its_whole_group(conn, zip_path):
    conn.execute("INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES ('mine', ?, ?, '{}')",
                 ("2026-11-09T23:00:00+07:00", "2026-11-10T06:00:00+07:00"))
    conn.commit()
    run_import(zip_path)
    assert {r[0] for r in conn.execute("SELECT id FROM sleep_sessions")} == {"mine", NIGHT_2}


def test_importing_twice_changes_nothing(conn, zip_path):
    run_import(zip_path)
    first = snapshot(conn)
    assert job.check([zip_path])["nothing_new"] is True
    run_import(zip_path)
    assert snapshot(conn) == first


def test_preview_counts_what_is_new_and_writes_nothing(conn, zip_path):
    before = snapshot(conn)
    out = job.check([zip_path])
    assert snapshot(conn) == before
    assert out["account"]["result"] == "ask" and out["nothing_new"] is False
    by = {t["type"]: t for t in out["types"]}
    assert (by["steps"]["first"], by["steps"]["last"], by["steps"]["new_days"]) == ("2026-11-10", "2026-11-12", 3)
    assert by["sleep"]["new_items"] == 2 and by["workouts"]["new_items"] == 2
    assert by["heart_rate"]["new_items"] == 2
    assert out["files"] == plan.count_files(Export([zip_path], m.TYPE_FOLDERS))
    assert job._lines(out["types"])[0] == "3 days of steps"


# -- the minute-detail cutoff -----------------------------------------------------------------


def test_days_before_the_cutoff_get_totals_only(conn, zip_path):
    app_settings.set_settings({"minute_detail_cutoff": "2026-11-11"})
    run_import(zip_path)
    assert summary(conn, "2026-11-10")["steps"] == 150  # total built from the export's minutes ...
    assert one(conn, "SELECT COUNT(*) FROM steps_intervals WHERE start_time < '2026-11-11'")[0] == 0  # ... minutes dropped
    assert one(conn, "SELECT COUNT(*) FROM active_energy_intervals WHERE start_time < '2026-11-11'")[0] == 0
    assert summary(conn, "2026-11-11") is None  # the cutoff day itself is left alone
    assert summary(conn, "2026-11-12")["steps"] == 70
    assert one(conn, "SELECT COUNT(*) FROM steps_intervals")[0] == 1
    assert one(conn, "SELECT COUNT(*) FROM heart_rate_minutes")[0] == 0  # heart-rate minutes before it are skipped
    again = snapshot(conn)
    run_import(zip_path)
    assert snapshot(conn) == again


# -- stop and resume ---------------------------------------------------------------------------


def test_stop_then_resume_finishes_the_job(conn, zip_path, tmp_path):
    ticks = []
    real = job._on_file

    def stop_after_three(key):
        ticks.append(key)
        if len(ticks) == 3:
            job._stop.set()
        real(key)

    job._stop.clear()
    job_on_file = job._on_file
    try:
        job._on_file = stop_after_three
        with pytest.raises(plan.Stopped):
            job._import_blocking([zip_path])
    finally:
        job._on_file = job_on_file
    assert job._result and job._result["lines"], "what was added before Stop is reported"
    assert one(conn, "SELECT COUNT(*) FROM daily_summary")[0] >= 1
    assert one(conn, "SELECT COUNT(*) FROM sleep_sessions")[0] == 0  # not reached yet
    run_import(zip_path)
    partial_then_done = snapshot(conn)
    assert job.check([zip_path])["nothing_new"] is True
    conn.execute("DELETE FROM sleep_nightly")  # derived on read: ignore for comparison
    other = tmp_path / "fresh.db"
    from app.db import session as db_session

    db_session.DB_PATH = other
    db_session.init_db()
    run_import(zip_path)
    with db_session.get_connection() as fresh:
        assert snapshot(fresh)["daily_summary"] == partial_then_done["daily_summary"]
        assert snapshot(fresh)["sleep_sessions"] == partial_then_done["sleep_sessions"]


def test_stop_when_nothing_runs():
    assert job.stop() == "idle"


# -- the whole job: pause, safety backup, status ------------------------------------------------


@pytest.fixture
def folders(tmp_path, monkeypatch):
    (tmp_path / "bk").mkdir()
    monkeypatch.setattr(settings, "backup_dir", tmp_path / "bk")
    monkeypatch.setattr(settings, "sync_enabled", True)
    return tmp_path / "bk"


async def test_the_job_backs_up_first_and_pauses_writes(conn, zip_path, folders, monkeypatch):
    paused_during: list[bool] = []
    real = job._import_blocking

    def spy(paths):
        paused_during.append(maintenance.is_busy())
        return real(paths)

    monkeypatch.setattr(job, "_import_blocking", spy)
    job.start([zip_path])
    assert job.is_running() and job.status()["status"] == "running"
    await job._task
    st = job.status()
    assert (st["status"], st["running"], st["fraction"]) == ("done", False, 1.0)
    assert paused_during == [True] and not maintenance.is_busy()
    assert list(folders.glob("fitbit-before-import-*.db.gz")), "the safety backup was written"
    assert "3 days of steps" in st["last_result"]["lines"]
    assert one(conn, "SELECT COUNT(*) FROM daily_summary")[0] == 3


async def test_if_the_backup_fails_nothing_is_imported(conn, zip_path, folders, monkeypatch):
    def broken():
        raise OSError("disk full")

    monkeypatch.setattr(job, "_make_backup", broken)
    job.start([zip_path])
    await job._task
    st = job.status()
    assert st["status"] == "failed" and "safety backup failed" in st["error"] and "nothing was imported" in st["error"]
    assert snapshot(conn)["daily_summary"] == [] and one(conn, "SELECT COUNT(*) FROM steps_intervals")[0] == 0
    assert not maintenance.is_busy()


async def test_a_second_start_is_refused_while_running(conn, zip_path, folders):
    job.start([zip_path])
    with pytest.raises(job.AlreadyRunning):
        job.start([zip_path])
    await job._task


async def test_a_format_change_fails_clearly(conn, tmp_path, folders):
    import shutil

    root = tmp_path / "x"
    shutil.copytree(FIXTURE, root)
    f = next((root / "Takeout/Google Health/Physical Activity_GoogleData/Distance").glob("*.csv"))
    f.write_text(f.read_text().replace("distance,data source", "meters,data source", 1))
    job.start([str(root)])
    await job._task
    st = job.status()
    assert st["status"] == "failed" and "format changed" in st["error"]


# -- the account check, every branch -----------------------------------------------------------


def _check(conn, zip_path):
    with Export([zip_path], m.TYPE_FOLDERS) as ex:
        return account.check_account(ex, conn)


def test_account_id_match_and_mismatch(conn, zip_path):
    app_settings.set_settings({app_settings.ACCOUNT_LEGACY_KEY: "TESTID01"})
    assert _check(conn, zip_path) == {"result": "match", "how": "id"}
    app_settings.set_settings({app_settings.ACCOUNT_LEGACY_KEY: "SOMEONEELSE"})
    out = _check(conn, zip_path)
    assert (out["result"], out["how"]) == ("refused", "id")
    assert "different Google account" in out["message"] and "wipe" in out["message"].lower()


def _store_sleep(conn, sid, start, end):
    conn.execute("INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, '{}')", (sid, start, end))


def test_account_shared_ids_match(conn, zip_path):
    _store_sleep(conn, NIGHT_OLD, "2026-11-09T23:00:00+07:00", "2026-11-10T07:00:00+07:00")
    _store_sleep(conn, NIGHT_NEW, "2026-11-09T22:50:00+07:00", "2026-11-10T07:10:00+07:00")
    _store_sleep(conn, NIGHT_2, "2026-11-10T23:00:00+07:00", "2026-11-11T06:00:00+07:00")
    for wid, s in ((WALK, "2026-11-10T17:00:00+07:00"), (GYM, "2026-11-11T17:00:00+07:00")):
        conn.execute("INSERT INTO workouts (id, start_time, end_time, payload_json) VALUES (?, ?, ?, '{}')", (wid, s, s))
    conn.commit()
    # 5 stored records overlap the export in time, all with the export's IDs; workouts here are
    # zero-length, so they overlap only if inside an export workout: use a start inside each.
    out = _check(conn, zip_path)
    assert out["how"] in ("shared_ids", "nothing_to_compare")  # workouts need real overlap, see next test
    conn.execute("UPDATE workouts SET start_time = CASE id WHEN ? THEN '2026-11-10T17:10:00+07:00' ELSE '2026-11-11T17:10:00+07:00' END,"
                 " end_time = CASE id WHEN ? THEN '2026-11-10T17:20:00+07:00' ELSE '2026-11-11T17:20:00+07:00' END", (WALK, WALK))
    conn.commit()
    assert _check(conn, zip_path) == {"result": "match", "how": "shared_ids"}


def test_account_overlap_without_one_shared_id_is_refused(conn, zip_path):
    _store_sleep(conn, "not-in-export", "2026-11-09T23:00:00+07:00", "2026-11-10T07:00:00+07:00")
    conn.commit()
    out = _check(conn, zip_path)
    assert (out["result"], out["how"]) == ("refused", "shared_ids")


def test_account_by_daily_steps(conn, zip_path, monkeypatch):
    monkeypatch.setattr(account, "MIN_SHARED_DAYS", 2)
    for day, steps in (("2026-11-10", 152), ("2026-11-11", 39)):  # within 5% of 150 and 40
        conn.execute("INSERT INTO daily_summary (date, payload_json) VALUES (?, ?)", (day, json.dumps({"steps": steps})))
    conn.commit()
    assert _check(conn, zip_path) == {"result": "match", "how": "steps"}
    conn.execute("UPDATE daily_summary SET payload_json = ?", (json.dumps({"steps": 9000}),))
    conn.commit()
    out = _check(conn, zip_path)
    assert (out["result"], out["how"]) == ("refused", "steps")


def test_account_nothing_to_compare_asks_once(conn, zip_path):
    out = _check(conn, zip_path)
    assert (out["result"], out["how"]) == ("ask", "nothing_to_compare")
    assert "account connected now" in out["message"]
    # too few shared days to judge by steps: also asks
    conn.execute("INSERT INTO daily_summary (date, payload_json) VALUES ('2026-11-10', ?)", (json.dumps({"steps": 150}),))
    conn.commit()
    assert _check(conn, zip_path)["result"] == "ask"


def test_no_profile_and_no_saved_id_falls_back_to_the_data(conn, tmp_path):
    z = make_zip(tmp_path / "noprofile.zip", skip=("User Profile",))
    app_settings.set_settings({app_settings.ACCOUNT_LEGACY_KEY: "TESTID01"})
    assert _check(conn, str(z))["how"] == "nothing_to_compare"


def test_imported_sleeps_get_main_sleep_and_nap_flags(conn, zip_path):
    # The export has no flags; the longest sleep ending on a date is that night's main sleep.
    run_import(zip_path)
    import json as _json

    rows = [(r[0], _json.loads(r[1])) for r in conn.execute("SELECT end_time, payload_json FROM sleep_sessions")]
    assert rows and all("main_sleep" in p and "nap" in p for _, p in rows)
    mains = [end[:10] for end, p in rows if p["main_sleep"]]
    assert len(mains) == len(set(mains))  # at most one main sleep per night
    assert all(p["nap"] is (not p["main_sleep"]) for _, p in rows)


def test_an_imported_shorter_sleep_next_to_a_stored_night_is_a_nap(conn, zip_path):
    import json as _json

    conn.execute("INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES ('mine', ?, ?, '{}')",
                 ("2026-11-09T12:00:00+07:00", "2026-11-10T11:59:00+07:00"))
    conn.commit()
    run_import(zip_path)
    for end, p in conn.execute("SELECT end_time, payload_json FROM sleep_sessions WHERE id != 'mine'"):
        if end[:10] == "2026-11-10":
            assert _json.loads(p)["nap"] is True


def test_a_workout_overlapping_a_stored_one_is_skipped(conn, zip_path):
    # The API can return the same session under another ID (seen with manual logs on the real export).
    conn.execute("INSERT INTO workouts (id, start_time, end_time, payload_json) VALUES ('api-walk', ?, ?, '{}')",
                 ("2026-11-10T16:55:00+07:00", "2026-11-10T17:20:00+07:00"))
    conn.commit()
    run_import(zip_path)
    ids = {r[0] for r in conn.execute("SELECT id FROM workouts")}
    assert "api-walk" in ids and WALK not in ids
    assert GYM in ids


def test_unconfirmed_auto_detected_workouts_are_skipped(tmp_path):
    import csv as _csv
    import io as _io

    from app.sync.takeout import plan as _plan
    from app.sync.takeout.reader import Export as _Export

    src = next(FIXTURE.rglob("UserExercises_*.csv"))
    rows = list(_csv.DictReader(_io.StringIO(src.read_text())))
    assert rows
    rows[0]["autodetected_confirmed"] = "false"
    out = _io.StringIO()
    w = _csv.DictWriter(out, fieldnames=list(rows[0].keys()))
    w.writeheader()
    w.writerows(rows)
    import zipfile as _zip

    z = tmp_path / "t.zip"
    with _zip.ZipFile(z, "w") as zf:
        zf.writestr(src.relative_to(FIXTURE).as_posix(), out.getvalue())
    with job._open([str(z)]) as ex:
        got = {r["id"] for r in _plan.read_exercises(ex)}
    assert rows[0]["exercise_id"] not in got and len(got) == len(rows) - 1
