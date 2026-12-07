"""One-time migration of the per-reading `heart_rate` table into `heart_rate_minutes` (R8-04).

Safe by construction:
- batches of one local day (a time range of the old table), each in its own transaction
  together with the progress marker, so an interrupted run resumes after the last finished day;
- idempotent: a day is merged with `store.write_minutes`, so re-running a day changes nothing,
  and minutes the live sync already wrote into the new table are merged, not overwritten;
- the old table is dropped only after every old minute is verified present in the new table
  (and the count compared with `COUNT(DISTINCT substr(timestamp, 1, 16))`), then `VACUUM`;
- runs only while the old table exists, so on a migrated (or new) database it does nothing.

Run by hand:  cd backend && uv run python -m app.sync.migrate_hr
It also starts by itself, in a background thread, when the server starts on a database that
still has the old table (`start_in_background`).
"""

import json
import logging
import sys
import threading
from collections.abc import Callable
from datetime import date, timedelta

from app.db import session as db_session
from app.db.session import get_connection, init_db
from app.sync import store

logger = logging.getLogger(__name__)

CURSOR_KEY = "hr_migration_last_day"
DONE_KEY = "hr_minutes_migrated"

_run_lock = threading.Lock()


class MigrationError(RuntimeError):
    pass


def old_table_exists(conn=None) -> bool:
    def check(c) -> bool:
        return c.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'heart_rate'"
        ).fetchone() is not None

    if conn is not None:
        return check(conn)
    with get_connection() as c:
        return check(c)


def _setting(conn, key: str) -> str | None:
    row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return row[0] if row else None


def _put(conn, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )


def _verify(conn) -> dict:
    expected = conn.execute("SELECT COUNT(DISTINCT substr(timestamp, 1, 16)) FROM heart_rate").fetchone()[0]
    missing = conn.execute(
        "SELECT COUNT(*) FROM (SELECT DISTINCT substr(timestamp, 1, 16) AS m FROM heart_rate)"
        " WHERE m NOT IN (SELECT minute FROM heart_rate_minutes)"
    ).fetchone()[0]
    actual = conn.execute("SELECT COUNT(*) FROM heart_rate_minutes").fetchone()[0]
    # `actual` may exceed `expected`: the live sync keeps adding minutes to the new table.
    if missing or actual < expected:
        raise MigrationError(
            f"verification failed: {expected} old minutes, {actual} new rows, {missing} old minutes missing"
        )
    return {"old_minutes": expected, "new_rows": actual}


def migrate_heart_rate_to_minutes(on_batch: Callable[[str, int], None] | None = None) -> dict:
    """Convert the old table (see module docstring). `on_batch(day, readings)` is called after
    each committed day (progress output; tests use it to interrupt)."""
    with _run_lock:
        return _migrate(on_batch)


def _migrate(on_batch) -> dict:
    size_before = db_session.DB_PATH.stat().st_size if db_session.DB_PATH.exists() else 0
    with get_connection() as conn:
        if not old_table_exists(conn):
            return {"status": "nothing-to-do"}
        lo, hi = conn.execute(
            "SELECT MIN(substr(timestamp, 1, 10)), MAX(substr(timestamp, 1, 10)) FROM heart_rate"
        ).fetchone()
        readings = days = 0
        if lo:
            last_done = _setting(conn, CURSOR_KEY)
            day = date.fromisoformat(lo)
            if last_done and last_done >= lo:
                day = date.fromisoformat(last_done) + timedelta(days=1)
            end = date.fromisoformat(hi)
            while day <= end:
                nxt = day + timedelta(days=1)
                rows = conn.execute(
                    "SELECT timestamp, bpm, motion_context FROM heart_rate WHERE timestamp >= ? AND timestamp < ?",
                    (day.isoformat(), nxt.isoformat()),
                ).fetchall()
                if rows:
                    store.write_minutes(conn, store.aggregate_minutes(rows))
                _put(conn, CURSOR_KEY, day.isoformat())
                conn.commit()  # the day's minutes and the marker land together
                readings += len(rows)
                days += 1
                if on_batch:
                    on_batch(day.isoformat(), len(rows))
                day = nxt

        verified = _verify(conn)
        conn.execute("DROP TABLE heart_rate")
        _put(conn, DONE_KEY, "1")
        conn.commit()

    with get_connection() as conn:
        conn.isolation_level = None  # VACUUM cannot run inside a transaction
        conn.execute("VACUUM")
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    size_after = db_session.DB_PATH.stat().st_size
    return {
        "status": "migrated", "days": days, "readings": readings, **verified,
        "size_before_bytes": size_before, "size_after_bytes": size_after,
    }


def start_in_background() -> threading.Thread | None:
    """Server start-up hook: migrate in a daemon thread, only if the old table exists."""
    if not old_table_exists():
        return None

    def run() -> None:
        try:
            logger.info("heart-rate migration started: %s", migrate_heart_rate_to_minutes())
        except Exception:  # noqa: BLE001 - never take the server down; it resumes next start
            logger.exception("heart-rate migration failed; it resumes at the next start")

    thread = threading.Thread(target=run, name="hr-migration", daemon=True)
    thread.start()
    return thread


def main() -> int:
    init_db()
    if not old_table_exists():
        print(json.dumps({"status": "nothing-to-do"}))
        return 0
    print(f"database: {db_session.DB_PATH}", flush=True)
    try:
        result = migrate_heart_rate_to_minutes(
            lambda day, n: print(f"  {day}: {n} readings", flush=True)
        )
    except MigrationError as exc:
        print(f"FAILED, old table kept: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
