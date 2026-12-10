"""Backlog C8: the FR-014 recovery score's sleep input is one value per
night (main sleep), with naps dropped and missing nights absent, not 0."""

import json
from datetime import datetime, timedelta

from app.api._queries import TZ
from app.metrics.service import _sleep_durations_minutes


def _insert(tmp_db, sid: str, start: datetime, end: datetime) -> None:
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        (sid, start.isoformat(), end.isoformat(), json.dumps({"type": "STAGES", "stages": []})),
    )


def test_recovery_sleep_input_is_main_sleep_per_night_without_zero_fill(tmp_db):
    today = datetime.now(TZ).replace(hour=8, minute=0, second=0, microsecond=0)
    three_ago = today - timedelta(days=3)
    two_ago = today - timedelta(days=2)
    # Night three days ago: 7h. Two days ago: 6h main sleep + a later 1h nap.
    # Yesterday: not synced. Today: 8h.
    _insert(tmp_db, "n3", three_ago - timedelta(hours=7), three_ago)
    _insert(tmp_db, "n2", two_ago - timedelta(hours=6), two_ago)
    _insert(tmp_db, "n2-nap", two_ago + timedelta(hours=4), two_ago + timedelta(hours=5))
    _insert(tmp_db, "n0", today - timedelta(hours=8), today)
    tmp_db.commit()

    assert _sleep_durations_minutes(tmp_db, 28) == [420.0, 360.0, 480.0]


def test_sleep_minutes_by_night_counts_time_asleep_not_time_in_bed(tmp_db):
    from app.metrics.service import sleep_minutes_by_night

    end = datetime.now(TZ).replace(hour=8, minute=0, second=0, microsecond=0)
    start = end - timedelta(hours=8)
    stages = [
        {"start": start.isoformat(), "end": (start + timedelta(hours=3)).isoformat(), "type": "LIGHT"},
        {"start": (start + timedelta(hours=3)).isoformat(), "end": (start + timedelta(hours=4, minutes=30)).isoformat(), "type": "AWAKE"},
        {"start": (start + timedelta(hours=4, minutes=30)).isoformat(), "end": end.isoformat(), "type": "DEEP"},
    ]
    tmp_db.execute(
        "INSERT INTO sleep_sessions (id, start_time, end_time, payload_json) VALUES (?, ?, ?, ?)",
        ("broken", start.isoformat(), end.isoformat(), json.dumps({"stages": stages})),
    )
    tmp_db.commit()

    assert _sleep_durations_minutes(tmp_db, 28) == [390.0]  # 480 in bed, 90 awake
    assert sleep_minutes_by_night(tmp_db, 28)[0][1] == 390.0
