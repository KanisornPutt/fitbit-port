"""Irregular-rhythm (AFib) alerts from Google (docs/requirements/requirements-rhythm-alerts.md).

They come from Google's own check and are passed on as they are, never read as a diagnosis
(NFR-019).
"""

import json
import logging
import sqlite3
from datetime import UTC, datetime

from app import app_settings
from app.api._queries import cutoff_str, today_str

logger = logging.getLogger(__name__)

STATUS_KEY = "rhythm_status"
CHECKED_KEY = "rhythm_status_checked"


def alerts(conn: sqlite3.Connection, *, unseen_only: bool = False) -> list[dict]:
    """Newest first."""
    where = "WHERE seen_at IS NULL" if unseen_only else ""
    rows = conn.execute(f"SELECT id, start_time, end_time, seen_at FROM rhythm_alerts {where} ORDER BY id DESC")
    return [{"id": i, "start": s, "end": e, "seen": seen is not None} for i, s, e, seen in rows]


def mark_seen(conn: sqlite3.Connection, ids: list[str]) -> None:
    now = datetime.now(UTC).isoformat(timespec="seconds")
    conn.executemany("UPDATE rhythm_alerts SET seen_at = ? WHERE id = ? AND seen_at IS NULL", [(now, i) for i in ids])


def status() -> dict | None:
    """`{"on": bool, "checked_until": iso | None}`, or None when Google hasn't told us yet."""
    raw = app_settings.get_setting(STATUS_KEY)
    return json.loads(raw) if raw else None


async def sync_status(client) -> None:
    """Never raises (a failed read is retried on the next sync)."""
    today = today_str()
    if app_settings.get_setting(CHECKED_KEY) == today:
        return
    try:
        found = await client.get_irn_profile()
        app_settings.set_settings({STATUS_KEY: json.dumps(found), CHECKED_KEY: today})
    except Exception:
        logger.warning("could not read whether irregular-rhythm alerts are on", exc_info=True)


def day_block(conn: sqlite3.Connection, day: str) -> dict:
    """For the coach's get_day: that day's alerts, and enough to know about any other."""
    found = alerts(conn)
    state = status()
    return {
        "this_day": [{"start": a["start"][11:16], "end": a["end"][11:16]} for a in found if a["start"][:10] == day],
        "latest_date": found[0]["start"][:10] if found else None,
        "last_90_days": sum(a["start"][:10] >= cutoff_str(90) for a in found),
        "alerts_on": state["on"] if state else None,
    }
