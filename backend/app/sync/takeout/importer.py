"""The Takeout import: scan, then per data type parse each file, drop the days the
API already has (API wins), write the rest with the same store functions the sync
uses, and commit file by file so an interrupted run resumes.

Gap filling: a (type, date) is "the API's" when the matching table already has data
for that local date and the date is not one this importer filled earlier
(`takeout_imported_dates`; sleep sessions and workouts are told apart by their
`takeout-` id prefix). Interval-backed types (steps, distance, active zone minutes)
go through the same upserts, which recompute the day totals from all stored
intervals, so no separate recompute step is needed. Baselines, recovery and trends
are computed on read.
"""

import asyncio
import json
import logging
import zipfile
from datetime import UTC, datetime
from pathlib import Path

from app import retention
from app.db.session import get_connection
from app.sync import store
from app.sync.takeout.parsers import PARSERS, ParseError
from app.sync.takeout.source import Entry, ExportSource, SourceError, classify

logger = logging.getLogger(__name__)

# Types in import order, with their plain-words labels.
TYPES: dict[str, str] = {
    "sleep": "Sleep",
    "steps": "Steps",
    "resting-heart-rate": "Resting heart rate",
    "heart-rate-variability": "Heart rate variability",
    "oxygen-saturation": "Blood oxygen (SpO2)",
    "respiratory-rate": "Breathing rate",
    "skin-temperature": "Skin temperature",
    "active-zone-minutes": "Active zone minutes",
    "workouts": "Workouts",
    "distance": "Distance",
    "total-calories": "Calories",
}
# types whose per-file values must be merged across files before writing
_MERGED = {"total-calories"}
_VITALS_METRIC = {
    "resting-heart-rate": "resting_heart_rate_bpm",
    "heart-rate-variability": "heart_rate_variability_ms",
    "oxygen-saturation": "oxygen_saturation_avg_pct",
    "respiratory-rate": "respiratory_rate_breaths_per_min",
    "skin-temperature": "skin_temp_nightly_celsius",
}
_META_KEY = "takeout_import"
_MAX_LISTED = 40
_MAX_ERRORS = 20

_running = False
_task: asyncio.Task | None = None


class TakeoutError(Exception):
    """A problem with the path or export, in words fit to show the user."""


class AlreadyRunning(TakeoutError):
    pass


def is_running() -> bool:
    return _running


def _now() -> str:
    return datetime.now(UTC).isoformat()


# --- validation and scan ------------------------------------------------------------


def validate_path(raw: str) -> Path:
    text = (raw or "").strip()
    if not text:
        raise TakeoutError("Enter the path of the downloaded .zip or its unzipped folder.")
    path = Path(text).expanduser()
    if not path.is_absolute():
        raise TakeoutError("Enter the full path, starting with / (or ~/).")
    if not path.exists():
        raise TakeoutError("Nothing was found at that path. Check it and try again.")
    path = path.resolve()
    if path.is_file() and not zipfile.is_zipfile(path):
        raise TakeoutError("That file is not a .zip. Pick the Takeout .zip or its unzipped folder.")
    if not path.is_file() and not path.is_dir():
        raise TakeoutError("That path is neither a .zip nor a folder.")
    return path


def _open_and_scan(path: Path) -> tuple[ExportSource, dict[str, list[Entry]], list[str]]:
    try:
        source = ExportSource(path)
    except SourceError as exc:
        raise TakeoutError(str(exc)) from exc
    by_type: dict[str, list[Entry]] = {}
    unknown: list[str] = []
    known = 0
    for entry in sorted(source.entries, key=lambda e: e.path):
        kind = classify(entry.path)
        if kind == "":
            continue
        if kind is False:
            unknown.append(entry.path)
            continue
        known += 1
        if kind is not None:
            by_type.setdefault(kind, []).append(entry)
    if known == 0:
        source.close()
        raise TakeoutError(
            "That does not look like a Fitbit export: none of the expected files "
            "(sleep, steps, heart rate and so on) were found in it."
        )
    return source, by_type, unknown


# --- state -----------------------------------------------------------------------


def _meta(conn) -> dict:
    row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (_META_KEY,)).fetchone()
    return json.loads(row[0]) if row and row[0] else {}


def _save_meta(conn, meta: dict) -> None:
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?, ?)"
        " ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (_META_KEY, json.dumps(meta)),
    )


def _state(conn, kind: str) -> dict:
    row = conn.execute(
        "SELECT status, rows_imported, skipped_existing, first_date, last_date, files_total, files_done,"
        " errors_json FROM takeout_import_state WHERE type = ?", (kind,),
    ).fetchone()
    if not row:
        return {"status": "pending", "rows_imported": 0, "skipped_existing": 0, "first_date": None,
                "last_date": None, "files_total": 0, "files_done": 0, "errors": []}
    keys = ("status", "rows_imported", "skipped_existing", "first_date", "last_date", "files_total", "files_done")
    st = dict(zip(keys, row[:7]))
    st["errors"] = json.loads(row[7])
    return st


def _save_state(conn, kind: str, st: dict) -> None:
    conn.execute(
        """
        INSERT INTO takeout_import_state (type, status, rows_imported, skipped_existing, first_date, last_date,
                                          files_total, files_done, errors_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(type) DO UPDATE SET status = excluded.status, rows_imported = excluded.rows_imported,
            skipped_existing = excluded.skipped_existing, first_date = excluded.first_date,
            last_date = excluded.last_date, files_total = excluded.files_total,
            files_done = excluded.files_done, errors_json = excluded.errors_json, updated_at = excluded.updated_at
        """,
        (kind, st["status"], st["rows_imported"], st["skipped_existing"], st["first_date"], st["last_date"],
         st["files_total"], st["files_done"], json.dumps(st["errors"][:_MAX_ERRORS]), _now()),
    )


# --- gap filling ---------------------------------------------------------------------


def _api_has(conn, kind: str, day: str) -> bool:
    """True when the API (not an earlier run of this import) already has `kind` for `day`."""
    if kind == "sleep":
        q = ("SELECT 1 FROM sleep_sessions WHERE substr(end_time, 1, 10) = ? AND id NOT LIKE 'takeout-%'", (day,))
        return conn.execute(*q).fetchone() is not None
    if kind == "workouts":
        q = ("SELECT 1 FROM workouts WHERE substr(start_time, 1, 10) = ? AND id NOT LIKE 'takeout-%'", (day,))
        return conn.execute(*q).fetchone() is not None
    if conn.execute("SELECT 1 FROM takeout_imported_dates WHERE type = ? AND date = ?", (kind, day)).fetchone():
        return False
    queries: list[tuple[str, tuple]]
    if kind == "steps":
        queries = [
            ("SELECT 1 FROM steps_intervals WHERE substr(start_time, 1, 10) = ?", (day,)),
            ("SELECT 1 FROM daily_summary WHERE date = ? AND json_extract(payload_json, '$.steps') IS NOT NULL", (day,)),
        ]
    elif kind == "distance":
        queries = [("SELECT 1 FROM distance_intervals WHERE substr(start_time, 1, 10) = ?", (day,))]
    elif kind == "active-zone-minutes":
        queries = [("SELECT 1 FROM azm_intervals WHERE substr(start_time, 1, 10) = ?", (day,))]
    elif kind == "total-calories":
        queries = [("SELECT 1 FROM daily_summary WHERE date = ? AND json_extract(payload_json, '$.total_calories_kcal') IS NOT NULL", (day,))]
    else:
        queries = [("SELECT 1 FROM vitals_daily WHERE date = ? AND metric = ? AND value IS NOT NULL", (day, _VITALS_METRIC[kind]))]
    return any(conn.execute(sql, params).fetchone() for sql, params in queries)


# kind -> (minute table, daily_summary key) for the kinds that have minute rows
_OLD_TABLE = {
    "steps": ("steps_intervals", "steps"),
    "distance": ("distance_intervals", "distance_mm"),
    "active-zone-minutes": ("azm_intervals", "active_zone_minutes_by_zone"),
}


def _summary_has(conn, kind: str, day: str) -> bool:
    key = _OLD_TABLE[kind][1]
    return conn.execute(
        "SELECT 1 FROM daily_summary WHERE date = ? AND json_extract(payload_json, ?) IS NOT NULL", (day, f"$.{key}")
    ).fetchone() is not None


def _write(conn, kind: str, records: list[dict], respect_cutoff: bool = True) -> None:
    if kind == "sleep":
        store.upsert_sleep_sessions(conn, records)
    elif kind == "workouts":
        store.upsert_workouts(conn, records)
    elif kind == "steps":
        store.upsert_steps(conn, records, respect_cutoff)
    elif kind == "distance":
        store.upsert_distance(conn, records, respect_cutoff)
    elif kind == "active-zone-minutes":
        store.upsert_active_zone_minutes(conn, records, respect_cutoff)
    elif kind == "total-calories":
        store.upsert_total_calories(conn, records)
    elif kind == "resting-heart-rate":
        store.upsert_daily_resting_heart_rate(conn, records)
    elif kind == "heart-rate-variability":
        store.upsert_daily_heart_rate_variability(conn, records)
    elif kind == "oxygen-saturation":
        store.upsert_daily_oxygen_saturation(conn, records)
    elif kind == "respiratory-rate":
        store.upsert_daily_respiratory_rate(conn, records)
    elif kind == "skin-temperature":
        for r in records:  # no baseline in the export: store the nightly value only
            store._upsert_vitals(conn, r["date"].isoformat(), "skin_temp_nightly_celsius", r["nightly_celsius"])
    else:  # pragma: no cover
        raise ValueError(kind)


def _apply(conn, kind: str, buckets: dict[str, list[dict]], st: dict) -> None:
    """Write the days the API doesn't have; count the rest as skipped."""
    take: list[dict] = []
    days: list[str] = []
    old_take: list[dict] = []
    old_days: list[str] = []
    cutoff = retention.stored_cutoff(conn) if kind in _OLD_TABLE else None
    for day in sorted(buckets):
        if cutoff and day <= cutoff:
            # R8-07: minute detail this old was removed on purpose, but daily totals the DB never
            # had (older devices) are kept: write, derive, drop the minute rows again.
            if day < cutoff and not _summary_has(conn, kind, day):
                old_take.extend(buckets[day])
                old_days.append(day)
            else:
                st["skipped_existing"] += len(buckets[day])
        elif _api_has(conn, kind, day):
            st["skipped_existing"] += len(buckets[day])
        else:
            take.extend(buckets[day])
            days.append(day)
    if old_take:
        _write(conn, kind, old_take, respect_cutoff=False)
        retention.derive_and_drop_days(conn, [_OLD_TABLE[kind][0]], old_days)
        st["rows_imported"] += len(old_take)
        st["first_date"] = min(filter(None, [st["first_date"], old_days[0]]))
        st["last_date"] = max(filter(None, [st["last_date"], old_days[-1]]))
        conn.executemany("INSERT OR IGNORE INTO takeout_imported_dates (type, date) VALUES (?, ?)",
                         [(kind, d) for d in old_days])
    if not take:
        return
    _write(conn, kind, take)
    st["rows_imported"] += len(take)
    st["first_date"] = min(filter(None, [st["first_date"], days[0]]))
    st["last_date"] = max(filter(None, [st["last_date"], days[-1]]))
    if kind not in ("sleep", "workouts"):
        conn.executemany("INSERT OR IGNORE INTO takeout_imported_dates (type, date) VALUES (?, ?)",
                         [(kind, d) for d in days])


def _err(st: dict, message: str) -> None:
    if message not in st["errors"] and len(st["errors"]) < _MAX_ERRORS:
        st["errors"].append(message)


def _import_type(source: ExportSource, kind: str, entries: list[Entry]) -> None:
    parse = PARSERS[kind]
    with get_connection() as conn:
        st = _state(conn, kind)
        done = {r[0] for r in conn.execute("SELECT file FROM takeout_files_done WHERE type = ?", (kind,))}
        st.update(status="running", files_total=len(entries))
        _save_state(conn, kind, st)
        conn.commit()

    merged: dict[str, list[dict]] = {}
    merged_keys: list[str] = []
    for entry in entries:
        if entry.key in done:
            continue
        name = entry.path.rsplit("/", 1)[-1]
        try:
            buckets, invalid = parse(source.read(entry))
        except (ParseError, SourceError, OSError, zipfile.BadZipFile) as exc:
            with get_connection() as conn:
                _err(st, f"{name}: could not be read ({exc})")
                _save_state(conn, kind, st)
                conn.commit()
            continue
        with get_connection() as conn:
            if invalid:
                _err(st, f"{name}: {invalid} entries could not be read and were skipped")
            if kind in _MERGED:
                for day, recs in buckets.items():
                    cur = merged.setdefault(day, [{"date": recs[0]["date"], "kcal": 0.0}])
                    cur[0]["kcal"] = round(cur[0]["kcal"] + recs[0]["kcal"], 2)
                merged_keys.append(entry.key)
            else:
                _apply(conn, kind, buckets, st)
                conn.execute("INSERT OR IGNORE INTO takeout_files_done (file, type) VALUES (?, ?)", (entry.key, kind))
                st["files_done"] += 1
            _save_state(conn, kind, st)
            conn.commit()

    with get_connection() as conn:
        if kind in _MERGED and merged_keys:
            _apply(conn, kind, merged, st)
            conn.executemany("INSERT OR IGNORE INTO takeout_files_done (file, type) VALUES (?, ?)",
                             [(k, kind) for k in merged_keys])
            st["files_done"] += len(merged_keys)
        st["status"] = "failed" if st["files_done"] == 0 and st["errors"] else "done"
        _save_state(conn, kind, st)
        conn.commit()


# --- running ---------------------------------------------------------------------------


def _reset(conn) -> None:
    conn.execute("DELETE FROM takeout_import_state")
    conn.execute("DELETE FROM takeout_files_done")


def run_import(path: Path | str, restart: bool = False) -> None:
    """Blocking import (the background task runs this in a thread)."""
    global _running
    p = validate_path(str(path))
    source, by_type, unknown = _open_and_scan(p)
    try:
        with get_connection() as conn:
            meta = _meta(conn)
            if restart or meta.get("path") != str(p):
                _reset(conn)
            _save_meta(conn, {
                "path": str(p), "status": "running", "started_at": _now(), "finished_at": None,
                "unknown_count": len(unknown), "unknown_files": unknown[:_MAX_LISTED], "error": None,
            })
            for kind in TYPES:
                if kind not in by_type:
                    st = _state(conn, kind)
                    st.update(status="absent", files_total=0)
                    _save_state(conn, kind, st)
            conn.commit()
        for kind in TYPES:
            if kind in by_type:
                try:
                    _import_type(source, kind, by_type[kind])
                except Exception as exc:  # noqa: BLE001 - one type failing must not stop the rest
                    logger.warning("takeout import failed for %s: %s", kind, exc)
                    with get_connection() as conn:
                        st = _state(conn, kind)
                        st["status"] = "failed"
                        _err(st, f"Stopped: {exc}")
                        _save_state(conn, kind, st)
                        conn.commit()
        with get_connection() as conn:
            _save_meta(conn, {**_meta(conn), "status": "done", "finished_at": _now()})
            conn.commit()
    finally:
        source.close()
        _running = False


def check_source(raw_path: str):
    """Validate the path and scan it (raises TakeoutError). Blocking file I/O:
    callers on the event loop run it in a worker thread."""
    path = validate_path(raw_path)
    source, _, _ = _open_and_scan(path)  # fail fast on "not a Fitbit export"
    source.close()
    return path


def start(raw_path: str, restart: bool = False, *, checked_path=None) -> None:
    """Validate (raises TakeoutError) and start the import as a background task.
    Must be called on the event loop; pass `checked_path` from `check_source` to
    skip the blocking check here."""
    global _running, _task
    if _running:
        raise AlreadyRunning("An import is already running.")
    path = checked_path if checked_path is not None else check_source(raw_path)
    _running = True

    async def _go() -> None:
        try:
            await asyncio.to_thread(run_import, path, restart)
        except Exception:  # noqa: BLE001
            logger.exception("takeout import crashed")
            global _running
            _running = False
            with get_connection() as conn:
                _save_meta(conn, {**_meta(conn), "status": "failed", "error": "The import stopped unexpectedly."})
                conn.commit()

    _task = asyncio.get_running_loop().create_task(_go())


def progress() -> dict:
    with get_connection() as conn:
        meta = _meta(conn)
        states = {k: _state(conn, k) for k in TYPES}
    types = []
    for kind, label in TYPES.items():
        st = states[kind]
        if st["status"] == "running" and not _running:
            st = {**st, "status": "failed", "errors": [*st["errors"], "Interrupted. Start the import again to resume."]}
        types.append({
            "type": kind, "label": label, "status": st["status"], "rows_imported": st["rows_imported"],
            "skipped_existing": st["skipped_existing"], "first_date": st["first_date"],
            "last_date": st["last_date"], "files_total": st["files_total"], "files_done": st["files_done"],
            "errors": st["errors"],
        })
    if _running:
        overall = "running"
    elif not meta:
        overall = "idle"
    elif any(t["status"] == "failed" for t in types) or meta.get("status") == "failed":
        overall = "failed"
    elif meta.get("status") == "done":
        overall = "done"
    else:
        overall = "failed"  # started but never finished
    return {
        "running": _running, "status": overall, "path": meta.get("path"),
        "unknown_count": meta.get("unknown_count", 0), "unknown_files": meta.get("unknown_files", []),
        "error": meta.get("error"), "types": types,
    }
