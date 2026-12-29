"""The server's side of "another computer keeps a copy of my backups" (R14-D01, D-D6):
the shared key, and when that computer last said it has saved one."""

import sqlite3
from datetime import UTC, datetime, timedelta

from app import app_settings, share_key
from app.config import settings

STALE_AFTER = timedelta(days=2)
NAME_KEY, SAVED_AT_KEY = "other_copy_name", "other_copy_saved_at"
SETTING_KEYS = (NAME_KEY, SAVED_AT_KEY)


def enabled() -> bool:
    return share_key.enabled(settings.copy_share_key)


def key_matches(sent: str) -> bool:
    return share_key.matches(sent, settings.copy_share_key, "backup copy")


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
