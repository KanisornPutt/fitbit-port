"""One-time, opt-in, resumable "import full history" (R3-04).

The incremental sync (worker.py) only looks `sync_backfill_days` back on a
first run. This module walks *further* back, per data type, from just before
that type's earliest stored record down to the earliest date the Google
Health API returns data for this account (docs/guides/history-import.md),
using the same per-type fetch and (idempotent) store functions as the sync.

It never touches `sync_state`: the incremental cursor must not move backwards.
Progress lives in `history_import_state`, committed in the same transaction
as each chunk's data, so an interruption resumes from the last stored chunk.

Windows are aligned to local midnights so every day lies wholly inside one
chunk. Totals backed by interval tables (steps, active zone minutes, distance,
active energy) are recomputed from all stored intervals, so they don't depend
on this; the day-level types that still patch a fetched value would.

Metrics (baselines, recovery, trends) are computed on read from the stored
tables, and the steps store recomputes `daily_summary.steps` per chunk, so
there is nothing further to recompute when the import finishes.
"""

import asyncio
import logging
from collections.abc import Callable
from datetime import UTC, date, datetime, time, timedelta

from app import retention
from app.config import SYNC_DISABLED_MESSAGE, settings
from app.db.session import get_connection
from app.health_api.client import LOCAL_TZ, HealthApiClient
from app.sync.worker import JOBS, SyncJob

logger = logging.getLogger(__name__)

# Earliest date the API returned data for this account (probed 2026-12-05,
# see docs/guides/history-import.md). A type missing here (None) had nothing
# older than what the normal sync already stored, so there is nothing to import.
EARLIEST_AVAILABLE: dict[str, date | None] = {
    "workouts": date(2026, 7, 30),
    "total-calories": date(2026, 7, 30),
    # The API serves zone *definitions* for any date, even before the device
    # existed, so cap at the first date any real data exists.
    "daily-heart-rate-zones": date(2026, 7, 30),
}

# data_type -> (sql, params) returning the earliest stored value (date or timestamp)
_EARLIEST_SQL: dict[str, tuple[str, tuple]] = {
    "steps": ("SELECT MIN(start_time) FROM steps_intervals", ()),
    "heart-rate": ("SELECT MIN(minute) FROM heart_rate_minutes", ()),
    "sleep": ("SELECT MIN(start_time) FROM sleep_sessions", ()),
    "workouts": ("SELECT MIN(start_time) FROM workouts", ()),
    "daily-resting-heart-rate": ("SELECT MIN(date) FROM vitals_daily WHERE metric = ?", ("resting_heart_rate_bpm",)),
    "daily-heart-rate-variability": ("SELECT MIN(date) FROM vitals_daily WHERE metric = ?", ("heart_rate_variability_ms",)),
    "daily-heart-rate-zones": ("SELECT MIN(date) FROM vitals_daily WHERE metric LIKE ?", ("heart_rate_zone_%",)),
    "daily-oxygen-saturation": ("SELECT MIN(date) FROM vitals_daily WHERE metric = ?", ("oxygen_saturation_avg_pct",)),
    "daily-respiratory-rate": ("SELECT MIN(date) FROM vitals_daily WHERE metric = ?", ("respiratory_rate_breaths_per_min",)),
    "daily-sleep-temperature-derivations": ("SELECT MIN(date) FROM vitals_daily WHERE metric = ?", ("skin_temp_nightly_celsius",)),
}
_SUMMARY_KEYS = {
    "active-zone-minutes": "active_zone_minutes_by_zone",
    "time-in-heart-rate-zone": "time_in_heart_rate_zone_minutes",
    "distance": "distance_mm",
    "active-energy-burned": "active_energy_kcal",
    "total-calories": "total_calories_kcal",
}

_running = False
_task: asyncio.Task | None = None


class AlreadyRunning(RuntimeError):
    pass


def is_running() -> bool:
    return _running


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _earliest_stored_date(conn, data_type: str) -> date | None:
    if data_type in _SUMMARY_KEYS:
        row = conn.execute(
            "SELECT MIN(date) FROM daily_summary WHERE json_extract(payload_json, ?) IS NOT NULL",
            (f"$.{_SUMMARY_KEYS[data_type]}",),
        ).fetchone()
    elif data_type in _EARLIEST_SQL:
        sql, params = _EARLIEST_SQL[data_type]
        row = conn.execute(sql, params).fetchone()
    else:
        return None
    earliest = date.fromisoformat(row[0][:10]) if row and row[0] else None
    if data_type in retention.MINUTE_DATA_TYPES and data_type in _EARLIEST_SQL:
        # R8-07: minute-level rows older than the applied cutoff were removed on purpose.
        earliest = retention.clamp_floor(conn, earliest) if earliest else None
        cutoff = retention.stored_cutoff(conn)
        if cutoff and earliest is None:
            earliest = date.fromisoformat(cutoff)
    return earliest


def _get_state(conn, data_type: str) -> dict | None:
    row = conn.execute(
        "SELECT status, oldest_fetched, earliest_available, updated_at, error"
        " FROM history_import_state WHERE data_type = ?",
        (data_type,),
    ).fetchone()
    if not row:
        return None
    return dict(zip(("status", "oldest_fetched", "earliest_available", "updated_at", "error"), row))


def _save_state(conn, data_type: str, status: str, oldest_fetched: date | None,
                earliest_available: date | None, error: str | None = None) -> None:
    conn.execute(
        """
        INSERT INTO history_import_state
            (data_type, status, oldest_fetched, earliest_available, updated_at, error)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(data_type) DO UPDATE SET
            status = excluded.status, oldest_fetched = excluded.oldest_fetched,
            earliest_available = excluded.earliest_available,
            updated_at = excluded.updated_at, error = excluded.error
        """,
        (
            data_type, status,
            oldest_fetched.isoformat() if oldest_fetched else None,
            earliest_available.isoformat() if earliest_available else None,
            _now_iso(), error,
        ),
    )


def _midnight(d: date) -> datetime:
    return datetime.combine(d, time.min, tzinfo=LOCAL_TZ)


async def _import_one(job: SyncJob, client: HealthApiClient) -> dict:
    floor = EARLIEST_AVAILABLE.get(job.data_type)
    with get_connection() as conn:
        state = _get_state(conn, job.data_type)
        if state and state["status"] == "done":
            return {"data_type": job.data_type, "status": "done", "count": 0}
        if job.data_type in retention.MINUTE_DATA_TYPES:
            floor = retention.clamp_floor(conn, floor)  # never re-fetch removed minute detail
        if floor is None:
            _save_state(conn, job.data_type, "done", None, None)
            conn.commit()
            return {"data_type": job.data_type, "status": "done", "count": 0}
        if state and state["oldest_fetched"]:
            oldest = date.fromisoformat(state["oldest_fetched"])
        else:
            earliest = _earliest_stored_date(conn, job.data_type)
            # Re-fetch the earliest stored day whole (idempotent), then go back.
            oldest = (earliest or datetime.now(LOCAL_TZ).date()) + timedelta(days=1)
        _save_state(conn, job.data_type, "running", oldest, floor)
        conn.commit()

    fetch = getattr(client, job.fetch_method)
    chunk = timedelta(days=settings.sync_chunk_days)
    total = 0
    while oldest > floor:
        # [start, oldest) as local-midnight-aligned windows, newest chunk first.
        start = max(oldest - chunk, floor)
        try:
            records = await fetch(_midnight(start), _midnight(oldest))
            with get_connection() as conn:
                total += job.store(conn, records)
                _save_state(conn, job.data_type, "running", start, floor)
                conn.commit()
        except Exception as exc:  # noqa: BLE001 - per-type fault isolation
            logger.warning("history import failed for %s: %s", job.data_type, exc)
            with get_connection() as conn:
                _save_state(conn, job.data_type, "failed", oldest, floor, str(exc))
                conn.commit()
            return {"data_type": job.data_type, "status": "failed", "error": str(exc)}
        oldest = start

    with get_connection() as conn:
        _save_state(conn, job.data_type, "done", oldest, floor)
        conn.commit()
    return {"data_type": job.data_type, "status": "done", "count": total}


async def _run(client: HealthApiClient) -> list[dict]:
    try:
        return [await _import_one(job, client) for job in JOBS]
    finally:
        global _running
        _running = False


async def run_import(client: HealthApiClient | None = None) -> list[dict]:
    """Import every job's history. Types are independent: one failing doesn't
    stop the rest."""
    global _running
    if _running:
        raise AlreadyRunning("A history import is already running.")
    _running = True
    try:
        return await _run(client or HealthApiClient())
    except BaseException:
        _running = False
        raise


def start(client_factory: Callable[[], HealthApiClient] | None = None) -> None:
    """Start the import as a background task. Raises AlreadyRunning, or
    RuntimeError if not authenticated (checked before anything is started)."""
    global _running, _task
    if not settings.sync_enabled:
        raise RuntimeError(SYNC_DISABLED_MESSAGE)
    if _running:
        raise AlreadyRunning("A history import is already running.")
    client = (client_factory or HealthApiClient)()
    _running = True  # set synchronously so a second POST sees it immediately

    async def _go() -> None:
        try:
            await _run(client)
        except Exception:  # noqa: BLE001
            logger.exception("history import crashed")

    _task = asyncio.get_running_loop().create_task(_go())


def progress() -> dict:
    with get_connection() as conn:
        rows = {j.data_type: _get_state(conn, j.data_type) for j in JOBS}
    types = []
    for job in JOBS:
        st = rows[job.data_type]
        if st is None:
            floor = EARLIEST_AVAILABLE.get(job.data_type)
            st = {"status": "pending", "oldest_fetched": None,
                  "earliest_available": floor.isoformat() if floor else None,
                  "updated_at": None, "error": None}
        elif st["status"] == "running" and not _running:
            st = {**st, "status": "failed", "error": "Interrupted - start the import again to resume."}
        types.append({"data_type": job.data_type, **st})
    statuses = {t["status"] for t in types}
    if _running:
        overall = "running"
    elif all(t["status"] == "pending" for t in types):
        overall = "idle"
    elif "failed" in statuses:
        overall = "failed"
    elif statuses == {"done"}:
        overall = "done"
    else:
        overall = "idle"
    return {"running": _running, "status": overall, "types": types}
