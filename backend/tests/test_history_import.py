"""R8.2-02: fetch only the gap between the look-back start and the oldest stored day."""

import asyncio
from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app import app_settings, retention
from app.api import sync as sync_router
from app.config import settings
from app.main import app
from app.sync import history_import as hi
from app.sync import store, worker

TODAY = date(2026, 12, 10)
SEED_DAY = date(2026, 9, 1)  # oldest stored day
LOOKBACK_TARGET = date(2026, 7, 13)  # TODAY - 150


BACKUPS: list[int] = []


def _workout(day: date, wid: str) -> dict:
    start = datetime(day.year, day.month, day.day, 10, 0, tzinfo=hi.LOCAL_TZ)
    return {"id": wid, "start": start, "end": start + timedelta(hours=1),
            "exercise_type": "RUN", "display_name": "Run", "metrics_summary": {}}


def _step(day: date, hour: int, count: int, source="FITBIT") -> dict:
    start = datetime(day.year, day.month, day.day, hour, 0, tzinfo=hi.LOCAL_TZ)
    return {"start": start, "end": start + timedelta(minutes=1), "count": count, "source": source}


class FakeClient:
    """One workout / one heart-rate bucket / one step record per day in each requested window."""

    def __init__(self, fail_on=None, fail_heart_rate=False, earliest=None, probe_fails=False):
        self.calls: list[tuple[datetime, datetime]] = []
        self.hr_calls: list[tuple[datetime, datetime]] = []
        self.step_calls: list[tuple[datetime, datetime]] = []
        self.step_rollup_calls: list[tuple[datetime, datetime]] = []
        self.fail_on = fail_on
        self.fail_heart_rate = fail_heart_rate
        self.earliest = earliest
        self.probe_fails = probe_fails

    async def get_earliest_data_date(self, today):
        if self.probe_fails:
            raise RuntimeError("probe down")
        return self.earliest

    async def get_workouts(self, start, end):
        if self.fail_on is not None and len(self.calls) == self.fail_on:
            self.calls.append((start, end))
            raise RuntimeError("boom")
        self.calls.append((start, end))
        out, d = [], start.date()
        while d < end.date():
            out.append(_workout(d, f"w-{d.isoformat()}"))
            d += timedelta(days=1)
        return out

    async def get_heart_rate_rollup(self, start, end):
        if self.fail_heart_rate:
            raise RuntimeError("hr down")
        self.hr_calls.append((start, end))
        out, d = [], start.date()
        while d < end.date():
            t = datetime(d.year, d.month, d.day, 12, 0, tzinfo=hi.LOCAL_TZ)
            out.append({"start": t, "end": t + timedelta(minutes=1), "min": 60, "avg": 65.5, "max": 70, "samples": None})
            d += timedelta(days=1)
        return out

    async def get_steps(self, start, end):
        self.step_calls.append((start, end))
        out, d = [], start.date()
        while d < end.date():
            out.append(_step(d, 9, 20))
            d += timedelta(days=1)
        return out

    async def get_steps_rollup(self, start, end):
        self.step_rollup_calls.append((start, end))
        out, d = [], start.date()
        while d < end.date():
            out.append(_step(d, 9, 20))
            d += timedelta(days=1)
        return out


@pytest.fixture
def setup(tmp_db, monkeypatch):
    jobs = [j for j in worker.JOBS if j.data_type in {"workouts", "heart-rate"}]
    monkeypatch.setattr(hi, "JOBS", jobs)
    monkeypatch.setattr(hi, "EARLIEST_AVAILABLE", {})
    monkeypatch.setattr(hi, "_today", lambda: TODAY)
    monkeypatch.setattr(settings, "sync_chunk_days", 7)
    monkeypatch.setattr(hi, "_running", False)
    for name in ("_last_result", "_last_outcome", "_last_error"):
        monkeypatch.setattr(hi, name, None)
    monkeypatch.setattr(hi, "_task", None)
    monkeypatch.setattr(hi, "_last_outcome", None)
    monkeypatch.setattr(hi, "_last_error", None)
    monkeypatch.setattr(hi, "_make_backup", lambda: BACKUPS.append(1))
    BACKUPS.clear()
    store.upsert_workouts(tmp_db, [_workout(SEED_DAY, "seed")])
    store.upsert_heart_rate(tmp_db, [{"timestamp": datetime(2026, 9, 1, 8, 0, tzinfo=hi.LOCAL_TZ), "bpm": 70, "motion_context": None}])
    worker._set_cursor(tmp_db, "workouts", datetime(2026, 12, 5, tzinfo=hi.LOCAL_TZ))
    tmp_db.commit()
    app_settings.set_lookback_days(150)
    return tmp_db


def _state(conn, dt):
    return conn.execute(
        "SELECT status, oldest_fetched, earliest_available, error, days_fetched, range_start, range_end, note"
        " FROM history_import_state WHERE data_type = ?", (dt,)
    ).fetchone()


async def test_only_the_gap_is_fetched_newest_chunk_first(setup):
    client = FakeClient()
    results = await hi.run_import(client)

    assert {r["data_type"]: r["status"] for r in results} == {"workouts": "done", "heart-rate": "done"}
    # [target, oldest stored day + 1): first chunk ends the day after the earliest stored record.
    assert client.calls[0][1].date() == date(2026, 9, 2)
    assert client.calls[-1][0].date() == LOOKBACK_TARGET
    assert all(e - s <= timedelta(days=7) for s, e in client.calls)
    assert client.calls == client.hr_calls  # heart rate goes through rollUp on the same windows
    days = (SEED_DAY - LOOKBACK_TARGET).days + 1
    status, oldest, floor, error, fetched, rs, re_, note = _state(setup, "workouts")
    assert (status, oldest, floor, error, note) == ("done", LOOKBACK_TARGET.isoformat(), LOOKBACK_TARGET.isoformat(), None, None)
    assert fetched == days and rs == LOOKBACK_TARGET.isoformat() and re_ == SEED_DAY.isoformat()
    # sync cursor untouched; a backup was made once, before fetching
    assert worker._get_cursor(setup, "workouts") == datetime(2026, 12, 5, tzinfo=hi.LOCAL_TZ)
    assert worker._get_cursor(setup, "heart-rate") is None
    assert BACKUPS == [1]


async def test_lowering_the_look_back_fetches_nothing_and_deletes_nothing(setup):
    app_settings.set_lookback_days(30)
    client = FakeClient()
    await hi.run_import(client)
    assert client.calls == [] and client.hr_calls == []
    assert BACKUPS == []  # no gap, no backup
    assert _state(setup, "workouts")[0] == "done"
    assert setup.execute("SELECT COUNT(*) FROM workouts").fetchone()[0] == 1


async def test_raising_after_done_resumes_from_the_cursor(setup):
    await hi.run_import(FakeClient())
    app_settings.set_lookback_days(200)  # target 2026-05-24
    assert hi.progress()["types"][0]["status"] == "pending"  # done before, gap again

    client = FakeClient()
    await hi.run_import(client)
    assert client.calls[0][1].date() == LOOKBACK_TARGET  # starts at the old cursor, not at the oldest row
    assert client.calls[-1][0].date() == TODAY - timedelta(days=200)
    status, oldest, *_ = _state(setup, "workouts")
    assert (status, oldest) == ("done", (TODAY - timedelta(days=200)).isoformat())
    # counters restart for the new run: only the newly fetched days
    assert _state(setup, "workouts")[4] == (LOOKBACK_TARGET - (TODAY - timedelta(days=200))).days


async def test_resume_after_failure_continues_from_last_chunk(setup):
    results = await hi.run_import(FakeClient(fail_on=2))
    assert {r["data_type"]: r["status"] for r in results}["workouts"] == "failed"
    status, oldest, _, error, *_ = _state(setup, "workouts")
    assert (status, error) == ("failed", "boom")
    assert oldest == "2026-08-19"
    assert hi.progress()["status"] == "failed"

    second = FakeClient()
    await hi.run_import(second)
    assert (second.calls[0][0].date(), second.calls[0][1].date()) == (date(2026, 8, 12), date(2026, 8, 19))
    assert _state(setup, "workouts")[0] == "done"
    # the days fetched before the failure still count
    assert _state(setup, "workouts")[4] == (SEED_DAY - LOOKBACK_TARGET).days + 1


async def test_rerun_is_idempotent(setup):
    await hi.run_import(FakeClient())
    before = setup.execute("SELECT id, start_time FROM workouts ORDER BY id").fetchall()
    again = FakeClient()
    await hi.run_import(again)
    assert again.calls == []
    setup.execute("DELETE FROM history_import_state")
    setup.commit()
    await hi.run_import(FakeClient())
    assert setup.execute("SELECT id, start_time FROM workouts ORDER BY id").fetchall() == before


async def test_one_failing_type_does_not_stop_the_others(setup):
    results = await hi.run_import(FakeClient(fail_heart_rate=True))
    by_type = {r["data_type"]: r for r in results}
    assert by_type["heart-rate"]["status"] == "failed" and by_type["workouts"]["status"] == "done"


async def test_account_earliest_date_is_a_floor_and_is_cached(setup):
    floor = date(2026, 8, 20)
    client = FakeClient(earliest=floor)
    await hi.run_import(client)
    assert client.calls[-1][0].date() == floor
    assert app_settings.get_setting(hi.EARLIEST_KEY) == floor.isoformat()
    assert hi.progress()["earliest_data_date"] == floor.isoformat()
    assert {t["floor"] for t in hi.progress()["types"]} == {floor.isoformat()}

    # a failing probe keeps the cached value
    await hi.refresh_earliest(FakeClient(probe_fails=True))
    assert app_settings.get_setting(hi.EARLIEST_KEY) == floor.isoformat()


async def test_type_with_nothing_older_is_done_with_zero(setup):
    class Empty(FakeClient):
        async def get_heart_rate_rollup(self, start, end):
            return []

    await hi.run_import(Empty())
    status, *_rest, days, rs, re_, note = _state(setup, "heart-rate")
    assert (status, days, rs, re_, note) == ("done", 0, None, None, "none older on Google")
    body = hi.progress()
    result = body["last_result"]
    assert not any("heart rate" in line for line in result["lines"])  # only what was added
    assert any(line.startswith("51 days of workouts") for line in result["lines"])
    assert result["from"] == LOOKBACK_TARGET.isoformat() and result["to"] == SEED_DAY.isoformat()
    assert body["last_fetch"]["target"] == LOOKBACK_TARGET.isoformat()
    assert body["last_fetch"]["outcome"] == "done" and body["last_fetch"]["finished_at"]
    # The "what was added" lines are not saved: a restart (fresh module state) forgets them,
    # while the last fetch's target stays.
    hi._last_result = None
    after = hi.progress()
    assert after["last_result"] is None and after["last_fetch"]["target"] == LOOKBACK_TARGET.isoformat()
    assert after["data_from"]["daily"] == LOOKBACK_TARGET.isoformat()


async def test_stop_leaves_state_resumable(setup):
    started = asyncio.Event()

    class Slow(FakeClient):
        async def get_workouts(self, start, end):
            if len(self.calls) == 1:
                started.set()
                await asyncio.sleep(30)
            return await super().get_workouts(start, end)

    hi.start(lambda: Slow())
    await started.wait()
    assert hi.is_running() and hi.stop() == "stopping"
    await asyncio.sleep(0)
    await hi._task  # cancelled, with the type left stopped
    assert not hi.is_running()
    status, oldest, *_ = _state(setup, "workouts")
    assert status == "stopped" and oldest == "2026-08-26"
    assert hi.progress()["status"] == "stopped"
    assert hi.stop() == "idle"

    resumed = FakeClient()
    await hi.run_import(resumed)
    assert resumed.calls[0][1].date() == date(2026, 8, 26)
    assert _state(setup, "workouts")[0] == "done"
    assert hi.progress()["status"] == "done"


def test_gap_fetch_uses_the_sync_write_lock():
    assert hi._WRITE_LOCK is worker._WRITE_LOCK


async def test_minute_detail_cutoff_days_keep_totals_only(tmp_db, monkeypatch):
    monkeypatch.setattr(hi, "JOBS", [j for j in worker.JOBS if j.data_type == "steps"])
    monkeypatch.setattr(hi, "EARLIEST_AVAILABLE", {})
    monkeypatch.setattr(hi, "_today", lambda: TODAY)
    monkeypatch.setattr(hi, "_make_backup", lambda: None)
    monkeypatch.setattr(settings, "sync_chunk_days", 30)
    monkeypatch.setattr(hi, "_running", False)
    cutoff = date(2026, 8, 1)
    retention._set(tmp_db, retention.CUTOFF_KEY, cutoff.isoformat())
    # July 20 already has a daily total (kept as is); everything else older has none.
    store._daily_summary_patch(tmp_db, {"2026-07-20": {"steps": 999}})
    store.upsert_steps(tmp_db, [_step(date(2026, 9, 1), 9, 5)])
    tmp_db.commit()
    app_settings.set_lookback_days(150)

    client = FakeClient()
    await hi.run_import(client)

    rows = {r[0][:10] for r in tmp_db.execute("SELECT start_time FROM steps_intervals")}
    assert all(d > cutoff.isoformat() for d in rows)  # no minute rows at or before the cutoff
    assert tmp_db.execute("SELECT 1 FROM steps_intervals WHERE start_time < ?", ("2026-08-02",)).fetchone() is None
    totals = dict(tmp_db.execute("SELECT date, json_extract(payload_json, '$.steps') FROM daily_summary"))
    assert totals["2026-07-20"] == 999  # never rewritten
    assert totals["2026-07-25"] == 20  # old day without a total: kept as a daily total only
    assert "2026-08-01" not in totals  # the cutoff day itself is skipped
    assert totals["2026-08-05"] == 20
    assert client.step_calls == [] and client.step_rollup_calls  # steps go through rollUp


# -- API --------------------------------------------------------------------------------------


def test_get_history_shape(setup):
    body = TestClient(app).get("/sync/history").json()
    assert body["lookback_days"] == 150 and body["start_date"] == LOOKBACK_TARGET.isoformat()
    assert body["earliest_data_date"] is None and body["running"] is False and body["status"] == "idle"
    assert body["progress"] == {"done_types": 0, "total_types": 2, "fraction": 0.0}
    assert [t["data_type"] for t in body["types"]] == ["workouts", "heart-rate"]
    assert set(body["types"][0]) == {"data_type", "status", "oldest_fetched", "floor", "days_fetched", "error"}
    assert body["last_result"] is None and body["last_fetch"] is None
    assert set(body["data_from"]) == {"minute", "daily"}


def test_put_lookback_validates_and_returns_the_new_state(setup):
    c = TestClient(app)
    for bad in (0, -5, 3651):
        assert c.put("/sync/history/lookback", json={"days": bad}).status_code == 422
    assert app_settings.get_lookback_days() == 150
    body = c.put("/sync/history/lookback", json={"days": 365}).json()
    assert body["lookback_days"] == 365 and body["start_date"] == (TODAY - timedelta(days=365)).isoformat()
    assert c.put("/sync/history/lookback", json={"days": 3650}).status_code == 200


def test_default_lookback_is_the_config_value(tmp_db):
    assert app_settings.get_lookback_days() == settings.sync_backfill_days == 90


def test_post_fetch_409s(setup, monkeypatch):
    monkeypatch.setattr(hi, "_running", True)
    assert TestClient(app).post("/sync/history/fetch").status_code == 409
    monkeypatch.setattr(hi, "_running", False)

    def no_auth():
        raise RuntimeError("Not authenticated")

    monkeypatch.setattr(hi, "HealthApiClient", no_auth)
    assert TestClient(app).post("/sync/history/fetch").status_code == 409
    assert hi.is_running() is False


def test_stop_when_idle(setup):
    assert TestClient(app).post("/sync/history/stop").json() == {"status": "idle"}


async def test_post_starts_background_task_then_get_reports_progress(setup, monkeypatch):
    started, release = asyncio.Event(), asyncio.Event()

    class SlowClient(FakeClient):
        async def get_workouts(self, start, end):
            started.set()
            await release.wait()
            return await super().get_workouts(start, end)

    monkeypatch.setattr(hi, "HealthApiClient", SlowClient)
    assert (await sync_router.start_history_fetch()) == {"status": "started"}
    await started.wait()
    with pytest.raises(Exception) as exc:
        await sync_router.start_history_fetch()
    assert getattr(exc.value, "status_code", None) == 409
    body = sync_router.history_progress()
    assert body["running"] is True and body["status"] == "running"
    assert sync_router.stop_history_fetch() == {"status": "stopping"}
    await asyncio.sleep(0)
    await hi._task
    assert sync_router.history_progress()["status"] == "stopped"


async def test_legacy_state_rows_still_read(setup):
    """A row from before 0.8.2 (no counters) reads without errors and resumes."""
    setup.execute("DELETE FROM history_import_state")
    setup.execute(
        "INSERT INTO history_import_state (data_type, status, oldest_fetched, earliest_available, updated_at, error)"
        " VALUES ('workouts', 'done', '2026-08-10', '2026-07-30', 'x', NULL)"
    )
    setup.commit()
    types = {t["data_type"]: t for t in hi.progress()["types"]}
    assert types["workouts"]["oldest_fetched"] == "2026-08-10" and types["workouts"]["days_fetched"] == 0
    assert types["workouts"]["status"] == "pending"  # gap down to the 150-day start
    client = FakeClient()
    await hi.run_import(client)
    assert client.calls[0][1].date() == date(2026, 8, 10)


async def test_a_second_fetch_starts_from_zero_and_shows_the_checking_stage(setup):
    await hi.run_import(FakeClient())  # everything done once
    assert hi.progress()["progress"]["fraction"] == 1.0

    gate = asyncio.Event()

    class SlowProbe(FakeClient):
        async def get_earliest_data_date(self, today):
            await gate.wait()

    task = asyncio.create_task(hi.run_import(SlowProbe()))
    await asyncio.sleep(0)
    during = hi.progress()
    assert during["running"] and during["phase"] == "checking"
    assert during["progress"]["done_types"] == 0 and during["progress"]["fraction"] == 0.0
    gate.set()
    await task
    after = hi.progress()
    assert after["phase"] is None and after["progress"]["fraction"] == 1.0
