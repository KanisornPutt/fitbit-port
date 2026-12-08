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


def backup_filename(now: datetime) -> str:
    return f"fitbit-{now:%Y%m%d-%H%M%S}.db.gz"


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
    shrink: bool | None = None,
) -> Path:
    """Write a consistent copy of the DB, then apply retention. Returns the new file.
    For the live database (no `source`), a successful backup is followed by the minute-detail
    limit (R8-07) unless `shrink` is False; a failure there never fails the backup."""
    source_was_default = source is None
    source = source or db_session.DB_PATH
    d = backup_dir or settings.backup_dir
    d.mkdir(parents=True, exist_ok=True)
    dest = d / backup_filename(now or datetime.now())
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
    prune(d)
    if shrink if shrink is not None else source_was_default:
        try:
            from app import retention

            retention.apply_current()
        except Exception:  # noqa: BLE001 - the backup itself succeeded
            logger.exception("minute-detail shrink failed")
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
