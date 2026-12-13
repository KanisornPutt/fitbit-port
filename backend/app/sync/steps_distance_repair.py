"""One-off re-fetch of stored steps and distance through Google's per-minute summaries
(backlog item 9, docs/requirements/requirements-steps-distance-fix.md).

Before this, the sync read raw records: Google's list drops step and distance records when a
range needs more than one page, and daily distance added overlapping phone and Fitbit
records. The first sync after the update makes a backup, then for each 90-day block from the
first day with minute detail to now: fetches both summaries, deletes the block's stored rows
(so old phone distance rows go), stores the summaries and recomputes the daily totals. Each
block is committed on its own. `app_settings.steps_distance_repair_v1` records the result
({"days", "finished_at"}), so it runs once; a failure leaves it unset and the next sync tries
again (blocks already done are simply done again). Days before the minute-detail cutoff keep
their daily totals. `python -m app.sync.steps_distance_repair` forces a run.
"""

import asyncio
import json
import logging
from datetime import date, datetime, timedelta

from app import app_settings, retention
from app.config import settings
from app.db.session import get_connection
from app.health_api.client import LOCAL_TZ, HealthApiClient
from app.sync import store

logger = logging.getLogger(__name__)

FLAG = "steps_distance_repair_v1"
BLOCK_DAYS = 90
_TABLES = ("steps_intervals", "distance_intervals")


def result() -> dict | None:
    """{"days": int, "finished_at": iso} once the repair has run, else None."""
    raw = app_settings.get_setting(FLAG)
    try:
        return json.loads(raw) if raw else None
    except ValueError:
        return None


def _first_day(conn) -> date | None:
    firsts = [conn.execute(f"SELECT MIN(start_time) FROM {t}").fetchone()[0] for t in _TABLES]
    firsts = [datetime.fromisoformat(f).astimezone(LOCAL_TZ).date() for f in firsts if f]
    if not firsts:
        return None
    first = min(firsts)
    cutoff = retention.stored_cutoff(conn)
    if cutoff:
        first = max(first, date.fromisoformat(cutoff) + timedelta(days=1))
    return first


def _make_backup() -> None:
    from app.sync.history_import import _make_backup as backup  # same safety backup as History

    backup()


async def repair(client=None, *, now: datetime | None = None, backup=True) -> int:
    """Run the repair; returns the number of local days re-checked and sets the flag."""
    from app.sync.worker import _WRITE_LOCK  # worker imports this module

    with get_connection() as conn:
        first = _first_day(conn)
    now = now or datetime.now(LOCAL_TZ)
    if first is None or first > now.date():
        _finish(0)
        return 0
    if backup:
        await asyncio.to_thread(_make_backup)
    client = client or HealthApiClient()
    logger.info("steps/distance re-check started from %s", first.isoformat())
    block_start = first
    while block_start <= now.date():
        block_end = min(block_start + timedelta(days=BLOCK_DAYS), now.date() + timedelta(days=1))
        start = datetime.combine(block_start, datetime.min.time(), LOCAL_TZ)
        end = min(datetime.combine(block_end, datetime.min.time(), LOCAL_TZ), now)
        steps = await client.get_steps_rollup(start, end)
        distance = await client.get_distance_rollup(start, end)
        days = {(block_start + timedelta(days=i)).isoformat() for i in range((block_end - block_start).days)}
        lo, hi = block_start.isoformat(), block_end.isoformat()
        with _WRITE_LOCK, get_connection() as conn:
            for table in _TABLES:
                conn.execute(f"DELETE FROM {table} WHERE start_time >= ? AND start_time < ?", (lo, hi))
            store.upsert_steps(conn, steps)
            store.upsert_distance(conn, distance)
            # Days left with no rows at all still need their totals redone (to 0).
            store.recompute_daily_steps(conn, days)
            store.recompute_daily_distance(conn, days)
            conn.commit()
        logger.info("steps/distance re-check: %s to %s, %d step and %d distance minutes",
                    lo, hi, len(steps), len(distance))
        block_start = block_end
    n = (now.date() - first).days + 1
    _finish(n)
    logger.info("steps/distance re-check done: %d days", n)
    return n


def _finish(days: int) -> None:
    app_settings.set_settings({FLAG: json.dumps({"days": days, "finished_at": datetime.now(LOCAL_TZ).isoformat()})})


async def run_if_needed(client=None) -> int | None:
    """Called at the start of a sync. Never raises: a failure is logged and retried next sync."""
    if result() is not None:
        return None
    try:
        return await repair(client)
    except Exception:
        logger.warning("steps/distance re-check failed; it will be retried on the next sync", exc_info=True)
        return None


def main() -> None:
    if not settings.sync_enabled:
        raise SystemExit("Sync is disabled in this mode; nothing was fetched.")
    print(f"Re-checked steps and distance for {asyncio.run(repair())} days.")


if __name__ == "__main__":
    main()
