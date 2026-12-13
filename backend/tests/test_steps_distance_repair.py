"""Backlog item 9: the sync fetches steps and distance as per-minute summaries, and a one-off
re-check replaces stored rows (dropping old phone distance rows) and recomputes daily totals."""

import json
from datetime import datetime, timedelta

import pytest

from app import app_settings
from app.health_api.client import LOCAL_TZ
from app.sync import steps_distance_repair as repair_mod
from app.sync import store, worker

pytestmark = pytest.mark.real_repair

NOW = datetime(2026, 3, 10, 12, 0, tzinfo=LOCAL_TZ)


def _t(day: int, hour: int, minute: int = 0) -> datetime:
    return datetime(2026, 1, day, hour, minute, tzinfo=LOCAL_TZ)


def _total(conn, day: str, key: str):
    row = conn.execute("SELECT payload_json FROM daily_summary WHERE date = ?", (day,)).fetchone()
    return json.loads(row[0]).get(key) if row else None


class FakeClient:
    def __init__(self, fail_after: int | None = None):
        self.calls: list[tuple[str, datetime, datetime]] = []
        self.fail_after = fail_after

    def _check(self):
        if self.fail_after is not None and len(self.calls) > self.fail_after:
            raise RuntimeError("api down")

    async def get_steps_rollup(self, start, end):
        self.calls.append(("steps", start, end))
        self._check()
        out = []
        if start <= _t(5, 9) < end:  # one walk on Jan 5, plus a zero (worn, still) minute
            out = [{"start": _t(5, 9, m), "end": _t(5, 9, m + 1), "count": n, "source": "FITBIT"}
                   for m, n in ((0, 100), (1, 120), (2, 0))]
        return out

    async def get_distance_rollup(self, start, end):
        self.calls.append(("distance", start, end))
        self._check()
        if start <= _t(5, 9) < end:
            return [{"start": _t(5, 9, m), "end": _t(5, 9, m + 1), "millimeters": 80_000} for m in (0, 1)]
        return []


def _seed(conn):
    # Paging lost the 09:01 Fitbit minute; a phone interval overlaps the walk.
    store.upsert_steps(conn, [
        {"start": _t(5, 9, 0), "end": _t(5, 9, 1), "count": 100, "source": "FITBIT"},
        {"start": _t(5, 8, 58), "end": _t(5, 9, 5), "count": 150, "source": "HEALTH_KIT"},
        {"start": _t(2, 10), "end": _t(2, 10, 1), "count": 40, "source": "FITBIT"},
    ])
    # Distance double-counted: Fitbit minutes plus an overlapping phone record.
    store.upsert_distance(conn, [
        {"start": _t(5, 9, 0), "end": _t(5, 9, 1), "millimeters": 80_000},
        {"start": _t(5, 8, 59, ), "end": _t(5, 9, 4), "millimeters": 150_000},
    ])
    conn.commit()


def test_sync_jobs_use_summaries_for_steps_and_distance():
    jobs = {j.data_type: j.fetch_method for j in worker.JOBS}
    assert jobs["steps"] == "get_steps_rollup"
    assert jobs["distance"] == "get_distance_rollup"


async def test_repair_replaces_rows_and_recomputes_totals(tmp_db):
    _seed(tmp_db)
    assert _total(tmp_db, "2026-01-05", "distance_mm") == 230_000  # the double count
    client = FakeClient()

    days = await repair_mod.repair(client, now=NOW, backup=False)

    assert days == (NOW.date() - _t(2, 0).date()).days + 1
    rows = tmp_db.execute("SELECT source, count FROM steps_intervals ORDER BY start_time").fetchall()
    assert rows == [("FITBIT", 100), ("FITBIT", 120), ("FITBIT", 0)]  # phone row and Jan 2 gone
    assert _total(tmp_db, "2026-01-05", "steps") == 220
    assert _total(tmp_db, "2026-01-02", "steps") == 0  # Google has nothing: total redone to 0
    assert tmp_db.execute("SELECT COUNT(*) FROM distance_intervals").fetchone()[0] == 2
    assert _total(tmp_db, "2026-01-05", "distance_mm") == 160_000
    # 90-day blocks from the first stored day, ending at now.
    steps_calls = [(s, e) for kind, s, e in client.calls if kind == "steps"]
    assert steps_calls[0][0] == _t(2, 0) and steps_calls[-1][1] == NOW
    assert all(e - s <= timedelta(days=90) for s, e in steps_calls)
    assert repair_mod.result()["days"] == days


async def test_run_if_needed_runs_once(tmp_db, monkeypatch):
    _seed(tmp_db)
    backups = []
    monkeypatch.setattr(repair_mod, "_make_backup", lambda: backups.append(1))
    client = FakeClient()
    assert await repair_mod.run_if_needed(client) > 0
    assert backups == [1]  # a safety backup before anything changed
    n = len(client.calls)
    assert await repair_mod.run_if_needed(client) is None
    assert len(client.calls) == n


async def test_failure_leaves_flag_unset_and_keeps_finished_blocks(tmp_db, monkeypatch):
    # run_if_needed runs to today, so several 90-day blocks; the second block's first call fails.
    _seed(tmp_db)
    monkeypatch.setattr(repair_mod, "_make_backup", lambda: None)
    client = FakeClient(fail_after=2)
    assert await repair_mod.run_if_needed(client) is None
    assert app_settings.get_setting(repair_mod.FLAG) is None
    # The first block (with Jan 5) was committed: the phone row is gone, totals redone.
    assert _total(tmp_db, "2026-01-05", "steps") == 220
    # The next run starts over and finishes.
    assert await repair_mod.repair(FakeClient(), now=NOW, backup=False) > 0
    assert repair_mod.result() is not None


async def test_backup_failure_changes_nothing(tmp_db, monkeypatch):
    _seed(tmp_db)

    def broken():
        raise RuntimeError("backup folder missing")

    monkeypatch.setattr(repair_mod, "_make_backup", broken)
    client = FakeClient()
    assert await repair_mod.run_if_needed(client) is None
    assert client.calls == []
    assert tmp_db.execute("SELECT COUNT(*) FROM steps_intervals").fetchone()[0] == 3
    assert app_settings.get_setting(repair_mod.FLAG) is None


async def test_nothing_stored_marks_done_without_requests(tmp_db):
    client = FakeClient()
    assert await repair_mod.repair(client, now=NOW, backup=False) == 0
    assert client.calls == [] and repair_mod.result()["days"] == 0
