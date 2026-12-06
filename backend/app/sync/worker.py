"""Sync worker: backfill + incremental sync per data type (FR-006), with
idempotent upserts (FR-007) and per-data-type fault isolation (FR-009).

Each data type gets its own `sync_state` cursor. On first run (no cursor
row) it backfills from `settings.sync_backfill_days` ago. On every run it
re-fetches from `cursor - settings.sync_overlap_days` so today's
still-accumulating daily aggregates get refreshed rather than frozen the
first time they're touched (interval-backed totals are recomputed from all stored
intervals, see app/sync/store.py's `_daily_summary_patch`).
"""

import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.config import SYNC_DISABLED_MESSAGE, settings
from app.db.session import get_connection
from app.health_api.client import HealthApiClient
from app.sync import store

logger = logging.getLogger(__name__)

UTC = ZoneInfo("UTC")

Store = Callable[..., int]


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


JOBS: list[SyncJob] = [
    SyncJob("steps", "get_steps", store.upsert_steps, backfill_if_empty="steps_intervals"),
    SyncJob(
        "active-zone-minutes", "get_active_zone_minutes", store.upsert_active_zone_minutes
    ),
    SyncJob(
        "time-in-heart-rate-zone",
        "get_time_in_heart_rate_zone",
        store.upsert_time_in_heart_rate_zone,
    ),
    SyncJob("distance", "get_distance", store.upsert_distance),
    SyncJob(
        "active-energy-burned", "get_active_energy_burned", store.upsert_active_energy_burned
    ),
    SyncJob("total-calories", "get_total_calories", store.upsert_total_calories),
    SyncJob("workouts", "get_workouts", store.upsert_workouts),
    SyncJob("heart-rate", "get_heart_rate", store.upsert_heart_rate),
    SyncJob(
        "daily-resting-heart-rate",
        "get_daily_resting_heart_rate",
        store.upsert_daily_resting_heart_rate,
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
        "get_afib_notifications",
        store.upsert_afib_notifications,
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


async def _sync_one(job: SyncJob, client: HealthApiClient) -> dict:
    now = datetime.now(UTC)
    with get_connection() as conn:
        cursor = _get_cursor(conn, job.data_type)
        if job.backfill_if_empty and _table_is_empty(conn, job.backfill_if_empty):
            cursor = None
    if cursor is None:
        window_start = now - timedelta(days=settings.sync_backfill_days)
    else:
        window_start = min(cursor - timedelta(days=settings.sync_overlap_days), now)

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
        try:
            records = await fetch(chunk_start, chunk_end)
        except Exception as exc:  # noqa: BLE001 - fault isolation per data type (FR-009)
            logger.warning("sync failed for %s: %s", job.data_type, exc)
            return {"data_type": job.data_type, "status": "error", "error": str(exc)}

        try:
            with get_connection() as conn:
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
    from app import app_settings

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


async def sync_all() -> list[dict]:
    if not settings.sync_enabled:
        raise RuntimeError(SYNC_DISABLED_MESSAGE)
    repair_interval_cursors()
    client = HealthApiClient()
    return [await _sync_one(job, client) for job in JOBS]
