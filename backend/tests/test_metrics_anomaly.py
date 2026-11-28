from app.metrics.anomaly import detect_anomaly, z_score
from app.metrics.baselines import Baseline, compute_baseline


def _valid_baseline(mean=50.0, stddev=5.0, n=28):
    return Baseline(mean=mean, stddev=stddev, n=n, valid=True)


def test_z_score_insufficient_baseline_returns_none():
    invalid = Baseline(mean=None, stddev=None, n=0, valid=False)
    assert z_score(10.0, invalid) is None


def test_z_score_zero_stddev_returns_none():
    flat = Baseline(mean=50.0, stddev=0.0, n=10, valid=True)
    assert z_score(55.0, flat) is None


def test_z_score_computes_standard_deviations_from_mean():
    baseline = _valid_baseline(mean=50.0, stddev=5.0)
    assert z_score(60.0, baseline) == 2.0
    assert z_score(40.0, baseline) == -2.0


def test_detect_anomaly_insufficient_baseline():
    invalid = Baseline(mean=None, stddev=None, n=2, valid=False)
    result = detect_anomaly([10, 11], invalid, z_threshold=2.0, consecutive_nights=2)

    assert result.flagged is False
    assert result.status == "insufficient_baseline"


def test_detect_anomaly_flags_rhr_rising_above_threshold():
    baseline = _valid_baseline(mean=55.0, stddev=3.0)
    # last two nights both well above baseline + 2 stddev (61)
    recent = [55.0, 56.0, 63.0, 64.0]
    result = detect_anomaly(
        recent, baseline, z_threshold=2.0, consecutive_nights=2, direction="above"
    )

    assert result.flagged is True
    assert result.consecutive_count == 2
    assert result.status == "ok"


def test_detect_anomaly_does_not_flag_single_night_spike():
    baseline = _valid_baseline(mean=55.0, stddev=3.0)
    recent = [55.0, 56.0, 54.0, 64.0]  # only the most recent night is high
    result = detect_anomaly(
        recent, baseline, z_threshold=2.0, consecutive_nights=2, direction="above"
    )

    assert result.flagged is False
    assert result.consecutive_count == 1


def test_detect_anomaly_below_direction_for_hrv_drop():
    baseline = _valid_baseline(mean=40.0, stddev=4.0)
    recent = [40.0, 41.0, 30.0, 29.0]  # HRV dropping well below baseline
    result = detect_anomaly(
        recent, baseline, z_threshold=2.0, consecutive_nights=2, direction="below"
    )

    assert result.flagged is True
    assert result.consecutive_count == 2


def test_detect_anomaly_either_direction_flags_both_ways():
    baseline = _valid_baseline(mean=50.0, stddev=5.0)
    recent = [50.0, 61.0, 61.0]
    result = detect_anomaly(
        recent, baseline, z_threshold=2.0, consecutive_nights=2, direction="either"
    )
    assert result.flagged is True


def test_detect_anomaly_integrates_with_compute_baseline():
    history = [54.0, 56.0, 55.0, 54.0, 56.0, 55.0, 54.0, 56.0, 55.0, 54.0]
    baseline = compute_baseline(history, window_days=28, min_required=7)
    result = detect_anomaly(
        history + [70.0, 71.0],
        baseline,
        z_threshold=2.0,
        consecutive_nights=2,
        direction="above",
    )
    assert result.flagged is True
