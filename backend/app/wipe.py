"""Wipe data (one account per database): clears everything that belongs to the person.

Runs under the maintenance pause, after a kept-forever `fitbit-before-wipe-*` backup (if the
backup fails nothing is wiped), in one transaction, then VACUUM. App preferences, backup files
and logs stay. Which table is "person" or "app" is decided by the two lists below;
`tests/test_wipe.py` checks that together they cover every table in the schema.
"""

import asyncio
import logging
import sqlite3
from pathlib import Path

from app import backup, maintenance
from app.app_settings import ACCOUNT_HEALTH_KEY, ACCOUNT_LEGACY_KEY
from app.auth import oauth, token_store
from app.db import session as db_session
from app.sync import history_import
from app.sync import status as sync_status
from app.sync.takeout import job as takeout_job

logger = logging.getLogger(__name__)

# Tables holding the person's data (or tied to it: tokens, sync positions): emptied by a wipe.
PERSON_TABLES = (
    "tokens", "sync_state", "history_import_state",
    "daily_summary", "sleep_sessions", "heart_rate_minutes", "steps_intervals", "azm_intervals",
    "distance_intervals", "active_energy_intervals", "vitals_daily", "workouts", "baselines",
    "hrv_samples", "rhythm_alerts", "daily_derived", "sleep_nightly", "heart_load_daily",
    "goals", "journal", "journal_mood_tags", "journal_factors", "coach_notes", "page_notes",
    "chat_conversations", "chat_usage", "chat_messages", "chat_actions",
)
# Tables kept as they are. `app_settings` is cleared only of the PERSON_SETTING_KEYS below.
APP_TABLES = ("app_settings",)

# app_settings rows that describe the person, the saved account or one-off repairs on the
# data: removed. Every other key is an app preference (theme, look-back, backup folder and
# schedule, coach switches and models, ...) and stays.
PERSON_SETTING_KEYS = (
    ACCOUNT_HEALTH_KEY, ACCOUNT_LEGACY_KEY,
    "minute_detail_cutoff", "earliest_data_date", "history_last_fetch",
    "profile_birth_date", "profile_max_hr", "profile_sex", "profile_height", "profile_weight", "profile_body_checked",
    "rhythm_status", "rhythm_status_checked",
    "hr_migration_last_day", "hr_minutes_migrated",
    "interval_repair_done", "sleep_refetch_done", "steps_distance_repair_v1",
    "digest_attempt_date", "digest_attempts", "digest_last_run_at", "digest_last_status",
)

CONFIRM_TEXT = "WIPE"


class WipeError(RuntimeError):
    """Nothing was wiped (or only part, if the message says so). The message is shown to the user."""


def clear_data(conn: sqlite3.Connection) -> dict[str, int]:
    """Empty the person tables and settings in one transaction; returns rows removed per table."""
    removed: dict[str, int] = {}
    try:
        conn.execute("BEGIN IMMEDIATE")
        for table in PERSON_TABLES:
            removed[table] = max(conn.execute(f"DELETE FROM {table}").rowcount, 0)
        marks = ",".join("?" * len(PERSON_SETTING_KEYS))
        conn.execute(f"DELETE FROM app_settings WHERE key IN ({marks})", PERSON_SETTING_KEYS)
        conn.execute("COMMIT")
    except BaseException:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise
    return removed


def _wipe_database() -> bool:
    """Clear the data, then VACUUM. Returns whether VACUUM worked (the wipe stands either way)."""
    conn = sqlite3.connect(db_session.DB_PATH, timeout=30, isolation_level=None)
    try:
        conn.execute("PRAGMA busy_timeout = 30000")
        clear_data(conn)
        try:
            conn.execute("VACUUM")
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            return True
        except sqlite3.Error:
            logger.warning("VACUUM after wiping failed; the data is removed", exc_info=True)
            return False
    finally:
        conn.close()


async def wipe_all() -> dict:
    """Back up, then wipe. Raises WipeError (nothing wiped) or maintenance.MaintenanceBusy."""
    if backup.effective_backup_dir()[1] == "chosen_missing":
        raise WipeError(
            "Your chosen backup folder isn't available (drive unplugged?), so no safety backup can be saved there. "
            "Reconnect it or reset to the default folder, then try again."
        )
    async with maintenance.paused("wiping the data"):
        try:
            path = await asyncio.to_thread(backup.run_backup, prefix=backup.BEFORE_WIPE_PREFIX)
        except Exception as exc:
            logger.exception("backup before wipe failed; nothing wiped")
            raise WipeError(f"The safety backup failed, so nothing was wiped ({exc}).") from exc
        token = None
        try:
            token = token_store.load_token()
        except Exception:
            pass
        try:
            vacuumed = await asyncio.to_thread(_wipe_database)
        except Exception as exc:
            logger.exception("wipe failed; the database was rolled back")
            raise WipeError(f"Nothing was wiped ({exc}).") from exc
        revoked = await oauth.revoke_token(token.refresh_token or token.access_token) if token else None
        try:
            await asyncio.to_thread(token_store.delete_token)
        except Exception:
            logger.warning("deleting the stored token after wipe failed", exc_info=True)
        history_import.forget()
        takeout_job.forget()
        sync_status.reset()
        logger.info("data wiped (backup %s)", Path(path).name)
        return {"backup": Path(path).name, "backup_path": str(Path(path).resolve()),
                "vacuumed": vacuumed, "revoked": revoked}
