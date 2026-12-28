"""Local database backups (gzip-compressed) via SQLite's online-backup API (safe while the app writes)."""

import gzip
import logging
import re
import shutil
import sqlite3
from collections.abc import Iterable
from datetime import datetime
from pathlib import Path

from app.config import settings
from app.db import session as db_session

logger = logging.getLogger(__name__)

_NAME_RE = re.compile(r"^fitbit-(\d{8})-(\d{6})\.db(\.gz)?$")
# Kept-forever backups taken before freeing minute detail (R8-07b). Never matched by _NAME_RE,
# so prune/status/list_backups ignore them.
BEFORE_FREEING_PREFIX = "fitbit-before-freeing"
# Same for the backup made before wiping the data (account switch): never pruned.
BEFORE_WIPE_PREFIX = "fitbit-before-wipe"
# Also kept forever: the safety backup before a restore, and before a Takeout import.
BEFORE_RESTORE_PREFIX = "fitbit-before-restore"
BEFORE_IMPORT_PREFIX = "fitbit-before-import"
_KEPT_RE = re.compile(r"^fitbit-before-(?:freeing|wipe|restore|import)-(\d{8})-(\d{6})\.db\.gz$")


_KIND_RE = re.compile(r"^fitbit-(?:before-(freeing|wipe|restore|import)-)?\d{8}-\d{6}\.db(?:\.gz)?$")


def backup_kind(name: str) -> str | None:
    """"nightly", "before-freeing", "before-wipe", "before-restore", "before-import", or None
    for a name that isn't one of ours."""
    m = _KIND_RE.match(name)
    if not m:
        return None
    return f"before-{m.group(1)}" if m.group(1) else "nightly"


BACKUP_DIR_KEY = "backup_dir"
PREVIOUS_DIR_KEY = "backup_dir_previous"


def _read_setting(key: str) -> str | None:
    try:
        from app import app_settings

        return app_settings.get_setting(key)
    except sqlite3.Error:  # no database / no table yet: behave as if nothing was chosen
        return None


def effective_backup_dir() -> tuple[Path, str]:
    """Where backups go now, and why: "default" (nothing chosen), "chosen" (a folder chosen in
    Settings, which wins over BACKUP_DIR), or "chosen_missing" (the chosen folder isn't there,
    e.g. an unplugged drive: the default folder is used until it is back)."""
    raw = _read_setting(BACKUP_DIR_KEY)
    if not raw:
        return settings.backup_dir, "default"
    chosen = Path(raw)
    if chosen.is_dir():
        return chosen, "chosen"
    return settings.backup_dir, "chosen_missing"


def backup_filename(now: datetime, prefix: str = "fitbit") -> str:
    return f"{prefix}-{now:%Y%m%d-%H%M%S}.db.gz"


def parse_backup_time(name: str) -> datetime | None:
    m = _NAME_RE.match(name)
    if not m:
        return None
    try:
        return datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S")
    except ValueError:
        return None


def select_to_delete(names: Iterable[str], keep_daily: int = 14, keep_monthly: int = 6) -> list[str]:
    """Pure retention rule. Keeps the `keep_daily` newest backups, plus the newest
    backup of each of the `keep_monthly` most recent calendar months that has any
    backup beyond those. Returns the names to delete; unrecognised names are ignored."""
    parsed = sorted(
        ((t, n) for n in names if (t := parse_backup_time(n)) is not None),
        reverse=True,
    )
    keep = {n for _, n in parsed[:keep_daily]}
    months: dict[tuple[int, int], str] = {}
    for t, n in parsed:  # newest first, so first seen per month is the newest
        months.setdefault((t.year, t.month), n)
    for key in sorted(months, reverse=True)[:keep_monthly]:
        keep.add(months[key])
    return sorted(n for _, n in parsed if n not in keep)


def list_backups(backup_dir: Path | None = None) -> list[Path]:
    d = backup_dir or effective_backup_dir()[0]
    if not d.is_dir():
        return []
    return sorted((p for p in d.iterdir() if parse_backup_time(p.name)), key=lambda p: p.name)


def list_kept_backups(backup_dir: Path | None = None) -> list[Path]:
    d = backup_dir or effective_backup_dir()[0]
    if not d.is_dir():
        return []
    return sorted((p for p in d.iterdir() if _KEPT_RE.match(p.name)), key=lambda p: p.name)


def run_backup(
    source: Path | None = None,
    backup_dir: Path | None = None,
    now: datetime | None = None,
    prefix: str = "fitbit",
) -> Path:
    """Write a consistent copy of the DB. Returns the new file. A custom `prefix` (kept-forever
    backups) skips the nightly prune, and prune never matches such names anyway."""
    source = source or db_session.DB_PATH
    d = backup_dir or effective_backup_dir()[0]
    d.mkdir(parents=True, exist_ok=True)
    dest = d / backup_filename(now or datetime.now(), prefix)
    raw = dest.with_name(dest.name[: -len(".gz")] + ".raw.tmp")
    gz_tmp = dest.with_name(dest.name + ".tmp")
    try:
        src = sqlite3.connect(f"file:{source}?mode=ro", uri=True)
        try:
            dst = sqlite3.connect(raw)
            try:
                src.backup(dst)
            finally:
                dst.close()
        finally:
            src.close()
        with open(raw, "rb") as fin, gzip.open(gz_tmp, "wb", compresslevel=6) as fout:
            shutil.copyfileobj(fin, fout, 1024 * 1024)
        gz_tmp.replace(dest)
    finally:
        raw.unlink(missing_ok=True)
        gz_tmp.unlink(missing_ok=True)
    if prefix == "fitbit":
        prune(d)
    return dest


def prune(backup_dir: Path) -> list[str]:
    doomed = select_to_delete(
        (p.name for p in list_backups(backup_dir)),
        settings.backup_keep_daily,
        settings.backup_keep_monthly,
    )
    for name in doomed:
        (backup_dir / name).unlink(missing_ok=True)
    return doomed


def status(backup_dir: Path | None = None) -> dict:
    if backup_dir:
        d, folder_status = backup_dir, "chosen"
    else:
        d, folder_status = effective_backup_dir()
    files = list_backups(d)
    last = files[-1] if files else None
    from app import backup_schedule as sched_mod
    from app import copy_share

    now = datetime.now().astimezone()
    sched = sched_mod.get_schedule()
    last_dt = sched_mod.last_backup_time() if not backup_dir else None
    nxt = sched_mod.next_due_at(now, last_dt, sched)
    return {
        "dir": str(d),
        "schedule": sched,
        "check_minutes": settings.sync_interval_minutes,
        "stale": sched_mod.stale(now, last_dt, sched),
        "next_due_at": nxt.isoformat() if nxt else None,
        "folder_status": folder_status,
        "chosen_path": _read_setting(BACKUP_DIR_KEY) if folder_status == "chosen_missing" else None,
        "count": len(files),
        "last_backup_at": parse_backup_time(last.name).astimezone().isoformat() if last else None,
        "last_size_bytes": last.stat().st_size if last else None,
        "other_computer": copy_share.status(last.name if last else None, now),
    }
