"""Tiny server-side key-value settings (`app_settings` table, R4-11)."""

from app.db.session import get_connection


def get_setting(key: str, default: str | None = None) -> str | None:
    with get_connection() as conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return row[0] if row and row[0] is not None else default


def set_settings(values: dict[str, str]) -> None:
    with get_connection() as conn:
        conn.executemany(
            "INSERT INTO app_settings (key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            list(values.items()),
        )
        conn.commit()


def get_bool(key: str, default: bool) -> bool:
    raw = get_setting(key)
    return default if raw is None else raw == "1"


def set_bool(key: str, value: bool) -> None:
    set_settings({key: "1" if value else "0"})


# -- Look-back (R8.2-01) -----------------------------------------------------------------

LOOKBACK_KEY = "sync_lookback_days"
LOOKBACK_MIN = 1
LOOKBACK_MAX = 3650


def get_lookback_days(conn=None) -> int:
    """How many days back the first sync / "fetch older data" reaches (default: config)."""
    from app.config import settings

    if conn is not None:
        row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (LOOKBACK_KEY,)).fetchall()
        raw = row[0][0] if row else None
    else:
        raw = get_setting(LOOKBACK_KEY)
    try:
        value = int(raw) if raw is not None else settings.sync_backfill_days
    except ValueError:
        value = settings.sync_backfill_days
    return value if LOOKBACK_MIN <= value <= LOOKBACK_MAX else settings.sync_backfill_days


def set_lookback_days(days: int) -> None:
    if not LOOKBACK_MIN <= days <= LOOKBACK_MAX:
        raise ValueError(f"days must be {LOOKBACK_MIN}-{LOOKBACK_MAX}")
    set_settings({LOOKBACK_KEY: str(days)})


# -- The one account this database belongs to (account switch) ---------------------------------

ACCOUNT_HEALTH_KEY = "account_health_user_id"  # Google Health `healthUserId`: checked at sign-in and in backups
ACCOUNT_LEGACY_KEY = "account_legacy_user_id"  # old Fitbit `legacyUserId`: the only ID a Takeout export carries
