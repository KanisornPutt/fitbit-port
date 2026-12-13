"""Freeing minute-level data on request (R8-07b). Nothing is ever removed automatically.

`free(years)` removes rows of the five minute-level tables older than the first day of the
month `years` years back, after a kept-forever full backup and after each affected day's
derived numbers (sitting minutes, any daily total `daily_summary` lacks) were saved.
The cutoff applied is stored in `minute_detail_cutoff` (never moves back); the sync and history
import never write minute rows (or rewrite daily totals) at or before it.

Readers of the five tables (all guarded): store.py upserts + recompute_* (skip days <= cutoff),
history_import (floor clamped to the cutoff), api/_queries.py sedentary (falls back to
`daily_derived`), worker.py last_stored_sql (MAX(), unaffected).
"""

import gzip
import logging
import os
import shutil
import sqlite3
import struct
import tempfile
import threading
from collections.abc import Iterable
from datetime import date, datetime, timedelta
from pathlib import Path

from app.app_settings import ACCOUNT_HEALTH_KEY
from app.db import session as db_session

logger = logging.getLogger(__name__)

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


def minute_detail_since(conn: sqlite3.Connection) -> str | None:
    firsts = [
        conn.execute(f"SELECT MIN(substr({c}, 1, 10)) FROM {t}").fetchone()[0] for t, c in MINUTE_TABLES.items()
    ]
    firsts = [f for f in firsts if f]
    return min(firsts) if firsts else None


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
        "minute_detail_since": minute_detail_since(conn),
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

    # R11-03: save each night's heart-rate figures (sleeping HR, lowest 5 min, sound sleep)
    # before the minute rows they come from are freed.
    from app.metrics import sleep_nightly

    sleep_nightly.ensure_sleep_nightly(conn, sleep_nightly.load_sessions(conn, until_end=cutoff), commit=False)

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
    if "heart_rate_minutes" in tables:  # R11-03: a night ending on these days (or the next) keeps its HR figures
        from app.metrics import sleep_nightly

        wake = {d for day in days for d in (day, (date.fromisoformat(day) + timedelta(days=1)).isoformat())}
        sessions = [s for s in sleep_nightly.load_sessions(conn) if s["end_time"][:10] in wake]
        sleep_nightly.ensure_sleep_nightly(conn, sessions, commit=False)
    for day in days:
        value = _queries.compute_sedentary_by_date(conn, day, now, day).get(day)
        if value is not None:
            conn.execute("INSERT OR IGNORE INTO daily_derived (date, sedentary_minutes, computed_at) VALUES (?, ?, ?)", (day, value, stamp))
    for table in tables:
        col = MINUTE_TABLES[table]
        conn.executemany(f"DELETE FROM {table} WHERE substr({col}, 1, 10) = ?", [(d,) for d in days])


def free(years: int, today: date | None = None) -> dict:
    """Free minute detail older than `years` (a user-started, one-off run; R8-07b).
    Backs up the whole database first (a kept-forever `fitbit-before-freeing-*` file; a failed
    backup raises before anything is changed), then derives, deletes, records the cutoff and
    commits; VACUUM comes last and its failure is only reported."""
    if years not in CHOICES:
        raise ValueError("years must be 1-5")
    from app import backup

    if backup.effective_backup_dir()[1] == "chosen_missing":
        raise RuntimeError(
            "Your chosen backup folder isn't available (drive unplugged?), so no safety backup can be saved there. "
            "Reconnect it or reset to the default folder, then try again."
        )
    with _LOCK:
        size_before = db_size_bytes()
        with db_session.get_connection() as conn:
            prior = stored_cutoff(conn)
            cutoff = cutoff_for(years, today).isoformat()
            if (prior and cutoff <= prior) or not _has_rows_before(conn, cutoff):
                return {"removed": {}, "nothing_to_free": True}
            path = backup.run_backup(prefix=backup.BEFORE_FREEING_PREFIX)
            try:
                derive(conn, cutoff)
                removed = delete_old(conn, cutoff)
                _set(conn, CUTOFF_KEY, cutoff)
                conn.commit()
            except BaseException:
                conn.rollback()
                raise
            vacuumed = False
            try:  # the delete is committed; a busy file only means it is not compacted yet
                conn.execute("VACUUM")
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
                vacuumed = True
            except sqlite3.Error:
                logger.warning("VACUUM after freeing minute detail failed; rows are removed", exc_info=True)
        return {
            "removed": removed,
            "nothing_to_free": False,
            "cutoff": cutoff,
            "backup": str(Path(path).resolve()),
            "bytes_before": size_before,
            "bytes_after": db_size_bytes(),
            "vacuumed": vacuumed,
            "committed": True,
        }


# -- bring minute detail back from a backup (R8-09) -----------------------------------------


class BringBackError(Exception):
    """The chosen file can't be used; nothing was changed. The message is shown to the user."""


_NOT_A_BACKUP = "This isn't a FitBit Port backup."


def _uncompressed_estimate(path: Path) -> int:
    if path.name.endswith(".gz"):
        with open(path, "rb") as f:
            f.seek(-4, 2)
            return struct.unpack("<I", f.read(4))[0]  # ISIZE, modulo 2**32
    return path.stat().st_size


def _unpack(source: Path, tmp: Path) -> None:
    try:
        if source.name.endswith(".gz"):
            with gzip.open(source, "rb") as fin, open(tmp, "wb") as fout:
                shutil.copyfileobj(fin, fout, 1024 * 1024)
        else:
            shutil.copyfile(source, tmp)
    except (OSError, EOFError, gzip.BadGzipFile) as exc:
        raise BringBackError(f"Couldn't read that file ({exc}). {_NOT_A_BACKUP}") from exc


def _check_backup_file(tmp: Path) -> str | None:
    """Verify the unpacked file; returns its own minute_detail_cutoff (or None)."""
    try:
        src = sqlite3.connect(f"{tmp.as_uri()}?mode=ro", uri=True)
        try:
            if src.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise BringBackError("That backup file is damaged (its integrity check failed).")
            tables = {r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
            if not {"daily_summary", "app_settings"} <= tables or not tables & set(MINUTE_TABLES):
                raise BringBackError(_NOT_A_BACKUP)
            return _get(src, CUTOFF_KEY)
        finally:
            src.close()
    except sqlite3.DatabaseError as exc:
        raise BringBackError(f"{_NOT_A_BACKUP} ({exc})") from exc


def _check_account(tmp: Path) -> str | None:
    """D-08: refuse a backup from another account, or when no account is saved here. Returns a
    warning for a backup that carries no account (made before the account check existed)."""
    with db_session.get_connection() as live:
        current = _get(live, ACCOUNT_HEALTH_KEY)
        has_data = live.execute("SELECT 1 FROM daily_summary LIMIT 1").fetchone() is not None
    if not current and not has_data:
        raise BringBackError(
            "There's no data here to merge a backup into (fresh install or wiped). "
            "To get a backup's data back, restore it instead."
        )
    src = sqlite3.connect(f"{tmp.as_uri()}?mode=ro", uri=True)
    try:
        theirs = _get(src, ACCOUNT_HEALTH_KEY)
    finally:
        src.close()
    if not current:
        # Data from before accounts were recorded here (the first reconnect hasn't happened yet).
        return "This data doesn't record its Google account yet (reconnect once to record it), so the backup couldn't be checked. It was merged anyway."
    if theirs and theirs != current:
        raise BringBackError(
            "That backup is from a different Google account than the one connected now. "
            "FitBit Port keeps one account's data, so it can't be merged."
        )
    if not theirs:
        return "That backup doesn't record which account it came from (it was made before accounts were checked). It was merged anyway."
    return None


def bring_back(source_path: str | Path) -> dict:
    """Merge the minute detail of a backup (`.db.gz` or `.db`, nightly or kept-forever) back into
    the live database: `INSERT OR IGNORE` of the five minute tables' rows before the current
    cutoff, in one transaction, then lower the cutoff to the backup's own (or clear it).
    Nothing else is touched. A normal backup of the live database is made first; any failure
    before the commit leaves the database unchanged. The chosen file is never modified."""
    from app import backup

    source = Path(source_path).expanduser()
    if not source.is_file() or not source.name.endswith((".db.gz", ".db")):
        raise BringBackError("Choose a FitBit Port backup file (ending .db.gz or .db).")
    folder, _ = backup.effective_backup_dir()
    folder.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(folder).free < 2 * _uncompressed_estimate(source):
        raise BringBackError("Not enough free disk space in the backup folder to unpack that backup.")

    with _LOCK:
        fd, tmp_name = tempfile.mkstemp(prefix=".bring-back-", suffix=".tmp.db", dir=folder)
        tmp = Path(tmp_name)
        try:
            os.close(fd)
            _unpack(source, tmp)
            source_cutoff = _check_backup_file(tmp)
            warning = _check_account(tmp)
            with db_session.get_connection() as probe:
                current = stored_cutoff(probe)
            if not current:
                return {"added": {}, "nothing_to_bring_back": True}
            size_before = db_size_bytes()
            safety = backup.run_backup()  # a failure here raises before anything is changed
            added = _merge(tmp, current, source_cutoff)
            new_cutoff = source_cutoff if source_cutoff and source_cutoff < current else (current if source_cutoff else None)
            return {
                "added": added,
                "nothing_to_bring_back": False,
                "warning": warning,
                "new_cutoff": new_cutoff,
                "backup": str(Path(safety).resolve()),
                "bytes_before": size_before,
                "bytes_after": db_size_bytes(),
            }
        finally:
            tmp.unlink(missing_ok=True)
            for ext in ("-wal", "-shm", "-journal"):
                Path(str(tmp) + ext).unlink(missing_ok=True)


def _merge(tmp: Path, current: str, source_cutoff: str | None) -> dict[str, int]:
    conn = sqlite3.connect(db_session.DB_PATH.resolve().as_uri(), uri=True, timeout=30, isolation_level=None)
    try:
        conn.execute("PRAGMA busy_timeout = 30000")
        conn.execute("ATTACH DATABASE ? AS src", (f"{tmp.as_uri()}?mode=ro",))
        added: dict[str, int] = {}
        try:
            conn.execute("BEGIN IMMEDIATE")
            src_tables = {r[0] for r in conn.execute("SELECT name FROM src.sqlite_master WHERE type = 'table'")}
            for table, col in MINUTE_TABLES.items():
                if table not in src_tables:
                    continue
                have = [r[1] for r in conn.execute(f"PRAGMA main.table_info({table})")]
                theirs = {r[1] for r in conn.execute(f"PRAGMA src.table_info({table})")}
                cols = ", ".join(c for c in have if c in theirs)
                cur = conn.execute(
                    f"INSERT OR IGNORE INTO main.{table} ({cols}) SELECT {cols} FROM src.{table} WHERE {col} < ?", (current,)
                )
                added[table] = max(cur.rowcount, 0)
            if source_cutoff and source_cutoff < current:
                _set(conn, CUTOFF_KEY, source_cutoff)
            elif not source_cutoff:  # the backup had all its minute detail
                conn.execute("DELETE FROM app_settings WHERE key = ?", (CUTOFF_KEY,))
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.execute("DETACH DATABASE src")
        return added
    finally:
        conn.close()
