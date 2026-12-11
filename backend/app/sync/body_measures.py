"""Latest height and weight from Fitbit, for the read-only Health profile card (R11-05).

Stored in app_settings as JSON `{"value": cm|kg, "date": "YYYY-MM-DD"}` under
`profile_height` / `profile_weight`. Read at most once a day; never used in a score (D2).
"""

import json
import logging
from datetime import datetime

from app import app_settings
from app.api._queries import TZ

logger = logging.getLogger(__name__)

CHECKED_KEY = "profile_body_checked"
KEYS = {"height": "profile_height", "weight": "profile_weight"}


async def sync_body_measures(client, today: str | None = None) -> dict[str, dict | None]:
    """Never raises (a failed read is retried on the next sync)."""
    today = today or datetime.now(TZ).date().isoformat()
    if app_settings.get_setting(CHECKED_KEY) == today:
        return {}
    found: dict[str, dict | None] = {}
    try:
        for kind, key in KEYS.items():
            latest = await client.get_latest_body_measure(kind)
            found[kind] = latest
            if latest is not None:
                app_settings.set_settings({key: json.dumps(latest)})
    except Exception:
        logger.warning("height/weight sync failed", exc_info=True)
        return found
    app_settings.set_settings({CHECKED_KEY: today})
    return found
