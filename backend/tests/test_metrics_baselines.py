from app.metrics.baselines import compute_baseline


def test_baseline_valid_once_min_required_met():
    values = [50.0, 52.0, 48.0, 51.0, 49.0, 50.0, 53.0]
    baseline = compute_baseline(values, window_days=28, min_required=7)

    assert baseline.n == 7
    assert baseline.valid is True
    assert baseline.mean == round(sum(values) / 7, 4)
    assert baseline.stddev is not None


def test_baseline_invalid_below_min_required():
    baseline = compute_baseline([50.0, 52.0], window_days=28, min_required=7)

    assert baseline.n == 2
    assert baseline.valid is False
    # still reports what it can from the data it has
    assert baseline.mean == 51.0


def test_baseline_empty_series():
    baseline = compute_baseline([], window_days=28, min_required=7)

    assert baseline == baseline.__class__(mean=None, stddev=None, n=0, valid=False)


def test_baseline_single_value_has_no_stddev():
    baseline = compute_baseline([42.0], window_days=28, min_required=1)

    assert baseline.n == 1
    assert baseline.valid is True
    assert baseline.mean == 42.0
    assert baseline.stddev is None


def test_baseline_only_uses_trailing_window():
    # 30 values, but window_days=28 should drop the oldest two
    values = [float(i) for i in range(30)]
    baseline = compute_baseline(values, window_days=28, min_required=1)

    assert baseline.n == 28
    assert baseline.mean == round(sum(range(2, 30)) / 28, 4)
