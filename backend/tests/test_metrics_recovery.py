import random

import pytest

from app.metrics.baselines import Baseline, compute_baseline
from app.metrics.config import load_config
from app.metrics.recovery import compute_recovery_score, recovery_z

WEIGHTS = {"hrv": 0.4, "resting_heart_rate": 0.3, "sleep": 0.3}
SCALE = {"centre": 70, "slope": 12}


def _score(**z):
    kw = {"hrv_z": None, "resting_heart_rate_z": None, "sleep_z": None, **z}
    return compute_recovery_score(**kw, weights=WEIGHTS, **SCALE)


def test_config_centre_slope_and_min_sd():
    cfg = load_config()["recovery_score"]
    assert (cfg["centre"], cfg["slope"]) == (70, 12)
    assert cfg["min_sd"] == {"resting_heart_rate": 3, "hrv": 0.08, "sleep": 45}  # bpm, ln(ms), minutes


def test_recovery_score_at_baseline_is_seventy():
    result = _score(hrv_z=0.0, resting_heart_rate_z=0.0, sleep_z=0.0)

    assert result.valid is True
    assert result.status == "ok"
    assert result.score == 70.0


def test_subscore_mapping_is_centre_plus_slope_times_z():
    result = _score(hrv_z=1.0, resting_heart_rate_z=1.0, sleep_z=-1.0)

    assert result.subscores["hrv"] == 82.0
    assert result.subscores["resting_heart_rate"] == 58.0  # inverted: high RHR is bad
    assert result.subscores["sleep"] == 58.0


def test_recovery_score_rewards_high_hrv_and_low_rhr():
    result = _score(hrv_z=2.0, resting_heart_rate_z=2.0, sleep_z=0.0)

    assert result.subscores["hrv"] > 70
    assert result.subscores["resting_heart_rate"] < 70
    assert result.score is not None


def test_recovery_score_clips_z_and_clamps_to_0_100():
    high = _score(hrv_z=10.0, resting_heart_rate_z=-10.0, sleep_z=10.0)
    # z clipped to +3 -> 70 + 36 = 106 -> clamped to 100
    assert high.subscores == {"hrv": 100.0, "resting_heart_rate": 100.0, "sleep": 100.0}
    assert high.score == 100.0

    low = _score(hrv_z=-10.0, resting_heart_rate_z=10.0, sleep_z=-10.0)
    assert low.subscores["hrv"] == 34.0  # -3 sd: 70 - 36
    assert low.score == 34.0

    # +2.5 sd is the first point that reaches 100
    assert _score(hrv_z=2.5).subscores["hrv"] == 100.0
    assert _score(hrv_z=2.4).subscores["hrv"] == 98.8


def test_clamp_applies_with_a_steeper_slope():
    result = compute_recovery_score(
        hrv_z=-3.0, resting_heart_rate_z=None, sleep_z=None, weights=WEIGHTS, centre=70, slope=30
    )
    assert result.subscores["hrv"] == 0.0


def test_recovery_score_insufficient_data_when_nothing_available():
    result = _score()

    assert result.valid is False
    assert result.status == "insufficient_data"
    assert result.score is None


def test_recovery_score_renormalizes_weights_when_one_component_missing():
    only_hrv_rhr = _score(hrv_z=1.0, resting_heart_rate_z=0.0)

    assert only_hrv_rhr.valid is True
    assert only_hrv_rhr.subscores["sleep"] is None
    # (0.4 * 82 + 0.3 * 70) / 0.7
    assert only_hrv_rhr.score == pytest.approx(76.9, abs=0.05)


def test_min_sd_floor_dampens_a_one_bpm_rhr_rise():
    baseline = Baseline(mean=60.0, stddev=1.9, n=30, valid=True)
    min_sd = load_config()["recovery_score"]["min_sd"]["resting_heart_rate"]

    z = recovery_z(61.0, baseline, min_sd)
    result = _score(resting_heart_rate_z=z)

    # 1 bpm / max(1.9, 3) = 1/3 sd -> 12/3 = 4 points below the centre
    assert result.subscores["resting_heart_rate"] == pytest.approx(66.0, abs=0.05)
    # without the floor it would have cost ~6.3 points
    unfloored = _score(resting_heart_rate_z=(61.0 - 60.0) / 1.9)
    assert unfloored.subscores["resting_heart_rate"] == pytest.approx(63.7, abs=0.05)


def test_min_sd_does_not_touch_a_baseline_wider_than_the_floor():
    baseline = Baseline(mean=50.0, stddev=18.0, n=30, valid=True)
    assert recovery_z(68.0, baseline, 10) == pytest.approx(1.0)  # hrv sd 18 > min 10


def test_min_sd_rescues_a_zero_spread_baseline_and_invalid_baseline_is_none():
    flat = Baseline(mean=60.0, stddev=0.0, n=30, valid=True)
    assert recovery_z(63.0, flat, 3) == pytest.approx(1.0)
    assert recovery_z(63.0, Baseline(mean=60.0, stddev=1.0, n=2, valid=False), 3) is None


def test_ranking_between_days_is_unchanged_by_the_rescale():
    rng = random.Random(7)
    zs = [tuple(rng.uniform(-2.5, 2.5) for _ in range(3)) for _ in range(40)]

    def scores(centre, slope):
        return [
            compute_recovery_score(
                hrv_z=h, resting_heart_rate_z=r, sleep_z=s, weights=WEIGHTS, centre=centre, slope=slope
            ).score
            for h, r, s in zs
        ]

    old, new = scores(50, 50 / 3), scores(70, 12)
    # The two mappings are both increasing in the same weighted z, so any pair
    # the old scale separates (beyond 0.1 rounding noise) keeps its order.
    for i in range(len(zs)):
        for j in range(len(zs)):
            if old[i] > old[j] + 0.2:
                assert new[i] > new[j]


def test_baseline_helper_roundtrip():
    # a quick end-to-end of baseline -> z -> subscore for a sleep-minutes style series
    values = [420.0, 430.0, 440.0, 450.0, 460.0, 470.0, 480.0]
    base = compute_baseline(values, window_days=30, min_required=5)
    z = recovery_z(450.0, base, 45)
    assert z == pytest.approx((450.0 - base.mean) / 45)  # stddev ~ 20 < floor 45


def test_recovery_scale_is_exposed_with_the_score_for_the_ui():
    from app.metrics.service import recovery_scale

    assert recovery_scale() == {
        "centre": 70,
        "rest_below": 58,
        "easy_below": 64,
        "ready_from": 82,
        "component_worse_below": 63,
        "component_better_from": 77,
    }
