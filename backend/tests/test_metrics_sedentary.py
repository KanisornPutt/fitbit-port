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
