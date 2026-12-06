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
