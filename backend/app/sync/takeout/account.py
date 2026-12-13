"""Whose export is it? (D-T2, RT-02, RA-10 of the account-switch doc). Runs before anything is written.

In order: (1) the export's `encoded_fitbit_id` against the saved `account_legacy_user_id`;
(2) sleep and workout IDs inside the dates both hold; (3) daily steps (watch, local days);
(4) nothing to compare: ask the user once. Only counts are ever logged, never IDs.
"""

import logging
import sqlite3
from datetime import datetime

from app import app_settings
from app.health_api.client import LOCAL_TZ
from app.sync.takeout import plan
from app.sync.takeout.reader import Export

logger = logging.getLogger(__name__)

MIN_SHARED_RECORDS = 5  # sleeps + workouts that overlap in time before IDs are trusted
ID_MATCH_SHARE = 0.8
MIN_SHARED_DAYS = 3
STEPS_WITHIN = 0.05
STEPS_SHARE = 0.8

DIFFERENT_ACCOUNT = (
    "That export is from a different Google account than the one this data belongs to. FitBit Port keeps one "
    "account's data. To switch, wipe the data first (a backup is made), then connect the new account."
)
DOESNT_MATCH = (
    "This export doesn't match the data you already have, so it looks like it belongs to a different person. "
    "To switch accounts, wipe the data first (a backup is made), then connect the new account."
)
ASK = "FitBit Port can't tell whose export this is. Is this export from the account connected now?"


def _result(result: str, how: str, message: str | None = None) -> dict:
    out = {"result": result, "how": how}
    if message:
        out["message"] = message
    logger.info("takeout account check: %s (%s)", result, how)
    return out


def _stored(conn: sqlite3.Connection, table: str) -> list[tuple[str, datetime, datetime]]:
    return [(i, datetime.fromisoformat(a), datetime.fromisoformat(b))
            for i, a, b in conn.execute(f"SELECT id, start_time, end_time FROM {table}")]


def _shared_ids(export_rows: list[dict], stored: list[tuple[str, datetime, datetime]]) -> tuple[int, int]:
    """(stored records that overlap an export record in time, of those the ones whose id the export has)."""
    ids = {r["id"] for r in export_rows}
    spans = sorted((r["start"], r["end"]) for r in export_rows)
    overlapping = matched = 0
    for sid, a, b in stored:
        if any(s < b and a < e for s, e in spans if s < b):
            overlapping += 1
            matched += sid in ids
    return overlapping, matched


def check_account(ex: Export, conn: sqlite3.Connection) -> dict:
    """{"result": "match" | "refused" | "ask", "how": "id" | "shared_ids" | "steps" | "nothing_to_compare"}
    (plus a "message" for the user when refused or asking)."""
    saved = (app_settings.get_setting(app_settings.ACCOUNT_LEGACY_KEY) or "").strip()
    profile_id = ex.profile_id()
    if profile_id and saved:
        if profile_id == saved:
            return _result("match", "id")
        return _result("refused", "id", DIFFERENT_ACCOUNT)

    sleeps_n, sleeps_hit = _shared_ids(plan.read_sleeps(ex), _stored(conn, "sleep_sessions"))
    work_n, work_hit = _shared_ids(plan.read_exercises(ex), _stored(conn, "workouts"))
    overlapping, matched = sleeps_n + work_n, sleeps_hit + work_hit
    if overlapping >= MIN_SHARED_RECORDS and matched / overlapping >= ID_MATCH_SHARE:
        return _result("match", "shared_ids")
    if overlapping and not matched:
        return _result("refused", "shared_ids", DOESNT_MATCH)

    export_steps = plan.watch_step_totals(ex)
    if export_steps:
        today = datetime.now(LOCAL_TZ).date().isoformat()
        edge = min(today, max(export_steps))  # the newest day is partial in both
        stored_steps = {
            d: json_steps for d, json_steps in conn.execute(
                "SELECT date, json_extract(payload_json, '$.steps') FROM daily_summary"
                " WHERE json_extract(payload_json, '$.steps') IS NOT NULL")
        }
        shared = [d for d in export_steps if d in stored_steps and d < edge]
        if len(shared) >= MIN_SHARED_DAYS:
            close = sum(
                1 for d in shared
                if abs(export_steps[d] - stored_steps[d]) <= STEPS_WITHIN * max(export_steps[d], stored_steps[d], 1)
            )
            if close / len(shared) >= STEPS_SHARE:
                return _result("match", "steps")
            return _result("refused", "steps", DOESNT_MATCH)

    return _result("ask", "nothing_to_compare", ASK)
