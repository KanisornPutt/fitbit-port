from app.metrics.sleep import compute_sleep_debt, consistency_stddev


def test_sleep_debt_positive_when_consistently_short():
    durations = [420, 410, 430, 400, 415, 405, 395]  # all under 480-min goal
    result = compute_sleep_debt(durations, goal_minutes=480, window_days=7)

    expected_debt = sum(480 - d for d in durations)
    assert result.debt_minutes == expected_debt
    assert result.nights == 7


def test_sleep_debt_negative_when_sleeping_more_than_goal():
    durations = [500, 510]
    result = compute_sleep_debt(durations, goal_minutes=480, window_days=7)

    assert result.debt_minutes < 0
    assert result.nights == 2


def test_sleep_debt_no_data_yet():
    result = compute_sleep_debt([], goal_minutes=480, window_days=7)

    assert result.debt_minutes is None
    assert result.nights == 0


def test_sleep_debt_only_uses_trailing_window():
    durations = [480] * 10 + [0]  # last night is a 0-minute outlier
    result = compute_sleep_debt(durations, goal_minutes=480, window_days=1)

    assert result.nights == 1
    assert result.debt_minutes == 480


def test_consistency_stddev_requires_two_samples():
    assert consistency_stddev([]) is None
    assert consistency_stddev([600]) is None


def test_consistency_stddev_computes_spread():
    # bedtimes expressed as minutes-since-midnight
    bedtimes = [600, 600, 600, 600]  # perfectly consistent
    assert consistency_stddev(bedtimes) == 0.0

    varied = [570, 630, 600, 660]
    assert consistency_stddev(varied) is not None
    assert consistency_stddev(varied) > 0


def test_main_sleep_by_night_keeps_longest_session_per_wake_date():
    from app.metrics.sleep import main_sleep_by_night

    sessions = [
        {"id": "main", "night_date": "2026-11-23", "duration_minutes": 335},
        {"id": "nap", "night_date": "2026-11-23", "duration_minutes": 57},
        {"id": "other", "night_date": "2026-11-24", "duration_minutes": 334},
    ]

    by_night = main_sleep_by_night(sessions)

    assert {k: v["id"] for k, v in by_night.items()} == {"2026-11-23": "main", "2026-11-24": "other"}


def test_nightly_window_skips_missing_nights_and_excludes_unsynced_today():
    # Backlog C8: 2026-11-28 not synced, today (11-29) not synced yet.
    from datetime import date

    from app.metrics.sleep import nightly_window

    by_night = {
        d: {"duration_minutes": m}
        for d, m in {
            "2026-11-22": 501,
            "2026-11-23": 335,
            "2026-11-24": 334,
            "2026-11-25": 444,
            "2026-11-26": 344,
            "2026-11-27": 409,
        }.items()
    }

    window = nightly_window(by_night, today=date(2026, 11, 29), window_days=7)

    assert window.window_dates[0] == "2026-11-22"
    assert window.window_dates[-1] == "2026-11-28"
    assert window.nights_counted == 6
    assert window.avg_asleep_minutes == 394.5


def test_nightly_window_empty_is_none():
    from datetime import date

    from app.metrics.sleep import nightly_window

    window = nightly_window({}, today=date(2026, 11, 29), window_days=7)

    assert window.nights_counted == 0
    assert window.avg_asleep_minutes is None


def test_consistency_stddev_handles_midnight_crossing_week():
    # R2-14: bedtimes either side of midnight are close together, not ~23h apart.
    assert consistency_stddev([23 * 60 + 30, 30]) == 30.0  # 23:30 and 00:30
    week = [23 * 60 + 45, 5, 23 * 60 + 30, 20, 0, 23 * 60 + 50, 10]
    result = consistency_stddev(week)
    assert result is not None and result < 30  # a tight week, not ~600 min
    # Unchanged for same-side-of-midnight times.
    assert abs(consistency_stddev([570, 630, 600, 660]) - 33.5) < 0.5


def _stage(start: str, end: str, kind: str) -> dict:
    return {"start": start, "end": end, "type": kind}


def test_night_sleep_minutes_uses_asleep_when_stages_exist():
    from app.metrics.sleep import night_sleep_minutes

    stages = [
        _stage("2026-11-28T23:00:00+07:00", "2026-11-29T01:00:00+07:00", "LIGHT"),
        _stage("2026-11-29T01:00:00+07:00", "2026-11-29T02:00:00+07:00", "AWAKE"),
        _stage("2026-11-29T02:00:00+07:00", "2026-11-29T06:00:00+07:00", "DEEP"),
    ]
    assert night_sleep_minutes({"duration_minutes": 420.0, "stages": stages}) == 360.0


def test_night_sleep_minutes_falls_back_to_time_in_bed_without_stages():
    from app.metrics.sleep import night_sleep_minutes

    assert night_sleep_minutes({"duration_minutes": 420.0, "stages": []}) == 420.0
    assert night_sleep_minutes({"duration_minutes": 420.0}) == 420.0


def test_night_sleep_minutes_all_awake_is_zero_asleep_not_time_in_bed():
    from app.metrics.sleep import night_sleep_minutes

    stages = [_stage("2026-11-28T23:00:00+07:00", "2026-11-29T00:00:00+07:00", "AWAKE")]
    assert night_sleep_minutes({"duration_minutes": 60.0, "stages": stages}) == 0.0
