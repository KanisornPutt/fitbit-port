from app.metrics.journal_correlation import correlate_journal_factor


def test_insufficient_sample_size_withholds_correlation():
    # Only 2 journal entries, as the real journal currently has (FR-018)
    flags = [True, False]
    values = [35.0, 40.0]
    result = correlate_journal_factor(
        flags, values, factor="alcohol", metric="heart_rate_variability_ms", min_sample_size=14
    )

    assert result.sufficient is False
    assert result.r is None
    assert result.n == 2


def test_drops_pairs_with_missing_metric_value_before_counting_n():
    flags = [True, False, True, False, True]
    values = [35.0, None, 40.0, None, 38.0]
    result = correlate_journal_factor(
        flags, values, factor="caffeine", metric="heart_rate_variability_ms", min_sample_size=3
    )

    assert result.n == 3
    assert result.sufficient is True


def test_sufficient_sample_computes_correlation_direction():
    # alcohol=True consistently paired with lower HRV the next night
    flags = [True, False, True, False, True, False, True, False, True, False, True, False, True, False]
    values = [30, 45, 28, 46, 32, 44, 29, 47, 31, 45, 27, 48, 33, 46]
    result = correlate_journal_factor(
        flags, values, factor="alcohol", metric="heart_rate_variability_ms", min_sample_size=14
    )

    assert result.sufficient is True
    assert result.n == 14
    assert result.r is not None
    assert result.r < 0  # alcohol nights have lower HRV -> negative correlation


def test_no_variance_in_metric_returns_none_correlation():
    flags = [True, False] * 10
    values = [40.0] * 20  # metric never varies
    result = correlate_journal_factor(
        flags, values, factor="gym", metric="heart_rate_variability_ms", min_sample_size=14
    )

    assert result.sufficient is True
    assert result.r is None
