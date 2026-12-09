"""When automatic backups run (R8.1-01): settings in `app_settings`, plus the pure rules for
"is a backup due now?" and "is the last backup too old?". `BACKUP_HOUR` in .env is only the
starting value of the time."""

import re
import sqlite3
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app import app_settings, backup
from app.config import settings

STALE_AFTER = timedelta(days=2)
GRACE_S = 60
_TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
_BOOLS = {"auto": "backup_auto", "catch_up": "backup_catch_up", "warn_stale": "backup_warn_stale"}
TIME_KEY = "backup_time"


class ScheduleError(ValueError):
    """A bad value in a schedule update (the message is plain words for the user)."""


def default_time() -> str:
    return f"{settings.backup_hour:02d}:00"


def valid_time(value: object) -> bool:
    return isinstance(value, str) and _TIME_RE.match(value) is not None


def get_schedule() -> dict:
    try:
        raw_time = app_settings.get_setting(TIME_KEY)
        flags = {name: app_settings.get_bool(key, True) for name, key in _BOOLS.items()}
    except sqlite3.Error:  # no database / table yet: the defaults
        raw_time, flags = None, {name: True for name in _BOOLS}
    return {"time": raw_time if valid_time(raw_time) else default_time(), **flags}


def set_schedule(partial: dict) -> dict:
    """Validate and save the given keys (auto, time, catch_up, warn_stale); return the full schedule."""
    values: dict[str, str] = {}
    for name, key in _BOOLS.items():
        if partial.get(name) is not None:
            if not isinstance(partial[name], bool):
                raise ScheduleError(f"{name} must be true or false.")
            values[key] = "1" if partial[name] else "0"
    if partial.get("time") is not None:
        if not valid_time(partial["time"]):
            raise ScheduleError("Time must be hours and minutes between 00:00 and 23:59.")
        values[TIME_KEY] = partial["time"]
    if values:
        app_settings.set_settings(values)
    return get_schedule()


def _aware(dt: datetime) -> datetime:
    """Backup file names are naive local time: make them aware."""
    return dt.astimezone() if dt.tzinfo is None else dt


def last_backup_time() -> datetime | None:
    """Newest backup in the effective folder, as an aware datetime. Nightly and "Back up now"
    copies share one name pattern; kept-forever before-freeing copies are full copies, so they count too."""
    d = backup.effective_backup_dir()[0]
    times = [t for p in backup.list_backups(d) if (t := backup.parse_backup_time(p.name))]
    for p in backup.list_kept_backups(d):
        m = backup._KEPT_RE.match(p.name)
        if m:
            try:
                times.append(datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S"))
            except ValueError:
                pass
    return _aware(max(times)) if times else None


def _tz(tz: str | None) -> ZoneInfo:
    return ZoneInfo(tz or settings.timezone)


def _at(day: datetime, hhmm: str, zone: ZoneInfo) -> datetime:
    h, m = int(hhmm[:2]), int(hhmm[3:])
    return day.replace(hour=h, minute=m, second=0, microsecond=0, tzinfo=zone)


def most_recent_occurrence(now: datetime, hhmm: str, tz: str | None = None) -> datetime:
    """The latest moment <= now that is `hhmm` on the clock in `tz`."""
    zone = _tz(tz)
    local = _aware(now).astimezone(zone)
    occ = _at(local.replace(tzinfo=None), hhmm, zone)
    if occ > local:
        occ = _at(local.replace(tzinfo=None) - timedelta(days=1), hhmm, zone)
    return occ


def next_occurrence(now: datetime, hhmm: str, tz: str | None = None) -> datetime:
    zone = _tz(tz)
    occ = most_recent_occurrence(now, hhmm, tz)
    return _at(occ.replace(tzinfo=None) + timedelta(days=1), hhmm, zone)


def is_due(now: datetime, last: datetime | None, sched: dict, interval_s: float, tz: str | None = None) -> bool:
    if not sched["auto"]:
        return False
    occ = most_recent_occurrence(now, sched["time"], tz)
    if not (last is None or last < occ):
        return False
    return bool(sched["catch_up"]) or (now - occ).total_seconds() <= interval_s + GRACE_S


def stale(now: datetime, last: datetime | None, sched: dict) -> bool:
    return bool(sched["auto"] and sched["warn_stale"] and (last is None or now - last > STALE_AFTER))


def next_due_at(now: datetime, last: datetime | None, sched: dict, tz: str | None = None) -> datetime | None:
    if not sched["auto"]:
        return None
    occ = most_recent_occurrence(now, sched["time"], tz)
    if last is None or last < occ:
        return occ if sched["catch_up"] else next_occurrence(now, sched["time"], tz)
    return next_occurrence(now, sched["time"], tz)


def check_and_run(now: datetime | None = None):
    """The scheduler's job body: back up if one is due. Returns the new file, or None."""
    if not settings.sync_enabled:  # demo mode: no automatic backups (same as sync)
        return None
    now = now or datetime.now().astimezone()
    if is_due(now, last_backup_time(), get_schedule(), settings.sync_interval_minutes * 60):
        return backup.run_backup()
    return None
