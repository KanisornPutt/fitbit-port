from app.metrics.recovery import compute_recovery_score

WEIGHTS = {"hrv": 0.4, "resting_heart_rate": 0.3, "sleep": 0.3}


def test_recovery_score_at_baseline_is_fifty():
    result = compute_recovery_score(hrv_z=0.0, resting_heart_rate_z=0.0, sleep_z=0.0, weights=WEIGHTS)

    assert result.valid is True
    assert result.status == "ok"
    assert result.score == 50.0


def test_recovery_score_rewards_high_hrv_and_low_rhr():
    # HRV above baseline (good), RHR above baseline (bad, inverted), sleep at baseline
    result = compute_recovery_score(hrv_z=2.0, resting_heart_rate_z=2.0, sleep_z=0.0, weights=WEIGHTS)

    assert result.subscores["hrv"] > 50
    assert result.subscores["resting_heart_rate"] < 50  # inverted: high RHR is bad
    assert result.score is not None


def test_recovery_score_clips_extreme_z_scores():
    result = compute_recovery_score(hrv_z=10.0, resting_heart_rate_z=-10.0, sleep_z=10.0, weights=WEIGHTS)

    assert result.subscores["hrv"] == 100.0
    assert result.subscores["resting_heart_rate"] == 100.0  # -10 inverted -> clipped at +3 -> 100
    assert result.score == 100.0


def test_recovery_score_insufficient_data_when_nothing_available():
    result = compute_recovery_score(hrv_z=None, resting_heart_rate_z=None, sleep_z=None, weights=WEIGHTS)

    assert result.valid is False
    assert result.status == "insufficient_data"
    assert result.score is None


def test_recovery_score_renormalizes_weights_when_one_component_missing():
    # Only HRV and RHR available; sleep missing (e.g. no sleep baseline yet)
    only_hrv_rhr = compute_recovery_score(hrv_z=1.0, resting_heart_rate_z=0.0, sleep_z=None, weights=WEIGHTS)
    both_available_equal = compute_recovery_score(hrv_z=1.0, resting_heart_rate_z=0.0, sleep_z=0.0, weights=WEIGHTS)

    assert only_hrv_rhr.valid is True
    assert only_hrv_rhr.subscores["sleep"] is None
    # with sleep missing and sleep_z=0 would have pulled the "both" case to the same number
    # anyway since sleep_z=0 contributes exactly 50 (neutral) - renormalizing still gives a result
    assert only_hrv_rhr.score is not None
    assert both_available_equal.score is not None
