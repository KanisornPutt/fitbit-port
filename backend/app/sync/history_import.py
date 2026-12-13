"""Fetch older data ("History", R3-04 reworked in R8.2): fill the gap between the look-back
start date and the oldest day already stored, per data type.

The look-back (`sync_lookback_days`, app_settings) sets a target start = today (local, day 0)
minus that many days. For each data type this module fetches only [target start, oldest stored
day), newest chunk first, using a per-type cursor in `history_import_state` (`oldest_fetched`: the
local date from which everything up to today has been fetched). Raising the look-back after a
type was done resumes it from its cursor down to the new start. Progress is committed in the same
transaction as each chunk, so a stop or restart resumes from the last stored chunk.

Minute-level types (heart rate, distance, active energy, active zone minutes) come from
`dataPoints:rollUp` per-minute summaries (R8.2-03); steps stay raw because rollUp merges phone
and Fitbit steps and zero-fills every minute, which would break the sitting-time logic. Daily
types use the same fetch methods as the normal sync. It never touches `sync_state`: the
incremental cursor must not move backwards.

Windows are aligned to local midnights so every day lies wholly inside one chunk. Writes take
`worker._WRITE_LOCK` so they never interleave with the normal sync. Days before the minute-detail
cutoff (R8-07b) get daily totals only.
"""

import asyncio
import json
import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta

from app import app_settings, retention
from app.config import SYNC_DISABLED_MESSAGE, settings
from app.db.session import get_connection
from app.health_api.client import LOCAL_TZ, HealthApiClient
from app.sync import store
from app.sync import steps_distance_repair
from app.sync.worker import _WRITE_LOCK, JOBS, SyncJob

logger = logging.getLogger(__name__)

EARLIEST_KEY = "earliest_data_date"
LAST_FETCH_KEY = "history_last_fetch"  # persisted: {target, finished_at, outcome}

# Earliest date the API returned data for this account (probed 2026-12-05,
# see docs/guides/history-import.md). An extra per-type floor on top of the account's
# earliest data date; a type missing here has no extra floor.
EARLIEST_AVAILABLE: dict[str, date | None] = {
    "workouts": date(2026, 7, 30),
    "total-calories": date(2026, 7, 30),
    # The API serves zone *definitions* for any date, even before the device
    # existed, so cap at the first date any real data exists.
    "daily-heart-rate-zones": date(2026, 7, 30),
}

# Types this module never fetches (the afib list has no date filter).
_SKIPPED = frozenset({"irregular-rhythm-notification"})

# Minute-level types fetched as per-minute rollUp summaries: data_type -> (client method, store).
ROLLUP: dict[str, tuple[str, Callable]] = {
    "steps": ("get_steps_rollup", store.upsert_steps),
    "heart-rate": ("get_heart_rate_rollup", store.upsert_heart_rate_summaries),
    "distance": ("get_distance_rollup", store.upsert_distance),
    "active-energy-burned": ("get_active_energy_burned_rollup", store.upsert_active_energy_burned),
    "active-zone-minutes": ("get_active_zone_minutes_rollup", store.upsert_active_zone_minutes),
}

# Minute types with a daily total in daily_summary: data_type -> (minute table, summary key).
_OLD = {
    "steps": ("steps_intervals", "steps"),
    "distance": ("distance_intervals", "distance_mm"),
    "active-zone-minutes": ("azm_intervals", "active_zone_minutes_by_zone"),
    "active-energy-burned": ("active_energy_intervals", "active_energy_kcal"),
}

LABELS = {
    "steps": "steps", "heart-rate": "heart rate", "distance": "distance",
    "active-energy-burned": "active energy", "active-zone-minutes": "active zone minutes",
    "time-in-heart-rate-zone": "time in heart-rate zones", "total-calories": "total calories",
    "workouts": "workouts", "sleep": "sleep",
    "daily-resting-heart-rate": "resting heart rate", "daily-heart-rate-variability": "heart rate variability",
    "heart-rate-variability": "overnight HRV readings",
    "daily-heart-rate-zones": "heart-rate zones", "daily-oxygen-saturation": "blood oxygen",
    "daily-respiratory-rate": "breathing rate", "daily-sleep-temperature-derivations": "skin temperature",
}

# data_type -> (sql, params) returning the earliest stored value (date or timestamp)
_EARLIEST_SQL: dict[str, tuple[str, tuple]] = {
    "steps": ("SELECT MIN(start_time) FROM steps_intervals", ()),
    "heart-rate": ("SELECT MIN(minute) FROM heart_rate_minutes", ()),
    "sleep": ("SELECT MIN(start_time) FROM sleep_sessions", ()),
    "workouts": ("SELECT MIN(start_time) FROM workouts", ()),
    "daily-resting-heart-rate": ("SELECT MIN(date) FROM vitals_daily WHERE metric = ?", ("resting_heart_rate_bpm",)),
    "daily-heart-rate-variability": ("SELECT MIN(date) FROM vitals_daily WHERE metric = ?", ("heart_rate_variability_ms",)),
    "heart-rate-variability": ("SELECT MIN(time) FROM hrv_samples", ()),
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
_last_outcome: str | None = None  # this process: "stopped" | "failed" | "done" after a run
_last_error: str | None = None
_last_result: dict | None = None  # what the last run added; this process only, never saved
_current_fraction = 0.0  # how far the type being fetched now is, 0..1
_done_this_run: set[str] = set()  # types finished (or failed) in the current run
_phase: str | None = None  # while running: "checking" (finding the earliest data) or "fetching"


class AlreadyRunning(RuntimeError):
    pass


def is_running() -> bool:
    return _running


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _today() -> date:
    return datetime.now(LOCAL_TZ).date()


def _jobs() -> list[SyncJob]:
    return [j for j in JOBS if j.data_type not in _SKIPPED]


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


_STATE_COLUMNS = ("status", "oldest_fetched", "earliest_available", "updated_at", "error",
                  "days_fetched", "range_start", "range_end", "note")


def _data_from(conn) -> dict:
    """The oldest stored day for minute-level data and for everything else (workouts, sleep,
    daily vitals and totals), whatever fetched it."""
    minute, daily = [], []
    for job in _jobs():
        d = _earliest_stored_date(conn, job.data_type)
        if d:
            (minute if job.data_type in retention.MINUTE_DATA_TYPES else daily).append(d)
    return {"minute": min(minute).isoformat() if minute else None,
            "daily": min(daily).isoformat() if daily else None}


def _get_state(conn, data_type: str) -> dict | None:
    row = conn.execute(
        f"SELECT {', '.join(_STATE_COLUMNS)} FROM history_import_state WHERE data_type = ?",
        (data_type,),
    ).fetchone()
    return dict(zip(_STATE_COLUMNS, row)) if row else None


def _save_state(conn, data_type: str, status: str, oldest_fetched: date | None,
                earliest_available: date | None, error: str | None = None, *,
                days_fetched: int = 0, range_start: str | None = None, range_end: str | None = None,
                note: str | None = None) -> None:
    conn.execute(
        """
        INSERT INTO history_import_state
            (data_type, status, oldest_fetched, earliest_available, updated_at, error,
             days_fetched, range_start, range_end, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(data_type) DO UPDATE SET
            status = excluded.status, oldest_fetched = excluded.oldest_fetched,
            earliest_available = excluded.earliest_available,
            updated_at = excluded.updated_at, error = excluded.error,
            days_fetched = excluded.days_fetched, range_start = excluded.range_start,
            range_end = excluded.range_end, note = excluded.note
        """,
        (
            data_type, status,
            oldest_fetched.isoformat() if oldest_fetched else None,
            earliest_available.isoformat() if earliest_available else None,
            _now_iso(), error, days_fetched, range_start, range_end, note,
        ),
    )


def _midnight(d: date) -> datetime:
    return datetime.combine(d, time.min, tzinfo=LOCAL_TZ)


# -- look-back, earliest data, and the per-type plan ----------------------------------------


def target_start(conn=None, today: date | None = None) -> date:
    return (today or _today()) - timedelta(days=app_settings.get_lookback_days(conn))


def cached_earliest(conn) -> date | None:
    rows = conn.execute("SELECT value FROM app_settings WHERE key = ?", (EARLIEST_KEY,)).fetchall()
    raw = rows[0][0] if rows else None
    try:
        return date.fromisoformat(raw) if raw else None
    except ValueError:
        return None


def account_earliest(conn) -> date | None:
    """The earliest date any type has data: the probed (steps) date or a type's known start.
    This is what "All" reaches back to."""
    days = [d for d in (cached_earliest(conn), *EARLIEST_AVAILABLE.values()) if d]
    return min(days) if days else None


async def refresh_earliest(client: HealthApiClient) -> None:
    """Probe the account's earliest data date and cache it (a failed probe keeps the old value)."""
    try:
        found = await client.get_earliest_data_date(_today())
    except Exception as exc:  # noqa: BLE001
        logger.warning("earliest-data probe failed: %s", exc)
        return
    app_settings.set_settings({EARLIEST_KEY: found.isoformat() if found else ""})


@dataclass
class _Plan:
    floor: date | None  # oldest day to fetch for this type (None: nothing to fetch)
    oldest: date  # fetched so far: [oldest, today]; the gap is [floor, oldest)
    state: dict | None

    @property
    def has_gap(self) -> bool:
        return self.floor is not None and self.oldest > self.floor


def _plan(conn, job: SyncJob, target: date, earliest: date | None) -> _Plan:
    # The account-wide earliest date comes from steps, but some types start earlier (workouts and
    # calories predate the watch's minute data): a type with its own known start uses that instead.
    own = EARLIEST_AVAILABLE.get(job.data_type)
    candidates = [d for d in (target, own if own else earliest) if d]
    floor = max(candidates)
    if floor > _today():
        floor = None
    state = _get_state(conn, job.data_type)
    stored = _earliest_stored_date(conn, job.data_type)
    # Re-fetch the earliest stored day whole (idempotent: a first sync starts mid-day).
    options = [stored + timedelta(days=1)] if stored else []
    if state and state["oldest_fetched"]:
        options.append(date.fromisoformat(state["oldest_fetched"]))
    oldest = min(options) if options else _today() + timedelta(days=1)
    return _Plan(floor, oldest, state)


# -- storing one fetched chunk --------------------------------------------------------------


def _record_day(r: dict) -> str:
    if "date" in r:
        return r["date"].isoformat()
    return r["start"].date().isoformat()


def _summary_has(conn, data_type: str, day: str) -> bool:
    key = _OLD[data_type][1]
    return conn.execute(
        "SELECT 1 FROM daily_summary WHERE date = ? AND json_extract(payload_json, ?) IS NOT NULL",
        (day, f"$.{key}"),
    ).fetchone() is not None


def _store_records(conn, job: SyncJob, store_fn: Callable, records: list[dict]) -> set[str]:
    """Store a chunk, honouring the minute-detail cutoff; returns the days that were stored.

    Days after the cutoff are stored normally. Days before it keep daily totals only: for a
    type with a daily total that the summary lacks, write, derive the sitting minutes, then drop
    the minute rows again. The cutoff day itself and heart-rate days
    before it are skipped."""
    cutoff = retention.stored_cutoff(conn) if job.data_type in retention.MINUTE_DATA_TYPES else None
    days = {_record_day(r) for r in records}
    if not cutoff:
        store_fn(conn, records)
        return days
    live = [r for r in records if _record_day(r) > cutoff]
    old_days = {
        d for d in days
        if d < cutoff and job.data_type in _OLD and not _summary_has(conn, job.data_type, d)
    }
    if live:
        store_fn(conn, live)
    if old_days:
        store_fn(conn, [r for r in records if _record_day(r) in old_days], respect_cutoff=False)
        retention.derive_and_drop_days(conn, [_OLD[job.data_type][0]], sorted(old_days))
    return {d for d in days if d > cutoff} | old_days


def _fetch_and_store(job: SyncJob, client):
    """(fetch coroutine function, store function) for a type: rollUp for minute types."""
    if job.data_type in ROLLUP:
        method, store_fn = ROLLUP[job.data_type]
        return getattr(client, method), store_fn
    return getattr(client, job.fetch_method), job.store


# -- one data type --------------------------------------------------------------------------


async def _import_one(job: SyncJob, client, target: date, earliest: date | None, resuming: bool) -> dict:
    global _current_fraction
    dt = job.data_type
    _current_fraction = 0.0
    try:
        return await _import_one_inner(job, client, target, earliest, resuming)
    finally:
        _done_this_run.add(dt)
        _current_fraction = 0.0


async def _import_one_inner(job: SyncJob, client, target: date, earliest: date | None, resuming: bool) -> dict:
    global _current_fraction
    dt = job.data_type
    with get_connection() as conn:
        plan = _plan(conn, job, target, earliest)
    state, floor, oldest = plan.state, plan.floor, plan.oldest
    status = state["status"] if state else None
    carry = status in ("stopped", "failed", "running") or (resuming and status == "done" and not plan.has_gap)

    if not plan.has_gap:
        keep = state["oldest_fetched"] if state else None
        with _WRITE_LOCK, get_connection() as conn:
            if carry:
                conn.execute("UPDATE history_import_state SET status = 'done', error = NULL WHERE data_type = ?", (dt,))
            else:
                _save_state(conn, dt, "done", date.fromisoformat(keep) if keep else None, floor,
                            note="already up to date")
            conn.commit()
        return {"data_type": dt, "status": "done", "count": 0}

    days_fetched = (state["days_fetched"] or 0) if (state and carry) else 0
    range_start = state["range_start"] if (state and carry) else None
    range_end = state["range_end"] if (state and carry) else None
    fetch, store_fn = _fetch_and_store(job, client)
    chunk = timedelta(days=settings.sync_chunk_days)
    total_span = max((oldest - floor).days, 1)

    def save(status_, at, error=None, note=None):
        with _WRITE_LOCK, get_connection() as conn:
            _save_state(conn, dt, status_, at, floor, error, days_fetched=days_fetched,
                        range_start=range_start, range_end=range_end, note=note)
            conn.commit()

    save("running", oldest)
    total = 0
    while oldest > floor:
        start = max(oldest - chunk, floor)
        try:
            records = await fetch(_midnight(start), _midnight(oldest))
            with _WRITE_LOCK, get_connection() as conn:
                stored_days = _store_records(conn, job, store_fn, records)
                counted = sorted(d for d in stored_days if start.isoformat() <= d < oldest.isoformat())
                total += len(records)
                if counted:
                    days_fetched += len(counted)
                    range_start = min(filter(None, [range_start, counted[0]]))
                    range_end = max(filter(None, [range_end, counted[-1]]))
                _save_state(conn, dt, "running", start, floor, days_fetched=days_fetched,
                            range_start=range_start, range_end=range_end)
                conn.commit()
        except asyncio.CancelledError:
            save("stopped", oldest)
            raise
        except Exception as exc:  # noqa: BLE001
            logger.warning("history import failed for %s: %s", dt, exc)
            save("failed", oldest, str(exc))
            return {"data_type": dt, "status": "failed", "error": str(exc)}
        oldest = start
        _current_fraction = (total_span - (oldest - floor).days) / total_span

    save("done", oldest, note=None if days_fetched else "none older on Google")
    return {"data_type": dt, "status": "done", "count": total}


# -- a whole run ----------------------------------------------------------------------------


def _make_backup() -> None:
    from app import backup

    if backup.effective_backup_dir()[1] == "chosen_missing":
        raise RuntimeError(
            "Your chosen backup folder isn't available (drive unplugged?), so no safety backup can "
            "be saved there. Reconnect it or reset to the default folder, then try again."
        )
    backup.run_backup()


def _build_result(target: date) -> dict:
    lines: list[str] = []
    starts: list[str] = []
    ends: list[str] = []
    with get_connection() as conn:
        for job in _jobs():
            st = _get_state(conn, job.data_type) or {}
            n = st.get("days_fetched") or 0
            label = LABELS.get(job.data_type, job.data_type)
            if st.get("status") == "failed":
                lines.append(f"{label}: failed ({st.get('error')})")
                continue
            if not n:
                continue
            lines.append(f"{n} day{'' if n == 1 else 's'} of {label}")
            if st.get("range_start"):
                starts.append(st["range_start"])
                ends.append(st["range_end"])
    return {"from": min(starts) if starts else target.isoformat(),
            "to": max(ends) if ends else target.isoformat(), "lines": lines}


async def _run(client) -> list[dict]:
    global _running, _last_outcome, _last_error, _last_result, _current_fraction, _phase
    _last_outcome, _last_error, _last_result, _current_fraction = None, None, None, 0.0
    _done_this_run.clear()
    try:
        _phase = "checking"
        await refresh_earliest(client)
        _phase = "fetching"
        with get_connection() as conn:
            target = target_start(conn)
            earliest = cached_earliest(conn)
            plans = [_plan(conn, job, target, earliest) for job in _jobs()]
        resuming = any(p.state and p.state["status"] in ("stopped", "failed", "running") for p in plans)
        if any(p.has_gap for p in plans):
            try:
                await asyncio.to_thread(_make_backup)
            except Exception as exc:  # noqa: BLE001
                _last_error = f"The safety backup failed, so nothing was fetched: {exc}"
                _last_outcome = "failed"
                logger.warning("history fetch: %s", _last_error)
                return []
        results = [await _import_one(job, client, target, earliest, resuming) for job in _jobs()]
        _last_outcome = "failed" if any(r["status"] == "failed" for r in results) else "done"
        _last_result = _build_result(target)
        app_settings.set_settings({LAST_FETCH_KEY: json.dumps({
            "target": target.isoformat(), "finished_at": _now_iso(), "outcome": _last_outcome})})
        return results
    except asyncio.CancelledError:
        _last_outcome = "stopped"
        raise
    finally:
        _running = False


async def run_import(client=None) -> list[dict]:
    """Fetch every type's gap. Types are independent: one failing doesn't stop the rest."""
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
    """Start the fetch as a background task. Raises AlreadyRunning, or
    RuntimeError if sync is off or not authenticated (checked before anything is started)."""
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
        except asyncio.CancelledError:
            logger.info("history fetch stopped")
        except Exception:
            logger.exception("history import crashed")

    _task = asyncio.get_running_loop().create_task(_go())


def stop() -> str:
    """Ask a running fetch to stop; it stays resumable. Returns "stopping" or "idle"."""
    if _running and _task is not None and not _task.done():
        _task.cancel()
        return "stopping"
    return "idle"


def forget() -> None:
    """After a data wipe: drop what this process remembers about the last run."""
    global _last_outcome, _last_error, _last_result
    _last_outcome = _last_error = _last_result = None


def progress() -> dict:
    with get_connection() as conn:
        lookback = app_settings.get_lookback_days(conn)
        target = target_start(conn)
        earliest = cached_earliest(conn)
        all_from = account_earliest(conn)
        rows = [(job, _plan(conn, job, target, earliest)) for job in _jobs()]
        last_raw = conn.execute("SELECT value FROM app_settings WHERE key = ?", (LAST_FETCH_KEY,)).fetchall()
        data_from = _data_from(conn)
    types = []
    for job, plan in rows:
        st = plan.state
        status, error = "pending", None
        if st is not None:
            status, error = st["status"], st["error"]
            if status == "running" and not _running:
                status, error = "failed", "Interrupted - fetch again to resume."
            elif status == "done" and plan.has_gap:
                status = "pending"
        elif not plan.has_gap:
            status = "done"
        types.append({
            "data_type": job.data_type, "status": status,
            "oldest_fetched": st["oldest_fetched"] if st else None,
            "floor": plan.floor.isoformat() if plan.floor else None,
            "days_fetched": (st["days_fetched"] or 0) if st else 0,
            "error": error,
        })
    statuses = {t["status"] for t in types}
    if _running:
        overall = "running"
    elif "stopped" in statuses or _last_outcome == "stopped":
        overall = "stopped"
    elif "failed" in statuses or _last_outcome == "failed":
        overall = "failed"
    elif statuses == {"done"} and any(p.state for _, p in rows):
        overall = "done"
    else:
        overall = "idle"
    done = sum(1 for t in types if t["status"] == "done")
    total = len(types)
    if _running:
        # Count only what this run has finished: a type's saved "done" may be from the last run.
        done = len(_done_this_run)
        fraction = (done + _current_fraction) / total if total else 0.0
    else:
        fraction = done / total if total else 1.0
    last_fetch = json.loads(last_raw[0][0]) if last_raw and last_raw[0][0] else None
    last_result = None if _running else _last_result
    if _last_error and not _running:
        last_result = {"from": target.isoformat(), "to": target.isoformat(), "lines": [_last_error]}
    return {
        "lookback_days": lookback,
        "start_date": target.isoformat(),
        "earliest_data_date": all_from.isoformat() if all_from else None,
        "running": _running,
        "phase": _phase if _running else None,
        "status": overall,
        "progress": {"done_types": done, "total_types": total, "fraction": min(round(fraction, 4), 1.0)},
        "types": types,
        "last_result": last_result,
        "last_fetch": last_fetch,
        "data_from": data_from,
        "steps_repair": steps_distance_repair.result(),  # backlog item 9, one-off
    }
