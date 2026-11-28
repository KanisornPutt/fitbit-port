from app.metrics.sedentary import detect_sedentary_pattern


def test_flags_current_streak_meeting_threshold():
    # last 3 days all sedentary >= 600 minutes
    daily = [400, 500, 650, 620, 610]
    result = detect_sedentary_pattern(daily, threshold_minutes=600, min_consecutive_days=3)

    assert result.current_streak_days == 3
    assert result.flagged is True


def test_does_not_flag_short_streak():
    daily = [650, 400, 620, 610]  # only last 2 consecutive days above threshold
    result = detect_sedentary_pattern(daily, threshold_minutes=600, min_consecutive_days=3)

    assert result.current_streak_days == 2
    assert result.flagged is False


def test_streak_resets_on_active_day():
    daily = [620, 610, 400, 650]  # active day in the middle breaks the streak
    result = detect_sedentary_pattern(daily, threshold_minutes=600, min_consecutive_days=3)

    assert result.current_streak_days == 1
    assert result.flagged is False


def test_no_data_yields_zero_streak():
    result = detect_sedentary_pattern([], threshold_minutes=600, min_consecutive_days=3)

    assert result.current_streak_days == 0
    assert result.flagged is False


# -- Per-minute derivation (FR-017, steps-based rule) ------------------------

from datetime import datetime, timedelta  # noqa: E402
from zoneinfo import ZoneInfo  # noqa: E402

from app.metrics.sedentary import (  # noqa: E402
    count_sedentary_minutes,
    sleep_minute_keys,
    steps_by_minute,
)

BKK = ZoneInfo("Asia/Bangkok")


def _t(h, m, s=0):
    return datetime(2026, 11, 27, h, m, s, tzinfo=BKK)


def test_steps_by_minute_spreads_long_intervals_and_takes_max_across_sources():
    steps = steps_by_minute(
        [
            (_t(9, 0), _t(9, 1), "FITBIT", 40),
            # Phone interval 09:00:30-09:02:30: 120 steps over 120s, split 30/60/30.
            (_t(9, 0, 30), _t(9, 2, 30), "HEALTH_KIT", 120),
        ]
    )
    assert steps["2026-11-27T09:00"] == 40  # max(40 fitbit, 30 phone), not 70
    assert steps["2026-11-27T09:01"] == 60
    assert steps["2026-11-27T09:02"] == 30


def test_count_sedentary_minutes_applies_every_rule():
    minutes = [f"2026-11-27T10:0{i}" for i in range(6)]
    result = count_sedentary_minutes(
        minutes,
        steps={"2026-11-27T10:00": 0, "2026-11-27T10:01": 3, "2026-11-27T10:02": 50},
        max_bpm={
            "2026-11-27T10:00": 70,
            "2026-11-27T10:03": 130,  # zero steps but in the active HR zone (cycling)
            "2026-11-27T10:04": 72,  # HR only, no step record -> worn, still
            "2026-11-27T10:05": 60,  # asleep
        },
        asleep={"2026-11-27T10:05"},
        moving_steps_per_minute=10,
        active_bpm=115,
    )
    # 10:00 (0 steps) + 10:01 (3 steps, near-zero) + 10:04 (worn, still) = 3.
    # 10:02 moving, 10:03 active zone, 10:05 asleep are excluded.
    assert result == 3


def test_count_sedentary_minutes_skips_minutes_with_no_data():
    assert (
        count_sedentary_minutes(
            ["2026-11-27T03:00", "2026-11-27T03:01"],
            steps={},
            max_bpm={},
            asleep=set(),
            moving_steps_per_minute=10,
            active_bpm=None,
        )
        == 0
    )


def test_sleep_minute_keys_covers_session_span():
    keys = sleep_minute_keys([(_t(23, 58), _t(23, 58) + timedelta(minutes=4))])
    assert keys == {
        "2026-11-27T23:58",
        "2026-11-27T23:59",
        "2026-11-28T00:00",
        "2026-11-28T00:01",
    }


# -- Streak over completed days only (regression) ---------------------------


def test_sedentary_streak_ignores_todays_partial_day(monkeypatch):
    """Today's still-accumulating figure is almost always under the threshold
    in the morning; counting it reset the "N days in a row" streak daily."""
    from app.metrics import service

    series = [
        ("2026-11-25", 900.0),
        ("2026-11-26", 850.0),
        ("2026-11-27", 820.0),
        ("2026-11-28", 810.0),
        ("2026-11-29", 120.0),  # today, 9 a.m.
    ]
    monkeypatch.setattr(service, "get_metric_series", lambda conn, metric, days: series)
    monkeypatch.setattr(service, "today_str", lambda: "2026-11-29")
    cfg = {"sedentary": {"threshold_minutes": 800, "min_consecutive_days": 3}}

    result = service.compute_sedentary(None, cfg)

    assert result["current_streak_days"] == 4
    assert result["flagged"] is True
