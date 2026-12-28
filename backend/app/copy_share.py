"""The server's side of "another computer keeps a copy of my backups" (R14-D01, D-D6):
the shared key, and when that computer last said it has saved one."""

import logging
import secrets
import sqlite3
from datetime import UTC, datetime, timedelta

from app import app_settings
from app.config import settings

logger = logging.getLogger(__name__)

KEY_MIN_CHARS = 32
STALE_AFTER = timedelta(days=2)
NAME_KEY, SAVED_AT_KEY = "other_copy_name", "other_copy_saved_at"
SETTING_KEYS = (NAME_KEY, SAVED_AT_KEY)


def enabled() -> bool:
    return len(settings.copy_share_key.strip()) >= KEY_MIN_CHARS


def key_matches(sent: str) -> bool:
    if not enabled():
        if settings.copy_share_key.strip():
            logger.warning("COPY_SHARE_KEY is shorter than %s characters: copies are off", KEY_MIN_CHARS)
        return False
    if secrets.compare_digest(sent.encode(), settings.copy_share_key.strip().encode()):
        return True
    logger.warning("backup copy refused: wrong or missing key")
    return False


def record(name: str, now: datetime | None = None) -> None:
    """Remember a newly saved copy. The hourly check repeats the same name: nothing changes."""
    if app_settings.get_setting(NAME_KEY) == name:
        return
    app_settings.set_settings({NAME_KEY: name, SAVED_AT_KEY: (now or datetime.now(UTC)).isoformat()})


def status(newest: str | None, now: datetime) -> dict | None:
    """For Settings → Backups, or None when copies are off. `stale`: a newer backup has been
    waiting and no copy was saved for two days."""
    if not enabled():
        return None
    try:
        name, saved_at = app_settings.get_setting(NAME_KEY), app_settings.get_setting(SAVED_AT_KEY)
    except sqlite3.Error:
        name = saved_at = None
    stale = bool(saved_at and name != newest and now - datetime.fromisoformat(saved_at) > STALE_AFTER)
    return {"last_saved_at": saved_at, "stale": stale}
