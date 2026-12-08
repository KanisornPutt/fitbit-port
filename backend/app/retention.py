"""Optional shrinking of minute-level data (R8-07).

Setting `minute_detail_keep_years` (absent / "0" = keep everything, the default). With a limit
of N years, rows of the five minute-level tables older than the first day of the month N years
back are removed, but only right after a successful backup, and only after each affected day's
derived numbers (sitting minutes, and any daily total `daily_summary` lacks) were saved.
The cutoff applied is stored in `minute_detail_cutoff`; the sync, history import and Takeout
import never write minute rows (or rewrite daily totals) at or before it.

Readers of the five tables (all guarded): store.py upserts + recompute_* (skip days <= cutoff),
history_import (floor clamped to the cutoff), takeout importer (_apply skips days <= cutoff),
api/_queries.py sedentary (falls back to `daily_derived`), worker.py last_stored_sql (MAX(),
unaffected), takeout _api_has (only consulted for days it then skips).
"""

import logging
import sqlite3
import threading
from collections.abc import Callable, Iterable
from datetime import date, datetime, timedelta

from app.db import session as db_session

logger = logging.getLogger(__name__)

KEEP_KEY = "minute_detail_keep_years"
CUTOFF_KEY = "minute_detail_cutoff"
CHOICES = (1, 2, 3, 4, 5)

# table -> time column (ISO text starting with the local date)
MINUTE_TABLES = {
    "steps_intervals": "start_time",
    "heart_rate_minutes": "minute",
    "azm_intervals": "start_time",
    "distance_intervals": "start_time",
    "active_energy_intervals": "start_time",
}
# daily_summary key each interval table's total lives under, and the table's store.recompute_*.
_SUMMARY_FIELDS = {
    "steps_intervals": ("steps", "recompute_daily_steps"),
    "distance_intervals": ("distance_mm", "recompute_daily_distance"),
    "azm_intervals": ("active_zone_minutes_by_zone", "recompute_daily_azm"),
    "active_energy_intervals": ("active_energy_kcal", "recompute_daily_active_energy"),
}
# History-import data types backed by a minute table.
MINUTE_DATA_TYPES = frozenset({"steps", "heart-rate", "active-zone-minutes", "distance", "active-energy-burned"})

_LOCK = threading.Lock()


def cutoff_for(years: int, today: date | None = None) -> date:
    """First day of the month `years` years before `today` (local)."""
    from app.api._queries import TZ

    today = today or datetime.now(TZ).date()
    return date(today.year - years, today.month, 1)


def _get(conn: sqlite3.Connection, key: str) -> str | None:
    # fetchall (not fetchone): finish the statement so no read snapshot lingers on a connection
    # that is about to write (WAL would then refuse the write with "database is locked").
    rows = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchall()
    return rows[0][0] if rows and rows[0][0] else None


def _set(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )


def keep_years(conn: sqlite3.Connection) -> int:
    try:
        n = int(_get(conn, KEEP_KEY) or 0)
    except ValueError:
        return 0
    return n if n in CHOICES else 0


def stored_cutoff(conn: sqlite3.Connection) -> str | None:
    """ISO date of the last prune, or None when nothing was ever removed."""
    return _get(conn, CUTOFF_KEY)


def keep_dates(conn: sqlite3.Connection, dates: Iterable[str]) -> set[str]:
    """`dates` minus the days at or before the applied cutoff (minute data is gone there)."""
    cutoff = stored_cutoff(conn)
    return {d for d in dates if not cutoff or d > cutoff}


def clamp_floor(conn: sqlite3.Connection, floor: date | None) -> date | None:
    cutoff = stored_cutoff(conn)
    if floor is None or not cutoff:
        return floor
    return max(floor, date.fromisoformat(cutoff))


# -- sizes and estimates ---------------------------------------------------------------------


def db_size_bytes() -> int:
    p = db_session.DB_PATH
    if p.exists():
        try:  # fold the write-ahead log in so the file size is the real one
            with db_session.get_connection() as conn:
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        except sqlite3.Error:
            pass
    return p.stat().st_size if p.exists() else 0


def _table_bytes(conn: sqlite3.Connection) -> dict[str, int] | None:
    """Bytes per minute table incl. its indexes via `dbstat`, or None when unavailable."""
    try:
        out = {}
        for table in MINUTE_TABLES:
            names = [table] + [
                r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ?", (table,))
            ]
            marks = ",".join("?" * len(names))
            out[table] = conn.execute(f"SELECT COALESCE(SUM(pgsize), 0) FROM dbstat WHERE name IN ({marks})", names).fetchone()[0]
        return out
    except sqlite3.Error:
        return None


def estimate(conn: sqlite3.Connection, today: date | None = None) -> dict:
    """Current setting, file size and, per choice, rows and approximate bytes freed."""
    sizes = _table_bytes(conn)
    file_size = db_size_bytes()
    totals = {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in MINUTE_TABLES}
    all_rows = sum(totals.values())
    choices = []
    for years in CHOICES:
        cutoff = cutoff_for(years, today).isoformat()
        old = {t: conn.execute(f"SELECT COUNT(*) FROM {t} WHERE {c} < ?", (cutoff,)).fetchone()[0] for t, c in MINUTE_TABLES.items()}
        if sizes is not None:
            freed = sum(sizes[t] * old[t] / totals[t] for t in MINUTE_TABLES if totals[t])
        else:
            freed = file_size * sum(old.values()) / all_rows if all_rows else 0
        choices.append({"years": years, "cutoff": cutoff, "rows": sum(old.values()), "approx_bytes_freed": int(freed)})
    return {
        "keep_years": keep_years(conn),
        "cutoff_applied": stored_cutoff(conn),
        "db_bytes": file_size,
        "choices": choices,
    }


# -- pruning ---------------------------------------------------------------------------------


def derive(conn: sqlite3.Connection, cutoff: str, now: datetime | None = None) -> int:
    """Save the derived numbers of every day up to and including `cutoff` (sitting minutes;
    daily totals missing from `daily_summary`). Returns the days stored. Caller commits."""
    from app.api import _queries
    from app.sync import store

    now = now or datetime.now(_queries.TZ)
    first = conn.execute("SELECT MIN(substr(start_time, 1, 10)) FROM steps_intervals").fetchone()[0]
    first_hr = conn.execute("SELECT MIN(substr(minute, 1, 10)) FROM heart_rate_minutes").fetchone()[0]
    firsts = [d for d in (first, first_hr) if d]
    stored = 0
    if firsts:
        day, last = date.fromisoformat(min(firsts)), date.fromisoformat(cutoff)
        stamp = datetime.now().astimezone().isoformat()
        while day <= last:
            end = min(day + timedelta(days=30), last)
            values = _queries.compute_sedentary_by_date(conn, day.isoformat(), now, end.isoformat())
            rows = [(d, v, stamp) for d, v in values.items() if v is not None]
            conn.executemany(
                "INSERT INTO daily_derived (date, sedentary_minutes, computed_at) VALUES (?, ?, ?)"
                " ON CONFLICT(date) DO UPDATE SET sedentary_minutes = excluded.sedentary_minutes,"
                " computed_at = excluded.computed_at",
                rows,
            )
            stored += len(rows)
            day = end + timedelta(days=1)

    # Totals the summary lacks (the interval tables are their only source).
    for table, (key, fn) in _SUMMARY_FIELDS.items():
        days = {
            r[0]
            for r in conn.execute(
                f"SELECT DISTINCT substr(start_time, 1, 10) FROM {table} WHERE start_time < ?"
                " AND substr(start_time, 1, 10) NOT IN (SELECT date FROM daily_summary"
                " WHERE json_extract(payload_json, ?) IS NOT NULL)",
                (cutoff, f"$.{key}"),
            )
        }
        if days:
            getattr(store, fn)(conn, days)
    return stored


def _has_rows_before(conn: sqlite3.Connection, cutoff: str) -> bool:
    return any(
        conn.execute(f"SELECT 1 FROM {t} WHERE {c} < ? LIMIT 1", (cutoff,)).fetchone()
        for t, c in MINUTE_TABLES.items()
    )


def delete_old(conn: sqlite3.Connection, cutoff: str) -> dict[str, int]:
    removed = {}
    for table, col in MINUTE_TABLES.items():
        removed[table] = conn.execute(f"DELETE FROM {table} WHERE {col} < ?", (cutoff,)).rowcount
    return removed


def derive_and_drop_days(conn: sqlite3.Connection, tables: Iterable[str], days: Iterable[str], now: datetime | None = None) -> None:
    """For days whose minute rows were just written by an import (and were never stored before):
    save their sitting minutes (never over an existing value), then remove those minute rows.
    Caller commits. Daily totals must already have been written by the import."""
    from app.api import _queries

    now = now or datetime.now(_queries.TZ)
    stamp = datetime.now().astimezone().isoformat()
    days = sorted(days)
    for day in days:
        value = _queries.compute_sedentary_by_date(conn, day, now, day).get(day)
        if value is not None:
            conn.execute("INSERT OR IGNORE INTO daily_derived (date, sedentary_minutes, computed_at) VALUES (?, ?, ?)", (day, value, stamp))
    for table in tables:
        col = MINUTE_TABLES[table]
        conn.executemany(f"DELETE FROM {table} WHERE substr({col}, 1, 10) = ?", [(d,) for d in days])


def apply(years: int, backup_fn: Callable[[], object] | None = None, today: date | None = None) -> dict:
    """Set the limit; when it removes anything: backup, derive, delete, record the cutoff, VACUUM.
    A failed backup raises before anything is changed (the setting is not stored either)."""
    if years not in (0, *CHOICES):
        raise ValueError("keep_years must be 0 (keep everything) or 1-5")
    from app import backup

    with _LOCK:
        size_before = db_size_bytes()
        removed: dict[str, int] = {}
        backup_name = None
        vacuumed = False
        with db_session.get_connection() as conn:
            prior = stored_cutoff(conn)
            cutoff = cutoff_for(years, today).isoformat() if years else None
            if cutoff and (not prior or cutoff > prior) and _has_rows_before(conn, cutoff):
                path = (backup_fn or (lambda: backup.run_backup(shrink=False)))()
                backup_name = getattr(path, "name", None)
                _set(conn, KEEP_KEY, str(years))
                try:
                    derive(conn, cutoff)
                    removed = delete_old(conn, cutoff)
                    _set(conn, CUTOFF_KEY, cutoff)
                    conn.commit()
                except BaseException:
                    conn.rollback()
                    raise
                try:  # the delete is committed; a busy file only means it is not compacted yet
                    conn.execute("VACUUM")
                    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
                    vacuumed = True
                except sqlite3.Error:
                    logger.warning("VACUUM after minute-detail shrink failed; rows are removed", exc_info=True)
            else:
                _set(conn, KEEP_KEY, str(years))
                conn.commit()
        return {
            "keep_years": years,
            "cutoff": cutoff,
            "removed": removed,
            "vacuumed": vacuumed or not removed,
            "backup": backup_name,
            "bytes_before": size_before,
            "bytes_after": db_size_bytes(),
        }


def apply_current() -> dict | None:
    """After a scheduled/manual backup: re-apply the saved limit (the cutoff moves forward as
    time passes). The backup just taken counts, so no second one is made."""
    with db_session.get_connection() as conn:
        years = keep_years(conn)
    if not years:
        return None
    from app import backup

    latest = backup.list_backups()
    return apply(years, backup_fn=lambda: latest[-1] if latest else backup.run_backup(shrink=False))
