"""Restore a backup from Settings (requirements-backup-restore.md).

`inspect(path)` is the check step: unpacks the backup to a temp file, runs the file checks (D-B3)
and the account check (D-B4), and counts what a restore would lose (D-B2). Changes nothing.

`restore(path, accept_warning)` replaces the whole database under the maintenance pause:
safety backup (`fitbit-before-restore-*`, kept forever) -> restored copy prepared next to the live
file with the machine settings and the sign-in kept (D-B5, D-B6) -> checkpoint -> atomic
`os.replace` -> `init_db()` + integrity check. A failure after the rename puts the safety backup
back the same way. Log lines carry file names, never IDs.
"""

import asyncio
import logging
import os
import re
import shutil
import sqlite3
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

from app import backup, backup_check, copy_share, maintenance
from app.app_settings import ACCOUNT_HEALTH_KEY, ACCOUNT_LEGACY_KEY
from app.db import session as db_session
from app.sync import history_import
from app.sync.takeout import job as takeout_job
from app.sync import status as sync_status

logger = logging.getLogger(__name__)

# D-B6: app_settings rows that describe this machine, kept from the live database over the
# backup's: the backup folder (and the one before it) and the backup schedule. "Sync on/off" is
# an environment switch (SYNC_ENABLED), not a stored setting, so it needs no entry.
MACHINE_SETTING_KEYS = (
    backup.BACKUP_DIR_KEY, backup.PREVIOUS_DIR_KEY,
    "backup_time", "backup_auto", "backup_catch_up", "backup_warn_stale",
    *copy_share.SETTING_KEYS,
)
# D-B5: with an account saved, the sign-in and account rows of the live database win.
ACCOUNT_SETTING_KEYS = (ACCOUNT_HEALTH_KEY, ACCOUNT_LEGACY_KEY)

# Tables dropped by a later schema (see the DROP TABLE lines in db/session.py): a backup holding
# them was made by an older version and is fine.
DROPPED_TABLES = frozenset({"takeout_import_state", "takeout_files_done", "takeout_imported_dates"})

# D-B2 "what you'd lose": table -> key columns; live rows whose key isn't in the backup.
_LOSS_KEYS = {
    "journal": ("date",),
    "goals": ("id",),
    "coach_notes": ("id",),
    "page_notes": ("page", "coach_day"),
    "chat_conversations": ("conversation_id",),
}

DIFFERENT_ACCOUNT = (
    "This backup belongs to a different Google account. FitBit Port keeps one account's data. "
    "Wipe data first (a backup is made), then restore."
)
NO_ACCOUNT_WARNING = "This backup was made before FitBit Port recorded whose data it is."
TAKEOUT_MESSAGE = "This is a Google Takeout export, not a backup. Use Import from Google Takeout on the History card."
_STAMP_RE = re.compile(r"(\d{8})-(\d{6})\.db(?:\.gz)?$")


class RestoreError(RuntimeError):
    """Nothing was restored (or the old database was put back). The message is shown to the user."""


# -- helpers ---------------------------------------------------------------------------------


def _is_takeout(p: Path) -> bool:
    if p.is_dir():
        return p.name == "Takeout" or (p / "Takeout").is_dir()
    return p.suffix.lower() == ".zip"


def _get(conn: sqlite3.Connection, key: str) -> str | None:
    rows = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchall()
    return rows[0][0] if rows and rows[0][0] else None


def _taken_at(p: Path) -> str:
    m = _STAMP_RE.search(p.name)
    if m:
        try:
            return datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S").astimezone().isoformat()
        except ValueError:
            pass
    return datetime.fromtimestamp(p.stat().st_mtime).astimezone().isoformat()


def _temp_in(folder: Path, prefix: str) -> Path:
    fd, name = tempfile.mkstemp(prefix=prefix, suffix=".tmp.db", dir=folder)
    os.close(fd)
    return Path(name)


def _drop(p: Path) -> None:
    p.unlink(missing_ok=True)
    for ext in ("-wal", "-shm", "-journal"):
        Path(str(p) + ext).unlink(missing_ok=True)


def _live_tables(conn: sqlite3.Connection) -> set[str]:
    return {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")}


def _known_tables() -> set[str]:
    mem = sqlite3.connect(":memory:")
    try:
        mem.executescript(db_session.SCHEMA)
        return _live_tables(mem)
    finally:
        mem.close()


def _refusal(reason: str, kind: str = "other") -> dict:
    return {"ok": False, "refusal": reason, "refusal_kind": kind, "warning": None}


def _check_unpacked(tmp: Path) -> tuple[str | None, str | None, str]:
    """D-B3 and D-B4 on the unpacked file. Returns (refusal, refusal_kind, warning-or-""): at most one."""
    try:
        tables = backup_check.check_backup_file(tmp)
    except backup_check.BackupFileError as exc:
        return str(exc), "other", ""
    if tables - _known_tables() - DROPPED_TABLES - {"sqlite_sequence"}:
        return "This backup was made by a newer version of FitBit Port. Update the app first, then restore it.", "newer", ""
    src = sqlite3.connect(f"{tmp.as_uri()}?mode=ro", uri=True)
    try:
        theirs = _get(src, ACCOUNT_HEALTH_KEY)
    finally:
        src.close()
    with db_session.get_connection() as live:
        mine = _get(live, ACCOUNT_HEALTH_KEY)
    if mine and theirs and mine != theirs:
        return DIFFERENT_ACCOUNT, "different_account", ""
    if mine and not theirs:
        return None, None, NO_ACCOUNT_WARNING
    return None, None, ""


def _summary(tmp: Path) -> dict:
    """Range of days in the backup, and what the live database holds that the backup doesn't."""
    conn = sqlite3.connect(db_session.DB_PATH.resolve().as_uri(), timeout=30, uri=True)
    try:
        conn.execute("PRAGMA busy_timeout = 30000")
        conn.execute("ATTACH DATABASE ? AS bk", (f"{tmp.as_uri()}?mode=ro",))
        bk_tables = {r[0] for r in conn.execute("SELECT name FROM bk.sqlite_master WHERE type = 'table'")}
        first, last = conn.execute("SELECT MIN(date), MAX(date) FROM bk.daily_summary").fetchone()
        lose: dict[str, int] = {}
        for table, keys in _LOSS_KEYS.items():
            if table not in bk_tables:
                lose[table] = conn.execute(f"SELECT COUNT(*) FROM main.{table}").fetchone()[0]
                continue
            cond = " AND ".join(f"b.{k} IS m.{k}" for k in keys)
            lose[table] = conn.execute(
                f"SELECT COUNT(*) FROM main.{table} m WHERE NOT EXISTS (SELECT 1 FROM bk.{table} b WHERE {cond})"
            ).fetchone()[0]
        live_last = conn.execute("SELECT MAX(date) FROM main.daily_summary").fetchone()[0]
        newer = live_last if live_last and (not last or live_last > last) else None
        conn.execute("DETACH DATABASE bk")
    finally:
        conn.close()
    return {"first_day": first, "last_day": last, "would_lose": lose, "health_data_after": newer}


def _validate_path(path: str | Path) -> Path:
    src = Path(path).expanduser()
    if _is_takeout(src):
        raise RestoreError(TAKEOUT_MESSAGE)
    if not src.is_file() or not src.name.endswith((".db.gz", ".db")):
        raise RestoreError("Choose a FitBit Port backup file (ending .db.gz or .db).")
    return src


def _folder_for_temp(source: Path) -> Path:
    folder, _ = backup.effective_backup_dir()
    folder.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(folder).free < 2 * backup_check.uncompressed_estimate(source):
        raise RestoreError("Not enough free disk space in the backup folder to unpack that backup.")
    return folder


# -- check step ------------------------------------------------------------------------------


def inspect(path: str | Path) -> dict:
    """D-B2's check step. Never changes anything. Returns {"ok": True, "warning", "taken_at",
    "first_day", "last_day", "would_lose", "health_data_after", "name"} or
    {"ok": False, "refusal", "refusal_kind", ...} ("takeout", "newer", "different_account", "other")."""
    try:
        src = _validate_path(path)
    except RestoreError as exc:
        kind = "takeout" if _is_takeout(Path(path).expanduser()) else "other"
        logger.info("restore check refused: %s", "takeout export" if kind == "takeout" else "not a backup file")
        return _refusal(str(exc), kind)
    try:
        folder = _folder_for_temp(src)
    except RestoreError as exc:
        return _refusal(str(exc))
    tmp = _temp_in(folder, ".restore-check-")
    try:
        try:
            backup_check.unpack(src, tmp)
        except backup_check.BackupFileError as exc:
            logger.info("restore check refused: %s", "file can't be read")
            return _refusal(str(exc))
        refusal, kind, warning = _check_unpacked(tmp)
        if refusal:
            logger.info("restore check refused: %s", kind)
            return _refusal(refusal, kind or "other")
        out = {"ok": True, "refusal": None, "refusal_kind": None, "warning": warning or None,
               "name": src.name, "taken_at": _taken_at(src), **_summary(tmp)}
        logger.info("restore check passed for %s", src.name)
        return out
    finally:
        _drop(tmp)


# -- the swap --------------------------------------------------------------------------------


def _prepare_copy(copy: Path) -> None:
    """D-B5 and D-B6 applied to the unpacked backup, then a single self-contained file."""
    live = sqlite3.connect(db_session.DB_PATH, timeout=30)
    try:
        live.execute("PRAGMA busy_timeout = 30000")
        live_settings = dict(live.execute("SELECT key, value FROM app_settings").fetchall())
        has_account = bool(live_settings.get(ACCOUNT_HEALTH_KEY))
        token_rows = live.execute("SELECT id, encrypted_payload FROM tokens").fetchall()
    finally:
        live.close()
    conn = sqlite3.connect(copy, isolation_level=None)
    try:
        conn.execute("BEGIN IMMEDIATE")
        keep = list(MACHINE_SETTING_KEYS) + (list(ACCOUNT_SETTING_KEYS) if has_account else [])
        marks = ",".join("?" * len(keep))
        conn.execute(f"DELETE FROM app_settings WHERE key IN ({marks})", keep)
        conn.executemany(
            "INSERT INTO app_settings (key, value) VALUES (?, ?)",
            [(k, live_settings[k]) for k in keep if k in live_settings],
        )
        if has_account:
            conn.execute("CREATE TABLE IF NOT EXISTS tokens (id INTEGER PRIMARY KEY CHECK (id = 1), encrypted_payload BLOB NOT NULL)")
            conn.execute("DELETE FROM tokens")
            conn.executemany("INSERT INTO tokens (id, encrypted_payload) VALUES (?, ?)", token_rows)
        conn.execute("COMMIT")
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        conn.execute("PRAGMA journal_mode = DELETE")
    finally:
        conn.close()


def _swap_in(copy: Path) -> None:
    """Checkpoint the live WAL, atomically replace the live file, drop stale -wal/-shm files."""
    live = db_session.DB_PATH
    try:
        c = sqlite3.connect(live, timeout=30)
        try:
            c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        finally:
            c.close()
    except sqlite3.Error:
        logger.warning("checkpoint before restore failed; going on", exc_info=True)
    os.replace(copy, live)
    for ext in ("-wal", "-shm"):
        Path(str(live) + ext).unlink(missing_ok=True)


def _verify_live() -> None:
    db_session.init_db()
    conn = sqlite3.connect(db_session.DB_PATH, timeout=30)
    try:
        if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise RestoreError("The restored database failed its integrity check.")
        conn.execute("SELECT 1 FROM daily_summary LIMIT 1").fetchall()
    finally:
        conn.close()


def _put_back(safety: Path) -> None:
    live = db_session.DB_PATH
    tmp = _temp_in(live.parent, ".restore-back-")
    try:
        backup_check.unpack(safety, tmp)
        _swap_in(tmp)
    finally:
        _drop(tmp)


def _restore_blocking(src: Path, accept_warning: bool, safety: Path) -> None:
    """Everything after the safety backup. Raises RestoreError; the live file is then as it was."""
    folder, _ = backup.effective_backup_dir()
    live_dir = db_session.DB_PATH.parent
    unpacked = _temp_in(folder, ".restore-unpack-")
    copy = _temp_in(live_dir, ".restore-copy-")
    try:
        try:
            backup_check.unpack(src, unpacked)
        except backup_check.BackupFileError as exc:
            raise RestoreError(str(exc)) from exc
        refusal, _kind, warning = _check_unpacked(unpacked)
        if refusal:
            raise RestoreError(refusal)
        if warning and not accept_warning:
            raise RestoreError(f"{warning} Tick the box to restore it anyway.")
        shutil.copyfile(unpacked, copy)
        _prepare_copy(copy)
        swapped = False
        try:
            _swap_in(copy)
            swapped = True
            _verify_live()
        except Exception as exc:
            if swapped:
                try:
                    _put_back(safety)
                    logger.error("restore failed; the safety backup %s was put back", safety.name, exc_info=True)
                except Exception:
                    logger.exception("restore failed and putting the safety backup back failed (%s)", safety.name)
                    raise RestoreError(
                        f"The restore failed and the old data couldn't be put back automatically. Restore {safety.name} by hand."
                    ) from exc
            raise RestoreError(f"The restore failed and nothing was changed ({exc}).") from exc
    finally:
        _drop(unpacked)
        _drop(copy)


def _safety_backup() -> Path:
    """The kept-forever backup of the current database; never reuses an existing name (a restore of
    the previous safety backup, within the same second, must not overwrite its own source)."""
    folder = backup.effective_backup_dir()[0]
    now = datetime.now()
    while (folder / backup.backup_filename(now, backup.BEFORE_RESTORE_PREFIX)).exists():
        now += timedelta(seconds=1)
    return backup.run_backup(now=now, prefix=backup.BEFORE_RESTORE_PREFIX)


async def restore(path: str | Path, accept_warning: bool = False) -> dict:
    """Replace the whole database with a backup. Raises RestoreError (database unchanged or put
    back) or maintenance.MaintenanceBusy. Returns the safety backup's name and path."""
    src = _validate_path(path)
    if backup.effective_backup_dir()[1] == "chosen_missing":
        raise RestoreError(
            "Your chosen backup folder isn't available (drive unplugged?), so no safety backup can be saved there. "
            "Reconnect it or reset to the default folder, then try again."
        )
    logger.info("restoring backup %s", src.name)
    # The same file checks as the check step, before anything is paused or backed up.
    info = await asyncio.to_thread(inspect, src)
    if not info["ok"]:
        logger.info("restore refused: %s", info["refusal_kind"])
        raise RestoreError(info["refusal"])
    if info["warning"] and not accept_warning:
        raise RestoreError(f"{info['warning']} Tick the box to restore it anyway.")
    async with maintenance.paused("restoring a backup"):
        try:
            safety = await asyncio.to_thread(_safety_backup)
        except Exception as exc:
            logger.exception("backup before restore failed; nothing restored")
            raise RestoreError(f"The safety backup failed, so nothing was restored ({exc}).") from exc
        try:
            await asyncio.to_thread(_restore_blocking, src, accept_warning, safety)
        except RestoreError:
            logger.warning("restore of %s did not go through", src.name)
            raise
        except Exception as exc:
            logger.exception("restore failed")
            raise RestoreError(f"Nothing was restored ({exc}).") from exc
        history_import.forget()
        takeout_job.forget()
        sync_status.reset()
        logger.info("restored backup %s (safety backup %s)", src.name, safety.name)
        return {
            "restored": src.name,
            "taken_at": info["taken_at"],
            "backup": safety.name,
            "backup_path": str(Path(safety).resolve()),
        }


async def sync_after_restore() -> None:
    """One normal sync after a restore, when a token works (fetches from the backup's sync markers)."""
    from app.auth import token_store
    from app.sync.worker import sync_all

    try:
        if not await asyncio.to_thread(token_store.load_token):
            return
        await sync_status.run_guarded(sync_all)
    except Exception:
        logger.warning("sync after restore did not run", exc_info=True)
