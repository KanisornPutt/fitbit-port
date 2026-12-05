from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.api import sync as sync_router
from app.config import settings
from app.main import app
from app.sync import history_import as hi
from app.sync import worker

FLOOR = date(2026, 8, 10)
SEED_DAY = date(2026, 9, 1)


def _workout(day: date, wid: str) -> dict:
    start = datetime(day.year, day.month, day.day, 10, 0, tzinfo=hi.LOCAL_TZ)
    return {"id": wid, "start": start, "end": start + timedelta(hours=1),
            "exercise_type": "RUN", "display_name": "Run", "metrics_summary": {}}


class FakeClient:
    """Serves one workout per day in whatever window it's asked for, and
    can be told to fail certain fetches."""

    def __init__(self, fail_on=None, fail_heart_rate=False):
        self.calls: list[tuple[datetime, datetime]] = []
        self.fail_on = fail_on  # call index (0-based) at which get_workouts raises
        self.fail_heart_rate = fail_heart_rate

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

    async def get_heart_rate(self, start, end):
        if self.fail_heart_rate:
            raise RuntimeError("hr down")
        return [{"timestamp": start, "bpm": 60, "motion_context": None}]


@pytest.fixture
def setup(tmp_db, monkeypatch):
    jobs = [j for j in worker.JOBS if j.data_type in {"workouts", "heart-rate"}]
    monkeypatch.setattr(hi, "JOBS", jobs)
    monkeypatch.setattr(hi, "EARLIEST_AVAILABLE", {"workouts": FLOOR, "heart-rate": FLOOR})
    monkeypatch.setattr(settings, "sync_chunk_days", 7)
    monkeypatch.setattr(hi, "_running", False)
    from app.sync import store
    store.upsert_workouts(tmp_db, [_workout(SEED_DAY, "seed")])
    store.upsert_heart_rate(tmp_db, [{"timestamp": datetime(2026, 9, 1, 8, 0, tzinfo=hi.LOCAL_TZ), "bpm": 70, "motion_context": None}])
    worker._set_cursor(tmp_db, "workouts", datetime(2026, 12, 5, tzinfo=hi.LOCAL_TZ))
    tmp_db.commit()
    return tmp_db


def _state(conn, dt):
    return conn.execute(
        "SELECT status, oldest_fetched, earliest_available, error FROM history_import_state WHERE data_type = ?", (dt,)
    ).fetchone()


async def test_chunks_walk_backwards_to_floor_without_moving_cursor(setup):
    client = FakeClient()
    results = await hi.run_import(client)

    assert {r["data_type"]: r["status"] for r in results} == {"workouts": "done", "heart-rate": "done"}
    # First chunk ends the day after the earliest stored record, then steps back.
    assert [(s.date(), e.date()) for s, e in client.calls] == [
        (date(2026, 8, 26), date(2026, 9, 2)),
        (date(2026, 8, 19), date(2026, 8, 26)),
        (date(2026, 8, 12), date(2026, 8, 19)),
        (FLOOR, date(2026, 8, 12)),
    ]
    assert all(e - s <= timedelta(days=7) for s, e in client.calls)
    assert _state(setup, "workouts") == ("done", FLOOR.isoformat(), FLOOR.isoformat(), None)
    assert setup.execute("SELECT MIN(start_time) FROM workouts").fetchone()[0].startswith("2026-08-10")
    # sync_state cursor untouched
    assert worker._get_cursor(setup, "workouts") == datetime(2026, 12, 5, tzinfo=hi.LOCAL_TZ)
    assert worker._get_cursor(setup, "heart-rate") is None


async def test_resume_after_failure_continues_from_last_chunk(setup):
    first = FakeClient(fail_on=2)
    results = await hi.run_import(first)
    assert {r["data_type"]: r["status"] for r in results}["workouts"] == "failed"
    status, oldest, _, error = _state(setup, "workouts")
    assert (status, oldest, error) == ("failed", "2026-08-19", "boom")

    second = FakeClient()
    results = await hi.run_import(second)
    assert {r["data_type"]: r["status"] for r in results}["workouts"] == "done"
    # Resumes at the stored boundary instead of re-fetching the finished chunks.
    assert [(s.date(), e.date()) for s, e in second.calls] == [
        (date(2026, 8, 12), date(2026, 8, 19)),
        (FLOOR, date(2026, 8, 12)),
    ]


async def test_rerun_is_idempotent(setup):
    await hi.run_import(FakeClient())
    before = setup.execute("SELECT id, start_time FROM workouts ORDER BY id").fetchall()

    again = FakeClient()
    await hi.run_import(again)
    assert again.calls == []  # done types are skipped

    # Even forcing a refetch of the same windows leaves the same rows.
    setup.execute("DELETE FROM history_import_state")
    setup.commit()
    await hi.run_import(FakeClient())
    assert setup.execute("SELECT id, start_time FROM workouts ORDER BY id").fetchall() == before
    assert setup.execute("SELECT COUNT(*) FROM workouts WHERE id = 'seed'").fetchone()[0] == 1


async def test_one_failing_type_does_not_stop_the_others(setup):
    results = await hi.run_import(FakeClient(fail_heart_rate=True))
    by_type = {r["data_type"]: r for r in results}
    assert by_type["heart-rate"]["status"] == "failed"
    assert by_type["workouts"]["status"] == "done"
    assert _state(setup, "heart-rate")[0] == "failed"
    assert _state(setup, "workouts")[0] == "done"


async def test_type_without_older_data_is_marked_done_without_fetching(setup, monkeypatch):
    monkeypatch.setattr(hi, "EARLIEST_AVAILABLE", {"workouts": FLOOR})
    client = FakeClient()
    await hi.run_import(client)
    assert _state(setup, "heart-rate") == ("done", None, None, None)


async def test_progress_reports_per_type_and_flags_interrupted(setup):
    assert hi.progress()["status"] == "idle"
    await hi.run_import(FakeClient(fail_heart_rate=True))
    p = hi.progress()
    assert p["status"] == "failed"
    assert {t["data_type"]: t["status"] for t in p["types"]} == {"workouts": "done", "heart-rate": "failed"}

    hi._save_state(setup, "workouts", "running", date(2026, 8, 19), FLOOR)
    setup.commit()
    stuck = {t["data_type"]: t for t in hi.progress()["types"]}["workouts"]
    assert stuck["status"] == "failed" and "Interrupted" in stuck["error"]


def test_post_returns_409_when_already_running(setup, monkeypatch):
    monkeypatch.setattr(hi, "_running", True)
    response = TestClient(app).post("/sync/history-import")
    assert response.status_code == 409


def test_post_409_when_not_authenticated(setup, monkeypatch):
    def no_auth():
        raise RuntimeError("Not authenticated")

    monkeypatch.setattr(hi, "HealthApiClient", no_auth)
    response = TestClient(app).post("/sync/history-import")
    assert response.status_code == 409
    assert hi.is_running() is False


async def test_post_starts_background_task_then_get_reports_progress(setup, monkeypatch):
    import asyncio

    started = asyncio.Event()
    release = asyncio.Event()

    class SlowClient(FakeClient):
        async def get_workouts(self, start, end):
            started.set()
            await release.wait()
            return await super().get_workouts(start, end)

    # Call the handler directly: TestClient closes its event loop per request.
    monkeypatch.setattr(hi, "HealthApiClient", SlowClient)
    assert (await sync_router.start_history_import()) == {"status": "started"}
    await started.wait()
    assert hi.is_running()
    with pytest.raises(Exception) as exc:
        await sync_router.start_history_import()
    assert getattr(exc.value, "status_code", None) == 409
    assert sync_router.history_import_progress()["running"] is True

    release.set()
    await hi._task
    assert not hi.is_running()
    assert sync_router.history_import_progress()["status"] == "done"


def test_get_returns_progress(setup):
    body = TestClient(app).get("/sync/history-import").json()
    assert body["running"] is False
    assert [t["data_type"] for t in body["types"]] == ["workouts", "heart-rate"]
