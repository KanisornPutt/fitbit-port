"""Local database backups via SQLite's online-backup API (safe while the app writes)."""

import re
import sqlite3
from collections.abc import Iterable
from datetime import datetime
from pathlib import Path

from app.config import settings
from app.db import session as db_session

_NAME_RE = re.compile(r"^fitbit-(\d{8})-(\d{6})\.db$")


def backup_filename(now: datetime) -> str:
    return f"fitbit-{now:%Y%m%d-%H%M%S}.db"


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
    d = backup_dir or settings.backup_dir
    if not d.is_dir():
        return []
    return sorted((p for p in d.iterdir() if parse_backup_time(p.name)), key=lambda p: p.name)


def run_backup(
    source: Path | None = None,
    backup_dir: Path | None = None,
    now: datetime | None = None,
) -> Path:
    """Write a consistent copy of the DB, then apply retention. Returns the new file."""
    source = source or db_session.DB_PATH
    d = backup_dir or settings.backup_dir
    d.mkdir(parents=True, exist_ok=True)
    dest = d / backup_filename(now or datetime.now())
    tmp = dest.with_suffix(".db.tmp")
    src = sqlite3.connect(f"file:{source}?mode=ro", uri=True)
    try:
        dst = sqlite3.connect(tmp)
        try:
            src.backup(dst)
        finally:
            dst.close()
    finally:
        src.close()
    tmp.replace(dest)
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
    d = backup_dir or settings.backup_dir
    files = list_backups(d)
    last = files[-1] if files else None
    return {
        "dir": str(d),
        "count": len(files),
        "last_backup_at": parse_backup_time(last.name).astimezone().isoformat() if last else None,
        "last_size_bytes": last.stat().st_size if last else None,
    }
