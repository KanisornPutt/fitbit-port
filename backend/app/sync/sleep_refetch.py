"""One-off re-fetch of every stored sleep record (R11-01, D8).

Nights stored before 0.11 lack `short_awakenings` (the restlessness input), `main_sleep`
and `nap`. The first sync after the upgrade fetches the whole stored span again, in
`sync_chunk_days` pieces, and upserts it; `app_settings.sleep_refetch_done` records that it
ran, so it happens once. `make sleep-refetch` (or `python -m app.sync.sleep_refetch`) forces it.
Nights the API no longer returns keep their current data. A failed run leaves the flag unset,
so the next sync tries again.
"""

import asyncio
import logging
from datetime import datetime, timedelta

from app import app_settings
from app.config import settings
from app.db.session import get_connection
from app.health_api.client import LOCAL_TZ, HealthApiClient
from app.sync import store

logger = logging.getLogger(__name__)

FLAG = "sleep_refetch_done"


def is_done() -> bool:
    return app_settings.get_setting(FLAG) == "1"


async def refetch(client=None) -> int:
    """Fetch and upsert every stored night again; sets the flag on success. Returns the
    number of records written. With nothing stored there is nothing to repair."""
    with get_connection() as conn:
        span = conn.execute("SELECT MIN(start_time), MAX(end_time) FROM sleep_sessions").fetchone()
    if not span or not span[0]:
        app_settings.set_settings({FLAG: "1"})
        return 0
    first = datetime.fromisoformat(span[0]).astimezone(LOCAL_TZ) - timedelta(days=1)
    last = datetime.fromisoformat(span[1]).astimezone(LOCAL_TZ) + timedelta(days=1)
    client = client or HealthApiClient()
    chunk = timedelta(days=settings.sync_chunk_days)
    written = 0
    start = first
    while start < last:
        end = min(start + chunk, last)
        records = await client.get_sleep_sessions(start, end)
        with get_connection() as conn:
            written += store.upsert_sleep_sessions(conn, records)
            conn.commit()
        start = end
    app_settings.set_settings({FLAG: "1"})
    logger.info("sleep re-fetch done: %d records", written)
    return written


async def run_if_needed(client=None) -> int | None:
    """Called at the start of a sync. Never raises: a failure is logged and retried next sync."""
    if is_done():
        return None
    try:
        return await refetch(client)
    except Exception:
        logger.warning("sleep re-fetch failed; it will be retried on the next sync", exc_info=True)
        return None


def main() -> None:
    if not settings.sync_enabled:
        raise SystemExit("Sync is disabled in this mode; nothing was fetched.")
    app_settings.set_settings({FLAG: "0"})
    print(f"Re-fetched {asyncio.run(refetch())} sleep records.")


if __name__ == "__main__":
    main()
