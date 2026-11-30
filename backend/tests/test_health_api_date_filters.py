"""Date-based filters must include the sync window's last *local* day.

Regression: the filters took `.date()` of UTC datetimes with an exclusive
upper bound, so a night you woke from today (Asia/Bangkok) — and today's
workouts and daily metrics — were skipped until the next day's sync.
"""

from datetime import datetime, timezone

from app.health_api.client import _daily_filter, _session_filter, _sleep_filter

UTC = timezone.utc

# 2026-11-30 20:21 in Bangkok (UTC+7): the evening the bug was reported.
EVENING_NOW = datetime(2026, 11, 30, 13, 21, tzinfo=UTC)
# 2026-11-30 02:00 in Bangkok, still 2026-11-29 in UTC.
EARLY_MORNING_NOW = datetime(2026, 11, 29, 19, 0, tzinfo=UTC)
WINDOW_START = datetime(2026, 11, 27, 13, 0, tzinfo=UTC)


def test_sleep_filter_includes_a_night_that_ended_today_locally():
    assert _sleep_filter(WINDOW_START, EVENING_NOW) == (
        'sleep.interval.civil_end_time >= "2026-11-27" AND sleep.interval.civil_end_time < "2026-12-01"'
    )


def test_sleep_filter_uses_local_date_when_utc_is_still_yesterday():
    assert 'civil_end_time < "2026-12-01"' in _sleep_filter(WINDOW_START, EARLY_MORNING_NOW)


def test_session_filter_includes_todays_workouts():
    assert _session_filter("exercise", WINDOW_START, EVENING_NOW).endswith(
        'exercise.interval.civil_start_time < "2026-12-01"'
    )


def test_daily_filter_includes_today():
    assert _daily_filter("daily_resting_heart_rate", WINDOW_START, EARLY_MORNING_NOW) == (
        'daily_resting_heart_rate.date >= "2026-11-27" AND daily_resting_heart_rate.date < "2026-12-01"'
    )
