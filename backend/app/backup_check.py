"""Shared checks on a backup file: unpack it to a temp file and verify it is a sound FitBit Port
database. Used by bring-back (retention) and restore. Nothing here changes any live data."""

import gzip
import shutil
import sqlite3
import struct
from pathlib import Path

NOT_A_BACKUP = "This isn't a FitBit Port backup."
CORE_TABLES = frozenset({"daily_summary", "app_settings"})


class BackupFileError(Exception):
    """The chosen file can't be used; nothing was changed. The message is shown to the user."""


def uncompressed_estimate(path: Path) -> int:
    if path.name.endswith(".gz"):
        size = path.stat().st_size
        if size < 4:
            return size
        with open(path, "rb") as f:
            f.seek(-4, 2)
            return struct.unpack("<I", f.read(4))[0]  # ISIZE, modulo 2**32
    return path.stat().st_size


def unpack(source: Path, tmp: Path) -> None:
    try:
        if source.name.endswith(".gz"):
            with gzip.open(source, "rb") as fin, open(tmp, "wb") as fout:
                shutil.copyfileobj(fin, fout, 1024 * 1024)
        else:
            shutil.copyfile(source, tmp)
    except (OSError, EOFError, gzip.BadGzipFile) as exc:
        raise BackupFileError(f"Couldn't read that file ({exc}). {NOT_A_BACKUP}") from exc


def check_backup_file(tmp: Path) -> set[str]:
    """Integrity check and core tables on the unpacked file; returns its table names."""
    try:
        src = sqlite3.connect(f"{tmp.as_uri()}?mode=ro", uri=True)
        try:
            if src.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise BackupFileError("That backup file is damaged (its integrity check failed).")
            tables = {r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        finally:
            src.close()
    except sqlite3.DatabaseError as exc:
        raise BackupFileError(f"{NOT_A_BACKUP} ({exc})") from exc
    if not CORE_TABLES <= tables:
        raise BackupFileError(NOT_A_BACKUP)
    return tables
