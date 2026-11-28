from app.metrics.training_load import detect_overreaching


def test_overreaching_flagged_when_load_rises_and_recovery_falls():
    load = [10, 15, 20, 25, 30, 35, 40]
    recovery = [60, 58, 55, 50, 45, 40, 35]
    result = detect_overreaching(load, recovery, min_days=7)

    assert result.valid is True
    assert result.load_trend == "rising"
    assert result.recovery_trend == "falling"
    assert result.overreaching is True


def test_not_overreaching_when_both_rise():
    load = [10, 15, 20, 25, 30, 35, 40]
    recovery = [40, 45, 50, 55, 60, 65, 70]
    result = detect_overreaching(load, recovery, min_days=7)

    assert result.overreaching is False
    assert result.recovery_trend == "rising"


def test_not_overreaching_when_load_falling():
    load = [40, 35, 30, 25, 20, 15, 10]
    recovery = [60, 58, 55, 50, 45, 40, 35]
    result = detect_overreaching(load, recovery, min_days=7)

    assert result.overreaching is False
    assert result.load_trend == "falling"


def test_insufficient_data_below_min_days():
    result = detect_overreaching([10, 20], [60, 50], min_days=7)

    assert result.valid is False
    assert result.status == "insufficient_data"
    assert result.overreaching is False
    assert result.load_trend == "unknown"


def test_flat_trend_for_constant_series():
    result = detect_overreaching([20] * 7, [50] * 7, min_days=7)

    assert result.load_trend == "flat"
    assert result.recovery_trend == "flat"
    assert result.overreaching is False
