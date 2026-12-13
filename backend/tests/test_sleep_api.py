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

    assert body["avg_asleep_minutes_7d"] == 420.0  # (480 + 360) / 2
    assert body["sleep_debt_minutes_7d"] == 120.0  # (480-480) + (480-360)


def test_sleep_handles_no_sessions(tmp_db):
    response = TestClient(app).get("/api/sleep")

    assert response.status_code == 200
    body = response.json()
    assert body["sessions"] == []
    assert body["avg_asleep_minutes_7d"] is None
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


# --- Backlog C8: missing nights are skipped, not counted as 0 ---------------

# The synced nights around 2026-11-29 (wake date -> (bedtime, wake), local).
# 2026-11-28 never synced; 2026-11-23 has a 57-min nap after the main sleep.
_C8_NIGHTS = {
    "c8-1122": ("2026-11-22T03:45", "2026-11-22T12:06"),  # 501
    "c8-1123": ("2026-11-23T02:53", "2026-11-23T08:28"),  # 335
    "c8-1123-nap": ("2026-11-23T10:11", "2026-11-23T11:08"),  # 57, nap
    "c8-1124": ("2026-11-24T01:32", "2026-11-24T07:06"),  # 334
    "c8-1125": ("2026-11-25T01:18", "2026-11-25T08:42"),  # 444
    "c8-1126": ("2026-11-26T02:09", "2026-11-26T07:53"),  # 344
    "c8-1127": ("2026-11-27T00:57", "2026-11-27T07:46"),  # 409
}


def _freeze_sleep_api_today(monkeypatch, today: str) -> None:
    import app.api.sleep as sleep_api

    monkeypatch.setattr(sleep_api, "today_str", lambda: today)
    monkeypatch.setattr(
        sleep_api,
        "cutoff_str",
        lambda days: (datetime.fromisoformat(today).date() - timedelta(days=days - 1)).isoformat(),
    )


def _insert_c8_nights(tmp_db, extra: dict | None = None) -> None:
    for sid, (start, end) in {**_C8_NIGHTS, **(extra or {})}.items():
        _insert_session(
            tmp_db, sid, datetime.fromisoformat(start).replace(tzinfo=TZ), datetime.fromisoformat(end).replace(tzinfo=TZ)
        )
    tmp_db.commit()


def test_sleep_7day_average_skips_missing_night_2026_11_28(tmp_db, monkeypatch):
    # Regression (backlog C8): on 2026-11-29 the unsynced night of 11-28 was
    # counted as 0 min, giving a 7-day average of 2,424 / 7 = 5h 46m.
    _freeze_sleep_api_today(monkeypatch, "2026-11-29")
    _insert_c8_nights(tmp_db)

    body = TestClient(app).get("/api/sleep", params={"days": 35}).json()

    main_sleeps = [501, 335, 334, 444, 344, 409]  # nap on 11-23 excluded
    assert body["nights_counted_7d"] == 6
    assert body["window_7d"] == {"start": "2026-11-22", "end": "2026-11-28", "nights": 7}
    assert body["avg_asleep_minutes_7d"] == round(sum(main_sleeps) / 6, 1)  # 394.5
    assert body["avg_asleep_minutes_7d"] != round(2424 / 7, 1)
    assert body["sleep_debt_minutes_7d"] == sum(480 - d for d in main_sleeps)  # 513
    assert body["nights_counted_28d"] == 6
    assert body["avg_asleep_minutes_28d"] == body["avg_asleep_minutes_7d"]
    # The session list itself still includes the nap.
    assert "c8-1123-nap" in [s["id"] for s in body["sessions"]]


def test_sleep_todays_unsynced_night_is_not_counted_missing(tmp_db, monkeypatch):
    # 11-28 synced, today's (11-29) night not yet: the window is the 7
    # completed nights 11-22..11-28, all present.
    _freeze_sleep_api_today(monkeypatch, "2026-11-29")
    _insert_c8_nights(tmp_db, {"c8-1128": ("2026-11-28T02:29", "2026-11-28T09:22")})  # 413

    body = TestClient(app).get("/api/sleep", params={"days": 35}).json()

    assert body["window_7d"]["end"] == "2026-11-28"
    assert body["nights_counted_7d"] == 7
    assert body["avg_asleep_minutes_7d"] == round((501 + 335 + 334 + 444 + 344 + 409 + 413) / 7, 1)


def test_sleep_window_includes_today_once_todays_night_syncs(tmp_db, monkeypatch):
    _freeze_sleep_api_today(monkeypatch, "2026-11-29")
    _insert_c8_nights(tmp_db, {"c8-1129": ("2026-11-29T00:00", "2026-11-29T08:00")})  # 480

    body = TestClient(app).get("/api/sleep", params={"days": 35}).json()

    assert body["window_7d"] == {"start": "2026-11-23", "end": "2026-11-29", "nights": 7}
    assert body["nights_counted_7d"] == 6  # 11-28 still missing; 11-22 rolled out
    assert body["avg_asleep_minutes_7d"] == round((335 + 334 + 444 + 344 + 409 + 480) / 6, 1)


def test_sleep_consistency_uses_main_sleep_only(tmp_db, monkeypatch):
    # A 10:11 nap start used to count as a "bedtime" in the 7-day stddev.
    _freeze_sleep_api_today(monkeypatch, "2026-11-29")
    _insert_c8_nights(tmp_db)
    with_nap = TestClient(app).get("/api/sleep", params={"days": 35}).json()

    tmp_db.execute("DELETE FROM sleep_sessions WHERE id = 'c8-1123-nap'")
    tmp_db.commit()
    without_nap = TestClient(app).get("/api/sleep", params={"days": 35}).json()

    assert with_nap["bedtime_consistency_stddev_minutes_7d"] == without_nap["bedtime_consistency_stddev_minutes_7d"]
    assert with_nap["wake_time_consistency_stddev_minutes_7d"] == without_nap["wake_time_consistency_stddev_minutes_7d"]


def test_sleep_aggregates_cover_28_nights_even_for_short_session_list(tmp_db, monkeypatch):
    _freeze_sleep_api_today(monkeypatch, "2026-11-29")
    _insert_c8_nights(tmp_db)

    body = TestClient(app).get("/api/sleep", params={"days": 3}).json()

    assert [s["id"] for s in body["sessions"]] == ["c8-1127"]  # list honours days=3
    assert body["nights_counted_7d"] == 6  # aggregates don't
    assert body["avg_asleep_minutes_7d"] == 394.5


def test_sleep_bedtime_consistency_across_midnight(tmp_db):
    now = datetime.now(TZ).replace(hour=7, minute=0, second=0, microsecond=0)
    # Bed at 23:30 on odd nights and 00:30 on even ones: ~30 min spread.
    for i in range(1, 7):
        wake = now - timedelta(days=i)
        start = (wake - timedelta(hours=7, minutes=30)) if i % 2 else (wake - timedelta(hours=6, minutes=30))
        _insert_session(tmp_db, f"n{i}", start, wake)
    tmp_db.commit()

    body = TestClient(app).get("/api/sleep").json()
    assert body["bedtime_consistency_stddev_minutes_7d"] < 60


def test_sleep_goal_uses_user_goal_else_config_default(tmp_db):
    now = datetime.now(TZ)
    _insert_session(tmp_db, "night-1", now - timedelta(hours=8), now)
    tmp_db.commit()
    client = TestClient(app)

    default = client.get("/api/sleep").json()
    assert default["goal_minutes_per_night"] == 480
    assert default["sleep_debt_minutes_7d"] == 0.0

    goal = client.post("/api/goals", json={"metric": "sleep_minutes_per_night", "target": 420}).json()
    effective = client.get("/api/sleep").json()
    assert effective["goal_minutes_per_night"] == 420
    assert effective["sleep_debt_minutes_7d"] == -60.0  # 420 - 480

    client.delete(f"/api/goals/{goal['id']}")
    assert client.get("/api/sleep").json()["goal_minutes_per_night"] == 480


def test_sleep_session_segments_are_ordered_and_merge_consecutive_same_stage(tmp_db):
    day = "2026-11-20"
    t = lambda h, m=0: f"{day}T{h:02d}:{m:02d}:00+07:00"  # noqa: E731
    stages = [
        {"start": t(1), "end": t(2), "type": "DEEP"},
        {"start": t(0), "end": t(1), "type": "LIGHT"},  # out of order on purpose
        {"start": t(2), "end": t(3), "type": "DEEP"},  # contiguous with the first DEEP: merges
        {"start": t(3, 30), "end": t(4), "type": "DEEP"},  # gap before it: stays separate
        {"start": t(4), "end": t(4), "type": "REM"},  # zero length: dropped
        {"start": t(4), "end": t(5), "type": "AWAKE"},
    ]
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        ("seg", t(0), t(5), json.dumps({"type": "STAGES", "stages": stages})),
    )
    tmp_db.commit()

    session = TestClient(app).get("/api/sleep?days=365").json()["sessions"][0]

    assert session["segments"] == [
        {"start": t(0), "end": t(1), "stage": "LIGHT"},
        {"start": t(1), "end": t(3), "stage": "DEEP"},
        {"start": t(3, 30), "end": t(4), "stage": "DEEP"},
        {"start": t(4), "end": t(5), "stage": "AWAKE"},
    ]


def test_sleep_session_without_stages_has_empty_segments(tmp_db):
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        ("bare", "2026-11-20T01:00:00+07:00", "2026-11-20T02:00:00+07:00", json.dumps({"type": "CLASSIC"})),
    )
    tmp_db.commit()
    session = TestClient(app).get("/api/sleep?days=365").json()["sessions"][0]
    assert session["segments"] == []


def _insert_broken_night(tmp_db, session_id: str, end: datetime) -> None:
    """8h in bed with a 90-minute AWAKE stretch in the middle: 6h30 asleep."""
    start = end - timedelta(hours=8)
    stages = [
        {"start": start.isoformat(), "end": (start + timedelta(hours=3)).isoformat(), "type": "LIGHT"},
        {"start": (start + timedelta(hours=3)).isoformat(), "end": (start + timedelta(hours=4, minutes=30)).isoformat(), "type": "AWAKE"},
        {"start": (start + timedelta(hours=4, minutes=30)).isoformat(), "end": end.isoformat(), "type": "DEEP"},
    ]
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (session_id, start.isoformat(), end.isoformat(), json.dumps({"type": "STAGES", "stages": stages})),
    )


def test_sleep_averages_and_debt_use_time_asleep_with_fallback(tmp_db):
    now = datetime.now(TZ)
    _insert_broken_night(tmp_db, "broken", now)  # 480 in bed, 390 asleep
    # A night with no stages falls back to time in bed (360).
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (
            "nostages",
            (now - timedelta(days=1, hours=6)).isoformat(),
            (now - timedelta(days=1)).isoformat(),
            json.dumps({"stages": []}),
        ),
    )
    tmp_db.commit()

    body = TestClient(app).get("/api/sleep").json()

    assert body["sessions"][0]["duration_minutes"] == 480.0
    assert body["sessions"][0]["asleep_minutes"] == 390.0
    assert body["avg_asleep_minutes_7d"] == 375.0  # (390 + 360) / 2
    assert "avg_duration_minutes_7d" not in body
    assert body["sleep_debt_minutes_7d"] == (480 - 390) + (480 - 360)


def _insert_hr_minutes(tmp_db, start: datetime, minutes: int, bpm: float = 60.0) -> None:
    for i in range(minutes):
        m = (start + timedelta(minutes=i)).strftime("%Y-%m-%dT%H:%M")
        tmp_db.execute(
            "INSERT INTO heart_rate_minutes (minute, min_bpm, avg_bpm, max_bpm, samples, sum_bpm, first_s, last_s) "
            "VALUES (?, ?, ?, ?, 1, ?, 0, 0)",
            (m, int(bpm), bpm + i, int(bpm) + 5, int(bpm)),
        )


def test_nap_gets_its_heart_rate_and_main_sleep_does_not(tmp_db):
    """RN-01 (naps): a nap carries its per-minute heart rate; the main sleep's stays None."""
    day = (datetime.now(TZ) - timedelta(days=2)).replace(hour=7, minute=0, second=0, microsecond=0)
    _insert_session(tmp_db, "night", day - timedelta(hours=8), day)
    nap_start = day.replace(hour=14, minute=10)
    _insert_session(tmp_db, "nap", nap_start, nap_start + timedelta(minutes=22))
    _insert_hr_minutes(tmp_db, nap_start - timedelta(minutes=5), 35)  # also covers minutes either side
    _insert_hr_minutes(tmp_db, day - timedelta(hours=1), 10)
    tmp_db.commit()

    sessions = {s["id"]: s for s in TestClient(app).get("/api/sleep").json()["sessions"]}

    assert sessions["night"]["heart_rate"] is None
    hr = sessions["nap"]["heart_rate"]
    assert len(hr) == 22
    assert hr[0][0] == nap_start.strftime("%Y-%m-%dT%H:%M")
    assert hr[0][1] == 65.0
    assert sessions["nap"]["hrv"] is None


def test_nap_without_heart_rate_gets_an_empty_list(tmp_db):
    day = (datetime.now(TZ) - timedelta(days=2)).replace(hour=7, minute=0, second=0, microsecond=0)
    _insert_session(tmp_db, "night", day - timedelta(hours=8), day)
    _insert_session(tmp_db, "nap", day.replace(hour=14), day.replace(hour=14, minute=30))
    tmp_db.commit()

    sessions = {s["id"]: s for s in TestClient(app).get("/api/sleep").json()["sessions"]}

    assert sessions["nap"]["heart_rate"] == []
