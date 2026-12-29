"""Sync worker: backfill + incremental sync per data type (FR-006), with
idempotent upserts (FR-007) and per-data-type fault isolation (FR-009).

Each data type gets its own `sync_state` cursor. On first run (no cursor
row) it backfills from the look-back setting (R8.2-01, default `settings.sync_backfill_days`) ago. On every run it
re-fetches a look-back window (R8-01), set per job:

- daily types (sleep, daily vitals, workouts, calories, ...) finalise late, so
  they re-fetch from `cursor - settings.sync_overlap_days`;
- intraday types (heart rate, steps, distance, active energy, active zone
  minutes, time in heart-rate zone) re-fetch from the job's last stored reading
  (or the cursor, whichever is older) minus `settings.sync_intraday_overlap_hours`,
  never further back than the daily overlap. Interval-backed totals are
  recomputed from all stored intervals (app/sync/store.py's
  `_daily_summary_patch`), so a short window cannot undercount.

Jobs run concurrently, `settings.sync_concurrency` at a time (R8-02).
"""

import asyncio
import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app import app_settings, rhythm
from app.config import SYNC_DISABLED_MESSAGE, settings
from app.db.session import get_connection
from app.health_api.client import LOCAL_TZ, HealthApiClient
from app.sync import body_measures, sleep_refetch, steps_distance_repair, store

logger = logging.getLogger(__name__)

UTC = ZoneInfo("UTC")

Store = Callable[..., int]

# One writer at a time across threads (the event loop runs the stores inline, so jobs
# never overlap there; this also covers stores called from worker threads). SQLite's
# WAL mode and busy timeout (app/db/session.py) cover writers outside this process-wide lock.
_WRITE_LOCK = threading.Lock()


@dataclass(frozen=True)
class SyncJob:
    data_type: str
    fetch_method: str
    store: Store
    backfill_if_empty: str | None = None
    """A table this job populates. If it is empty, the job ignores its cursor
    and re-runs the full backfill window — so adding a new per-record table
    to an existing data type (e.g. steps_intervals for FR-017) repopulates
    past days on the next sync without manual cursor surgery."""
    intraday: bool = False
    """Re-fetch only `sync_intraday_overlap_hours` back instead of `sync_overlap_days`."""
    last_stored_sql: str | None = None
    """`SELECT MAX(<time column>) FROM <table>`: the job's newest stored reading. The
    window starts there (if older than the cursor) so data a device uploads late is
    still picked up."""
    day_aligned: bool = False
    """The store replaces whole local days from the fetched records (time in zone has no
    interval table), so window and chunk edges must fall on local midnights."""


JOBS: list[SyncJob] = [
    SyncJob(
        "steps",
        "get_steps_rollup",  # backlog item 9: raw list paging drops step records
        store.upsert_steps,
        backfill_if_empty="steps_intervals",
        intraday=True,
        last_stored_sql="SELECT MAX(start_time) FROM steps_intervals",
    ),
    SyncJob(
        "active-zone-minutes",
        "get_active_zone_minutes",
        store.upsert_active_zone_minutes,
        intraday=True,
        last_stored_sql="SELECT MAX(start_time) FROM azm_intervals",
    ),
    SyncJob(
        "time-in-heart-rate-zone",
        "get_time_in_heart_rate_zone",
        store.upsert_time_in_heart_rate_zone,
        intraday=True,
        day_aligned=True,
    ),
    SyncJob(
        "distance",
        "get_distance_rollup",  # backlog item 9: paging drops records; raw double-counts the phone
        store.upsert_distance,
        intraday=True,
        last_stored_sql="SELECT MAX(start_time) FROM distance_intervals",
    ),
    SyncJob(
        "active-energy-burned",
        "get_active_energy_burned",
        store.upsert_active_energy_burned,
        intraday=True,
        last_stored_sql="SELECT MAX(start_time) FROM active_energy_intervals",
    ),
    SyncJob("total-calories", "get_total_calories", store.upsert_total_calories),
    SyncJob("workouts", "get_workouts", store.upsert_workouts),
    SyncJob(
        "heart-rate",
        "get_heart_rate",
        store.upsert_heart_rate,
        intraday=True,
        last_stored_sql="SELECT MAX(minute) FROM heart_rate_minutes",
    ),
    SyncJob(
        "daily-resting-heart-rate",
        "get_daily_resting_heart_rate",
        store.upsert_daily_resting_heart_rate,
    ),
    SyncJob(
        "heart-rate-variability",  # RH-05: overnight 5-minute readings
        "get_heart_rate_variability",
        store.upsert_hrv_samples,
        backfill_if_empty="hrv_samples",
        intraday=True,
        last_stored_sql="SELECT MAX(time) FROM hrv_samples",
    ),
    SyncJob(
        "daily-heart-rate-variability",
        "get_daily_heart_rate_variability",
        store.upsert_daily_heart_rate_variability,
    ),
    SyncJob(
        "daily-heart-rate-zones",
        "get_daily_heart_rate_zones",
        store.upsert_daily_heart_rate_zones,
    ),
    SyncJob(
        "daily-oxygen-saturation",
        "get_daily_oxygen_saturation",
        store.upsert_daily_oxygen_saturation,
    ),
    SyncJob(
        "daily-respiratory-rate",
        "get_daily_respiratory_rate",
        store.upsert_daily_respiratory_rate,
    ),
    SyncJob(
        "daily-sleep-temperature-derivations",
        "get_daily_sleep_temperature_derivations",
        store.upsert_daily_sleep_temperature_derivations,
    ),
    SyncJob("sleep", "get_sleep_sessions", store.upsert_sleep_sessions),
    SyncJob(
        "irregular-rhythm-notification",
        "get_rhythm_alerts",
        store.upsert_rhythm_alerts,
    ),
]


def _get_cursor(conn, data_type: str) -> datetime | None:
    row = conn.execute(
        "SELECT last_synced_at FROM sync_state WHERE data_type = ?", (data_type,)
    ).fetchone()
    if not row or not row[0]:
        return None
    return datetime.fromisoformat(row[0])


def _table_is_empty(conn, table: str) -> bool:
    # `table` only ever comes from the static JOBS list, never user input.
    return conn.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone() is None


def _set_cursor(conn, data_type: str, value: datetime) -> None:
    conn.execute(
        """
        INSERT INTO sync_state (data_type, last_synced_at) VALUES (?, ?)
        ON CONFLICT(data_type) DO UPDATE SET last_synced_at = excluded.last_synced_at
        """,
        (data_type, value.isoformat()),
    )


def _parse_stored_time(value: str | None) -> datetime | None:
    """A stored time column as an aware datetime (minute keys carry no offset: local)."""
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=LOCAL_TZ)


def _local_midnight(dt: datetime) -> datetime:
    return dt.astimezone(LOCAL_TZ).replace(hour=0, minute=0, second=0, microsecond=0)


def window_start_for(conn, job: SyncJob, cursor: datetime | None, now: datetime) -> datetime:
    """Where this job's fetch window starts (R8-01)."""
    if cursor is None:
        return now - timedelta(days=app_settings.get_lookback_days(conn))
    daily_floor = cursor - timedelta(days=settings.sync_overlap_days)
    if not job.intraday:
        return min(daily_floor, now)
    base = cursor
    if job.last_stored_sql:
        last = _parse_stored_time(conn.execute(job.last_stored_sql).fetchone()[0])
        if last is not None:
            base = min(cursor, last)
    start = max(base - timedelta(hours=settings.sync_intraday_overlap_hours), daily_floor)
    start = min(start, now)
    if job.day_aligned:
        return _local_midnight(start)
    # Whole minutes: a minute is then always re-fetched from its first second, which the
    # per-minute heart-rate merge relies on (app/sync/store.py).
    return start.replace(second=0, microsecond=0)


async def _sync_one(job: SyncJob, client: HealthApiClient) -> dict:
    now = datetime.now(UTC)
    with get_connection() as conn:
        cursor = _get_cursor(conn, job.data_type)
        if job.backfill_if_empty and _table_is_empty(conn, job.backfill_if_empty):
            cursor = None
        window_start = window_start_for(conn, job, cursor, now)

    # Fetch+store in bounded chunks rather than the whole window at once:
    # a 90-day backfill at 1-minute resolution otherwise holds the entire
    # window's raw records in memory before writing anything, and a crash
    # partway through would lose the whole backfill instead of just the
    # chunk in flight (NFR-005).
    fetch = getattr(client, job.fetch_method)
    chunk_size = timedelta(days=settings.sync_chunk_days)
    total_count = 0
    chunk_start = window_start
    while chunk_start < now:
        chunk_end = min(chunk_start + chunk_size, now)
        if job.day_aligned and chunk_end < now:
            chunk_end = max(_local_midnight(chunk_end), chunk_start + timedelta(days=1))
            chunk_end = min(chunk_end, now)
        try:
            records = await fetch(chunk_start, chunk_end)
        except Exception as exc:  # noqa: BLE001 - fault isolation per data type (FR-009)
            logger.warning("sync failed for %s: %s", job.data_type, exc)
            return {"data_type": job.data_type, "status": "error", "error": str(exc)}

        try:
            with _WRITE_LOCK, get_connection() as conn:
                total_count += job.store(conn, records)
                _set_cursor(conn, job.data_type, chunk_end)
                conn.commit()
        except Exception as exc:  # noqa: BLE001
            logger.warning("storing sync results failed for %s: %s", job.data_type, exc)
            return {"data_type": job.data_type, "status": "error", "error": str(exc)}

        chunk_start = chunk_end

    return {"data_type": job.data_type, "status": "ok", "count": total_count}


# Data types whose daily totals were once undercounted (batch-only sums) and are
# now rebuilt from interval tables; see repair_interval_cursors.
INTERVAL_REPAIR_TYPES = ("active-zone-minutes", "distance", "active-energy-burned")
INTERVAL_REPAIR_FLAG = "interval_repair_done"
_INTERVAL_TABLES = ("azm_intervals", "distance_intervals", "active_energy_intervals")


def repair_interval_cursors() -> bool:
    """One-time repair: days stored before the interval tables existed hold
    partial totals. If the tables are still empty, drop the sync cursors of
    exactly the three affected data types so the next sync backfills
    `sync_backfill_days` for them (recomputing every touched day from full
    intervals). Guarded by an `app_settings` flag, so it runs once. Returns
    True if it ran."""
    if app_settings.get_setting(INTERVAL_REPAIR_FLAG) == "1":
        return False
    with get_connection() as conn:
        if all(_table_is_empty(conn, t) for t in _INTERVAL_TABLES):
            conn.executemany(
                "DELETE FROM sync_state WHERE data_type = ?", [(t,) for t in INTERVAL_REPAIR_TYPES]
            )
            conn.commit()
    app_settings.set_settings({INTERVAL_REPAIR_FLAG: "1"})
    return True


def describe_sync(results: list[dict], seconds: float) -> str:
    """One log line for a finished sync (counts and type names only, RL-03). `count` is the
    rows stored, which includes the overlap re-fetched every time, not only new data."""
    ok = [r for r in results if r.get("status") == "ok"]
    failed = [r["data_type"] for r in results if r.get("status") != "ok"]
    stored = sorted(((r["data_type"], r.get("count", 0)) for r in ok if r.get("count")), key=lambda x: -x[1])
    total = sum(n for _, n in stored)
    line = f"sync done in {seconds:.1f}s: {len(ok)} of {len(results)} data types ok"
    if failed:
        line += f", failed: {', '.join(failed)}"
    line += f"; {total} rows stored"
    if stored:
        line += " (" + ", ".join(f"{name} {n}" for name, n in stored) + ")"
    return line


async def sync_all() -> list[dict]:
    if not settings.sync_enabled:
        raise RuntimeError(SYNC_DISABLED_MESSAGE)
    t0 = time.monotonic()
    repair_interval_cursors()
    client = HealthApiClient()
    # R11-01: one-off re-fetch of stored sleep records (flagged; never breaks the sync).
    await sleep_refetch.run_if_needed(client)
    # Backlog item 9: one-off re-fetch of steps and distance through the summaries (flagged).
    await steps_distance_repair.run_if_needed(client)
    # `gather` returns results in job order whatever order the jobs finish in; the
    # semaphore keeps `sync_concurrency` jobs in flight (each already backs off on 429).
    gate = asyncio.Semaphore(max(1, settings.sync_concurrency))

    async def run(job: SyncJob) -> dict:
        async with gate:
            return await _sync_one(job, client)

    results = list(await asyncio.gather(*(run(job) for job in JOBS)))
    await rhythm.sync_status(client)  # RR-03: at most once a day, never raises
    await body_measures.sync_body_measures(client)  # R11-05: at most once a day, never raises
    logger.info("%s", describe_sync(results, time.monotonic() - t0))
    return results
