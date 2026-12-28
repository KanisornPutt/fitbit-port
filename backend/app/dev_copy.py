"""Unpack the newest copy of the server's data into a scratch database (R14-D05).

    make dev-copy

Refuses anything but `backend/data/dev-copy.db` with sync off, so it can never replace a real
database or fetch from Google. The copies themselves are only read."""

import gzip
import os
import shutil
import sqlite3
import sys
from pathlib import Path

from app import backup
from app.config import DATA_DIR, database_path, settings

DEV_COPY_DB = DATA_DIR / "dev-copy.db"


def prepare(copies: Path | None = None) -> Path:
    """Replace the scratch database with the newest copy. Returns the copy used."""
    if database_path().resolve() != DEV_COPY_DB.resolve():
        raise SystemExit(f"Refused: DATABASE_URL must be {DEV_COPY_DB}. Use `make dev-copy`.")
    if settings.sync_enabled:
        raise SystemExit("Refused: SYNC_ENABLED must be false. Use `make dev-copy`.")
    found = [p for p in backup.list_backups(copies or settings.cloud_copy_dir) if p.name.endswith(".gz")]
    if not found:
        raise SystemExit("No copy here yet: run `make copy-now` first.")
    tmp = DEV_COPY_DB.with_name("dev-copy.db.tmp")
    tmp.unlink(missing_ok=True)
    try:
        # Health data: readable by this user only, from the first byte.
        with gzip.open(found[-1], "rb") as fin, open(
            tmp, "wb", opener=lambda p, flags: os.open(p, flags | os.O_EXCL, 0o600)
        ) as fout:
            shutil.copyfileobj(fin, fout, 1024 * 1024)
        conn = sqlite3.connect(tmp)
        try:  # the server's Google sign-in has no business here
            conn.execute("PRAGMA secure_delete = ON")  # overwrite it, not just unlink the row
            conn.execute("DELETE FROM tokens")
            conn.commit()
            conn.execute("VACUUM")
        finally:
            conn.close()
        for suffix in ("-wal", "-shm"):
            DEV_COPY_DB.with_name(DEV_COPY_DB.name + suffix).unlink(missing_ok=True)
        tmp.replace(DEV_COPY_DB)
    finally:
        tmp.unlink(missing_ok=True)
    return found[-1]


if __name__ == "__main__":
    used = prepare()
    print(f"Scratch database ready from {used.name}. Frontend: make frontend", file=sys.stderr)
