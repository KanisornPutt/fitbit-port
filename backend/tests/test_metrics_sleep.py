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
